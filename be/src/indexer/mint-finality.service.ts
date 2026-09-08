/**
 * @file MintFinalityService
 * @description 민팅이 관측된 충전 줄의 블록 최종 확정을 판정하고, 확정된 건만 원장 완료 처리와 잔액 반영으로 넘기는 서비스
 */

import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { CHARGE_STATUSES, POINT_DIRECTIONS } from '@app/shared';
import {
  FINALITY_PORT,
  type FinalityPort,
} from '../clients/chain/finality.port';
import type { Env } from '../common/config/env.schema';
import { PrismaService } from '../common/prisma/prisma.service';

const CHARGE = POINT_DIRECTIONS[0];
const PAID = CHARGE_STATUSES[1];
const COMPLETED = CHARGE_STATUSES[2];

/** 한 틱에 훑는 상한. 충전 복구 루틴과 같은 값이다. */
const SCAN_BATCH_SIZE = 20;

/** 판정을 기다리는 충전 줄. `where` 가 NULL 을 걸러낸 뒤의 좌표를 담는다. */
interface PendingMint {
  id: bigint;
  userId: bigint;
  amount: bigint;
  chainId: number;
  txHash: string;
  logIndex: number;
}

/** 한 틱의 판정 집계 */
export interface MintFinalityResult {
  /** 판정을 시도한 줄 수 */
  scanned: number;
  /** 확정되어 완료 처리된 줄 수 */
  confirmed: number;
  /** 확인 수 미달로 다음 틱에 다시 볼 줄 수 */
  pending: number;
  /** 재조직이 감지된 줄 수 */
  reorged: number;
  /** 판정에 필요한 값을 얻지 못한 줄 수 */
  unknown: number;
}

/**
 * 민팅 최종 확정 판정 서비스.
 *
 * ## 왜 인덱서 핸들러가 아니라 별도 서비스인가
 *
 * 두 가지가 핸들러 안에서의 판정을 막는다.
 *
 * 1. 핸들러는 **외부 네트워크 호출이 금지된** 순수 프로젝션 함수다. 인덱서는 한 틱의 모든
 *    이벤트를 하나의 DB 트랜잭션에서 처리하므로, 그 안에서 RPC 를 부르면 트랜잭션이 네트워크
 *    왕복 동안 열린 채로 남는다.
 * 2. **같은 이벤트는 두 번 오지 않는다.** 원장 적재가 중복을 걸러내고 커서는 이미 전진했다.
 *    핸들러 안에서 *"아직 확정 안 됐으니 나중에"* 를 고르면 그 충전은 영원히 다시 검사되지
 *    않는다. 재검사가 성립하려면 대기 상태가 **충전 줄에 남아 있어야** 한다.
 *
 * 그래서 핸들러는 관측된 민팅을 충전 줄에 **연결**하는 데까지만 하고(`PAID` 유지), 확정
 * 판정과 잔액 반영은 이 서비스가 폴링으로 맡는다.
 */
@Injectable()
export class MintFinalityService {
  private readonly logger = new Logger(MintFinalityService.name);

  private readonly chainId: number;

  constructor(
    @Inject(FINALITY_PORT) private readonly finality: FinalityPort,
    private readonly prisma: PrismaService,
    config: ConfigService<Env, true>,
  ) {
    this.chainId = config.get('CHAIN_ID', { infer: true });
  }

  /**
   * 판정 대기 중인 충전 줄을 훑어 확정된 건을 완료 처리한다.
   *
   * @returns 판정별 집계
   */
  async tick(): Promise<MintFinalityResult> {
    const rows = await this.prisma.pointTransaction.findMany({
      where: {
        direction: CHARGE,
        status: PAID,
        // 🔴 **지금 붙어 있는 체인의 줄만 본다.** 다른 체인에서 관측된 줄은 이 체인에
        // 존재할 이유가 없어 언제나 판정 불가(`UNKNOWN`)로 남는다. 후보를 오래된 것부터
        // 상한만큼 집으므로, 그런 줄을 후보에 넣으면 **대기열 선두를 영구히 막아** 이후의
        // 정상 충전이 하나도 확정되지 않는다. 체인을 갈아탄 뒤 남은 줄의 처리는
        // 체인 간 데이터 이전 결정(S15P21A503-269)의 몫이다.
        chainId: this.chainId,
        // 🔴 세 좌표가 **모두** 채워진 줄만 후보다. `chainId` + `txHash` 만 있는 줄은 전송은
        // 됐지만 아직 민팅 로그를 못 본 상태이고, 그 줄의 재전송 판단은 충전 복구가 갖는다.
        txHash: { not: null },
        logIndex: { not: null },
      },
      orderBy: { createdAt: 'asc' },
      take: SCAN_BATCH_SIZE,
      select: {
        id: true,
        userId: true,
        amount: true,
        chainId: true,
        txHash: true,
        logIndex: true,
      },
    });

    const result: MintFinalityResult = {
      scanned: 0,
      confirmed: 0,
      pending: 0,
      reorged: 0,
      unknown: 0,
    };

    for (const row of rows) {
      // `where` 가 걸러 냈지만 Prisma 의 반환 타입은 여전히 nullable 이다.
      if (
        row.chainId === null ||
        row.txHash === null ||
        row.logIndex === null
      ) {
        continue;
      }

      result.scanned += 1;
      await this.judge(
        {
          id: row.id,
          userId: row.userId,
          amount: row.amount,
          chainId: row.chainId,
          txHash: row.txHash,
          logIndex: row.logIndex,
        },
        result,
      );
    }

    return result;
  }

  /**
   * 한 줄의 확정을 판정하고 결과에 따라 처리한다.
   *
   * @param row - 판정 대기 중인 충전 줄
   * @param result - 누적할 집계
   */
  private async judge(
    row: PendingMint,
    result: MintFinalityResult,
  ): Promise<void> {
    // 재조직 판정의 기준선은 **관측 원장이 유일한 출처다.** 같은 값을 충전 줄에 복사해 두면
    // 두 곳이 어긋날 수 있고, 좌표가 양쪽에서 같은 유니크 키라 조인으로 정확히 한 줄이 짚힌다.
    const observed = await this.prisma.chainEvent.findUnique({
      where: {
        chainId_txHash_logIndex: {
          chainId: row.chainId,
          txHash: row.txHash,
          logIndex: row.logIndex,
        },
      },
      select: { blockNumber: true, blockHash: true },
    });

    if (observed === null) {
      this.logger.warn(
        `관측 원장 줄이 없어 판정 보류 — pointTransactionId=${row.id.toString()} txHash=${row.txHash}`,
      );
      result.unknown += 1;
      return;
    }

    const verdict = await this.finality.check(
      row.chainId,
      observed.blockNumber,
      observed.blockHash,
    );

    switch (verdict) {
      case 'FINAL': {
        if (await this.complete(row)) result.confirmed += 1;
        return;
      }
      case 'PENDING': {
        result.pending += 1;
        return;
      }
      case 'REORGED': {
        // 🔴 **되돌리지 않는다.** 이 줄은 아직 확정되지 않았으므로 잔액에 반영된 것이 없고,
        // Soft 회수·환불 표시는 충전 복구가 원장 상태 전이 규칙 하나로 처리한다.
        this.logger.warn(
          `재조직 감지 — 확정 보류 pointTransactionId=${row.id.toString()} ` +
            `blockNumber=${observed.blockNumber.toString()} blockHash=${observed.blockHash}`,
        );
        result.reorged += 1;
        return;
      }
      case 'UNKNOWN': {
        result.unknown += 1;
        return;
      }
    }
  }

  /**
   * 확정된 충전 줄을 완료 처리하고 잔액을 반영한다.
   *
   * 상태 전이를 조건부 갱신 한 문장으로 판정하는 것이 **중복 반영을 막는 장치다.** 틱이
   * 겹치거나 재시작 직후 같은 줄을 다시 집어도, 먼저 도착한 쪽만 `PAID` 를 소비하고 나머지는
   * 0건을 받아 잔액을 건드리지 않는다. 읽어서 확인한 뒤 쓰면 둘 다 통과한다.
   *
   * @param row - 확정된 충전 줄
   * @returns 이번 호출이 실제로 완료 처리했는지 여부
   */
  private async complete(row: PendingMint): Promise<boolean> {
    const applied = await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.pointTransaction.updateMany({
        where: { id: row.id, status: PAID },
        data: { status: COMPLETED },
      });
      if (count === 0) return false;

      // Soft/Hard 원장이 들어오면 이 증액이 Soft 감소 + Hard 증가 + 예약 재배정으로 바뀐다
      // (정책 §3-2 · §7-1). 총 지급액은 그때도 늘지 않는다 — 전환은 이동이지 지급이 아니다.
      await tx.user.update({
        where: { id: row.userId },
        data: { pointBalance: { increment: row.amount } },
      });

      return true;
    });

    if (applied) {
      this.logger.log(
        `민팅 최종 확정 — pointTransactionId=${row.id.toString()} amount=${row.amount.toString()}`,
      );
    }

    return applied;
  }
}

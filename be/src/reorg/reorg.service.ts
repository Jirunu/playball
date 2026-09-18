/**
 * @file reorg.service.ts
 * @description 뒤집힌 블록을 블록 단위로 감지하고, 그 블록이 주장했던 **전 도메인**의
 * 온체인 사실을 집어낸다. 충전만 자동 처방을 갖고 나머지는 보류·경고다 (S15P21A503-431).
 */

import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { CHARGE_STATUSES, POINT_DIRECTIONS } from '@app/shared';
import { revertToSoft } from '../balance/ledger';
import {
  FINALITY_PORT,
  type FinalityPort,
} from '../clients/chain/finality.port';
import type { Env } from '../common/config/env.schema';
import { PrismaService } from '../common/prisma/prisma.service';
import type { Prisma } from '../generated/prisma/client';
import { parseBetRejected } from '../indexer/handlers/args';
import { REORG_REASON, truncateReason } from './reorg-reason';

const CHARGE = POINT_DIRECTIONS[0];
const PAID = CHARGE_STATUSES[1];
const COMPLETED = CHARGE_STATUSES[2];

/** {@link ReorgService.runOnce} 한 틱의 집계. */
export interface ReorgResult {
  /** 재조직이 감지된 블록 수 */
  reorgedBlocks: number;
  /** 충전 처방으로 좌표를 다시 짚거나 확정을 되돌린 줄 수 */
  chargeHandled: number;
  /** 보류·경고로 표식을 남긴 줄 수 */
  flagged: number;
  /** 사람이 봐야 할 신호를 남긴 건수 */
  alerts: number;
}

/** 재조직 판정 대상 블록. `chain_events` 에서 중복 없이 뽑는다. */
interface ObservedBlock {
  blockNumber: bigint;
  blockHash: string;
}

/** 뒤집힌 블록에 들어 있던 온체인 사실 한 줄. */
interface ReorgedEvent {
  eventName: string;
  txHash: string;
  logIndex: number;
  /**
   * 로그 인수. `BET_ARGS` 갈래만 읽는다 (S15P21A503-640).
   *
   * 스키마가 `args Json` 이라 널이 아니다 — 선택 필드로 두면 도달하지 않는 분기가 생긴다.
   */
  args: Prisma.JsonValue;
}

/**
 * 표식 시도 한 건의 결과 (S15P21A503-640).
 *
 * 🔴 **`flagged` 와 `alerted` 는 따로다.** 예전에는 건수만 돌려주고 호출자가
 * `flagged > 0` 으로 경보를 셌는데, 거절 갈래는 **0건일 때 경보가 난다**. 하나로 묶으면
 * 로그는 나가는데 스케줄러가 찍는 집계(`경보=…`)가 0 이 된다.
 */
interface FlagOutcome {
  /** 표식을 남긴 줄 수 */
  flagged: number;
  /** 사람이 봐야 할 일이 있었는가 */
  alerted: boolean;
}

/**
 * Prisma `Json` 을 인수 파서가 받는 모양으로 좁힌다.
 *
 * 스키마가 `args Json` 이라 널은 아니지만 배열·원시값일 수는 있다 — 그때는 빈 객체를
 * 주고 파서가 *"키가 없다"* 로 실패하게 둔다. 여기서 던지면 재조직 처리 전체가 멈춘다.
 */
function asArgsRecord(args: Prisma.JsonValue): Record<string, unknown> {
  return typeof args === 'object' && args !== null && !Array.isArray(args)
    ? args
    : {};
}

/**
 * 자동 처방이 없는 도메인의 이벤트를 **어느 테이블에서 찾을지**.
 *
 * 🔴 `indexer/handlers/index.ts` 의 `HANDLERS` 와 짝이다. 거기 핸들러를 추가하고 여기를
 * 빠뜨리면 그 도메인은 재조직 때 조용히 샌다 — 그래서 {@link ReorgService.flagOtherDomains}
 * 가 미등록 이름도 기본 갈래에서 경보로 남긴다.
 *
 * `Transfer` 는 여기 없다. 충전 처방(①)이 좌표로 직접 조인해 처리하고, 인출 소각의 원장
 * 반영은 `Withdrawn` 이 한다 — 두 곳에서 같은 줄을 집으면 경보가 두 번 뜬다.
 */
const FLAG_TARGET: Record<
  string,
  'BET_COORD' | 'BET_ARGS' | 'BET_CLAIM' | 'WITHDRAW'
> = {
  // `bets` 가 **확정 시에만** 좌표 3칸을 채운다 → 그때만 유니크 조인이 된다.
  BetPlaced: 'BET_COORD',
  /**
   * 🔴 거절은 좌표를 안 남긴다 (S15P21A503-640).
   *
   * 예전에는 이것도 `BET_COORD` 였는데, `handleBetRejected` 가 `status` 와 `failReason`
   * 만 쓰고 좌표는 비워 둔다 — 스키마도 *"프로젝션 공통 4종 — CONFIRMED 시 인덱서가
   * 채운다"* 로 못 박았다. 그래서 조회가 **항상 0건**이었고, `flagRows` 가 *"되돌릴 것도
   * 없다"* 경로로 조용히 빠졌다. **선언만 있고 효과가 없었다.**
   *
   * 512 가 `git log -S` 로 전 이력을 훑어 *"처음부터 안 썼다"* 를 확인했다.
   */
  BetRejected: 'BET_ARGS',
  // 수령은 좌표를 안 남기고 `claimTxHash` 만 남는다 (§2-2). 그것으로 찾는다.
  Claimed: 'BET_CLAIM',
  Refunded: 'BET_CLAIM',
  // 인출 소각은 원장 줄에 좌표 3칸이 찍힌다.
  Withdrawn: 'WITHDRAW',
};

/**
 * 사유를 남길 칸이 **없는** 이벤트들. 로그와 경보만 낸다.
 *
 * `betting_events` 에 `failReason` 이 없고, `event_finalization_requests` 는 덮어쓰지 않는
 * 추가 전용 요청 기록이라 사후 상태를 적을 자리가 아니다. 컬럼을 새로 파지 않기로 한
 * 근거는 431 계획서 §3-5 에 있다 — 정산 재조직은 그 줄 하나가 아니라 **블록 전체가 뒤집힌
 * 사건**이고, 운영이 봐야 하는 단위도 블록이다.
 *
 * ## 🔴 `CardMinted` 를 `FLAG_TARGET` 이 아니라 여기 둔 이유 (S15P21A503-757)
 *
 * `nft_mints` 에는 표식을 쓸 칸이 `mintFailReason` 하나뿐인데, **그 칸은 표식이 아니라
 * 방아쇠다.** 채워지는 순간 `NftRefundService` 가 그 행을 집어 마일리지를 돌려주고
 * `imageCid` 를 비운다 — **1인 1민팅 잠금이 풀린다**(`nft-refund.service.ts`,
 * `nft-mints.service.ts` 의 `revert`). 뒤집힌 블록을 표시하려다 **환불과 재발행 허용**을
 * 부르는 것이고, 카드가 실제로는 살아 있을 수 있으므로 그 되돌림은 근거가 없다.
 *
 * 그래서 다른 칸을 새로 파지 않고(위 431 §3-5 와 같은 판단) 경보만 낸다. 노출 자체는
 * 정산·생성과 같은 이유로 거의 없다 — 인덱서 적재 경계와 이 감시의 하한이 둘 다 `finalized`
 * 라 되돌릴 블록이 원장에 없다(위 클래스 주석의 🔴).
 */
const LOG_ONLY: readonly string[] = [
  'EventSettled',
  'EventCancelled',
  'EventCreated',
  'CardMinted',
];

/**
 * 재조직 감지·처방 서비스 (S15P21A503-431).
 *
 * ## 왜 도메인 밖에 있나
 *
 * **재조직은 블록 사건이지 도메인 사건이 아니다.** 한 번의 재조직은 그 블록에 든 충전·베팅·
 * 인출·수령·정산을 한꺼번에 뒤집는다. 359 가 감지를 만들었지만 `modules/point-transactions`
 * 안에 있어서 `.dependency-cruiser.cjs` 의 `no-cross-module-import` ·
 * `modules-cannot-touch-indexer` 때문에 다른 도메인이 부를 수 없었다.
 *
 * `src/balance/` 와 같은 결의 횡단 관심사로 두고, **아무 도메인 모듈도 이것을 import 하지
 * 않는다** — 자체 스케줄러로 혼자 돈다. 그래서 depcruise 규칙을 새로 만들 필요가 없다.
 *
 * ## 🔴 충전만 자동 처방을 갖는다
 *
 * 나머지는 표식과 경보만 남긴다. 이유가 취향이 아니라 구조다.
 *
 * ```text
 * chain_events 에 적재된 최신 블록 = finalized    (인덱서 safeHead, 509)
 * 재조직 감시 하한                 = finalized    (430)
 *
 * 둘이 같은 값이다 → 감시 하한 위에 적재된 블록이 아예 없다
 *                 → 되돌릴 일이 생기지 않는다
 * ```
 *
 * 즉 도메인별 되돌림은 **실행되지 않을 코드**이고, 루트 `CLAUDE.md` §2-2 가 그것을 금지한다.
 * 509 이전에는 적재 경계가 `latest − CHAIN_CONFIRMATIONS` 여서 그 값이 실제 최종성보다
 * 얕으면 노출이 가늘게 생겼는데(431 이 Amoy 를 5 로 내린 뒤가 그랬다), 인덱서가 태그로
 * 넘어가면서 그 구간도 닫혔다.
 *
 * 노출이 남는 경우는 노드가 `finalized` 태그를 못 줘 **양쪽이 함께 확률적 폴백을 탈 때**다
 * (적재 경계 `latest − CHAIN_CONFIRMATIONS`, 하한 `latest − REORG_WATCH_BLOCKS`). 하한이
 * 더 깊으므로 그때는 이 감지기가 실제로 일한다. 그때 필요한 것은 *"뒤집혔다는 사실을 아무도
 * 모르는 상태"* 를 없애는 것 — 즉 경보다.
 *
 * 설령 만들었더라도 안전하지 않았다는 확인은 431 계획서 §3-4 에 있다 (베팅을 `QUEUED` 로
 * 되돌리면 릴레이어가 같은 논스를 재전송해 S15P21A503-477 의 안전 조건을 깬다).
 *
 * ## 체인에 아무것도 보내지 않는다
 *
 * 359 와 같은 규약이다 — 읽고 판정하고 DB 만 고친다. 재전송·재민팅 경로가 하나도 없다.
 */
@Injectable()
export class ReorgService {
  private readonly logger = new Logger(ReorgService.name);

  private readonly chainId: number;

  constructor(
    private readonly prisma: PrismaService,
    @Inject(FINALITY_PORT) private readonly finality: FinalityPort,
    config: ConfigService<Env, true>,
  ) {
    this.chainId = config.get('CHAIN_ID', { infer: true });
  }

  /**
   * 한 틱을 처리한다.
   *
   * @returns 단계별 집계
   */
  async runOnce(): Promise<ReorgResult> {
    const result: ReorgResult = {
      reorgedBlocks: 0,
      chargeHandled: 0,
      flagged: 0,
      alerts: 0,
    };

    const blocks = await this.findReorgedBlocks();
    result.reorgedBlocks = blocks.length;

    for (const block of blocks) {
      this.logger.error(
        `재조직 감지 — blockNumber=${block.blockNumber.toString()} ` +
          `recordedHash=${block.blockHash}`,
      );
      result.alerts += 1;

      await this.resolveCharge(block, result);
      await this.flagOtherDomains(block, result);
    }

    return result;
  }

  // ───────────────────────────────────────────────────────────
  // 감지 — 블록 단위로 판정한다
  // ───────────────────────────────────────────────────────────

  /**
   * 감시 창 안의 관측 블록 중 해시가 바뀐 것을 찾는다. **처방을 모르는 순수 감지다.**
   *
   * ## 🔴 줄 단위가 아니라 블록 단위다
   *
   * **재조직은 블록 사건이지 원장 줄 사건이 아니다.** 줄마다 물어보면 같은 질문을 N번 한다.
   *
   * ```text
   * 줄 단위:   확정 줄 N개 × 매 틱 × RPC 1회   → 확정이 쌓일수록 선형 증가
   * 블록 단위: 우리 이벤트가 있는 블록마다 1회 → 한 블록에 10건이면 RPC 10회가 1회
   * ```
   *
   * 도메인이 늘어도 이 비용은 늘지 않는다 — 분기는 이미 뽑아 둔 블록 안에서 일어난다.
   *
   * ## 감시 경계
   *
   * **하한을 우리가 계산하지 않고 `FinalityPort` 에 묻는다** (S15P21A503-430). 노드가
   * `finalized` 태그를 주면 그 번호가 하한이다 — 결정적 최종성이라 **그 아래는 뒤집힐 수
   * 없고, 체인이 알려준 정확한 값이다.** 태그를 못 주는 노드에서만 `REORG_WATCH_BLOCKS` 로
   * 폴백한다(그쪽은 여전히 임의의 값이다).
   *
   * @returns 재조직된 블록들. 판정 불가(`UNKNOWN`)는 포함하지 않는다 — 모르는 상태에서
   *          되돌리면 정상 확정을 깨뜨린다
   */
  private async findReorgedBlocks(): Promise<ObservedBlock[]> {
    let floor: bigint | null;
    try {
      floor = await this.finality.getReorgWatchFloor(this.chainId);
    } catch (error) {
      this.logger.warn(
        `재조직 감시 하한 조회 실패 — 재조직 감지 건너뜀 ${String(error)}`,
      );
      return [];
    }

    // 🔴 하한을 모르면 아무것도 훑지 않는다. `0n`(전부 감시) 으로 대신하면 노드가 죽어 있는
    // 동안 확정된 줄 전부를 매 틱 판정하려 들고, 그 판정은 어차피 전부 UNKNOWN 이다.
    if (floor === null) {
      this.logger.warn('재조직 감시 하한을 얻지 못해 재조직 감지 건너뜀');
      return [];
    }

    // 블록마다 한 줄만 나오게 DISTINCT 로 접는다. 같은 블록의 이벤트 10건이 10번
    // 판정되는 것을 막는 것이 이 단계의 전부다.
    const observed = await this.prisma.chainEvent.findMany({
      where: { chainId: this.chainId, blockNumber: { gt: floor } },
      distinct: ['blockNumber'],
      orderBy: { blockNumber: 'asc' },
      select: { blockNumber: true, blockHash: true },
    });

    const reorged: ObservedBlock[] = [];
    for (const block of observed) {
      try {
        const verdict = await this.finality.check(
          this.chainId,
          block.blockNumber,
          block.blockHash,
        );
        if (verdict === 'REORGED') reorged.push(block);
      } catch (error) {
        this.logger.warn(
          `블록 판정 실패 — blockNumber=${block.blockNumber.toString()} ${String(error)}`,
        );
      }
    }

    return reorged;
  }

  // ───────────────────────────────────────────────────────────
  // ① 충전 — 유일하게 자동 처방을 갖는 도메인 (S15P21A503-359 그대로)
  // ───────────────────────────────────────────────────────────

  /**
   * 뒤집힌 블록의 충전 줄을 처방한다.
   *
   * **`chain_events` 를 경유하지 않고 좌표로 직접 조인한다.** 359 가 그렇게 만들었고 동작을
   * 바꾸지 않기 위해서다 — 원장 줄이 좌표를 들고 있으면 그 관측의 `chain_events` 줄이
   * 사라졌더라도 집어야 한다.
   */
  private async resolveCharge(
    block: ObservedBlock,
    result: ReorgResult,
  ): Promise<void> {
    const affected = await this.prisma.pointTransaction.findMany({
      where: {
        direction: CHARGE,
        chainId: this.chainId,
        blockNumber: block.blockNumber,
        status: { in: [PAID, COMPLETED] },
      },
      select: {
        id: true,
        userId: true,
        amount: true,
        status: true,
        txHash: true,
        logIndex: true,
      },
    });

    for (const row of affected) {
      const handled =
        row.status === COMPLETED
          ? await this.revertConfirmed(row, result)
          : await this.relinkPending(row);
      if (handled) result.chargeHandled += 1;
    }
  }

  /**
   * 재조직된 블록의 **미확정** 충전 줄 — 좌표를 다시 짚는다.
   *
   * ## 🔴 재조직 ≠ 민팅 실패
   *
   * 되돌려진 트랜잭션은 멤풀로 돌아가 **대개 다른 블록에 다시 채굴된다.** 그런데 원장은
   * 스스로 따라잡지 못한다 — `logIndex` 가 블록 단위 색인이라 재채굴 시 값이 달라
   * `chain_events` 에 새 줄이 들어가지만, `transfer.ts` 의 두 조회가 모두 `logIndex: null`
   * 을 요구해 좌표가 이미 박힌 이 줄에는 다시 붙지 않는다. 이벤트는 소비됐고 커서는
   * 전진했으니 같은 이벤트는 두 번 오지 않는다.
   *
   * **그래서 여기서 다시 짚어 준다.** 같은 `txHash` 의 더 새로운 관측 줄이 있으면 그것으로
   * 좌표를 갱신하고, 확정 판정이 이어받는다.
   *
   * 새 관측 줄이 없으면 **좌표를 비운다.** 그러면 충전 복구의 판별 단계가 영수증으로
   * 판정하고, 인덱서가 나중에 그 민팅을 보면 정상적으로 연결된다.
   *
   * @returns 무언가 바꿨으면 true
   */
  private async relinkPending(row: {
    id: bigint;
    txHash: string | null;
    logIndex: number | null;
  }): Promise<boolean> {
    if (row.txHash === null) return false;

    const relinked = await this.prisma.chainEvent.findFirst({
      where: {
        chainId: this.chainId,
        txHash: row.txHash,
        // 같은 좌표는 낡은 관측이다. 다른 색인의 줄이 재채굴된 것이다.
        logIndex: row.logIndex === null ? undefined : { not: row.logIndex },
      },
      orderBy: { blockNumber: 'desc' },
      select: { blockNumber: true, logIndex: true },
    });

    if (relinked !== null) {
      await this.prisma.pointTransaction.update({
        where: { id: row.id },
        data: {
          logIndex: relinked.logIndex,
          blockNumber: relinked.blockNumber,
          failReason: truncateReason(
            `${REORG_REASON.RESTORED} 재채굴된 블록으로 좌표를 다시 짚었습니다. ` +
              `blockNumber=${relinked.blockNumber.toString()}`,
          ),
        },
      });
      this.logger.warn(
        `재조직 — 좌표 재연결 pointTransactionId=${row.id.toString()} ` +
          `blockNumber=${relinked.blockNumber.toString()}`,
      );
      return true;
    }

    // 재채굴 관측이 없다. 좌표를 비워 판별 단계로 넘긴다 — 확정 대기열도 함께 비워진다.
    await this.prisma.pointTransaction.update({
      where: { id: row.id },
      data: {
        logIndex: null,
        blockNumber: null,
        failReason: truncateReason(
          `${REORG_REASON.RESTORED} 확정 블록이 사라져 좌표를 비웠습니다. ` +
            `txHash=${row.txHash}`,
        ),
      },
    });
    this.logger.warn(
      `재조직 — 좌표 비움 pointTransactionId=${row.id.toString()} txHash=${row.txHash}`,
    );
    return true;
  }

  /**
   * 재조직된 블록의 **확정된** 충전 줄 — 되돌린다 (정책 §5-1 ⑤).
   *
   * ```text
   * hard −= V ; soft += V ; softGranted = V ; COMPLETED → PAID
   * ```
   *
   * 🔴 **잔액이 음수가 되면 되돌리지 않는다** (정책 §10-4). 그 Hard 를 이미 베팅·인출로
   * 소비했으면 토큰이 나가 버려 코드가 회수할 수 없고, 음수를 만들면 불변식 I2·I7·I8 이
   * 동시에 깨져 이후 모든 잔액 계산이 오염된다. 되돌리지 않고 사람을 부른다.
   *
   * ⚠️ **후속 베팅·인출을 자동으로 죽이지 않는다.** 되돌림이 가용 Hard 를 줄여
   * `hardReserved > hardBalance` 가 될 수 있는데, 재조직은 드물고 잘못 죽이면 되살릴 수
   * 없다(정책 §5-1 ⑤). 경고만 남긴다.
   *
   * @returns 되돌렸으면 true
   */
  private async revertConfirmed(
    row: { id: bigint; userId: bigint; amount: bigint },
    result: ReorgResult,
  ): Promise<boolean> {
    const id = row.id.toString();

    const outcome = await this.prisma
      .$transaction(async (tx) => {
        // 🔴 이 트랜잭션만 I2 상한 검사를 면제한다 (S15P21A503-445).
        //
        // DB 에 `users_reservation_bounds` 지연 제약 트리거가 걸려 있어, 커밋 시점에
        // `hardReserved > hardBalance` 면 트랜잭션을 거부한다. 그런데 바로 위 주석대로
        // **되돌림은 그 상태를 의도적으로 남기는 유일한 경로**다 — 면제하지 않으면
        // 되돌림 자체가 커밋에서 실패해 충전이 `COMPLETED` 로 남는다.
        //
        // `SET LOCAL` 이라 이 트랜잭션이 끝나면 사라진다. 프로젝트 전체에서 이 스위치를
        // 켜는 곳은 여기 하나뿐이고, 다른 모든 경로에서 I2 는 그대로 강제된다.
        await tx.$executeRawUnsafe(
          "SET LOCAL app.allow_over_reservation = 'on'",
        );

        // 조건부 전이가 중복 되돌림을 막는다.
        const { count } = await tx.pointTransaction.updateMany({
          where: { id: row.id, status: COMPLETED },
          data: { status: PAID },
        });
        if (count === 0) return 'SKIPPED' as const;

        const reverted = await revertToSoft(tx, row.userId, row.id, row.amount);
        if (!reverted) {
          // 되돌릴 수 없다. 상태 전이까지 함께 물린다 — `PAID` 로만 낮추고 잔액을 그대로
          // 두면 Soft 도 Hard 도 아닌 금액이 생긴다.
          throw new UnrecoverableReorg();
        }

        await tx.pointTransaction.update({
          where: { id: row.id },
          data: {
            failReason: truncateReason(
              `${REORG_REASON.RESTORED} 확정이 재조직으로 뒤집혀 되돌렸습니다. ` +
                `amount=${row.amount.toString()}`,
            ),
          },
        });

        return 'REVERTED' as const;
      })
      .catch((error: unknown) => {
        if (error instanceof UnrecoverableReorg)
          return 'UNRECOVERABLE' as const;
        this.logger.warn(
          `재조직 되돌림 실패 — pointTransactionId=${id} ${String(error)}`,
        );
        return 'ERROR' as const;
      });

    if (outcome === 'UNRECOVERABLE') {
      // 상태를 `COMPLETED` 로 둔 채 표식만 남긴다. 트랜잭션이 통째로 롤백됐으므로 잔액도
      // 그대로다 — 나간 토큰은 코드가 되돌릴 수 없고, 사람이 판단해야 한다.
      await this.markChargeReason(
        row.id,
        `${REORG_REASON.UNRECOVERABLE} ` +
          `확정이 뒤집혔으나 되돌리면 잔액이 음수가 됩니다 (이미 소비됨). amount=${row.amount.toString()}`,
      );
      this.logger.error(
        `🔴 재조직 되돌림 불가 — 이미 소비된 Hard pointTransactionId=${id} ` +
          `amount=${row.amount.toString()}`,
      );
      // 재조직 블록 자체의 경보와 **별개로** 센다. 이쪽은 사람이 즉시 봐야 하는 건이다.
      result.alerts += 1;
      return false;
    }

    if (outcome !== 'REVERTED') return false;

    this.logger.warn(
      `재조직 — 확정 되돌림 pointTransactionId=${id} amount=${row.amount.toString()}`,
    );
    await this.warnIfOverReserved(row.userId);
    return true;
  }

  /**
   * 되돌림 뒤 예약이 잔액을 넘었는지 확인하고 경고한다.
   *
   * **자동으로 아무것도 정리하지 않는다** — 그 예약을 건 베팅·인출을 죽일지는 운영 판단이다.
   */
  private async warnIfOverReserved(userId: bigint): Promise<void> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { hardBalance: true, hardReserved: true },
    });
    if (user === null || user.hardReserved <= user.hardBalance) return;

    this.logger.error(
      `🔴 재조직 후 예약 초과 — userId=${userId.toString()} ` +
        `hardReserved=${user.hardReserved.toString()} > hardBalance=${user.hardBalance.toString()} ` +
        `(후속 베팅·인출은 자동으로 정리하지 않는다)`,
    );
  }

  // ───────────────────────────────────────────────────────────
  // ② 나머지 도메인 — 보류·경고 (S15P21A503-431)
  // ───────────────────────────────────────────────────────────

  /**
   * 뒤집힌 블록의 `chain_events` 를 훑어 충전 외 도메인의 영향을 집어낸다.
   *
   * ## 왜 `chain_events` 를 경유하나
   *
   * 도메인 테이블만 훑으면 **수령과 정산을 영영 못 집는다.**
   *
   * | 도메인 | 블록 좌표 |
   * |---|---|
   * | 베팅 확정 `bets` · 인출 `point_transactions` | 있다 |
   * | 상금 수령 | `claimTxHash` 뿐, 블록 번호가 **없다** |
   * | 정산 `betting_events` | 좌표는 있으나 `EventCreated` 것이다 |
   *
   * 뒤집힌 블록의 `chain_events` 줄이 **그 블록이 주장했던 온체인 사실의 완전한 목록**이다.
   * 완료 기준의 *"모든 도메인 영향을 한 번에 집어낸다"* 를 만족시키는 것이 이 경로다.
   *
   * **잔액과 상태를 한 칸도 건드리지 않는다.** 남기는 것은 로그·경보·`failReason` 표식뿐이다.
   */
  private async flagOtherDomains(
    block: ObservedBlock,
    result: ReorgResult,
  ): Promise<void> {
    const events = await this.prisma.chainEvent.findMany({
      where: { chainId: this.chainId, blockNumber: block.blockNumber },
      orderBy: { logIndex: 'asc' },
      select: { eventName: true, txHash: true, logIndex: true, args: true },
    });

    for (const event of events) {
      // 충전 처방(①)이 좌표로 직접 집는다. 여기서 또 집으면 경보가 두 번 뜬다.
      if (event.eventName === 'Transfer') continue;

      const target = FLAG_TARGET[event.eventName];
      if (target === undefined) {
        // 사유를 남길 칸이 없는 도메인, 또는 아직 매핑되지 않은 새 이벤트.
        // 후자를 조용히 흘리지 않으려고 기본 갈래가 경보를 낸다.
        const known = LOG_ONLY.includes(event.eventName);
        this.logger.error(
          `🔴 재조직 — ${known ? '사유 칸이 없는 도메인' : '미매핑 이벤트'} ` +
            `blockNumber=${block.blockNumber.toString()} event=${event.eventName} ` +
            `txHash=${event.txHash} logIndex=${event.logIndex} (수동 확인 필요)`,
        );
        result.alerts += 1;
        continue;
      }

      const { flagged, alerted } = await this.flagRows(block, event, target);
      result.flagged += flagged;
      // 🔴 0건이어도 경보가 날 수 있다 (S15P21A503-640). 스케줄러가 이 수를 찍으므로
      // `flagged > 0` 으로 세면 로그는 나가는데 집계가 0 이 된다.
      if (alerted) result.alerts += 1;
    }
  }

  /**
   * 한 이벤트가 뒤집은 도메인 줄에 표식을 남긴다.
   *
   * @returns 표식을 남긴 줄 수. 0 이면 그 이벤트를 반영한 줄이 DB 에 없다는 뜻이다
   */
  private async flagRows(
    block: ObservedBlock,
    event: ReorgedEvent,
    target: 'BET_COORD' | 'BET_ARGS' | 'BET_CLAIM' | 'WITHDRAW',
  ): Promise<FlagOutcome> {
    const reason = truncateReason(
      `${REORG_REASON.MANUAL_REVIEW} ${event.eventName} 이 재조직으로 뒤집혔습니다. ` +
        `blockNumber=${block.blockNumber.toString()} txHash=${event.txHash}`,
    );

    const ids = await this.findAffectedIds(event, target);
    if (ids.length === 0) {
      // 🔴 `BET_ARGS` 는 0건의 뜻이 다르다 (S15P21A503-640).
      //
      // 다른 갈래에서 0건은 *"인덱서가 아직 안 읽었거나 핸들러가 건너뛴 경우"* 라 흔하고,
      // 되돌릴 것도 없으므로 조용히 넘어간다.
      //
      // 거절은 다르다. `(지갑, 논스)` 로 찾는데 없다는 것은 **그 행이 사라졌거나 재활용
      // 됐다**는 뜻이다(`bets.service.ts` 가 거절 행을 재활용하며 논스를 갈아 끼운다).
      // 거절이 뒤집혔는데 그 베팅이 이미 다른 베팅으로 바뀌어 있다 — 표식을 찍을 자리가
      // 없고, **바로 그것이 사람을 불러야 하는 상황이다.**
      //
      // ⚠️ 재활용된 새 베팅에 찍으면 안 된다. 그것은 다른 베팅이고, S15P21A503-512 가
      // 다룬 *"엉뚱한 행에 표식"* 이 된다.
      if (target === 'BET_ARGS') {
        this.logger.error(
          `🔴 재조직 — 거절이 뒤집혔는데 대상 베팅을 찾지 못했다 ` +
            `blockNumber=${block.blockNumber.toString()} ` +
            `event=${event.eventName} txHash=${event.txHash} ` +
            `logIndex=${event.logIndex} ` +
            `(행이 사라졌거나 재활용됐다. 표식을 남기지 않았다. 수동 확인 필요)`,
        );
        return { flagged: 0, alerted: true };
      }

      return { flagged: 0, alerted: false };
    }

    const table = target === 'WITHDRAW' ? 'point_transactions' : 'bets';
    this.logger.error(
      `🔴 재조직 — 자동 처방 없는 도메인 blockNumber=${block.blockNumber.toString()} ` +
        `event=${event.eventName} txHash=${event.txHash} ` +
        `${table}=[${ids.map((id) => id.toString()).join(',')}] ` +
        `(잔액·상태를 건드리지 않았다. 수동 확인 필요)`,
    );

    // 표식이 실패해도 위 경보는 이미 나갔다. 다음 틱이 같은 블록을 다시 판정한다.
    try {
      if (target === 'WITHDRAW') {
        await this.prisma.pointTransaction.updateMany({
          where: { id: { in: ids } },
          data: { failReason: reason },
        });
      } else {
        await this.prisma.bet.updateMany({
          where: { id: { in: ids } },
          data: { failReason: reason },
        });
      }
    } catch (error) {
      this.logger.warn(`재조직 표식 기록 실패 — ${table} ${String(error)}`);
    }

    return { flagged: ids.length, alerted: true };
  }

  /**
   * 뒤집힌 이벤트가 반영된 도메인 줄의 id 를 찾는다.
   *
   * **넷 중 셋은 인수(`args`)를 파싱하지 않는다.** 핸들러가 남겨 둔 좌표나 `claimTxHash`
   * 로 바로 조인되므로 ABI 해석을 이쪽에 복제할 이유가 없다.
   *
   * 🔴 **`BET_ARGS` 만 예외다** (S15P21A503-640). 거절 핸들러가 좌표를 안 남겨 조인할 값이
   * 없다. 복제가 아니라 `indexer/handlers/args.ts` 의 파서를 **그대로 재사용**한다 —
   * 이유는 {@link ReorgService.findRejectedBetIds} 에 있다.
   */
  private async findAffectedIds(
    event: ReorgedEvent,
    target: 'BET_COORD' | 'BET_ARGS' | 'BET_CLAIM' | 'WITHDRAW',
  ): Promise<bigint[]> {
    const coord = {
      chainId: this.chainId,
      txHash: event.txHash,
      logIndex: event.logIndex,
    };

    if (target === 'BET_COORD') {
      const bet = await this.prisma.bet.findUnique({
        where: { chainId_txHash_logIndex: coord },
        select: { id: true },
      });
      return bet === null ? [] : [bet.id];
    }

    if (target === 'BET_ARGS') {
      return this.findRejectedBetIds(event);
    }

    if (target === 'WITHDRAW') {
      const row = await this.prisma.pointTransaction.findUnique({
        where: { chainId_txHash_logIndex: coord },
        select: { id: true },
      });
      return row === null ? [] : [row.id];
    }

    // 수령은 좌표가 없다. 접수 때와 로그 수신 때 모두 같은 값이 들어가는 `claimTxHash` 로
    // 찾는다 (`claim.ts` 가 로그의 txHash 로 덮어쓴다).
    const bets = await this.prisma.bet.findMany({
      where: { claimTxHash: event.txHash },
      select: { id: true },
    });
    return bets.map((bet) => bet.id);
  }

  /**
   * 뒤집힌 `BetRejected` 가 가리키는 베팅을 **인수로** 찾는다 (S15P21A503-640).
   *
   * ## 왜 좌표가 아니라 인수인가
   *
   * 거절 핸들러가 좌표를 안 남긴다(`FLAG_TARGET.BetRejected` 주석). 좌표를 쓰게 고치는 길도
   * 있었지만 그러면 **거절 행 재활용이 낡은 좌표를 물려받아** 엉뚱한 베팅에 표식이 붙는다 —
   * S15P21A503-512 가 *"거절 행에 좌표가 없어서"* 성립하지 않는다고 닫은 바로 그 문제다.
   *
   * ## 🔴 같은 파서를 쓰는 이유는 DRY 가 아니다
   *
   * `(walletAddress, nonce)` 조회는 **표기가 한 칸만 달라도 조용히 0건**이 된다.
   * `args.ts` 의 `address()` 가 `getAddress(value).toLowerCase()` 를 돌려주고
   * `handleBetRejected` 가 **이미 그 값으로** 행을 찾고 있다. 파서를 복제하면 언젠가 한쪽만
   * 고쳐져 조용히 어긋난다.
   *
   * ## 모호하면 찍지 않는다
   *
   * `(지갑, 논스)` 는 유니크가 아니다 — `handleBetRejected` 의 `findBet` 도 `take: 2` 로
   * 읽고 `'ambiguous'` 를 따로 다룬다. 같은 판단을 따른다. 어느 쪽인지 모르는 채 찍으면
   * 틀린 행을 건드리고, 그건 아무것도 안 하는 것보다 나쁘다.
   *
   * @returns 표식을 남길 베팅 id. 못 찾거나 모호하면 빈 배열 — 호출자가 경보를 낸다
   */
  private async findRejectedBetIds(event: ReorgedEvent): Promise<bigint[]> {
    const parsed = parseBetRejected(asArgsRecord(event.args));
    if (!parsed.ok) {
      this.logger.error(
        `🔴 재조직 — BetRejected 인수 파싱 실패로 대상을 찾지 못했다 ` +
          `txHash=${event.txHash} logIndex=${event.logIndex} ${parsed.reason} ` +
          `(수동 확인 필요)`,
      );
      return [];
    }

    const rows = await this.prisma.bet.findMany({
      where: { walletAddress: parsed.value.bettor, nonce: parsed.value.nonce },
      take: 2,
      select: { id: true },
    });

    if (rows.length > 1) {
      this.logger.error(
        `🔴 재조직 — 같은 (지갑, 논스) 베팅이 둘 이상이라 표식을 남기지 않았다 ` +
          `txHash=${event.txHash} bettor=${parsed.value.bettor} ` +
          `nonce=${parsed.value.nonce} (수동 확인 필요)`,
      );
      return [];
    }

    return rows.map((row) => row.id);
  }

  /**
   * 충전 원장 줄의 상태는 그대로 두고 사유만 남긴다.
   *
   * `updatedAt` 이 함께 밀려 **그 자체가 백오프**가 된다.
   */
  private async markChargeReason(id: bigint, reason: string): Promise<void> {
    await this.prisma.pointTransaction
      .update({ where: { id }, data: { failReason: truncateReason(reason) } })
      .catch((error: unknown) => {
        this.logger.warn(
          `재조직 사유 기록 실패 — pointTransactionId=${id.toString()} ${String(error)}`,
        );
      });
  }
}

/**
 * 되돌리면 잔액이 음수가 되는 재조직.
 *
 * 트랜잭션을 롤백시키려고 던진다 — 상태 전이만 남고 잔액이 그대로면 Soft 도 Hard 도 아닌
 * 금액이 생긴다. 호출자가 잡아 표식으로 바꾼다.
 */
class UnrecoverableReorg extends Error {
  constructor() {
    super('REORG_UNRECOVERABLE');
    this.name = 'UnrecoverableReorg';
  }
}

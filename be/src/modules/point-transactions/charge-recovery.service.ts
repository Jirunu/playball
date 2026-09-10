/**
 * @file charge-recovery.service.ts
 * @description 정상 경로가 집지 않는 충전 원장 줄을 판별해 다섯 분류(일시 실패·결과 불명·
 * 확정 실패·장기 지연·재조직)로 가르고, 원장·체인 대사로 누락을 탐지한다 (S15P21A503-359).
 */

import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { CHARGE_STATUSES, POINT_DIRECTIONS } from '@app/shared';
import {
  clawbackSoft,
  isQuiescent,
  markReconciled,
  revertToSoft,
} from '../../balance/ledger';
import {
  ADMIN_TX_PORT,
  type AdminTxPort,
  type MintReceipt,
} from '../../clients/chain/admin-tx.port';
import { CHAIN_PORT, type ChainPort } from '../../clients/chain/chain.port';
import {
  FINALITY_PORT,
  type FinalityPort,
} from '../../clients/chain/finality.port';
import type { Env } from '../../common/config/env.schema';
import { PrismaService } from '../../common/prisma/prisma.service';
import { CHARGE_FAIL_REASON, truncate } from './charge-fail-reason';

const CHARGE = POINT_DIRECTIONS[0];
const PAID = CHARGE_STATUSES[1];
const COMPLETED = CHARGE_STATUSES[2];
const FAILED = CHARGE_STATUSES[3];

/** 한 틱에 훑는 상한. 워커·확정 판정·인출 복구와 같은 값이다. */
const BATCH_SIZE = 20;

/** {@link ChargeRecoveryService.runOnce} 한 틱의 집계. */
export interface ChargeRecoveryResult {
  /** 영수증을 물어본 낙오 줄 수 */
  scanned: number;
  /** 결과 불명으로 보류한 줄 수 */
  unconfirmed: number;
  /** 확정 실패로 접고 Soft 를 회수한 줄 수 */
  failed: number;
  /** 재전송 상한을 넘겨 수동 확인 대상으로 표시한 줄 수 */
  delayed: number;
  /** 재조직이 감지된 블록 수 */
  reorgedBlocks: number;
  /** 재조직 처리로 좌표를 다시 짚거나 확정을 되돌린 줄 수 */
  reorgHandled: number;
  /** 대사한 사용자 수 */
  reconciled: number;
  /** 대사·판별에서 사람이 봐야 할 신호를 남긴 건수 */
  alerts: number;
}

/** 재조직 판정 대상 블록. `chain_events` 에서 중복 없이 뽑는다. */
interface ObservedBlock {
  blockNumber: bigint;
  blockHash: string;
}

/**
 * 충전 장애 복구 서비스 (S15P21A503-359).
 *
 * ## 이 서비스가 존재하는 이유 — 아무도 집지 않는 줄이 여섯 모양 있다
 *
 * 정상 경로를 셋이 나눠 맡는다.
 *
 * | 줄의 모양 | 집는 곳 |
 * |---|---|
 * | `PAID` · `mintRawTx` NULL · `txHash` NULL | 전송 워커 2차 (서명 → 전송) |
 * | `PAID` · `mintRawTx` 있음 · 임계 경과 | 전송 워커 1차 (같은 바이트 재전송) |
 * | `PAID` · 좌표 3칸 · 현재 체인 | 확정 판정 (`FINAL` → `COMPLETED`) |
 *
 * 나머지가 전부 낙오다.
 *
 * | 낙오 | 어떻게 생기나 | 이 서비스 없이는 |
 * |---|---|---|
 * | 민팅이 revert 됨 | **되돌려진 트랜잭션은 로그를 남기지 않는다** | 워커가 영원히 재전송. 사용자 돈이 묶인다 |
 * | 지갑·금액 불일치 | `transfer.ts` 가 연결을 거부한다 | 경고 로그뿐. 어느 루틴도 안 집는다 |
 * | 판정이 `REORGED` | 그 높이에 다른 블록이 들어왔다 | **판정 대기열 선두를 영구히 막는다** |
 * | `txHash` 있고 `mintRawTx` 없음 | S15P21A503-356 이 만든 줄 | 워커가 의도적으로 제외했다 |
 * | 재전송 무한 반복 | 체인이 오래 죽었다 | 상한이 없었다 |
 * | `COMPLETED` 후 재조직 | 확정 뒤에 뒤집혔다 | **감지 자체가 없다** |
 *
 * ## 후보가 전송 워커와 다투지 않는다
 *
 * S15P21A503-357 의 결정 #3 이 *"두 루틴이 같은 후보 집합을 다투면 이중 민팅이 우리 코드
 * 두 개 사이에서 난다"* 를 경고했다. 그래서 이 서비스는 **읽고 판정만 하고, 체인에 아무것도
 * 보내지 않는다** — `signMint` · `broadcast` 를 부르는 경로가 하나도 없다.
 *
 * 판별 후보(`txHash` 있음 · `logIndex` NULL)가 워커 1차와 겹치지만 사고가 되지 않는다.
 * 워커 1차가 하는 일은 같은 바이트 재전송이라 몇 번 불려도 트랜잭션이 하나이고, 이쪽이
 * 확정 실패로 접으면 `status = PAID` 조건 때문에 워커 후보에서 빠진다 — **경쟁의 결과가
 * 언제나 수렴한다.**
 */
@Injectable()
export class ChargeRecoveryService {
  private readonly logger = new Logger(ChargeRecoveryService.name);

  private readonly chainId: number;
  private readonly tokenAddress: string;
  private readonly staleMinutes: number;
  private readonly maxAttempts: number;

  constructor(
    private readonly prisma: PrismaService,
    @Inject(ADMIN_TX_PORT) private readonly adminTx: AdminTxPort,
    @Inject(CHAIN_PORT) private readonly chain: ChainPort,
    @Inject(FINALITY_PORT) private readonly finality: FinalityPort,
    config: ConfigService<Env, true>,
  ) {
    this.chainId = config.get('CHAIN_ID', { infer: true });
    this.tokenAddress = config.get('CHAIN_POINT_TOKEN_ADDRESS', {
      infer: true,
    });
    // 판별 임계에 새 변수를 만들지 않는다. 그 값의 뜻이 *"이만큼 지나도 확정되지 않으면
    // 정상이 아니다"* 이고 판별 임계도 정확히 같은 질문이다.
    this.staleMinutes = config.get('CHARGE_REMINT_AFTER_MINUTES', {
      infer: true,
    });
    this.maxAttempts = config.get('CHARGE_REMINT_MAX_ATTEMPTS', {
      infer: true,
    });
  }

  /**
   * 한 틱을 처리한다.
   *
   * 세 단계가 서로 독립이라 순서에 의미가 없다. 다만 판별이 가장 흔한 경로라 먼저 둔다.
   *
   * @param now 기준 시각 (테스트 주입점)
   * @returns 단계별 집계
   */
  async runOnce(now: Date = new Date()): Promise<ChargeRecoveryResult> {
    const result: ChargeRecoveryResult = {
      scanned: 0,
      unconfirmed: 0,
      failed: 0,
      delayed: 0,
      reorgedBlocks: 0,
      reorgHandled: 0,
      reconciled: 0,
      alerts: 0,
    };

    await this.reclassifyStranded(now, result);
    await this.resolveReorged(result);
    await this.reconcileBalances(now, result);

    return result;
  }

  // ───────────────────────────────────────────────────────────
  // ① 판별 — 체인에 직접 물어 다섯 분류로 가른다
  // ───────────────────────────────────────────────────────────

  /**
   * 전송은 됐는데 민팅 로그가 붙지 않은 줄을 영수증으로 판별한다.
   *
   * ## 후보가 `logIndex` NULL 인 이유
   *
   * 좌표가 다 찬 줄은 확정 판정(S15P21A503-358)의 것이다. 여기 오는 줄은 *"보냈다는 기록은
   * 있는데 그 민팅을 본 적이 없다"* 인데, 원장만 봐서는 셋을 구분할 수 없다.
   *
   * ```text
   * PAID · txHash 있음 · logIndex NULL
   *   ├─ 민팅이 거절당했다        → 접고 환불해야 한다
   *   ├─ 금액이 다르게 나갔다     → 접고 환불 + 긴급 경고
   *   └─ 인덱서가 아직 못 읽었다  → 아무것도 하면 안 된다   ← 여기서 접으면 사고
   * ```
   *
   * **그래서 체인에 물어본다.** 그것이 이 단계 전부다.
   */
  private async reclassifyStranded(
    now: Date,
    result: ChargeRecoveryResult,
  ): Promise<void> {
    const threshold = new Date(now.getTime() - this.staleMinutes * 60_000);

    const stranded = await this.prisma.pointTransaction.findMany({
      where: {
        direction: CHARGE,
        status: PAID,
        chainId: this.chainId,
        txHash: { not: null },
        logIndex: null,
        updatedAt: { lte: threshold },
      },
      orderBy: { createdAt: 'asc' },
      take: BATCH_SIZE,
      select: {
        id: true,
        userId: true,
        amount: true,
        txHash: true,
        mintAttempts: true,
        user: { select: { walletAddress: true } },
      },
    });

    for (const { txHash, ...rest } of stranded) {
      // `where` 가 걸러 냈지만 Prisma 의 타입은 여전히 nullable 이다.
      if (txHash === null) continue;
      const row = { ...rest, txHash };

      result.scanned += 1;

      // 건별로 감싼다. 한 건의 체인 오류가 나머지 후보를 막지 않게 한다.
      let receipt: MintReceipt | null;
      try {
        receipt = await this.adminTx.getMintReceipt(txHash);
      } catch (error) {
        this.logger.warn(
          `영수증 조회 실패 — pointTransactionId=${row.id.toString()} ${String(error)}`,
        );
        continue;
      }

      await this.judgeReceipt(row, receipt, result);
    }
  }

  /**
   * 영수증 하나를 읽고 처방을 고른다. **§4-3 처방 표의 코드 표현이다.**
   *
   * 🔴 **`null` 에서 아무 결론도 내리지 않는다.** `null` 은 *"아직 안 채굴됐다"* ·
   * *"안 나갔다"* · *"로드밸런싱된 노드가 못 봤다"* 를 구분하지 못한다
   * (S15P21A503-336 §2 3·4번). 셋 다 처방이 *"보류"* 로 같아서 구분할 필요가 없다.
   */
  private async judgeReceipt(
    row: {
      id: bigint;
      userId: bigint;
      amount: bigint;
      txHash: string;
      mintAttempts: number;
      user: { walletAddress: string };
    },
    receipt: MintReceipt | null,
    result: ChargeRecoveryResult,
  ): Promise<void> {
    const id = row.id.toString();

    // ── 결과 불명 · 장기 지연 ────────────────────────────────
    if (receipt === null) {
      if (row.mintAttempts >= this.maxAttempts) {
        // 🔴 Soft 를 회수하지 않는다. 지연은 실패의 증거가 아니고, 걷으면 늦게 채굴된
        // 민팅이 잔액 없이 확정된다. 자동 재시도만 멈추고 사람을 부른다 (정책 §5-3).
        await this.markReason(
          row.id,
          `${CHARGE_FAIL_REASON.MINT_DELAY_MANUAL_REVIEW} ` +
            `${row.mintAttempts}회 전송했으나 채굴을 확인하지 못했습니다. txHash=${row.txHash}`,
        );
        this.logger.error(
          `민팅 장기 지연 — 자동 재시도 중단 pointTransactionId=${id} ` +
            `attempts=${row.mintAttempts} txHash=${row.txHash}`,
        );
        result.delayed += 1;
        result.alerts += 1;
        return;
      }

      await this.markReason(
        row.id,
        `${CHARGE_FAIL_REASON.MINT_UNCONFIRMED} ` +
          `채굴을 확인하지 못했습니다 (${row.mintAttempts}회 전송). txHash=${row.txHash}`,
      );
      result.unconfirmed += 1;
      return;
    }

    // ── 확정 실패: 되돌려졌다 ────────────────────────────────
    if (receipt.status === 0) {
      await this.confirmFailure(
        row,
        `${CHARGE_FAIL_REASON.REFUND_REQUIRED} MINT_REVERTED ` +
          `체인이 민팅을 되돌렸습니다. txHash=${row.txHash}`,
      );
      this.logger.warn(`민팅 확정 실패 — 되돌려짐 pointTransactionId=${id}`);
      result.failed += 1;
      return;
    }

    // ── 있을 수 없는 상태: 성공했는데 민팅 로그가 없다 ────────
    if (receipt.mint === null) {
      this.logger.error(
        `민팅 트랜잭션에 발행 로그가 없다 — pointTransactionId=${id} txHash=${row.txHash}`,
      );
      result.alerts += 1;
      return;
    }

    // ── 확정 실패: 지갑·금액이 신청과 다르다 ──────────────────
    // 정책 §5-1 ④ 가 확정 실패의 판별로 명시한 것이고, 영수증에 `mint` 를 담은 이유다.
    const wallet = row.user.walletAddress.toLowerCase();
    if (receipt.mint.to !== wallet || receipt.mint.value !== row.amount) {
      await this.confirmFailure(
        row,
        `${CHARGE_FAIL_REASON.REFUND_REQUIRED} MINT_MISMATCH ` +
          `to=${receipt.mint.to} value=${receipt.mint.value.toString()} ` +
          `(신청 to=${wallet} value=${row.amount.toString()})`,
      );
      // 🔴 관리자 키 오사용이거나 컨트랙트 사고다. 체인에는 토큰이 실재하므로
      // `hardBalance = balanceOf` 도 함께 깨진다 — 코드가 고칠 수 있는 것이 아니다.
      this.logger.error(
        `민팅 지갑·금액 불일치 — pointTransactionId=${id} txHash=${row.txHash} ` +
          `to=${receipt.mint.to} value=${receipt.mint.value.toString()}`,
      );
      result.failed += 1;
      result.alerts += 1;
      return;
    }

    // ── 여기부터는 민팅이 정상이다. 왜 연결이 안 됐나 ──────────
    const owner = await this.prisma.pointTransaction.findFirst({
      where: {
        chainId: this.chainId,
        txHash: row.txHash,
        logIndex: { not: null },
      },
      select: { id: true },
    });

    if (owner !== null) {
      // 이 민팅의 크레딧을 다른 줄이 가져갔다 (레거시 FIFO 폴백 경로).
      // ⚠️ **자동 교정하지 않는다.** 크레딧을 줄 사이에서 옮기는 일이고, 두 줄의 민팅이
      // 둘 다 성공했다면 뒤 로그가 이 줄에 붙어 **저절로 수렴한다** — 성급히 접으면
      // 없던 손실을 만든다. 교정 절차는 결과 문서에 있다.
      await this.markReason(
        row.id,
        `${CHARGE_FAIL_REASON.RECONCILE_MISATTRIBUTED} ` +
          `이 민팅의 좌표를 pointTransactionId=${owner.id.toString()} 가 갖고 있습니다. txHash=${row.txHash}`,
      );
      this.logger.error(
        `민팅 크레딧 오귀속 — pointTransactionId=${id} → ${owner.id.toString()} txHash=${row.txHash}`,
      );
      result.alerts += 1;
      return;
    }

    // 아무도 좌표를 갖고 있지 않다 = 인덱서가 그 블록을 아직 못 읽었다.
    // 상태를 바꾸지 않는다 — 따라잡으면 저절로 연결되고 확정된다.
    await this.markReason(
      row.id,
      `${CHARGE_FAIL_REASON.RECONCILE_INDEXER_LAG} ` +
        `체인은 민팅에 성공했으나 원장에 연결되지 않았습니다. ` +
        `blockNumber=${receipt.blockNumber.toString()} txHash=${row.txHash}`,
    );
    this.logger.warn(
      `민팅 성공했으나 미연결 — 인덱서 지연 의심 pointTransactionId=${id} ` +
        `blockNumber=${receipt.blockNumber.toString()}`,
    );
    result.alerts += 1;
  }

  /**
   * 확정 실패를 원장에 확정하고 Soft 를 회수한다.
   *
   * **상태 전이와 회수가 한 트랜잭션**이어야 한다 — 갈라지면 `FAILED` 인데 Soft 가 남아
   * 불변식 I3 이 깨지고, 사용자는 결제도 실패했는데 베팅 가능액이 부풀어 있다.
   *
   * `clawbackSoft` 하나가 회수와 LIFO 예약 해제를 함께 한다(정책 §3-3). **`bets` 를 직접
   * 갱신하지 않는 것이 티켓의 제약이고, 그 함수가 `releaseReservation` 을 경유한다.**
   */
  private async confirmFailure(
    row: { id: bigint; userId: bigint },
    reason: string,
  ): Promise<void> {
    await this.prisma
      .$transaction(async (tx) => {
        // 조건부 전이가 중복 반영을 막는다. 틱이 겹쳐 같은 줄을 두 번 집어도 먼저 도착한
        // 쪽만 `PAID` 를 소비하고 나머지는 0건을 받아 회수를 건너뛴다.
        const { count } = await tx.pointTransaction.updateMany({
          where: { id: row.id, status: PAID },
          data: { status: FAILED, failReason: truncate(reason) },
        });
        if (count === 0) return;

        await clawbackSoft(tx, row.userId, row.id);
      })
      .catch((error: unknown) => {
        // 못 바꿔도 `PAID` 로 잔류할 뿐이다. 다음 틱이 같은 판정을 다시 내린다.
        this.logger.warn(
          `충전 확정 실패 처리 실패 — pointTransactionId=${row.id.toString()} ${String(error)}`,
        );
      });
  }

  /**
   * 상태는 그대로 두고 사유만 남긴다.
   *
   * `updatedAt` 이 함께 밀려 **그 자체가 백오프**가 된다 — 임계를 다시 넘길 때까지 이
   * 줄은 후보에서 빠진다 (S15P21A503-303 의 판단 그대로).
   */
  private async markReason(id: bigint, reason: string): Promise<void> {
    await this.prisma.pointTransaction
      .update({ where: { id }, data: { failReason: truncate(reason) } })
      .catch((error: unknown) => {
        this.logger.warn(
          `충전 사유 기록 실패 — pointTransactionId=${id.toString()} ${String(error)}`,
        );
      });
  }

  // ───────────────────────────────────────────────────────────
  // ② 재조직 — 블록 단위로 판정한다
  // ───────────────────────────────────────────────────────────

  /**
   * 최근 관측 블록의 재조직 여부를 확인하고 영향받은 충전 줄을 처리한다.
   *
   * ## 🔴 줄 단위가 아니라 블록 단위다
   *
   * **재조직은 블록 사건이지 원장 줄 사건이 아니다.** 한 번의 재조직은 그 블록에 든 모든
   * 것을 한꺼번에 뒤집는다. 줄마다 물어보면 같은 질문을 N번 하게 된다.
   *
   * ```text
   * 줄 단위:   확정 줄 N개 × 매 틱 × RPC 1회   → 확정이 쌓일수록 선형 증가
   * 블록 단위: 우리 이벤트가 있는 블록마다 1회 → 한 블록에 10건이면 RPC 10회가 1회
   * ```
   *
   * ## 감시 경계
   *
   * **하한을 우리가 계산하지 않고 `FinalityPort` 에 묻는다**
   * ([S15P21A503-430](https://ssafy.atlassian.net/browse/S15P21A503-430)). 노드가
   * `finalized` 태그를 주면 그 번호가 하한이다 — 결정적 최종성이라 **그 아래는 뒤집힐 수
   * 없고, 체인이 알려준 정확한 값이다.** 태그를 못 주는 노드에서만 `REORG_WATCH_BLOCKS` 로
   * 폴백한다(그쪽은 여전히 임의의 값이다).
   *
   * ## 감지부와 처방을 나눠 둔 이유
   *
   * 재조직은 도메인 횡단 사건이라 같은 블록에서 베팅·인출·수령도 함께 뒤집힌다. 이 티켓은
   * 충전 처방만 붙이고, 감지부는
   * [S15P21A503-431](https://ssafy.atlassian.net/browse/S15P21A503-431) 이 그대로 들어
   * 올릴 수 있게 분리해 둔다.
   */
  private async resolveReorged(result: ChargeRecoveryResult): Promise<void> {
    const blocks = await this.findReorgedBlocks();
    result.reorgedBlocks = blocks.length;

    for (const block of blocks) {
      this.logger.error(
        `재조직 감지 — blockNumber=${block.blockNumber.toString()} ` +
          `recordedHash=${block.blockHash}`,
      );
      result.alerts += 1;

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
        if (handled) result.reorgHandled += 1;
      }
    }
  }

  /**
   * 감시 창 안의 관측 블록 중 해시가 바뀐 것을 찾는다. **처방을 모르는 순수 감지다.**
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
   * 새 관측 줄이 없으면 **좌표를 비운다.** 그러면 다음 판별 단계(①)가 영수증으로 판정하고,
   * 인덱서가 나중에 그 민팅을 보면 정상적으로 연결된다.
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
          failReason: truncate(
            `${CHARGE_FAIL_REASON.REORG_RESTORED} 재채굴된 블록으로 좌표를 다시 짚었습니다. ` +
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
        failReason: truncate(
          `${CHARGE_FAIL_REASON.REORG_RESTORED} 확정 블록이 사라져 좌표를 비웠습니다. ` +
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
    result: ChargeRecoveryResult,
  ): Promise<boolean> {
    const id = row.id.toString();

    const outcome = await this.prisma
      .$transaction(async (tx) => {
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
            failReason: truncate(
              `${CHARGE_FAIL_REASON.REORG_RESTORED} 확정이 재조직으로 뒤집혀 되돌렸습니다. ` +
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
      await this.markReason(
        row.id,
        `${CHARGE_FAIL_REASON.REORG_UNRECOVERABLE} ` +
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
  // ③ 대사 — 원장과 체인을 맞춰 본다
  // ───────────────────────────────────────────────────────────

  /**
   * 정지 상태인 사용자의 `hardBalance` 를 온체인 `balanceOf` 와 대조한다.
   *
   * ## 왜 정지 상태에서만 하나
   *
   * `hardBalance = balanceOf`(불변식 I7)는 **진행 중인 흐름이 없을 때만** 성립한다.
   * 그러지 않고 비교하면 정상 운영 중에도 매번 어긋나고, 돈을 다루는 시스템에서
   * **오경보는 무경보만큼 나쁘다.** 판정 조건은 `isQuiescent` 에 있다.
   *
   * **정지 상태에서는 오경보가 원리적으로 0이다.** 차이가 나면 진짜 불일치다.
   *
   * ## 같은 사람을 반복해서 묻지 않는다
   *
   * 후보를 `reconciledAt < updatedAt`(*"마지막 대사 이후 잔액이 바뀐 사람"*)으로 좁힌다.
   * 잔액이 안 변하면 다시 묻지 않으므로 **정상 운영 중 RPC 부하가 0 에 수렴한다.**
   *
   * ## 🔴 불일치를 자동으로 고치지 않는다
   *
   * 어긋났다는 것은 **원인을 모른다**는 뜻이다. 원인 없이 잔액을 체인에 맞추면, 예를 들어
   * 인덱서가 놓친 이벤트가 나중에 도착해 **두 번 반영된다.** 표식과 경고만 남긴다.
   */
  private async reconcileBalances(
    now: Date,
    result: ChargeRecoveryResult,
  ): Promise<void> {
    const candidates = await this.prisma.$queryRaw<{ id: bigint }[]>`
      SELECT "id" FROM "users"
       WHERE "softReserved" = 0 AND "hardReserved" = 0
         AND ("reconciledAt" IS NULL OR "reconciledAt" < "updatedAt")
       ORDER BY "updatedAt" ASC
       LIMIT ${BATCH_SIZE}
    `;

    for (const candidate of candidates) {
      // 예약 두 칸은 위 질의가 걸렀지만 미확정 충전·수령 대기는 아직이다.
      if (!(await isQuiescent(this.prisma, candidate.id))) continue;

      const user = await this.prisma.user.findUnique({
        where: { id: candidate.id },
        select: { walletAddress: true, hardBalance: true },
      });
      if (user === null) continue;

      let onChain: bigint;
      try {
        onChain = await this.chain.balanceOf(
          this.tokenAddress,
          user.walletAddress,
        );
      } catch (error) {
        // 건별로 감싼다. 조회 실패를 0 으로 읽으면 그것이 곧 거짓 경보다.
        this.logger.warn(
          `온체인 잔액 조회 실패 — userId=${candidate.id.toString()} ${String(error)}`,
        );
        continue;
      }

      result.reconciled += 1;
      await markReconciled(this.prisma, candidate.id, now);

      if (onChain === user.hardBalance) continue;

      result.alerts += 1;
      this.logger.error(
        `🔴 원장·체인 대사 불일치 — userId=${candidate.id.toString()} ` +
          `wallet=${user.walletAddress} hardBalance=${user.hardBalance.toString()} ` +
          `balanceOf=${onChain.toString()} diff=${(onChain - user.hardBalance).toString()} ` +
          `(정지 상태에서 잰 값이라 진행 중인 흐름으로 설명되지 않는다)`,
      );

      await this.flagBalanceMismatch(
        candidate.id,
        user.hardBalance,
        onChain,
        now,
      );
    }
  }

  /**
   * 대사 불일치를 원장에 남긴다.
   *
   * 사용자 단위 사건인데 **표식을 붙일 자리가 원장 줄뿐이다** — 상태값을 늘리지 않기로 한
   * 정책(§7-2)의 결과다. 가장 최근 충전 줄에 붙여 운영 질의(`MANUAL_ACTION_REQUIRED`)가
   * 그 사용자를 찾을 수 있게 한다. 충전 이력이 없으면 로그만 남는다.
   */
  private async flagBalanceMismatch(
    userId: bigint,
    hardBalance: bigint,
    onChain: bigint,
    now: Date,
  ): Promise<void> {
    const latest = await this.prisma.pointTransaction.findFirst({
      where: { userId, direction: CHARGE },
      orderBy: { createdAt: 'desc' },
      select: { id: true },
    });
    if (latest === null) return;

    await this.markReason(
      latest.id,
      `${CHARGE_FAIL_REASON.RECONCILE_BALANCE_MISMATCH} ` +
        `hardBalance=${hardBalance.toString()} balanceOf=${onChain.toString()} ` +
        `at=${now.toISOString()}`,
    );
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

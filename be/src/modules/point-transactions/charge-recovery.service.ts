/**
 * @file charge-recovery.service.ts
 * @description 정상 경로가 집지 않는 충전 원장 줄을 판별해 네 분류(일시 실패·결과 불명·
 * 확정 실패·장기 지연)로 가르고, 원장·체인 대사로 누락을 탐지한다 (S15P21A503-359).
 *
 * 🔴 **재조직(정책 §5-1 ⑤)은 여기 없다.** 블록 사건이라 충전만의 것이 아니어서
 * `src/reorg/` 로 옮겼다 (S15P21A503-431). 충전 처방의 동작은 그대로다.
 */

import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { CHARGE_STATUSES, POINT_DIRECTIONS } from '@app/shared';
import {
  clawbackSoft,
  isQuiescent,
  markReconciled,
} from '../../balance/ledger';
import { appendNotification } from '../../notifications/notification-log';
import {
  ADMIN_TX_PORT,
  type AdminTxPort,
  type MintReceipt,
} from '../../clients/chain/admin-tx.port';
import { CHAIN_PORT, type ChainPort } from '../../clients/chain/chain.port';
import type { Env } from '../../common/config/env.schema';
import { PrismaService } from '../../common/prisma/prisma.service';
import { CHARGE_FAIL_REASON, truncate } from './charge-fail-reason';

const CHARGE = POINT_DIRECTIONS[0];
const PAID = CHARGE_STATUSES[1];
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
  /** 대사한 사용자 수 */
  reconciled: number;
  /** 대사·판별에서 사람이 봐야 할 신호를 남긴 건수 */
  alerts: number;
}

/**
 * 충전 장애 복구 서비스 (S15P21A503-359).
 *
 * ## 이 서비스가 존재하는 이유 — 아무도 집지 않는 줄이 네 모양 있다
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
 * | `txHash` 있고 `mintRawTx` 없음 | S15P21A503-356 이 만든 줄 | 워커가 의도적으로 제외했다 |
 * | 재전송 무한 반복 | 체인이 오래 죽었다 | 상한이 없었다 |
 *
 * 재조직으로 생기는 두 모양(`REORGED` 판정이 대기열 선두를 막는 것 · `COMPLETED` 후
 * 뒤집힘)은 `src/reorg/` 의 `ReorgService` 가 집는다 (S15P21A503-431).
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
   * 두 단계가 서로 독립이라 순서에 의미가 없다. 다만 판별이 가장 흔한 경로라 먼저 둔다.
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
      reconciled: 0,
      alerts: 0,
    };

    await this.reclassifyStranded(now, result);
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

        // 🔴 **`count === 0` 가드 안쪽이어야 한다** (S15P21A503-872). 위 `updateMany` 는
        // 조건부라 이미 접힌 줄에는 0건이 돌아온다. 이 블록 밖으로 나가면 틱이 겹칠 때마다
        // 줄이 늘어난다 — `appendNotification` 은 중복을 막지 않고 부르는 만큼 늘리며 DB 에도
        // 막을 제약이 없다(`notification-log.ts` 의 경고).
        //
        // `markReason` 경로(상태를 바꾸지 않고 사유만 남기는 것)에는 붙이지 않는다. 그쪽은
        // 아직 `PAID` 라 확정 실패가 아니고, 뒤늦게 채굴되면 그대로 `COMPLETED` 로 간다.
        //
        // 민팅 워커의 전송 실패(`charge-mint.worker.ts`)도 같은 종류를 남긴다. 사용자에게는
        // 둘 다 *"충전이 안 됐다"* 로 같아 `CHARGE_FAILED` 하나로 묶었고, 구분이 필요하면
        // 화면이 `targetId` 로 `point_transactions` 를 조인해 `failReason` 을 본다.
        await appendNotification(tx, {
          userId: row.userId,
          type: 'CHARGE_FAILED',
          targetId: row.id,
        });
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

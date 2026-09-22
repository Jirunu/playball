/**
 * @file charge-mint.worker.ts
 * @description 영속화된 충전 작업을 읽어 민팅을 서명·전송하는 처리기. 서명 식별 정보를
 * 브로드캐스트 전에 저장하고, 재전송은 같은 서명본을 다시 브로드캐스트한다 (S15P21A503-357).
 */

import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { CHARGE_STATUSES, POINT_DIRECTIONS } from '@app/shared';
import { clawbackSoft } from '../../balance/ledger';
import { appendNotification } from '../../notifications/notification-log';
import {
  ADMIN_TX_PORT,
  AdminTxError,
  type AdminTxFailure,
  type AdminTxPort,
  type SignedTx,
} from '../../clients/chain/admin-tx.port';
import type { Env } from '../../common/config/env.schema';
import { PrismaService } from '../../common/prisma/prisma.service';
import { CHARGE_FAIL_REASON, truncate } from './charge-fail-reason';

const CHARGE = POINT_DIRECTIONS[0];
const PAID = CHARGE_STATUSES[1];
const FAILED = CHARGE_STATUSES[3];

/** 한 틱에 훑는 상한. 릴레이어의 장기 SUBMITTED 복구와 같은 값이다. */
const BATCH_SIZE = 20;

/**
 * 원장 줄을 `FAILED` 로 확정해도 되는 전송 실패 사유들.
 *
 * ## 기준은 "갔는가" 가 아니라 **"재전송할 가치가 있는가"** 다
 *
 * 전송이 `populate`(논스·수수료·가스 추정) → `sign`(로컬) → `broadcast` 로 갈라졌으므로
 * (S15P21A503-357) 네 사유가 각각 다른 자리에서 터진다
 * ([`rpc-admin-tx.adapter.ts`](../../clients/chain/adapters/rpc-admin-tx.adapter.ts) 의
 * `mapEthersError`).
 *
 * | 사유 | 터지는 자리 | 체인에 갔나 | 다시 보내면 |
 * |---|---|---|---|
 * | `REVERTED` | `estimateGas` — 서명 전 | 안 갔다 | 또 revert 한다 → **확정** |
 * | `INSUFFICIENT_GAS_FUNDS` | 대개 `estimateGas` — 서명 전 | 안 갔다 | 가스가 없는 동안 또 실패 → **확정** |
 * | `NONCE_CONFLICT` | broadcast — 노드가 거절 | **안 갔다** | 같은 서명본을 다시 보낸다 → 유지 |
 * | `CHAIN_UNREACHABLE` | populate 또는 broadcast | **모른다** | 성공할 수 있다 → 유지 |
 *
 * ## 이 티켓이 위 표의 마지막 두 행을 안전하게 만들었다
 *
 * 이전에는 재전송이 **신규 논스로 새 트랜잭션을 만드는 것**이라, `CHAIN_UNREACHABLE` 로
 * 결과를 모르는 줄을 다시 보내면 첫 전송이 실제로 채굴됐을 때 **이중 민팅**이었다.
 * 지금은 재전송이 `mintRawTx` 를 그대로 다시 브로드캐스트하는 것이므로 **같은 트랜잭션이고
 * 두 번 채굴될 수 없다** (정책 §5-1 ③).
 *
 * 앞의 둘만 이 집합에 든다. 뒤의 둘은 `PAID` 로 남겨 {@link ChargeMintWorker.runOnce} 의
 * 1차 통과가 다시 보내게 한다 — `FAILED` 로 확정해 버리면 그 통과가 집지 않아 **결제는
 * 됐는데 포인트가 없는 상태로 굳는다.**
 */
const FAIL_LEDGER_ON: ReadonlySet<AdminTxFailure> = new Set([
  'REVERTED',
  'INSUFFICIENT_GAS_FUNDS',
]);

/** {@link ChargeMintWorker.runOnce} 한 틱의 결과. */
export interface ChargeMintResult {
  /** 이미 서명돼 있던 줄을 **같은 서명본으로** 다시 보낸 건수 */
  rebroadcast: number;
  /** 새로 서명해 보낸 건수 */
  sent: number;
  /** 확실한 실패로 `FAILED` 확정한 건수 */
  failed: number;
  /**
   * 결과 불명 때문에 이 틱의 **신규 서명을 멈췄는가**.
   *
   * 막힌 논스 뒤에 새 서명을 쌓지 않기 위한 신호다 — {@link ChargeMintWorker.runOnce} 의
   * 2차 통과 설명을 본다.
   */
  blocked: boolean;
}

/** 전송 실패를 원장에 어떻게 남겼는지. */
type FailureOutcome = 'CONFIRMED' | 'UNKNOWN';

/**
 * 충전 민팅 전송 처리기 (S15P21A503-357).
 *
 * ## 이 처리기가 존재하는 이유 — 세 개의 이중 민팅 창을 닫는다
 *
 * S15P21A503-356 은 민팅 전송을 요청 경로 밖으로 뺐지만, 전송은 여전히 요청을 처리한
 * 프로세스의 **떠 있는 프로미스**였고 식별 정보는 **브로드캐스트가 끝난 뒤에야** 저장됐다.
 * 그래서 `txHash` 가 비는 경로가 셋이었고, 복구 루틴은 그것을 전부 *"안 갔다"* 로 읽어
 * **신규 논스로 재민팅**했다.
 *
 * | 창 | 무슨 일이 | 이전 결말 |
 * |---|---|---|
 * | 브로드캐스트와 UPDATE 사이에 프로세스가 죽는다 | 갔다 | 🔴 신규 논스 재민팅 = 이중 민팅 |
 * | 그 UPDATE 가 실패한다 (실패를 삼켰다) | 갔다 | 🔴 같음 |
 * | `CHAIN_UNREACHABLE` | 모른다 | 🔴 같음 |
 *
 * ## 순서가 설계다
 *
 * ```text
 * ① signMint  — 서명만. 해시·논스가 여기서 확정된다 (체인에는 아무것도 안 갔다)
 * ② UPDATE    — chainId · txHash · mintNonce · mintRawTx 를 한 번에  🔴 브로드캐스트 **전**
 * ③ broadcast — 실패해도 식별자는 이미 DB 에 있다
 * ```
 *
 * **②가 ③보다 먼저인 것이 완료 기준 그 자체다.** DB 가 실패할 수 있는 시점에는 체인에
 * 아무것도 없고, 체인에 뭔가 있는 시점에는 식별자가 이미 DB 에 있다. 그래서 *"보냈는지
 * 모르는"* 줄이 사라진다 — `mintRawTx` 가 있으면 보냈을 수 있고, 없으면 확실히 안 갔다.
 *
 * ## 상태 컬럼을 새로 만들지 않았다
 *
 * `mintRawTx` 의 NULL 여부가 곧 작업 상태다.
 *
 * | `mintRawTx` | 뜻 | 처리 |
 * |---|---|---|
 * | NULL | 아직 서명 안 했다 | 2차 통과 — 서명 → 영속화 → 브로드캐스트 |
 * | 값 있음 | 서명했다. 갔는지는 모른다 | 1차 통과 — **같은 바이트** 재브로드캐스트 |
 *
 * 그 표식이 DB 에 커밋된 값이라 **프로세스 재시작을 견딘다.** 인메모리 집합
 * (S15P21A503-356 의 `mintSends`)이 하던 일을 컬럼 하나가 대신한다.
 */
@Injectable()
export class ChargeMintWorker {
  private readonly logger = new Logger(ChargeMintWorker.name);

  /** 재브로드캐스트 상한. 넘긴 줄은 복구 서비스가 수동 확인 대상으로 표시한다 */
  private readonly maxAttempts: number;

  constructor(
    private readonly prisma: PrismaService,
    @Inject(ADMIN_TX_PORT) private readonly adminTx: AdminTxPort,
    private readonly config: ConfigService<Env, true>,
  ) {
    this.maxAttempts = config.get('CHARGE_REMINT_MAX_ATTEMPTS', {
      infer: true,
    });
  }

  /**
   * 한 틱을 처리한다. **1차(재브로드캐스트)가 2차(신규 서명)보다 먼저다.**
   *
   * ## 왜 그 순서인가 — 관리자 논스는 순차 자원이다
   *
   * 관리자 지갑은 `createEvent` · `settle` · `cancel` 도 보낸다. 논스는 순번이라
   * **N 이 채굴되지 않으면 N+1 도 채굴되지 않는다.** 서명만 되고 브로드캐스트되지 않은
   * 논스 N 이 남아 있는 상태에서 새 충전을 서명하면 그것도 N 을 받아(체인의 pending 논스가
   * 아직 N 이다) **채굴될 수 없는 서명본이 쌓인다.**
   *
   * 그래서 1차가 먼저 N 을 뚫는다. 뚫리면 pending 논스가 N+1 로 올라가 2차가 안전해진다.
   *
   * ## 결과 불명이면 그 틱의 신규 서명을 멈춘다
   *
   * 1차든 2차든 결과가 불명한 전송이 하나라도 나오면 `blocked` 로 그 틱을 끝낸다.
   * 막힌 논스 뒤에 새 서명을 쌓지 않는 것이 목적이다.
   *
   * ⚠️ **감수하는 것**: 막힌 줄 하나가 그 틱의 신규 민팅 전부를 멈춘다. 그러나 체인에서는
   * 이미 그렇다 — 순차 논스가 그것을 강제한다. DB 가 그 사실을 반영하는 쪽이 채굴 불가능한
   * 서명을 쌓는 쪽보다 낫다.
   *
   * @param now 기준 시각 (테스트 주입점)
   * @returns 재브로드캐스트 · 신규 전송 · 확정 실패 건수와 차단 여부
   */
  async runOnce(now: Date = new Date()): Promise<ChargeMintResult> {
    const result: ChargeMintResult = {
      rebroadcast: 0,
      sent: 0,
      failed: 0,
      blocked: false,
    };

    await this.rebroadcastSigned(now, result);
    if (!result.blocked) await this.signAndSend(result);

    return result;
  }

  /**
   * 1차 통과 — 이미 서명된 줄을 **같은 서명본으로** 다시 브로드캐스트한다.
   *
   * ## 후보를 시간으로 거르는 이유
   *
   * `mintRawTx` 가 있는 줄은 *"보냈을 수도 있고 안 보냈을 수도 있다"* 다. 매 틱 다시 보내면
   * 정상 채굴 대기 중인 트랜잭션을 계속 재전송해 노드를 두드린다(결과는 같지만 무의미하다).
   * `CHARGE_REMINT_AFTER_MINUTES` 만큼 지나도 `PAID` 라면 채굴이 안 된 것으로 보고 다시 보낸다.
   *
   * **`createdAt` 이 아니라 `updatedAt` 이다.** `createdAt` 은 고정값이라 한 번 임계를 넘으면
   * 매 틱 영원히 후보가 된다. 실패마다 `failReason` 을 갱신하면 `@updatedAt` 이 밀려 **그
   * 자체가 백오프**가 된다 (S15P21A503-303 의 판단 그대로).
   */
  private async rebroadcastSigned(
    now: Date,
    result: ChargeMintResult,
  ): Promise<void> {
    const minutes = this.config.get('CHARGE_REMINT_AFTER_MINUTES', {
      infer: true,
    });
    const threshold = new Date(now.getTime() - minutes * 60_000);

    const stale = await this.prisma.pointTransaction.findMany({
      where: {
        direction: CHARGE,
        status: PAID,
        mintRawTx: { not: null },
        updatedAt: { lte: threshold },
        // 🔴 **상한을 넘긴 줄은 더 보내지 않는다** (S15P21A503-359). 이 조건이 없으면
        // 상한이 아무 일도 하지 않는다 — 복구 서비스가 `MINT_DELAY_MANUAL_REVIEW:` 를
        // 붙여도 다음 틱이 또 보내고 사람이 볼 목록이 계속 흔들린다.
        mintAttempts: { lt: this.maxAttempts },
      },
      orderBy: { mintNonce: 'asc' },
      take: BATCH_SIZE,
      select: { id: true, mintRawTx: true, mintNonce: true },
    });

    for (const row of stale) {
      // `mintRawTx: { not: null }` 로 걸렀지만 Prisma 의 타입은 여전히 nullable 이다.
      if (row.mintRawTx === null) continue;

      // 🔴 **보내기 전에 센다.** 보낸 뒤에 세면 그 사이 프로세스가 죽었을 때 횟수가 안
      // 늘어 상한이 영원히 안 찬다 — 같은 줄을 무한히 다시 보내게 된다.
      await this.countAttempt(row.id);

      try {
        await this.adminTx.broadcast(row.mintRawTx);
        result.rebroadcast += 1;
        this.logger.warn(
          `충전 민팅 재브로드캐스트 — pointTransactionId=${row.id.toString()} ` +
            `mintNonce=${row.mintNonce ?? '?'}`,
        );
      } catch (cause) {
        const outcome = await this.recordSendFailure(row.id, cause);
        if (outcome === 'CONFIRMED') result.failed += 1;
        else {
          // 논스가 막혀 있다. 뒤에 새 서명을 쌓지 않는다.
          result.blocked = true;
          return;
        }
      }
    }
  }

  /**
   * 2차 통과 — 아직 서명하지 않은 줄을 서명·영속화·브로드캐스트한다.
   *
   * ## 먼저 결제한 사람이 먼저 나간다 — 다만 그것을 보장하지는 않는다
   *
   * `createdAt` 오름차순으로 훑는다. **그러나 이 순서가 온체인 반영 순서를 보장하지 않는다**
   * (티켓 완료 기준 3). 논스는 순차지만 채굴은 블록 단위이고, 베팅은 애초에 이 워커가 아니라
   * 릴레이어의 배치 편성을 거친다. 순서를 보장하는 장치를 만들지 않는 것이 그 기준의 이행이다.
   *
   * ## 🔴 `txHash` 도 NULL 이어야 한다 — 이관 경계 방어
   *
   * 이 티켓 이후로는 `chainId`·`txHash`·`mintNonce`·`mintRawTx` 가 **한 UPDATE 로 함께**
   * 들어가므로 *"해시는 있는데 서명본이 없는"* 줄은 만들어지지 않는다. 그런데
   * **S15P21A503-356 이 만든 줄에는 그런 것이 있을 수 있다** — 그쪽은 브로드캐스트 후에
   * `chainId`·`txHash` 만 적었고 `mintRawTx` 칸은 아직 없었다.
   *
   * `mintRawTx` NULL 만 보면 그 줄이 *"아직 안 보냈다"* 로 읽혀 **신규 논스로 다시 민팅된다.**
   * 그런데 해시가 있다는 것은 356 이 실제로 브로드캐스트했다는 뜻이라 그것이 곧 이중 민팅이다.
   *
   * 두 칸을 함께 보면 그 줄은 어느 통과에도 잡히지 않고 확정 판정(S15P21A503-358)이나
   * S15P21A503-359 의 판별에 맡겨진다 — **재민팅보다 보류가 맞다.**
   */
  private async signAndSend(result: ChargeMintResult): Promise<void> {
    const pending = await this.prisma.pointTransaction.findMany({
      where: {
        direction: CHARGE,
        status: PAID,
        mintRawTx: null,
        txHash: null,
      },
      orderBy: { createdAt: 'asc' },
      take: BATCH_SIZE,
      select: {
        id: true,
        amount: true,
        // 원장에 지갑 컬럼이 없다. 가입 때 바인딩되고 변경 API 가 없어 그 시점 주소가 곧 현재 주소다.
        user: { select: { walletAddress: true } },
      },
    });

    for (const row of pending) {
      let signed: SignedTx;
      try {
        signed = await this.adminTx.signMint(
          row.user.walletAddress,
          row.amount,
        );
      } catch (cause) {
        const outcome = await this.recordSendFailure(row.id, cause);
        if (outcome === 'CONFIRMED') {
          result.failed += 1;
          // 서명 전에 터졌으니 논스는 아무도 쓰지 않았다. 다음 줄로 넘어가도 안전하다.
          continue;
        }
        result.blocked = true;
        return;
      }

      // 🔴 **브로드캐스트 전에 저장한다.** 이 UPDATE 가 실패하면 브로드캐스트하지 않고
      // 그 틱을 끝낸다 — 체인에 아무것도 안 갔으므로 유실이 아니고, 다음 틱이 다시 서명한다.
      if (!(await this.persistIdentity(row.id, signed))) {
        result.blocked = true;
        return;
      }

      try {
        await this.adminTx.broadcast(signed.rawTx);
        result.sent += 1;
      } catch (cause) {
        const outcome = await this.recordSendFailure(row.id, cause);
        if (outcome === 'CONFIRMED') result.failed += 1;
        else {
          result.blocked = true;
          return;
        }
      }
    }
  }

  /**
   * 재브로드캐스트 시도를 하나 센다 (S15P21A503-359).
   *
   * 실패를 삼킨다. 세지 못하는 것은 *"상한에 늦게 도달한다"* 로 끝나고, 그 때문에
   * 전송을 멈추면 정상 재전송까지 막힌다 — 둘 중 덜 나쁜 쪽을 고른다.
   *
   * ⚠️ `updatedAt` 이 함께 밀리므로 **이것 자체가 백오프이기도 하다.** 브로드캐스트가
   * 성공해 확정을 기다리는 동안 매 틱 다시 집히지 않는다.
   */
  private async countAttempt(id: bigint): Promise<void> {
    await this.prisma.pointTransaction
      .update({ where: { id }, data: { mintAttempts: { increment: 1 } } })
      .catch((error: unknown) => {
        this.logger.warn(
          `민팅 시도 횟수 기록 실패 — pointTransactionId=${id.toString()} ${String(error)}`,
        );
      });
  }

  /**
   * 서명으로 확정된 식별 정보 네 칸을 **한 UPDATE 로** 원장 줄에 남긴다.
   *
   * ## 네 칸이 한 문장이어야 하는 이유
   *
   * 갈라지면 *"해시는 있는데 서명본이 없는"* 줄이 생긴다. 그 줄은 재브로드캐스트할 바이트가
   * 없어 영원히 전송되지 않고, 확정 판정(S15P21A503-358)은 `txHash` 로 짝을 찾으므로
   * 오지 않을 로그를 기다린다.
   *
   * ## 실패를 삼키지 않고 **호출자에게 알린다**
   *
   * S15P21A503-356 의 `recordSentTx` 는 실패를 삼켰다 — 그 시점에 민팅이 이미 나가 있어
   * 삼키는 것 말고 할 수 있는 일이 없었다. 순서가 바뀌어 **아직 안 나갔으므로** 이제는
   * 삼켜서는 안 된다. 삼키고 브로드캐스트하면 식별자 없는 전송이 되어 이 티켓이 닫으려는
   * 창이 그대로 열린다.
   *
   * @returns 저장에 성공했으면 true. false 면 **브로드캐스트하면 안 된다**
   */
  private async persistIdentity(
    id: bigint,
    signed: SignedTx,
  ): Promise<boolean> {
    try {
      await this.prisma.pointTransaction.update({
        where: { id },
        data: {
          chainId: signed.chainId,
          txHash: signed.txHash,
          mintNonce: signed.nonce,
          mintRawTx: signed.rawTx,
          // 최초 전송도 한 번의 시도다. **이 UPDATE 에 함께 넣어 문장을 늘리지 않는다** —
          // 갈라지면 식별자는 저장됐는데 횟수는 0 인 줄이 생긴다 (S15P21A503-359).
          mintAttempts: 1,
        },
      });
      return true;
    } catch (error) {
      // ⚠️ 서명은 논스를 소비했는데 그 서명본이 DB 에 없다. 다음 서명은 그 다음 논스를
      // 받으므로 체인에서 채굴되지 않는다 — 프로세스 재시작이 필요하다. DB 한 줄 UPDATE 가
      // 실패하는 상황이라 그 시점에는 이미 DB 장애다.
      this.logger.error(
        `민팅 식별 정보 저장 실패 — 브로드캐스트하지 않는다. ` +
          `pointTransactionId=${id.toString()} mintNonce=${signed.nonce} ${String(error)}`,
      );
      return false;
    }
  }

  /**
   * 전송 실패를 원장에 남기고 **확실한 실패인지** 돌려준다.
   *
   * ## 확실한 실패에서는 Soft 를 회수한다
   *
   * {@link FAIL_LEDGER_ON} 의 둘은 서명 **전에** 터지므로 체인에 아무것도 가지 않았다.
   * 그 줄은 영원히 확정되지 않으니 선지급한 Soft 도 근거를 잃는다. 회수하지 않으면
   * **`FAILED` 인데 Soft 가 남아** 불변식 I3 이 깨지고, 사용자는 결제도 실패했는데 베팅
   * 가능액이 부풀어 있다 — 그 Soft 로 접수된 베팅은 확정될 Hard 가 없어 만료된다.
   *
   * `clawbackSoft` 하나가 회수와 LIFO 예약 해제를 함께 한다(정책 §3-3 · §5-1 ①).
   * 상태 전이와 회수가 **한 트랜잭션**이어야 한다 — 갈라지면 둘 중 하나만 남는다.
   *
   * ## 나머지 사유는 `PAID` 로 남긴다 — Soft 도 유지한다
   *
   * 갔는지 모르기 때문이다(정책 §5-1 ③ *"타임아웃은 실패의 증거가 아니다"*). **Soft 를
   * 여기서 걷으면 늦게 성공한 충전이 잔액 없이 확정된다.** 사유만 갱신해 `updatedAt` 을
   * 밀어 다음 재브로드캐스트까지 백오프한다.
   *
   * ⚠️ 이 워커는 **전송 그 자리에서 드러난 실패**만 다룬다. 확정 실패 · 장기 지연 · 재조직은
   * S15P21A503-359 다.
   */
  private async recordSendFailure(
    id: bigint,
    cause: unknown,
  ): Promise<FailureOutcome> {
    const failure = cause instanceof AdminTxError ? cause.failure : null;
    const detail = cause instanceof Error ? cause.message : String(cause);
    const confirmed = failure !== null && FAIL_LEDGER_ON.has(failure);

    if (!confirmed) {
      await this.prisma.pointTransaction
        .update({
          where: { id },
          data: {
            failReason: truncate(
              `${CHARGE_FAIL_REASON.MINT_SEND_UNKNOWN} ${detail}`,
            ),
          },
        })
        .catch((error: unknown) => {
          // 갱신에 실패하면 `updatedAt` 이 안 밀려 다음 틱에 또 집힌다. 같은 서명본을
          // 다시 보내는 것뿐이라 이중 민팅으로는 이어지지 않는다.
          this.logger.warn(
            `민팅 전송 불명 기록 실패 — pointTransactionId=${id.toString()} ${String(error)}`,
          );
        });

      this.logger.warn(
        `민팅 전송 결과 불명 — pointTransactionId=${id.toString()} ` +
          `failure=${failure ?? 'UNKNOWN'} (PAID · Soft 유지) ${detail}`,
      );
      return 'UNKNOWN';
    }

    await this.prisma
      .$transaction(async (tx) => {
        const row = await tx.pointTransaction.update({
          where: { id },
          data: {
            status: FAILED,
            failReason: truncate(
              `${CHARGE_FAIL_REASON.REFUND_REQUIRED} ${failure} ${
                cause instanceof AdminTxError && cause.detail !== undefined
                  ? cause.detail
                  : '체인이 민팅 요청을 거절했습니다.'
              }`,
            ),
          },
          select: { userId: true },
        });

        await clawbackSoft(tx, row.userId, id);

        // 🔴 **`confirmed` 가드 안쪽이어야 한다** (S15P21A503-872). 위 `if (!confirmed)`
        // 에서 되돌아가는 *결과 불명* 경로는 `PAID` 로 남아 다음 틱이 다시 보낸다 — 거기서
        // 부르면 **성공할 충전에 실패 알림이 간다.**
        //
        // 재호출을 막는 것은 **후보 질의가 `status: PAID` 만 집는다**는 사실이다. `FAILED`
        // 로 바뀐 줄은 다음 틱의 후보가 아니다. ⚠️ 이 `update` 는 조건부가 아니라
        // (`where: { id }`) 복구 서비스의 `updateMany` + `count` 보다 가드가 약하다 —
        // 다중 인스턴스에서 두 틱이 같은 줄을 집으면 줄이 둘 남는다. 바로 위
        // `clawbackSoft` 가 이미 같은 조건에서 이중 회수되므로 **알림이 새로 만든 위험은
        // 아니다**(결과 문서의 남은 위험 참고).
        await appendNotification(tx, {
          userId: row.userId,
          type: 'CHARGE_FAILED',
          targetId: id,
        });
      })
      .catch((error: unknown) => {
        // 못 바꿔도 `PAID` 로 잔류할 뿐이다. 전송은 실제로 안 나갔으므로 다음 틱이 다시
        // 서명한다 — 그 서명도 같은 이유로 실패하면 그때 다시 확정을 시도한다.
        this.logger.warn(
          `충전 줄 실패 처리 실패 — pointTransactionId=${id.toString()} ${String(error)}`,
        );
      });

    this.logger.warn(
      `민팅 전송 확실 실패 — pointTransactionId=${id.toString()} ` +
        `failure=${failure} (FAILED · Soft 회수)`,
    );
    return 'CONFIRMED';
  }
}

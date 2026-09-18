/**
 * @file nft-chain-send.worker.ts
 * @description 서명을 받은 발행 행을 릴레이어로 전송한다. 서명 바이트를 먼저 저장하고 브로드캐스트한다.
 */

import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NFT_MINT_STATUSES } from '@app/shared';
import {
  RELAYER_TX_PORT,
  RelayerTxError,
  type RelayerTxFailure,
  type RelayerTxPort,
} from '../../clients/chain/relayer-tx.port';
import type { SignedTx } from '../../clients/chain/admin-tx.port';
import type { Env } from '../../common/config/env.schema';
import { PrismaService } from '../../common/prisma/prisma.service';

const MINTING = NFT_MINT_STATUSES[2];

/** 한 틱에 훑는 상한. 충전 민팅 워커와 같은 값이다. */
const BATCH_SIZE = 20;

const MS_PER_MINUTE = 60_000;

/** 실패 사유 문자열의 컬럼 상한. `mintFailReason` 이 `VARCHAR(200)` 이다. */
const FAIL_REASON_MAX = 200;

/**
 * 행을 **확정 실패로 표시해도 되는** 전송 실패 사유.
 *
 * ## 기준은 "갔는가" 가 아니라 "재전송할 가치가 있는가"
 *
 * | 사유 | 터지는 자리 | 체인에 갔나 | 다시 보내면 |
 * |---|---|---|---|
 * | `REVERTED` | 가스 추정 — 서명 전 | 안 갔다 | 또 revert → **확정** |
 * | `INSUFFICIENT_GAS_FUNDS` | 대개 가스 추정 — 서명 전 | 안 갔다 | 가스가 없는 동안 또 실패 → **확정** |
 * | `NONCE_CONFLICT` | 브로드캐스트 — 노드가 거절 | **안 갔다** | 같은 바이트를 다시 → 유지 |
 * | `CHAIN_UNREACHABLE`·`UNKNOWN`·`RATE_LIMITED` | 아무 데나 | **모른다** | 성공할 수 있다 → 유지 |
 *
 * 🔴 **뒤 넷을 절대 넣지 마라.** 이 집합이 곧 환불 조건이 되고, 환불은 `imageCid` 를 비워
 * **1인 1민팅 잠금을 푼다.** 갔는지 모르는 상태에서 풀면 진짜 이중 민팅이다
 * (ADR-0016 §결정 3 이 판정 집합을 새로 만들지 말라고 한 이유).
 *
 * 값이 `charge-mint.worker.ts` 의 `FAIL_LEDGER_ON` 과 같다. **우연이 아니라 ADR 이 그것을
 * 빌리라고 한 것**이다. 가져다 쓰지 않고 다시 선언하는 것은 `no-cross-module-import` 가
 * 모듈 간 import 를 막기 때문이고, 합치면 한쪽을 고칠 때 다른 쪽이 조용히 따라 바뀐다.
 */
const FAIL_ON: ReadonlySet<RelayerTxFailure> = new Set([
  'REVERTED',
  'INSUFFICIENT_GAS_FUNDS',
]);

/** 한 틱의 결과. */
export interface NftChainSendResult {
  /** 이미 서명돼 있던 행을 **같은 바이트로** 다시 보낸 건수 */
  rebroadcast: number;
  /** 새로 서명해 보낸 건수 */
  sent: number;
  /** 확정 실패로 표시한 건수 */
  failed: number;
  /** 결과 불명 때문에 이 틱의 **신규 서명을 멈췄는가** */
  blocked: boolean;
}

/** 전송 실패를 어떻게 판정했는지. */
type FailureOutcome = 'CONFIRMED' | 'UNKNOWN';

/**
 * NFT 발행 체인 전송 처리기 (S15P21A503-761).
 *
 * ## 순서가 설계다
 *
 * ```text
 * ① signMintCard — 서명만. 해시·논스가 여기서 확정된다 (체인에는 아무것도 안 갔다)
 * ② UPDATE       — chainId · txHash · mintRawTx · mintAttempts 를 한 번에  🔴 브로드캐스트 **전**
 * ③ broadcast    — 실패해도 식별자는 이미 DB 에 있다
 * ```
 *
 * ②가 ③보다 먼저인 것이 완료 기준 그 자체다. **DB 가 실패할 수 있는 시점에는 체인에
 * 아무것도 없고, 체인에 뭔가 있는 시점에는 식별자가 이미 DB 에 있다.** 그래서 *"보냈는지
 * 모르는"* 행이 사라진다.
 *
 * ## 상태값을 새로 만들지 않았다
 *
 * 관문을 지난 행은 이미 `MINTING` 이다. 그 안의 단계는 **컬럼의 NULL 여부로 읽는다** —
 * `charge-mint.worker.ts` 가 `mintRawTx` 하나로 작업 상태를 대신한 것과 같다.
 *
 * | `mintSignature` | `mintRawTx` | `mintFailReason` | 뜻 | 누가 집나 |
 * |---|---|---|---|---|
 * | NULL | NULL | NULL | 서명 대기 (사용자가 지갑 앞에 있다) | 아무도 |
 * | 값 | NULL | NULL | 서명 받음. 아직 안 보냈다 | **2차 통과** |
 * | 값 | 값 | NULL | 보냈다. 채굴은 모른다 | **1차 통과** |
 * | 값 | — | 값 | 확정 실패 | 환불 경로 |
 *
 * ## ⚠️ 릴레이어 논스를 수령·인출·배치와 공유한다
 *
 * 막힌 논스 뒤에 새 서명을 쌓지 않는 것은 충전 워커와 같지만, **반대 방향의 영향이 새로
 * 생긴다** — 발행 전송이 논스를 물고 있으면 수령·인출 응답이 밀린다. 새 장치를 만들지
 * 않는다: 어댑터의 직렬화 큐가 이미 그 넷을 한 줄로 세우고, `NFT_SEND_MAX_ATTEMPTS` 가
 * 무한 재전송을 막는다.
 */
@Injectable()
export class NftChainSendWorker {
  private readonly logger = new Logger(NftChainSendWorker.name);

  private readonly resendAfterMinutes: number;
  private readonly maxAttempts: number;

  constructor(
    private readonly prisma: PrismaService,
    @Inject(RELAYER_TX_PORT) private readonly relayerTx: RelayerTxPort,
    config: ConfigService<Env, true>,
  ) {
    this.resendAfterMinutes = config.get('NFT_RESEND_AFTER_MINUTES', {
      infer: true,
    });
    this.maxAttempts = config.get('NFT_SEND_MAX_ATTEMPTS', { infer: true });
  }

  /**
   * 한 틱을 처리한다. **1차(재브로드캐스트)가 2차(신규 서명)보다 먼저다.**
   *
   * ## 왜 그 순서인가 — 계정 논스는 순차 자원이다
   *
   * 논스는 순번이라 **N 이 채굴되지 않으면 N+1 도 채굴되지 않는다.** 서명만 되고
   * 브로드캐스트되지 않은 논스 N 이 남아 있는데 새로 서명하면 그것도 N 을 받아(체인의
   * pending 논스가 아직 N 이다) **채굴될 수 없는 서명본이 쌓인다.** 1차가 먼저 N 을 뚫는다.
   *
   * @param now 기준 시각 (테스트 주입점)
   */
  async runOnce(now: Date = new Date()): Promise<NftChainSendResult> {
    const result: NftChainSendResult = {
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
   * 1차 통과 — 이미 서명된 행을 **같은 바이트로** 다시 브로드캐스트한다.
   *
   * ## `updatedAt` 으로 거르는 이유
   *
   * `createdAt` 은 고정값이라 한 번 임계를 넘으면 **매 틱 영원히 후보**가 된다. 실패마다
   * `mintAttempts` 를 올리면 `@updatedAt` 이 밀려 **그 자체가 백오프**가 된다.
   */
  private async rebroadcastSigned(
    now: Date,
    result: NftChainSendResult,
  ): Promise<void> {
    const threshold = new Date(
      now.getTime() - this.resendAfterMinutes * MS_PER_MINUTE,
    );

    const stale = await this.prisma.nftMint.findMany({
      where: {
        status: MINTING,
        mintRawTx: { not: null },
        mintFailReason: null,
        updatedAt: { lte: threshold },
        // 🔴 상한을 넘긴 행은 더 보내지 않는다. 이 조건이 없으면 상한이 아무 일도 안 한다.
        mintAttempts: { lt: this.maxAttempts },
      },
      orderBy: { updatedAt: 'asc' },
      take: BATCH_SIZE,
      // 🔴 `Bytes` 컬럼을 넣지 않는다 — 틱마다 이미지 수 MB × 20행이 메모리에 올라온다.
      select: { id: true, mintRawTx: true },
    });

    for (const row of stale) {
      // `mintRawTx: { not: null }` 로 걸렀지만 Prisma 타입은 여전히 nullable 이다.
      if (row.mintRawTx === null) continue;

      // 🔴 **보내기 전에 센다.** 보낸 뒤에 세면 그 사이 프로세스가 죽었을 때 횟수가 안 늘어
      //    상한이 영원히 안 찬다 — 같은 행을 무한히 다시 보내게 된다.
      await this.countAttempt(row.id);

      try {
        await this.relayerTx.broadcast(row.mintRawTx);
        result.rebroadcast += 1;
        this.logger.warn(
          `NFT 발행 재브로드캐스트 — nftMintId=${row.id.toString()}`,
        );
      } catch (cause) {
        if ((await this.recordFailure(row.id, cause)) === 'CONFIRMED') {
          result.failed += 1;
        } else {
          // 논스가 막혀 있다. 뒤에 새 서명을 쌓지 않는다.
          result.blocked = true;
          return;
        }
      }
    }
  }

  /**
   * 2차 통과 — 서명을 받았지만 아직 보내지 않은 행을 서명·영속화·브로드캐스트한다.
   *
   * ## 🔴 `txHash` 도 NULL 이어야 한다
   *
   * `mintRawTx` 만 보면 *"아직 안 보냈다"* 로 읽히는데, 해시가 있다는 것은 이미 전송이
   * 나갔다는 뜻이다. 두 칸을 함께 보면 그런 행은 어느 통과에도 잡히지 않고 사람이 보게 된다 —
   * **재전송보다 보류가 맞다.**
   */
  private async signAndSend(result: NftChainSendResult): Promise<void> {
    const pending = await this.prisma.nftMint.findMany({
      where: {
        status: MINTING,
        imageCid: { not: null },
        mintSignature: { not: null },
        mintRawTx: null,
        txHash: null,
        mintFailReason: null,
      },
      orderBy: { createdAt: 'asc' },
      take: BATCH_SIZE,
      select: {
        id: true,
        imageCid: true,
        mintSignature: true,
        signatureNonce: true,
        signatureDeadline: true,
        // 지갑은 가입 때 바인딩되고 변경 API 가 없어 그 시점 주소가 곧 현재 주소다.
        user: { select: { walletAddress: true } },
      },
    });

    for (const row of pending) {
      if (
        row.imageCid === null ||
        row.mintSignature === null ||
        row.signatureNonce === null ||
        row.signatureDeadline === null
      ) {
        // `where` 가 이미 걸렀다. 세 칸은 서명 접수가 한 UPDATE 로 함께 채우므로
        // 하나만 빈 행은 만들어지지 않는다. Prisma 타입을 좁히려고 둔 분기다.
        continue;
      }

      let signed: SignedTx;
      try {
        signed = await this.relayerTx.signMintCard({
          owner: row.user.walletAddress,
          cid: row.imageCid,
          nonce: row.signatureNonce,
          deadline: row.signatureDeadline,
          signature: row.mintSignature,
        });
      } catch (cause) {
        if ((await this.recordFailure(row.id, cause)) === 'CONFIRMED') {
          result.failed += 1;
          // 서명 전에 터졌으니 논스는 아무도 쓰지 않았다. 다음 행으로 넘어가도 안전하다.
          continue;
        }
        result.blocked = true;
        return;
      }

      // 🔴 **브로드캐스트 전에 저장한다.** 실패하면 보내지 않고 틱을 끝낸다 — 체인에
      //    아무것도 안 갔으므로 유실이 아니고, 다음 틱이 다시 서명한다.
      if (!(await this.persistIdentity(row.id, signed))) {
        result.blocked = true;
        return;
      }

      try {
        await this.relayerTx.broadcast(signed.rawTx);
        result.sent += 1;
      } catch (cause) {
        if ((await this.recordFailure(row.id, cause)) === 'CONFIRMED') {
          result.failed += 1;
        } else {
          result.blocked = true;
          return;
        }
      }
    }
  }

  /**
   * 재브로드캐스트 시도를 하나 센다.
   *
   * 실패를 삼킨다. 세지 못하는 것은 *"상한에 늦게 도달한다"* 로 끝나지만, 그 때문에 전송을
   * 멈추면 정상 재전송까지 막힌다 — 둘 중 덜 나쁜 쪽을 고른다.
   */
  private async countAttempt(id: bigint): Promise<void> {
    await this.prisma.nftMint
      .update({ where: { id }, data: { mintAttempts: { increment: 1 } } })
      .catch((error: unknown) => {
        this.logger.warn(
          `발행 전송 시도 횟수 기록 실패 — nftMintId=${id.toString()} ${String(error)}`,
        );
      });
  }

  /**
   * 서명으로 확정된 식별 정보를 **한 UPDATE 로** 남긴다.
   *
   * 갈라지면 *"해시는 있는데 서명본이 없는"* 행이 생긴다. 그 행은 재브로드캐스트할 바이트가
   * 없어 영원히 전송되지 않고, 인덱서는 오지 않을 로그를 기다린다.
   *
   * **실패를 삼키지 않는다.** 아직 브로드캐스트 전이라 삼키면 식별자 없는 전송이 되고,
   * 그것이 이 워커가 닫으려는 창이다.
   *
   * @returns 저장에 성공했으면 true. false 면 **브로드캐스트하면 안 된다**
   */
  private async persistIdentity(
    id: bigint,
    signed: SignedTx,
  ): Promise<boolean> {
    try {
      await this.prisma.nftMint.update({
        where: { id },
        data: {
          chainId: signed.chainId,
          txHash: signed.txHash,
          mintRawTx: signed.rawTx,
          // 최초 전송도 한 번의 시도다. 이 UPDATE 에 함께 넣어 문장을 늘리지 않는다 —
          // 갈라지면 식별자는 저장됐는데 횟수는 0 인 행이 생긴다.
          mintAttempts: 1,
        },
      });
      return true;
    } catch (error) {
      // ⚠️ 서명은 논스를 소비했는데 그 서명본이 DB 에 없다. 다음 서명은 그다음 논스를
      //    받으므로 체인에서 채굴되지 않는다 — 프로세스 재시작이 필요하다.
      this.logger.error(
        `발행 식별 정보 저장 실패 — 브로드캐스트하지 않는다. ` +
          `nftMintId=${id.toString()} nonce=${signed.nonce} ${String(error)}`,
      );
      return false;
    }
  }

  /**
   * 전송 실패를 행에 남기고 **확실한 실패인지** 돌려준다.
   *
   * 🔴 **상태를 `FAILED` 로 바꾸거나 마일리지를 돌려주지 않는다.** 그것은 환불 경로의 몫이다
   * (S15P21A503-762). 여기서는 사유를 적어 **전송 루프에서 빼는 데까지만** 한다.
   *
   * @returns 확정 실패면 `CONFIRMED`. 결과를 모르면 `UNKNOWN`
   */
  private async recordFailure(
    id: bigint,
    cause: unknown,
  ): Promise<FailureOutcome> {
    const failure =
      cause instanceof RelayerTxError ? cause.failure : ('UNKNOWN' as const);
    const confirmed = FAIL_ON.has(failure);
    const detail = cause instanceof RelayerTxError ? (cause.detail ?? '') : '';

    if (confirmed) {
      const reason = `${failure}${detail === '' ? '' : `: ${detail}`}`.slice(
        0,
        FAIL_REASON_MAX,
      );

      await this.prisma.nftMint
        .update({ where: { id }, data: { mintFailReason: reason } })
        .catch((error: unknown) => {
          // 적지 못하면 다음 틱이 같은 행을 다시 집어 같은 실패를 만난다. 전송이 또
          // 나가지는 않는다 — 확정 실패는 서명 전에 터지는 것들이다.
          this.logger.error(
            `발행 전송 실패 사유 기록 실패 — nftMintId=${id.toString()} ${String(error)}`,
          );
        });

      this.logger.warn(
        `NFT 발행 전송 확실 실패 — nftMintId=${id.toString()} failure=${failure}`,
      );
      return 'CONFIRMED';
    }

    this.logger.warn(
      `NFT 발행 전송 결과 불명 — nftMintId=${id.toString()} failure=${failure} (되돌리지 않는다)`,
    );
    return 'UNKNOWN';
  }
}

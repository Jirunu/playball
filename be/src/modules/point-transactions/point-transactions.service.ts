import { HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  CHARGE_STATUSES,
  MOCK_PAYMENT_RESULTS,
  POINT_DIRECTIONS,
} from '@app/shared';
import type {
  ChargeStatus,
  PointDirection,
  PointTransactionStatus,
} from '@app/shared';
import {
  ADMIN_TX_PORT,
  AdminTxError,
  type AdminTxFailure,
  type AdminTxPort,
  type SentTx,
} from '../../clients/chain/admin-tx.port';
import type { AuthenticatedUser } from '../../common/auth/authenticated-user';
import type { Env } from '../../common/config/env.schema';
import { MAX_BIGINT } from '../../common/bigint-range';
import { AppException } from '../../common/errors/app.exception';
import { ERROR_CODES } from '../../common/errors/codes';
import { PrismaService } from '../../common/prisma/prisma.service';
import { Prisma } from '../../generated/prisma/client';
import type { ChargeDetailResponseDto } from './dto/charge-detail.response.dto';
import type { CreateChargeRequestDto } from './dto/create-charge.request.dto';
import type { CreateChargeResponseDto } from './dto/create-charge.response.dto';
import { ASSETS } from './dto/list-my-point-transactions.query.dto';
import type { ListMyPointTransactionsQueryDto } from './dto/list-my-point-transactions.query.dto';
import {
  DEFAULT_PAGE,
  DEFAULT_SIZE,
} from './dto/list-my-withdrawals.query.dto';
import type {
  MyPointTransactionItemDto,
  MyPointTransactionsPageDto,
} from './dto/my-point-transactions.response.dto';

// 문자열 리터럴을 직접 쓰지 않는다 — `@app/shared` 가 상태값의 단일 정본이고, ERD v4.3 이
// 이 값들을 VarChar 로 저장하며 CHECK 제약도 걸지 않으므로 오타를 막는 곳이 그 파일뿐이다.
// 인덱서 쪽(`indexer/handlers/transfer.ts`)이 같은 방식으로 꺼내 쓴다.
const CHARGE = POINT_DIRECTIONS[0];
const PAID = CHARGE_STATUSES[1];
const FAILED = CHARGE_STATUSES[3];
const REJECTED = MOCK_PAYMENT_RESULTS[1];

/** `point_transactions.failReason` 이 VarChar(255) 다. */
const FAIL_REASON_MAX = 255;

/** 화면의 자산 축 중 원장이 답할 수 없는 쪽. 마일리지는 이 표에 줄이 없다(ADR-0008). */
const MILEAGE = ASSETS[1];

/**
 * 내 원장 목록이 읽는 칸.
 *
 * `MyPointTransactionItemDto` 와 1:1 이다. `signature`·`nonce`·`deadline` 처럼 운송에만
 * 쓰이는 칸은 넣지 않는다 — 화면이 쓰지 않고, 서명은 밖으로 내보낼 값이 아니다.
 */
const LEDGER_SELECT = {
  id: true,
  direction: true,
  status: true,
  amount: true,
  createdAt: true,
  chainId: true,
  txHash: true,
  failReason: true,
} as const;

/** 프론트가 사유를 안 보낸 경우. 빈 칸으로 두면 "왜 실패했나" 가 아무 데도 안 남는다. */
const DEFAULT_REJECT_REASON = '모킹 결제가 거절되었습니다.';

/**
 * 원장 줄을 `FAILED` 로 확정해도 되는 전송 실패 사유들.
 *
 * ## 기준은 "갔는가" 가 아니라 **"재전송할 가치가 있는가"** 다
 *
 * ethers 의 전송은 `populate`(논스·수수료·가스 추정) → `sign`(로컬) → `broadcast` 순이고,
 * **`txHash` 는 서명 이후에야 존재한다.** 네 사유가 각각 다른 자리에서 터진다
 * (`rpc-admin-tx.adapter.ts` 의 `mapEthersError`).
 *
 * | 사유 | 터지는 자리 | 체인에 갔나 | 다시 보내면 |
 * |---|---|---|---|
 * | `REVERTED` | `estimateGas` — 서명 전 | 안 갔다 | 또 revert 한다 → **확정** |
 * | `INSUFFICIENT_GAS_FUNDS` | 대개 `estimateGas` — 서명 전 | 안 갔다 | 가스가 없는 동안 또 실패 → **확정** |
 * | `NONCE_CONFLICT` | broadcast — 노드가 거절 | **안 갔다** | 논스를 다시 읽어 성공한다 → 유지 |
 * | `CHAIN_UNREACHABLE` | populate 또는 broadcast | **모른다** | 성공할 수 있다 → 유지 |
 *
 * 앞의 둘만 이 집합에 든다. 뒤의 둘은 `PAID` 로 남겨
 * {@link PointTransactionsService.recoverUnsentCharges} 가 재전송하게 한다 — `FAILED` 로
 * 확정해 버리면 그 루틴이 집지 않아 **결제는 됐는데 포인트가 없는 상태로 굳는다.**
 *
 * ## `NONCE_CONFLICT` 은 "안 갔다" 가 확정인데도 `PAID` 로 둔다
 *
 * `NONCE_EXPIRED`(*nonce too low*)와 `REPLACEMENT_UNDERPRICED` 는 `eth_sendRawTransaction`
 * 에 대한 **노드의 에러 응답**이다. 응답을 받았다는 것은 통신이 성공했고 노드가 명시적으로
 * 거절했다는 뜻이라, 그 트랜잭션은 멤풀에 들어가지 않았다. 즉 재전송에 이중 지급 위험이 없다.
 *
 * 그래도 `FAILED` 로 바꾸지 않는 이유가 위 표의 마지막 열이다 — **다시 보내면 성공하므로
 * 사용자에게 실패로 알리는 것보다 재전송이 맞다.** `send()` 가 실패마다 `signer.reset()` 을
 * 부르므로 다음 시도는 논스를 체인에서 다시 읽는다.
 *
 * ## `CHAIN_UNREACHABLE` 만 결말이 불명이다
 *
 * populate 단계에서 끊겼으면 서명 전이라 안 간 것이고, broadcast 단계에서 응답을 못 받았으면
 * 노드가 받았을 수도 있다. ethers 의 오류 코드로는 그 둘이 구분되지 않는다. **이 사유가
 * 재민팅의 잔여 이중 지급 위험을 혼자 떠맡는다.**
 *
 * `txHash` 를 미리 확보해 조회로 판정하는 방법은 쓰지 않는다 — `getTransactionReceipt` 는
 * "안 보냈다" 와 "보냈는데 pending" 에 똑같이 `null` 을 주고, `eth_getTransactionByHash` 는
 * 로드밸런싱된 공개 RPC 에서 그 트랜잭션을 본 적 없는 노드로 갈 수 있다.
 *
 * 이벤트 생성(`betting-events.service.ts` 의 `DISCARD_PENDING_ON`)과 같은 판단이다.
 *
 * ## `PAID` 잔류를 누가 걷어 가는가
 *
 * 같은 `PAID` 잔류라도 실제 결말이 갈린다.
 *
 * | 실제로는 | 무슨 일이 일어나나 |
 * |---|---|
 * | 나갔다 | 인덱서가 `(userId, CHARGE, PAID, amount)` 로 짝을 찾아 `COMPLETED` — 자가 복구된다 |
 * | 안 나갔다 | 로그가 생기지 않으므로 아무도 손대지 않는다 |
 *
 * 두 번째는 사용자가 스스로 풀 수 없다. 같은 `paymentId` 로 재시도하면 UNIQUE 에 걸려
 * 409 이고, 다른 `paymentId` 로 보내면 첫 민팅이 실제로 성사됐을 때 이중 지급이 된다.
 * **`CHAIN_UNREACHABLE` 은 어느 쪽인지 알 수 없으므로 "얼마나 오래 `PAID` 였나" 라는
 * 시간 기준으로 가른다.**
 *
 * 그 판별과 재전송은 {@link PointTransactionsService.recoverUnsentCharges} 가 한다 —
 * `CHARGE_REMINT_AFTER_MINUTES` 만큼 지나도 `txHash` 가 비어 있으면 안 나간 것으로 본다.
 * 이 경로는 판별 가능한 상태(`PAID` + `txHash` NULL)를 남기는 데까지만 한다.
 */
const FAIL_LEDGER_ON: ReadonlySet<AdminTxFailure> = new Set([
  'REVERTED',
  'INSUFFICIENT_GAS_FUNDS',
]);

/** 복구 루틴이 한 틱에 훑는 상한. 릴레이어의 장기 SUBMITTED 복구와 같은 값이다. */
const RECOVER_BATCH_SIZE = 20;

/** {@link PointTransactionsService.recoverUnsentCharges} 의 한 틱 결과. */
export interface ChargeRecoveryResult {
  /** 임계값을 넘겨 훑은 건수 */
  scanned: number;
  /** 재전송에 성공해 해시를 남긴 건수 */
  recovered: number;
  /** 확실한 실패로 `FAILED` 확정한 건수 */
  failed: number;
}

@Injectable()
export class PointTransactionsService {
  private readonly logger = new Logger(PointTransactionsService.name);

  constructor(
    private readonly prisma: PrismaService,
    @Inject(ADMIN_TX_PORT) private readonly adminTx: AdminTxPort,
    private readonly config: ConfigService<Env, true>,
  ) {}

  /**
   * 포인트 충전 (Slice 1.0.1 ~ 1.0.4).
   *
   * ## 순서가 설계다 — 원장 줄이 **민팅보다 먼저**다
   *
   * ```
   * ① INSERT point_transactions   ← paymentId UNIQUE 가 중복을 막는 지점
   * ② adminTx.mint(지갑, 금액)
   * ③ UPDATE chainId · txHash
   * ④ 즉시 응답
   *        ⋯ 채굴 ⋯
   * ⑤ 인덱서가 Transfer(from=0x0) 를 보고 그 줄을 COMPLETED + 잔액 증가 (S15P21A503-175)
   * ```
   *
   * 반대 순서(민팅 후 INSERT)면 **이미 나간 민팅을 되돌릴 수 없는 상태에서 UNIQUE 에
   * 걸리는** 경우가 생긴다. 중복 요청을 막으려던 장치가 오히려 결제 근거 없는 포인트를
   * 만들어 내는 셈이다. 이벤트 생성(S15P21A503-177)이 대기 줄을 전송보다 먼저 넣은 것과
   * 같은 판단이다.
   *
   * ## 잔액을 여기서 늘리지 않는다
   *
   * 결제 성공만으로 **Hard** 를 늘리면 민팅이 실패했을 때 DB 잔액이 체인 `balanceOf` 보다
   * 앞서 나간다. 사용자에게는 포인트가 보이는데 베팅하면 컨트랙트가 거절한다.
   * `users.hardBalance` 는 체인 잔액의 투영이라 **확정 뒤에만** 는다(S15P21A503-355).
   *
   * ⚠️ 선지급(S15P21A503-356)이 여기에 `grantSoft` 를 붙인다. 그때 느는 것은 **Soft** 이고,
   * Soft 는 베팅 접수·예약에만 쓰여 인출이 막히므로 위 문제가 생기지 않는다.
   */
  async createCharge(
    user: AuthenticatedUser,
    request: CreateChargeRequestDto,
  ): Promise<CreateChargeResponseDto> {
    // **환율이 생기면 여기가 갈린다.** 이 값은 원장에도 민팅 value 에도 그대로 들어가는데,
    // 확정 핸들러가 둘을 대조해 짝을 찾는다(amount == Transfer 로그의 value). 즉
    // `point_transactions.amount` 는 **언제나 포인트 수**여야 한다.
    //
    // 지금은 모킹이라 1:1 이지만 실제 재화는 ETH 이고(ADR-0005 부록 §1 이 1 PNT = 10^12 wei
    // 를 제안값으로 둔다), 그때 받은 wei 를 여기 적으면 **예외 없이 짝이 깨져** 잔액이
    // 조용히 안 는다. 받은 wei 를 남기려면 별도 컬럼이 필요하다.
    const amount = BigInt(request.amount);

    // **원장 줄을 만들기 전에 막는다** (S15P21A503-306). `point_transactions.amount` 가
    // BIGINT 라 범위를 넘으면 INSERT 가 던지고 500 이 나갔다 — 사용자는 "금액이 너무 크다"
    // 대신 공용 오류 문구를 보고, 로그에는 원인이 적히지 않은 `INTERNAL_ERROR` 만 남는다.
    //
    // `id` 가드(-277)와 달리 **400 이다.** 저쪽은 "그런 줄이 존재할 수 없다"(조회 실패와
    // 같은 결론)라서 404 지만, 이쪽은 담을 수 없는 값을 보낸 **입력 오류**다.
    // `details` 모양을 전역 `ValidationPipe` 의 오류와 맞춰 화면이 한 가지만 다루게 한다.
    if (amount > MAX_BIGINT) {
      throw new AppException(
        ERROR_CODES.VALIDATION_FAILED,
        HttpStatus.BAD_REQUEST,
        '입력값이 올바르지 않습니다.',
        [
          {
            field: 'amount',
            reasons: ['amount 가 처리 가능한 범위를 넘었습니다.'],
          },
        ],
      );
    }

    // 거절은 여기서 끝난다. **민팅을 보내지 않는 것이 완료 기준 자체다** —
    // *"거절 케이스에서 실패 사유가 남고 포인트가 지급되지 않는다"*.
    if (request.paymentResult === REJECTED) {
      const rejected = await this.insertCharge({
        userId: user.userId,
        paymentId: request.paymentId,
        amount,
        status: FAILED,
        failReason: request.failReason ?? DEFAULT_REJECT_REASON,
      });

      return this.toResponse(rejected, amount, null);
    }

    const charge = await this.insertCharge({
      userId: user.userId,
      paymentId: request.paymentId,
      amount,
      // **`REQUESTED` 가 아니라 `PAID` 다.** 확정 핸들러가 `PAID` 인 줄만 찾는다 —
      // `REQUESTED` 줄에 민팅이 붙는다는 것은 *결제를 확인하지 않고 민팅했다* 는 뜻이라
      // 그쪽이 일부러 걸러낸다. 여기서 `REQUESTED` 로 두면 예외 없이 조용히 건너뛰어져
      // 잔액이 영영 늘지 않는다.
      status: PAID,
      failReason: null,
    });

    try {
      // 지갑은 가드가 DB 에서 읽어 실어 준 값이라 항상 소문자다
      // (`common/auth/authenticated-user.ts`). 확정 핸들러도 소문자로 조회한다.
      const sent = await this.adminTx.mint(user.walletAddress, amount);

      // 전송이 성공한 시점에 민팅 요청은 이미 나갔다. 해시 기록은 그 뒤에 붙는 추적
      // 정보라 응답을 막지 않는다 — {@link recordSentTx} 가 실패를 삼킨다.
      await this.recordSentTx(charge.id, sent);

      return this.toResponse(charge, amount, sent);
    } catch (cause) {
      throw await this.toSendError(cause, charge.id);
    }
  }

  /**
   * 충전 건 하나의 현재 상태를 읽는다 (S15P21A503-277).
   *
   * ## 화면이 결말을 알아내는 유일한 수단이다
   *
   * {@link createCharge} 는 민팅이 확정되기 전에 응답하므로 `status` 가 늘 `PAID`(처리 중)
   * 다. 확정은 인덱서가 `Transfer(from=0x0)` 를 읽을 때 일어나고(S15P21A503-175) API 는 그
   * 시점을 모른다. **그 뒤를 알려면 같은 줄을 다시 읽는 수밖에 없다** — 같은 `paymentId` 로
   * 재요청하면 UNIQUE 에 걸려 409 다.
   *
   * ## 소유자가 아니면 403 이 아니라 404 다
   *
   * `id` 는 연속된 정수라 남의 번호를 찍어 보기 쉽다. 403 은 *"그 번호의 결제가 존재한다"*
   * 를 알려주는 셈이라, 남의 결제 존재 여부와 대략의 결제량을 훑을 수 있다. 그래서 없는
   * 줄과 남의 줄이 **구분되지 않게** 같은 404 를 준다 — 조건을 분기하지 않고 `where` 에
   * 함께 넣는 것으로 그 구분이 애초에 생기지 않게 했다.
   *
   * `direction` 도 같은 자리에서 좁힌다. 인출 줄(-199)은 상태 집합이 달라
   * (`BURNED` 가 있고 `PAID` 가 없다) 충전 응답으로 내보내면 화면이 모르는 값을 받는다.
   *
   * @param user 현재 인증된 사용자
   * @param id 충전 원장 줄의 ID
   * @returns 그 줄의 현재 상태
   */
  async getCharge(
    user: AuthenticatedUser,
    id: bigint,
  ): Promise<ChargeDetailResponseDto> {
    // 범위를 넘은 id 는 **가리킬 수 있는 줄이 아예 없다** — 형식은 정수지만 컬럼에 담기지
    // 않는 값이라 400(형식 오류)이 아니라 404 로 답한다. 아래 조회와 같은 결론이므로
    // 응답도 같아야 한다. (충전 금액 쪽은 400 이다 — 그쪽은 "입력이 잘못됐다" 이고
    // 이쪽은 "그런 것이 없다" 라서 결론이 다르다.)
    if (id > MAX_BIGINT) {
      throw new AppException(
        ERROR_CODES.NOT_FOUND,
        HttpStatus.NOT_FOUND,
        '충전 건을 찾을 수 없습니다.',
      );
    }

    const row = await this.prisma.pointTransaction.findFirst({
      where: { id, userId: BigInt(user.userId), direction: CHARGE },
      select: {
        id: true,
        status: true,
        amount: true,
        createdAt: true,
        chainId: true,
        txHash: true,
        failReason: true,
      },
    });

    if (row === null) {
      throw new AppException(
        ERROR_CODES.NOT_FOUND,
        HttpStatus.NOT_FOUND,
        '충전 건을 찾을 수 없습니다.',
      );
    }

    return {
      id: row.id.toString(),
      // 저장값을 그대로 준다. 조회 시점 판정을 하지 않는 것이 이 API 의 계약이다 —
      // 화면이 보는 상태와 원장이 가진 상태가 갈라지면 안 된다(S15P21A503-289).
      status: row.status as ChargeStatus,
      amount: row.amount.toString(),
      createdAt: row.createdAt.toISOString(),
      chainId: row.chainId,
      // `null` 을 숨기거나 빈 문자열로 바꾸지 않는다. **NULL 은 "보냈는지 모른다" 라는
      // 정보이고**, 그것을 지우면 복구가 필요한 줄과 정상 대기 줄을 구분할 수 없게 된다.
      txHash: row.txHash,
      failReason: row.failReason,
    };
  }

  /**
   * 원장 줄을 넣는다. **중복 판정은 DB UNIQUE 가 한다** — 미리 조회하면 그 사이에 같은
   * 결제가 또 들어올 수 있어 경합을 막지 못하고, 정상 경로에 쿼리만 하나 는다
   * (S15P21A503-177 의 `savePending` 과 같은 판단).
   *
   * 체인 컬럼 넷 중 `logIndex` · `blockNumber` 는 **끝까지 비워 둔다.** 그 좌표를 적는
   * 행위가 확정 핸들러에게 *"이 민팅 로그를 이미 반영했다"* 는 표시이고, API 가 미리
   * 채우면 그 멱등 가드가 오작동한다(S15P21A503-175 담당자 확인 사항).
   */
  private async insertCharge(row: {
    userId: string;
    paymentId: string;
    amount: bigint;
    status: ChargeStatus;
    failReason: string | null;
  }): Promise<{ id: bigint; status: string; failReason: string | null }> {
    try {
      return await this.prisma.pointTransaction.create({
        data: {
          userId: BigInt(row.userId),
          direction: CHARGE,
          amount: row.amount,
          status: row.status,
          paymentId: row.paymentId,
          failReason: row.failReason,
        },
        select: { id: true, status: true, failReason: true },
      });
    } catch (cause) {
      if (
        cause instanceof Prisma.PrismaClientKnownRequestError &&
        cause.code === 'P2002'
      ) {
        // 이 INSERT 가 걸릴 수 있는 UNIQUE 는 `paymentId` 하나뿐이다.
        // 나머지 하나(`chainId, txHash, logIndex`)는 셋 다 NULL 로 들어가는데,
        // PostgreSQL 은 NULL 을 서로 다른 값으로 보므로 충돌하지 않는다.
        throw new AppException(
          ERROR_CODES.CHARGE_PAYMENT_DUPLICATED,
          HttpStatus.CONFLICT,
          '이미 처리된 결제입니다.',
        );
      }
      throw cause;
    }
  }

  /**
   * 전송한 민팅 트랜잭션의 해시를 원장에 남긴다. **완료 기준 ③이 이것이다.**
   *
   * ## 실패를 삼킨다
   *
   * 이것은 DB 쿼리이고, 여기서 실패한다는 것은 커넥션·타임아웃 같은 **DB 사정**이라는
   * 뜻이다(체인과 무관하다). 그런데 이 시점에 민팅은 **이미 체인에 나갔다.**
   *
   * - 에러로 응답하면 **실제로 성사된 충전을 실패로 보고**하게 되어 사용자가 다시 결제한다
   * - 줄을 `FAILED` 로 되돌리면 확정 핸들러가 짝을 못 찾아 잔액이 영영 안 는다
   *
   * 삼켰을 때 남는 것은 **해시가 빈 `PAID` 줄 한 줄**이고, 민팅 확정에는 아무 영향이 없다
   * — 그쪽은 `(userId, CHARGE, PAID, amount)` 로 짝을 찾지 해시로 찾지 않는다.
   * S15P21A503-271 이 이벤트 생성에서 같은 판단을 했다.
   */
  private async recordSentTx(id: bigint, sent: SentTx): Promise<void> {
    await this.prisma.pointTransaction
      .update({
        where: { id },
        data: { chainId: sent.chainId, txHash: sent.txHash },
      })
      .catch((error: unknown) => {
        this.logger.warn(
          `민팅 트랜잭션 해시 기록 실패 — pointTransactionId=${id.toString()} ` +
            `txHash=${sent.txHash} ${String(error)}`,
        );
      });
  }

  /**
   * 전송 실패를 응답으로 옮긴다. 원장 줄을 `FAILED` 로 확정할지도 여기서 정한다
   * ({@link FAIL_LEDGER_ON}).
   */
  private async toSendError(cause: unknown, id: bigint): Promise<unknown> {
    if (!(cause instanceof AdminTxError)) return cause;

    if (!FAIL_LEDGER_ON.has(cause.failure)) {
      // 갔는지 모르므로 `PAID` 로 남긴다. 실제로 갔으면 확정 핸들러가 결합하고,
      // 안 갔으면 `PAID` + `txHash` NULL 로 잔류한다 — 복구 경로가 없는 쪽이다
      // ({@link FAIL_LEDGER_ON} 의 "남는 위험").
      return new AppException(
        ERROR_CODES.CHAIN_SEND_FAILED,
        HttpStatus.BAD_GATEWAY,
        '체인에 민팅 요청을 보내지 못했습니다.',
        { failure: cause.failure },
      );
    }

    await this.prisma.pointTransaction
      .update({
        where: { id },
        data: {
          status: FAILED,
          failReason: truncate(
            cause.detail ?? '체인이 민팅 요청을 거절했습니다.',
          ),
        },
      })
      .catch((error: unknown) => {
        // 못 바꿔도 `PAID` 로 잔류할 뿐이다. 전송은 실제로 안 나갔으므로
        // `txHash` 가 NULL 이고, 복구 루틴이 경과 시간으로 걸러내 재전송한다.
        // 갱신 실패가 원래 오류를 덮지 않게 한다.
        this.logger.warn(
          `충전 줄 실패 처리 실패 — pointTransactionId=${id.toString()} ${String(error)}`,
        );
      });

    // revert 는 대부분 우리 검증이 놓친 입력 오류다. 4xx 로 내려야 예외 필터가 message 를
    // 지우지 않아(5xx 는 내부 정보 보호로 마스킹한다) 사용자가 사유를 볼 수 있다.
    return new AppException(
      ERROR_CODES.CHARGE_CHAIN_REJECTED,
      HttpStatus.UNPROCESSABLE_ENTITY,
      '체인이 민팅 요청을 거절했습니다.',
      { failure: cause.failure, detail: cause.detail },
    );
  }

  /**
   * `id` 를 **여기서** 문자열로 바꾼다. `ResponseInterceptor` 의 bigint 변환에 기대면
   * Swagger 문서(DTO 타입)와 실제 응답이 갈라진다 — 이벤트 생성의 `nonce` 가 같은 이유로
   * 이미 그렇게 돼 있다.
   */
  private toResponse(
    row: { id: bigint; status: string; failReason: string | null },
    amount: bigint,
    sent: SentTx | null,
  ): CreateChargeResponseDto {
    return {
      id: row.id.toString(),
      // DB 는 VarChar 라 CHECK 제약이 없다. 방금 이 서비스가 공유 상수로 넣은 값이므로
      // 다시 검사하지 않고 그대로 통과시킨다(`betting-events.service.ts` 와 같은 판단).
      status: row.status as ChargeStatus,
      amount: amount.toString(),
      chainId: sent?.chainId ?? null,
      txHash: sent?.txHash ?? null,
      failReason: row.failReason,
    };
  }

  /**
   * 전송 결과가 불명인 채로 오래 남은 충전 건에 민팅을 재전송한다.
   *
   * ## 무엇을 후보로 보는가
   *
   * `PAID` + **`txHash` NULL** + `updatedAt` 이 임계값보다 오래된 줄이다.
   * `txHash` 가 있는 줄은 전송이 성공했고 채굴을 기다리는 중이라 **절대 건드리지 않는다** —
   * 그것이 이중 지급을 막는 1차 방어다.
   *
   * ## 왜 `createdAt` 이 아니라 `updatedAt` 인가
   *
   * `createdAt` 은 고정값이라 한 번 임계를 넘으면 매 틱 영원히 후보가 된다. 체인이 계속
   * 죽어 있으면 폴링 주기마다 민팅을 시도하는 폭주가 된다. 실패한 시도마다 `failReason` 을
   * 갱신하면 `@updatedAt` 이 함께 밀려 **그 자체가 백오프**가 되고, 마지막 실패 사유도 남는다.
   *
   * @param now 기준 시각 (테스트 주입점)
   * @returns 훑은 건수와 재전송·확정 실패 건수
   */
  async recoverUnsentCharges(
    now: Date = new Date(),
  ): Promise<ChargeRecoveryResult> {
    const minutes = this.config.get('CHARGE_REMINT_AFTER_MINUTES', {
      infer: true,
    });
    const threshold = new Date(now.getTime() - minutes * 60_000);

    const stale = await this.prisma.pointTransaction.findMany({
      where: {
        direction: CHARGE,
        status: PAID,
        txHash: null,
        updatedAt: { lte: threshold },
      },
      orderBy: { updatedAt: 'asc' },
      take: RECOVER_BATCH_SIZE,
      select: {
        id: true,
        amount: true,
        // 원장에 지갑 컬럼이 없다. 가입 때 바인딩되고 변경 API 가 없어 그 시점 주소가 곧 현재 주소다.
        user: { select: { walletAddress: true } },
      },
    });

    let recovered = 0;
    let failed = 0;

    for (const row of stale) {
      // 건별로 감싼다. 한 건의 체인 오류가 나머지 후보를 막지 않게 한다.
      try {
        const sent = await this.adminTx.mint(
          row.user.walletAddress,
          row.amount,
        );

        // 해시 기록은 {@link recordSentTx} 가 실패를 삼킨다. 이 시점에 민팅은 이미
        // 나갔으므로 **전송 실패로 기록하면 안 된다** — `failReason` 을 쓰는 순간
        // 이 줄은 "재전송에 실패한 줄" 로 남고, 다음 틱에도 여전히 후보다.
        await this.recordSentTx(row.id, sent);
        recovered += 1;
        this.logger.warn(
          `미전송 충전 재민팅 — pointTransactionId=${row.id.toString()} txHash=${sent.txHash}`,
        );
      } catch (cause) {
        if (await this.markRemintFailure(row.id, cause)) failed += 1;
      }
    }

    return { scanned: stale.length, recovered, failed };
  }

  /**
   * 재전송 실패를 원장에 남긴다.
   *
   * 브로드캐스트 전에 확실히 실패한 사유({@link FAIL_LEDGER_ON})만 `FAILED` 로 확정한다.
   * 나머지는 여전히 갔는지 알 수 없으므로 `PAID` 로 두고 사유만 갱신한다 — 그 갱신이
   * `updatedAt` 을 밀어 다음 임계값까지 재시도를 미룬다.
   *
   * @param id 대상 원장 줄
   * @param cause 전송에서 올라온 오류
   * @returns `FAILED` 로 확정했으면 true
   */
  private async markRemintFailure(
    id: bigint,
    cause: unknown,
  ): Promise<boolean> {
    const failure = cause instanceof AdminTxError ? cause.failure : null;
    const detail = cause instanceof Error ? cause.message : String(cause);
    const confirmed = failure !== null && FAIL_LEDGER_ON.has(failure);

    await this.prisma.pointTransaction
      .update({
        where: { id },
        data: {
          ...(confirmed ? { status: FAILED } : {}),
          failReason: truncate(`REMINT_FAILED: ${detail}`),
        },
      })
      .catch((error: unknown) => {
        // 갱신에 실패하면 `updatedAt` 이 안 밀려 다음 틱에 또 집힌다. 다시 시도할 뿐이라
        // 이중 지급으로는 이어지지 않는다 — 전송이 실패했으므로 체인에 아무것도 없다.
        this.logger.warn(
          `재민팅 실패 기록 실패 — pointTransactionId=${id.toString()} ${String(error)}`,
        );
      });

    this.logger.warn(
      `미전송 충전 재민팅 실패 — pointTransactionId=${id.toString()} ` +
        `failure=${failure ?? 'UNKNOWN'} confirmed=${confirmed}`,
    );

    return confirmed;
  }

  /**
   * 내 포인트 원장 목록을 돌려준다 (완료 기준 ②).
   *
   * **충전과 인출을 한 목록에 담는다.** 화면의 "내역" 표가 두 방향을 한 표로 그리는데
   * (S15P21A503-289), 지금까지 목록 API 는 인출 전용(`GET /users/{userId}/withdrawals`)뿐이라 프론트가
   * 두 소스를 상한까지 받아 로컬에서 합치고 있었다. 그 임시 코드를 걷어내는 것이 이 API 다.
   *
   * ## 축이 넷이고 빠진 축은 "전체" 다
   *
   * `direction`·`status`·`asset`·`q` 가 전부 선택이다. **겹칠 수 없는 조합은 400 이 아니라
   * 빈 목록이다** — `?status=PAID&direction=WITHDRAW` 처럼. 필터 축의 교집합이 비는 것은
   * 오류가 아니고, 한쪽만 400 을 내면 규칙이 둘이 된다.
   *
   * @param user 조회하는 사용자
   * @param query 페이지·필터 조건
   * @returns 원장 페이지 (최신순)
   */
  async listMyPointTransactions(
    user: AuthenticatedUser,
    query: ListMyPointTransactionsQueryDto,
  ): Promise<MyPointTransactionsPageDto> {
    const page = query.page ?? DEFAULT_PAGE;
    const size = query.size ?? DEFAULT_SIZE;

    // 마일리지는 이 표에 줄이 없다 — 원장을 두지 않기로 했고(ADR-0008) 적립은
    // `mileage_grants` 라는 다른 표에 있다. 0건이 오답이 아니라 사실이라 조회하지 않는다.
    // 400 을 주면 화면의 "준비 중" 자리에 오류 카드가 뜬다.
    if (query.asset === MILEAGE) {
      return { items: [], page, size, totalElements: 0, totalPages: 0 };
    }

    const where: Prisma.PointTransactionWhereInput = {
      userId: BigInt(user.userId),
      ...(query.direction === undefined ? {} : { direction: query.direction }),
      ...(query.status === undefined ? {} : { status: query.status }),
      ...buildKeywordFilter(query.q),
    };

    const [rows, totalElements] = await Promise.all([
      this.prisma.pointTransaction.findMany({
        where,
        select: LEDGER_SELECT,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * size,
        take: size,
      }),
      this.prisma.pointTransaction.count({ where }),
    ]);

    return {
      items: rows.map(toLedgerItem),
      page,
      size,
      totalElements,
      // 0건이면 0이다. 1로 두면 화면이 "1페이지 중 1페이지" 라면서 목록은 비게 된다.
      totalPages: Math.ceil(totalElements / size),
    };
  }
}

/**
 * `failReason` 컬럼 폭에 맞춘다. ethers 의 `shortMessage` 는 짧지만 `message` 는 트랜잭션
 * 전체를 붙여 수백 자가 되기도 한다 — 자르지 않으면 **컬럼 폭 초과로 UPDATE 가 던지고**,
 * 원래 알리려던 전송 실패가 5xx 로 뒤덮인다.
 */
function truncate(detail: string): string {
  return detail.length <= FAIL_REASON_MAX
    ? detail
    : detail.slice(0, FAIL_REASON_MAX);
}

/**
 * 검색어를 `where` 조각으로 바꾼다. 빈 검색어면 아무 조건도 만들지 않는다.
 *
 * ## 금액은 **완전 일치**다 — 프론트의 로컬 검색과 다른 점
 *
 * 프론트는 `` `${amount} ${txHash}` `` 문자열에 부분 일치를 걸고 있었다. 같은 판정을 DB 에서
 * 하려면 `CAST(amount AS TEXT) LIKE …` 가 필요한데 `amount` 는 BIGINT 컬럼이고, 그 조건
 * 하나 때문에 이 목록의 조회·집계·페이지네이션을 raw SQL 로 내릴 이유가 없다.
 *
 * 그래서 `100` 으로 `10000` 을 찾는 동작은 사라진다. 검색창 placeholder 가 `10000 또는 0xabc`
 * 라 두 용법은 그대로 덮이고, 금액 부분 일치는 자릿수가 겹치는 줄을 광범위하게 물어 온다.
 *
 * @param raw 검색어. 앞뒤 공백은 여기서 턴다
 * @returns `where` 에 펼칠 조각. 조건이 없으면 빈 객체
 */
function buildKeywordFilter(
  raw: string | undefined,
): Prisma.PointTransactionWhereInput {
  const keyword = raw?.trim();
  if (keyword === undefined || keyword === '') return {};

  // 해시는 대소문자를 섞어 붙여넣는 일이 흔하다. 저장값은 소문자지만 입력을 그대로 믿지 않는다.
  const OR: Prisma.PointTransactionWhereInput[] = [
    { txHash: { contains: keyword, mode: 'insensitive' } },
  ];

  const amount = toAmount(keyword);
  if (amount !== null) OR.push({ amount });

  return { OR };
}

/**
 * 검색어가 금액으로 읽히면 그 값을, 아니면 `null` 을 준다.
 *
 * **범위를 넘으면 조건을 붙이지 않는다.** 자릿수만 보면 통과하는 `99999999999999999999` 를
 * 그대로 넣으면 PostgreSQL `BIGINT` 범위를 벗어나 드라이버가 던지고 **500 이 나간다**
 * (`common/bigint-range.ts`). 검색어는 사용자가 아무거나 치는 칸이라 이 경로가 열려 있다.
 * 조건을 빼면 해시 부분 일치만 남고, 결과는 빈 목록이 된다 — 그것이 사실이다.
 */
function toAmount(keyword: string): bigint | null {
  if (!/^[0-9]+$/.test(keyword)) return null;
  const value = BigInt(keyword);
  return value > MAX_BIGINT ? null : value;
}

/**
 * 원장 줄을 응답 항목으로 옮긴다.
 *
 * `direction` 과 `status` 는 **저장값을 그대로 준다.** 조회 시점 판정을 하지 않는 것이 이
 * API 의 계약이다 — 화면이 보는 상태와 원장이 가진 상태가 갈라지면 안 된다.
 */
function toLedgerItem(row: {
  id: bigint;
  direction: string;
  status: string;
  amount: bigint;
  createdAt: Date;
  chainId: number | null;
  txHash: string | null;
  failReason: string | null;
}): MyPointTransactionItemDto {
  return {
    id: row.id.toString(),
    direction: row.direction as PointDirection,
    status: row.status as PointTransactionStatus,
    amount: row.amount.toString(),
    createdAt: row.createdAt.toISOString(),
    chainId: row.chainId,
    // `null` 을 숨기거나 빈 문자열로 바꾸지 않는다. **NULL 은 "보냈는지 모른다" 라는
    // 정보이고**, 그것을 지우면 복구가 필요한 줄과 정상 대기 줄을 구분할 수 없게 된다.
    txHash: row.txHash,
    failReason: row.failReason,
  };
}

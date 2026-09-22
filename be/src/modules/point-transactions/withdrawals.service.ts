/**
 * @file 포인트 인출 서비스
 * @description 인출 서명 문서를 발급하고, 서명된 요청을 조건부 예약과 함께 접수해 릴레이어로 개별 전송하며, 내 인출 내역을 조회한다.
 * 소각 확정(`COMPLETED`)은 이 서비스가 하지 않는다 — 인덱서가 온체인 `Withdrawn` 로그를 보고 한다.
 */

import { HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  POINT_DIRECTIONS,
  WITHDRAW_STATUSES,
  issueNonce,
  type Eip712Domain,
  type WithdrawSignaturePayload,
  type WithdrawStatus,
} from '@app/shared';
import {
  BALANCE_SELECT,
  availableForWithdraw,
  releaseReservation,
  reserveForWithdraw,
} from '../../balance/ledger';
import { appendNotification } from '../../notifications/notification-log';
import { CHAIN_PORT, type ChainPort } from '../../clients/chain/chain.port';
import {
  RELAYER_TX_PORT,
  RelayerTxError,
  type RelayerTxFailure,
  type RelayerTxPort,
} from '../../clients/chain/relayer-tx.port';
import type { SentTx } from '../../clients/chain/admin-tx.port';
import type { AuthenticatedUser } from '../../common/auth/authenticated-user';
import { MAX_BIGINT } from '../../common/bigint-range';
import type { Env } from '../../common/config/env.schema';
import { AppException } from '../../common/errors/app.exception';
import { ERROR_CODES } from '../../common/errors/codes';
import { PrismaService } from '../../common/prisma/prisma.service';
import { Prisma } from '../../generated/prisma/client';
import type { CreateWithdrawalIntentRequestDto } from './dto/create-withdrawal-intent.request.dto';
import type { CreateWithdrawalIntentResponseDto } from './dto/create-withdrawal-intent.response.dto';
import type { CreateWithdrawalRequestDto } from './dto/create-withdrawal.request.dto';
import type { CreateWithdrawalResponseDto } from './dto/create-withdrawal.response.dto';
import {
  DEFAULT_PAGE,
  DEFAULT_SIZE,
  type ListMyWithdrawalsQueryDto,
} from './dto/list-my-withdrawals.query.dto';
import type {
  MyWithdrawalItemDto,
  MyWithdrawalsPageDto,
} from './dto/my-withdrawals.response.dto';
import {
  buildWithdrawDomain,
  buildWithdrawSigningPayload,
  recoverWithdrawSigner,
} from './withdraw-signature';

// 문자열 리터럴을 직접 쓰지 않는다 — `@app/shared` 가 상태값의 단일 정본이다
// (`point-transactions.service.ts` 와 같은 방식).
const WITHDRAW = POINT_DIRECTIONS[1];
const REQUESTED = WITHDRAW_STATUSES[0];
const FAILED = WITHDRAW_STATUSES[3];

/** `point_transactions.failReason` 이 VarChar(255) 다. */
const FAIL_REASON_MAX = 255;

/**
 * 발급하는 인출 서명의 유효 기간(초).
 *
 * 수령(-196)과 같은 값이다. 서명 → 전송이 한 화면에서 수 초 안에 끝나므로 10분이면 넉넉하다.
 * 환경변수로 빼지 않는다 — 환경마다 달라야 할 이유가 없다(CLAUDE.md §2-2).
 */
const SIGNATURE_TTL_SECONDS = 600;

/**
 * 전송이 **브로드캐스트 전에** 실패한 것이 확실한 사유들. **이 경우에만 예약을 해제한다.**
 *
 * ethers 는 보내기 전에 `eth_estimateGas` 를 부르고, revert 할 트랜잭션이면 거기서 던진다.
 * 가스비 부족도 서명 전에 걸린다. **체인에 아무것도 남지 않았으므로** 잠가 둔 Hard 를
 * 풀어 주는 것이 정확한 결과다.
 *
 * 🔴 **나머지 둘(`NONCE_CONFLICT` · `CHAIN_UNREACHABLE`)에서 해제하면 안 된다.** 갔는지
 * 알 수 없는데 잠금을 풀어 주면, 실제로 소각이 성사됐을 때 **체인에는 없는 포인트를 DB 가
 * 쓸 수 있다고 답한다.** 그 포인트로 베팅하면 컨트랙트가 거절하고, 그때는 이미 원인을
 * 추적할 수 없다. 그래서 예약을 유지한 채 `REQUESTED` 로 남긴다 —
 *
 * | 실제로는 | 무슨 일이 일어나나 |
 * |---|---|
 * | 나갔다 | 인덱서가 `Withdrawn` 의 논스로 그 줄을 찾아 `COMPLETED` — **자가 복구된다** |
 * | 안 나갔다 | 로그가 오지 않아 `REQUESTED` + `txHash` NULL 로 잔류한다 |
 *
 * 두 번째는 사용자가 스스로 풀 수 없다. **그 줄을 걷어 가는 것이
 * {@link WithdrawalsService.recoverStrandedWithdrawals} 다** — 컨트랙트에 논스 소비 여부를
 * 직접 물어 판별한다.
 *
 * 충전의 `FAIL_LEDGER_ON` 과 같은 분류다(`point-transactions.service.ts`).
 */
const RESTORE_ON: ReadonlySet<RelayerTxFailure> = new Set([
  'REVERTED',
  'INSUFFICIENT_GAS_FUNDS',
]);

/** 복구 루틴이 한 틱에 훑는 상한. 충전 복구(S15P21A503-303)와 같은 값이다. */
const RECOVER_BATCH_SIZE = 20;

/** {@link WithdrawalsService.recoverStrandedWithdrawals} 의 한 틱 결과. */
export interface WithdrawalRecoveryResult {
  /** 임계값을 넘겨 훑은 건수 */
  scanned: number;
  /** 안 나간 것이 확인되어 예약을 해제한 건수 */
  restored: number;
  /** 실제로는 소각이 성사돼 있어 손대지 않은 건수 — **인덱서가 밀렸다는 신호다** */
  pendingOnChain: number;
}

/** {@link WithdrawalsService.drainQueuedWithdrawals} 의 한 틱 결과 (S15P21A503-609). */
export interface WithdrawalDrainResult {
  /** 후보로 집은 건수 */
  scanned: number;
  /** 릴레이어로 내보낸 건수 */
  sent: number;
  /** 서명 마감이 지나 보내지 않고 예약을 푼 건수 */
  expired: number;
}

/**
 * 서명 마감이 지나 배출하지 못한 건의 사유 (S15P21A503-609).
 *
 * 🔴 **`@app/shared` 의 상태 목록을 늘리지 않는다.** `FAILED` 를 그대로 쓰고 사유로만
 * 가른다 — 상태를 늘리면 FE 가 모르는 값이 화면에 도달하고, `statuses.ts` 머리말이
 * *"쓰는 코드를 함께 넣어라"* 로 경고한 자리이기도 하다(423 사고 이력).
 */
const SIGNATURE_EXPIRED_REASON =
  '서명 마감이 지나 전송하지 못했습니다. 다시 요청해 주세요.';

/** 목록·단건이 공유하는 조회 모양. 두 응답이 같은 DTO 를 쓰므로 select 도 하나다. */
const WITHDRAWAL_SELECT = {
  id: true,
  status: true,
  amount: true,
  createdAt: true,
  chainId: true,
  txHash: true,
  failReason: true,
  // 회수 예정 시각(`recoverBy`)의 재료다 (S15P21A503-613). 접수 때만 채워지므로
  // 충전 줄이나 옛 줄에서는 NULL 일 수 있다.
  deadline: true,
} as const;

/**
 * 포인트 인출 서비스.
 */
@Injectable()
export class WithdrawalsService {
  private readonly logger = new Logger(WithdrawalsService.name);

  /** 서명 도메인. 배포마다 바뀌지 않으므로 기동 시 한 번 만든다. */
  private readonly domain: Eip712Domain;

  /** 논스 조회에 쓸 마켓 주소. mock 모드에서는 자리표시자다. */
  private readonly marketAddress: string;

  /** 한 배출 틱이 다룰 최대 건수 (S15P21A503-609, 완료 기준 ②) */
  private readonly sendBatchSize: number;

  constructor(
    private readonly prisma: PrismaService,
    @Inject(RELAYER_TX_PORT) private readonly relayerTx: RelayerTxPort,
    @Inject(CHAIN_PORT) private readonly chain: ChainPort,
    private readonly config: ConfigService<Env, true>,
  ) {
    this.domain = buildWithdrawDomain(
      config.get('CHAIN_ID', { infer: true }),
      config.get('CHAIN_MARKET_ADDRESS', { infer: true }),
    );
    this.sendBatchSize = config.get('WITHDRAW_SEND_BATCH_SIZE', {
      infer: true,
    });
    // 서명 도메인과 같은 주소를 쓴다. 갈라지면 서명은 A 컨트랙트로 만들고 논스는 B 에
    // 물어보는 셈이 된다.
    this.marketAddress = this.domain.verifyingContract;
  }

  /**
   * 인출 서명 문서를 발급한다 (Slice 1.8.1, 완료 기준 ①).
   *
   * **DB 에 아무것도 쓰지 않는다. 잔액도 아직 그대로다.** 논스도 저장하지 않는다 — 발급만
   * 받고 서명하지 않으면 남는 것이 없어야 한다. 예약은 접수({@link createWithdrawal})가 한다.
   *
   * 여기서 도는 잔액 검사는 **헛서명을 막기 위한 빠른 실패**다. 지갑 창을 띄우고 승인한 뒤에
   * 422 를 받는 것보다 그 전에 막는 편이 낫다. 진짜 판정은 접수의 조건부 갱신이다.
   *
   * @param user 인출하는 사용자
   * @param request 인출 금액
   * @returns 지갑에 그대로 넘길 수 있는 EIP-712 서명 문서
   * @throws {AppException} 422 WITHDRAW_AMOUNT_INVALID 금액이 담을 수 있는 범위를 넘을 때
   * @throws {AppException} 422 WITHDRAW_INSUFFICIENT_BALANCE 포인트가 모자랄 때
   */
  async createIntent(
    user: AuthenticatedUser,
    request: CreateWithdrawalIntentRequestDto,
  ): Promise<CreateWithdrawalIntentResponseDto> {
    const amount = this.toAmount(request.amount);

    await this.assertBalance(BigInt(user.userId), amount);

    return buildWithdrawSigningPayload(this.domain, {
      // 남의 지갑으로 발급할 수 없다. 요청 본문에 주소가 없는 것이 그 보장이다.
      account: user.walletAddress,
      // 받은 문자열이 아니라 정규화한 값을 싣는다. 접수 때 이 값으로 서명자를 복원하므로
      // 발급·접수·체인 셋이 같은 표기를 봐야 한다.
      amount: amount.toString(),
      // 임의 uint256. 컨트랙트가 비트맵으로 사용 여부만 본다(-183).
      // **인출마다 새 값이어야 한다** — 재사용을 막는 것이 이 논스 하나뿐이다.
      nonce: issueNonce(),
      deadline: Math.floor(Date.now() / 1000) + SIGNATURE_TTL_SECONDS,
    });
  }

  /**
   * 서명된 인출을 **접수만** 한다. 전송은 워커가 한다 (S15P21A503-609).
   *
   * ## 순서가 설계다
   *
   * ```
   * ① 서명 검증                       ← 헛되이 잔액을 건드리지 않는다
   * ② [한 트랜잭션] 원장 줄 INSERT(REQUESTED) + 조건부 예약
   * ③ 즉시 응답 (chainId·txHash 는 null — 아직 안 보냈다)
   *        ⋯ withdrawal-send.worker 가 배출 ⋯
   * ④ relayerTx.withdrawFor(...) → UPDATE chainId · txHash
   *        ⋯ 채굴 ⋯
   * ⑤ 인덱서가 Withdrawn 을 보고 그 줄을 COMPLETED — **잔액은 여기서 준다**
   * ```
   *
   * 🔴 **③이 ④보다 먼저인 것이 609 가 바꾼 전부다.** 예전에는 요청 안에서 보냈고, 그
   * 대기가 그대로 HTTP 응답 지연이 됐다.
   *
   * 🔴 **⑥이 잔액이 실제로 줄어드는 유일한 지점이다** (S15P21A503-355).
   * `indexer/handlers/withdraw.ts` 가 `hardBalance` 와 `hardReserved` 를 같은 값만큼 함께
   * 줄인다. 접수(②)는 총액을 건드리지 않고 그만큼을 잠가 **가용 인출액만** 줄인다.
   *
   * **②가 ③보다 먼저다.** 반대로 하면 이미 나간 소각을 되돌릴 수 없는 상태에서 예약이
   * 실패할 수 있다 — 체인에서는 사라졌는데 가용 인출액은 그대로인 포인트가 남는다.
   * 충전이 원장 줄을 민팅보다 먼저 넣은 것과 같은 판단이다.
   *
   * **예약과 INSERT 가 한 트랜잭션이다.** 갈라지면 *"가용액은 줄었는데 인출 기록이 없는"*
   * 줄이 남고, 그건 사용자 입장에서 돈이 묶인 채 사라진 것이다.
   *
   * @param user 인출하는 사용자
   * @param request 서명 재료 발급 응답을 그대로 실은 접수 요청
   * @returns 접수된 인출 원장 줄과 전송 결과
   * @throws {AppException} 400 VALIDATION_FAILED 만료된 `deadline` 일 때
   * @throws {AppException} 400 SIGNATURE_INVALID 서명자가 바인딩 지갑과 다를 때
   * @throws {AppException} 422 WITHDRAW_AMOUNT_INVALID · WITHDRAW_INSUFFICIENT_BALANCE
   * @throws {AppException} 409 WITHDRAW_CHAIN_REJECTED · 502 CHAIN_SEND_FAILED
   */
  async createWithdrawal(
    user: AuthenticatedUser,
    request: CreateWithdrawalRequestDto,
  ): Promise<CreateWithdrawalResponseDto> {
    const amount = this.toAmount(request.amount);

    this.assertNotExpired(request.deadline);

    const message: WithdrawSignaturePayload = {
      account: user.walletAddress,
      // 🔴 **요청이 보낸 금액 그대로 복원한다.** 여기서 다른 값을 쓰면 검증이 통과해도
      // 체인에 보내는 값과 갈라진다. 아래 전송도 같은 `amount` 를 쓴다.
      amount: amount.toString(),
      nonce: request.nonce,
      deadline: request.deadline,
    };

    // 컨트랙트가 할 계산을 미리 한다(`withdrawFor` ②서명 검사). 여기서 걸러내지 않으면
    // 릴레이어 가스를 태우고 되돌아온다.
    if (
      recoverWithdrawSigner(this.domain, message, request.signature) !==
      user.walletAddress
    ) {
      throw new AppException(
        ERROR_CODES.SIGNATURE_INVALID,
        HttpStatus.BAD_REQUEST,
        '서명을 확인할 수 없습니다.',
      );
    }

    let withdrawal: { id: bigint; status: string };
    try {
      withdrawal = await this.reserveAndInsert(
        BigInt(user.userId),
        amount,
        request,
      );
    } catch (cause) {
      throw this.toInsertError(cause);
    }

    // 🔴 **여기서 보내지 않는다** (S15P21A503-609). 접수까지가 요청의 몫이고, 전송은
    // `withdrawal-send.worker.ts` 가 배출한다.
    //
    // 예전에는 이 자리에서 `relayerTx.withdrawFor` 를 불렀다. 그러면 동시 사용자 수만큼
    // 전송이 한꺼번에 나가고, 백오프를 넣어도 그 대기가 **그대로 HTTP 응답 지연**이 되어
    // nginx 기본 타임아웃(60초)에 걸린다.
    //
    // ⚠️ **응답 규약은 안 바뀐다.** `chainId`·`txHash` 가 이미 `nullable` 이고
    // (`CreateWithdrawalResponseDto`), 화면도 접수 뒤 `id` 로 단건 조회를 폴링한다
    // (`my-withdrawals.controller.ts` 의 `@Get(':id')`). 접수 시점에 둘이 `null` 인 것은
    // *"아직 안 보냈다"* 를 그대로 말한다.
    return {
      id: withdrawal.id.toString(),
      // 방금 이 서비스가 공유 상수로 넣은 값이라 다시 검사하지 않는다.
      status: withdrawal.status as WithdrawStatus,
      amount: amount.toString(),
      chainId: null,
      txHash: null,
    };
  }

  /**
   * 내 인출 내역 목록을 돌려준다 (완료 기준 ⑥).
   *
   * @param user 조회하는 사용자
   * @param query 페이지 조건
   * @returns 인출 내역 페이지
   */
  async listMyWithdrawals(
    user: AuthenticatedUser,
    query: ListMyWithdrawalsQueryDto,
  ): Promise<MyWithdrawalsPageDto> {
    const page = query.page ?? DEFAULT_PAGE;
    const size = query.size ?? DEFAULT_SIZE;
    // `direction` 으로 좁힌다 — 같은 테이블의 충전 줄은 상태 집합이 달라(`PAID` 가 있고
    // `BURNED` 가 없다) 인출 응답으로 내보내면 화면이 모르는 값을 받는다.
    const where = { userId: BigInt(user.userId), direction: WITHDRAW };

    const [rows, totalElements] = await Promise.all([
      this.prisma.pointTransaction.findMany({
        where,
        select: WITHDRAWAL_SELECT,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * size,
        take: size,
      }),
      this.prisma.pointTransaction.count({ where }),
    ]);

    return {
      items: rows.map(toWithdrawalItem),
      page,
      size,
      totalElements,
      // 0건이면 0이다. 1로 두면 화면이 "1페이지 중 1페이지" 라면서 목록은 비게 된다.
      totalPages: Math.ceil(totalElements / size),
    };
  }

  /**
   * 내 인출 건 하나를 돌려준다. **화면의 확정 폴링이 부르는 자리다.**
   *
   * {@link createWithdrawal} 은 소각이 확정되기 전에 응답하므로 `status` 가 늘 `REQUESTED`
   * 다. 확정은 인덱서가 `Withdrawn` 을 읽을 때 일어나고 API 는 그 시점을 모른다 — 그 뒤를
   * 알려면 같은 줄을 다시 읽는 수밖에 없다.
   *
   * ## 소유자가 아니면 403 이 아니라 404 다
   *
   * `id` 는 연속된 정수라 남의 번호를 찍어 보기 쉽다. 403 은 *"그 번호의 인출이 존재한다"* 를
   * 알려주는 셈이라, 남의 인출 유무와 대략의 인출량을 훑을 수 있다. 그래서 없는 줄과 남의
   * 줄이 **구분되지 않게** 같은 404 를 준다 — 조건을 분기하지 않고 `where` 에 함께 넣는
   * 것으로 그 구분이 애초에 생기지 않게 했다(충전 단건과 같은 규칙).
   *
   * @param user 조회하는 사용자
   * @param rawId 인출 원장 줄의 ID
   * @returns 인출 내역 한 건
   * @throws {AppException} 404 NOT_FOUND 없는 줄이거나 내 줄이 아닐 때
   */
  async getMyWithdrawal(
    user: AuthenticatedUser,
    rawId: string,
  ): Promise<MyWithdrawalItemDto> {
    const id = BigInt(rawId);

    // 컬럼이 담을 수 없는 값은 가리킬 수 있는 줄이 아예 없다. 조회에 그대로 넣으면
    // 드라이버가 던져 500 이 된다.
    if (id > MAX_BIGINT) throw notFound();

    const row = await this.prisma.pointTransaction.findFirst({
      where: { id, userId: BigInt(user.userId), direction: WITHDRAW },
      select: WITHDRAWAL_SELECT,
    });

    if (row === null) throw notFound();

    return toWithdrawalItem(row);
  }

  /**
   * 접수만 된 인출을 릴레이어로 배출한다 (S15P21A503-609).
   *
   * ## 왜 요청이 아니라 여기서 보내나
   *
   * 예전에는 `createWithdrawal` 안에서 보냈다. 그러면 동시 사용자 수만큼 전송이 한꺼번에
   * 나가고, 백오프를 넣어도 그 대기가 **그대로 HTTP 응답 지연**이 되어 nginx 기본
   * 타임아웃(60초)에 걸린다.
   *
   * ## 🔴 충전 민팅 큐와 **정책이 같을 수 없다**
   *
   * 충전은 백엔드가 서명하므로 늦어지면 다시 보내면 된다. **인출은 사용자 서명이고
   * `deadline` 이 10분이다** — 그 안에 못 보내면 그 접수는 죽고, 사용자가 새로 서명해야
   * 한다. 그래서 이 배출기는 *"밀리면 나중에"* 가 아니라 **마감 안에 보내거나, 마감이
   * 지났으면 즉시 풀어 준다.**
   *
   * ⚠️ **마감이 지난 줄을 보내면 안 된다.** 컨트랙트가 되돌리고 릴레이어 가스만 탄다.
   *
   * ## 복구 루틴과 겹치지 않는 이유
   *
   * {@link recoverStrandedWithdrawals} 도 `REQUESTED` + `txHash` NULL 을 본다. 겹치면
   * **복구가 예약을 푸는 사이 이 배출기가 그 줄을 보내** 포인트가 풀린 채 소각이 나간다.
   *
   * 시간 창이 갈린다 — 이 배출기는 마감(10분) 안쪽을 다루고, 복구는 `updatedAt` 이
   * `WITHDRAW_RECOVER_AFTER_MINUTES`(기본 **30분**)보다 오래된 줄만 집는다. 서명이 살아
   * 있는 동안은 복구가 손대지 않고, 복구가 손댈 무렵엔 이미 마감이 지나 이 배출기가
   * 만료로 정리한 뒤다.
   *
   * 그리고 **양쪽 다 조건부 갱신**이라 창이 어긋나도 한쪽만 성공한다.
   *
   * @param now 기준 시각 (테스트 주입점)
   * @returns 훑은 건수와 전송·만료 건수
   */
  async drainQueuedWithdrawals(
    now: Date = new Date(),
  ): Promise<WithdrawalDrainResult> {
    const result: WithdrawalDrainResult = { scanned: 0, sent: 0, expired: 0 };

    const rows = await this.prisma.pointTransaction.findMany({
      where: { direction: WITHDRAW, status: REQUESTED, txHash: null },
      // 먼저 접수된 것부터. 마감이 먼저 오는 줄이 뒤로 밀리지 않는다.
      orderBy: { createdAt: 'asc' },
      take: this.sendBatchSize,
      select: {
        id: true,
        amount: true,
        nonce: true,
        deadline: true,
        signature: true,
        user: { select: { walletAddress: true } },
      },
    });

    for (const row of rows) {
      result.scanned += 1;

      // 🔴 접수는 이 셋을 항상 채운다. 없다면 인출 줄이 아니거나 데이터가 깨진 것이라
      // 보내지 않는다 — 모르는 값으로 서명을 만들어 보낼 수는 없다.
      if (
        row.deadline === null ||
        row.signature === null ||
        row.nonce === null
      ) {
        this.logger.error(
          `인출 배출 불가 — 서명 재료가 없다 pointTransactionId=${row.id.toString()}`,
        );
        continue;
      }

      if (row.deadline.getTime() <= now.getTime()) {
        // 보내 봐야 컨트랙트가 되돌린다. 잠긴 가용 인출액을 바로 풀어 준다.
        await this.restore(row.id, row.amount, SIGNATURE_EXPIRED_REASON);
        result.expired += 1;
        continue;
      }

      // 🔴 위 가드는 `row.nonce` 같은 **속성 접근**만 좁힌다. 객체를 통째로 넘기면
      // 그 좁힘이 따라가지 않으므로 여기서 명시적으로 풀어 준다.
      const sent = await this.sendQueued({
        id: row.id,
        amount: row.amount,
        nonce: row.nonce,
        deadline: row.deadline,
        signature: row.signature,
        user: row.user,
      });
      if (sent) result.sent += 1;
    }

    return result;
  }

  /**
   * 배출 한 건을 보낸다. **던지지 않는다** — 한 줄의 실패가 나머지 배출을 막으면 안 된다.
   *
   * 실패 판정은 요청 경로와 같은 표를 쓴다({@link RESTORE_ON}).
   *
   * - **확정 실패**(되돌림·가스 부족) → 예약을 풀고 `FAILED`. 체인에 아무것도 안 갔다
   * - **그 밖**(갔는지 모름) → 🔴 **아무것도 안 한다.** `REQUESTED` + `txHash` NULL 로
   *   남겨 두면 다음 틱이 다시 집고, 마감이 지나면 만료로, 그래도 남으면 복구 루틴이
   *   체인에 직접 물어 판정한다. 여기서 되돌리면 이미 나간 소각을 되살리는 셈이다
   *
   * @returns 보냈으면 `true`
   */
  private async sendQueued(row: {
    id: bigint;
    amount: bigint;
    nonce: string;
    deadline: Date;
    signature: string;
    user: { walletAddress: string };
  }): Promise<boolean> {
    let sent: SentTx;
    try {
      sent = await this.relayerTx.withdrawFor({
        account: row.user.walletAddress,
        amount: row.amount,
        nonce: row.nonce,
        deadline: row.deadline,
        signature: row.signature,
      });
    } catch (cause) {
      if (cause instanceof RelayerTxError && RESTORE_ON.has(cause.failure)) {
        await this.restore(
          row.id,
          row.amount,
          cause.detail ?? '체인이 인출 요청을 거절했습니다.',
        );
      } else {
        this.logger.warn(
          `인출 배출 보류 — 전송 결과 불명 pointTransactionId=${row.id.toString()} ` +
            `${String(cause)}`,
        );
      }
      return false;
    }

    await this.recordSentTx(row.id, sent);
    return true;
  }

  /**
   * 전송 결과가 불명인 채로 오래 남은 인출 건을 판별해 예약을 해제한다 (완료 기준 ⑤).
   *
   * ## 충전 복구와 방법이 다르다
   *
   * 충전(`charge-mint.worker.ts`, S15P21A503-303 · 357)은 **민팅을 재전송**해서 푼다 —
   * 백엔드가 직접 서명하므로 언제든 다시 보낼 수 있다. **인출은 재전송할 수 없다.**
   * 사용자 서명의 `deadline` 이 10분이라, 임계값을 넘길 무렵엔 이미 만료돼 있다.
   * 다시 하려면 사용자가 새로 서명해야 한다.
   *
   * 대신 **판별이 훨씬 확실하다.** 논스는 `withdrawFor` 가 성공했을 때만 소비되므로
   * (실패하면 트랜잭션 전체가 되돌아가 비트도 풀린다), 컨트랙트에 한 번 물어보면 끝난다.
   * 충전 쪽은 S15P21A503-357 이 서명본을 영속화해 **같은 트랜잭션을 다시 보내는 것**으로
   * 그 불확실성을 우회했다 — 인출은 그 우회가 불가능해서 조회로 답한다.
   *
   * ## 무엇을 후보로 보는가
   *
   * `REQUESTED` + **`txHash` NULL** + `updatedAt` 이 임계값보다 오래된 줄이다.
   *
   * 🔴 **`txHash` 가 있는 줄은 건드리지 않는다.** 전송이 성공했다는 뜻이고, 그 줄이 아직
   * `REQUESTED` 인 것은 **인덱서가 밀린 문제**다. 잔액을 되돌리면 이미 태운 포인트를
   * 되살리는 셈이 된다. 그쪽은 인덱서 리플레이로 푼다.
   *
   * `createdAt` 이 아니라 `updatedAt` 을 보는 이유도 충전과 같다 — 고정값이면 한 번 임계를
   * 넘긴 줄이 매 틱 영원히 후보가 된다.
   *
   * @param now 기준 시각 (테스트 주입점)
   * @returns 훑은 건수와 복구·보류 건수
   */
  async recoverStrandedWithdrawals(
    now: Date = new Date(),
  ): Promise<WithdrawalRecoveryResult> {
    const minutes = this.config.get('WITHDRAW_RECOVER_AFTER_MINUTES', {
      infer: true,
    });
    const threshold = new Date(now.getTime() - minutes * 60_000);

    const stale = await this.prisma.pointTransaction.findMany({
      where: {
        direction: WITHDRAW,
        status: REQUESTED,
        txHash: null,
        updatedAt: { lte: threshold },
      },
      orderBy: { updatedAt: 'asc' },
      take: RECOVER_BATCH_SIZE,
      select: {
        id: true,
        amount: true,
        nonce: true,
        // 원장에 지갑 컬럼이 없다. 가입 때 바인딩되고 변경 API 가 없어 그 시점 주소가 곧 현재 주소다.
        user: { select: { walletAddress: true } },
      },
    });

    let restored = 0;
    let pendingOnChain = 0;

    for (const row of stale) {
      // 논스가 없는 줄은 있을 수 없다(접수가 항상 채운다). 그래도 조회를 건너뛴다 —
      // 빈 문자열로 물어보면 `BigInt('')` 가 던져 나머지 후보까지 막힌다.
      if (row.nonce === null) continue;

      // 건별로 감싼다. 한 건의 체인 오류가 나머지 후보를 막지 않게 한다.
      try {
        // 🔴 `'pending'` 이다 (S15P21A503-443). `latest` 로 물으면 **멤풀에 떠 있는
        // 소각을 "안 갔다" 로 답하고**, 아래에서 예약을 풀어 버린다 — 그 트랜잭션이
        // 뒤늦게 착지하면 원장과 체인이 어긋난다(감사 WD-03).
        //
        // ⚠️ `pending` 도 확정은 아니다. 공개 RPC 로드밸런싱 때문에 그 tx 를 못 본 노드에
        // 걸리면 여전히 `false` 다. 창이 좁아질 뿐이고, 남은 창은 인덱서가 닫는다 —
        // 소각 로그가 오면 그 줄은 어차피 `COMPLETED` 로 간다.
        const used = await this.chain.isNonceUsed(
          this.marketAddress,
          row.user.walletAddress,
          row.nonce,
          'pending',
        );

        if (used) {
          // 소각은 성사됐다. 원장이 `REQUESTED` 인 것은 인덱서가 밀렸다는 뜻이라
          // **여기서 손대면 안 된다** — 로그가 도착하면 그쪽이 `COMPLETED` 로 넘긴다.
          pendingOnChain += 1;
          continue;
        }

        await this.restore(
          row.id,
          row.amount,
          '전송되지 않아 인출을 취소했습니다.',
        );
        restored += 1;
        this.logger.warn(
          `미전송 인출 복구 — pointTransactionId=${row.id.toString()} ` +
            `amount=${row.amount.toString()} nonce=${row.nonce}`,
        );
      } catch (error: unknown) {
        // 조회 실패는 체인 사정이다. 아무것도 바꾸지 않고 다음 틱에 다시 본다 —
        // **판별하지 못한 줄을 복구하면 안 된다.**
        this.logger.error(
          `인출 논스 조회 실패 — pointTransactionId=${row.id.toString()} ${String(error)}`,
        );
      }
    }

    return { scanned: stale.length, restored, pendingOnChain };
  }

  /**
   * 원장 줄을 만들고 Hard 를 예약한다. **완료 기준 ②가 이것이다.**
   *
   * 🔴 **판정과 예약이 한 문장이어야 한다.** 읽고 비교한 뒤 쓰면 동시 요청 둘이 같은 잔액을
   * 읽어 **둘 다 통과한다.** 베팅 접수(S15P21A503-185)가 같은 장치를 쓴다.
   *
   * 체인 컬럼 넷 중 `logIndex` · `blockNumber` 는 **끝까지 비워 둔다.** 그 좌표를 적는 행위가
   * 확정 핸들러에게 *"이 소각 로그를 이미 반영했다"* 는 표시이고, API 가 미리 채우면 그 멱등
   * 가드가 오작동한다.
   *
   * @param userId 인출하는 사용자
   * @param amount 인출 금액
   * @param request 접수 요청
   * @returns 만들어진 원장 줄
   * @throws {AppException} 422 WITHDRAW_INSUFFICIENT_BALANCE
   */
  private async reserveAndInsert(
    userId: bigint,
    amount: bigint,
    request: CreateWithdrawalRequestDto,
  ): Promise<{ id: bigint; status: string }> {
    return this.prisma.$transaction(async (tx) => {
      // 예약과 같은 트랜잭션이다. 되감기면 예약도 줄도 남지 않는다.
      const row = await tx.pointTransaction.create({
        data: {
          userId,
          direction: WITHDRAW,
          amount,
          status: REQUESTED,
          signature: request.signature,
          // 받은 문자열을 그대로 넣지 않는다. 확정 핸들러는 체인 로그의 논스를
          // `BigInt(...).toString()` 으로 정규화해 대조하므로 저장값도 같은 정규형이어야
          // 한다(베팅 접수와 같은 판단).
          nonce: BigInt(request.nonce).toString(),
          deadline: new Date(request.deadline * 1000),
        },
        select: { id: true, status: true },
      });

      // 🔴 **인출은 Hard 만 예약한다** (S15P21A503-355). Soft 는 체인에 아직 없는
      // 포인트라 소각할 수 없다 — 쓰려 들면 컨트랙트가 되돌린다.
      //
      // 접수는 차감하지 않는다. 잔액이 실제로 주는 것은 소각 확정
      // (`indexer/handlers/withdraw.ts`) 하나뿐이고, 실패는 예약을 해제한다.
      const reserved = await reserveForWithdraw(tx, userId, row.id, amount);

      if (!reserved.ok) {
        throw new AppException(
          ERROR_CODES.WITHDRAW_INSUFFICIENT_BALANCE,
          HttpStatus.UNPROCESSABLE_ENTITY,
          '포인트가 부족합니다.',
        );
      }

      return row;
    });
  }

  /**
   * 전송한 소각 트랜잭션의 해시를 원장에 남긴다.
   *
   * ## 실패를 삼킨다
   *
   * 이것은 DB 쿼리이고, 여기서 실패한다는 것은 커넥션·타임아웃 같은 **DB 사정**이라는 뜻이다.
   * 그런데 이 시점에 소각은 **이미 체인에 나갔다.** 에러로 응답하면 실제로 성사된 인출을
   * 실패로 보고하게 되고, 사용자는 가용 인출액이 줄어든 채 실패 안내를 본다.
   *
   * 삼켰을 때 남는 것은 **해시가 빈 `REQUESTED` 줄 한 줄**이고, 소각 확정에는 아무 영향이
   * 없다 — 확정 핸들러는 논스로 짝을 찾지 해시로 찾지 않는다.
   *
   * @param id 원장 줄 ID
   * @param sent 전송 결과
   */
  private async recordSentTx(id: bigint, sent: SentTx): Promise<void> {
    await this.prisma.pointTransaction
      .update({
        where: { id },
        data: { chainId: sent.chainId, txHash: sent.txHash },
      })
      .catch((error: unknown) => {
        this.logger.warn(
          `소각 트랜잭션 해시 기록 실패 — pointTransactionId=${id.toString()} ` +
            `txHash=${sent.txHash} ${String(error)}`,
        );
      });
  }

  /**
   * 접수 INSERT 가 UNIQUE 에 걸렸을 때 409 로 옮긴다 (S15P21A503-446).
   *
   * 🔴 **이 자리가 인덱서를 지킨다.** 같은 논스로 두 줄이 생기면 소각 로그 하나가 두 줄을
   * 동시에 물어 **같은 온체인 좌표**를 쓰고, 그 순간 `UNIQUE(chainId, txHash, logIndex)` 를
   * 위반해 인덱서 틱 전체가 롤백된다 — 커서가 서면 인출만이 아니라 충전 확정·베팅 확정·
   * 정산·수령이 전부 멈춘다. 온체인 `NonceAlreadyUsed` 는 **두 줄이 생긴 뒤**에야 걸리므로
   * 그것으로는 늦다.
   *
   * **어느 제약인지 되물을 필요가 없다.** 인출 INSERT 가 걸릴 수 있는 UNIQUE 는
   * `(userId, nonce)` 하나뿐이다 —
   *
   * | UNIQUE | 인출 접수 시점의 값 | 걸리나 |
   * |---|---|---|
   * | `paymentId` | NULL (충전 전용) | ✗ NULL 은 서로 다르다 |
   * | `(chainId, txHash, logIndex)` | 전부 NULL ({@link reserveAndInsert} 가 비워 둔다) | ✗ |
   * | `(userId, nonce)` | 둘 다 채워진다 | **✓ 이것뿐** |
   *
   * ⚠️ **UNIQUE 가 늘면 이 단정이 틀려진다.** 그때는 `bets.service.ts` 의 `toInsertError`
   * 처럼 DB 에 되물어 갈라야 한다. 위 표가 그 판단의 근거다.
   *
   * @param cause 접수 트랜잭션이 던진 오류
   * @returns 옮겨 담은 예외. UNIQUE 위반이 아니면 원래 오류를 그대로 돌려준다
   */
  private toInsertError(cause: unknown): unknown {
    if (
      !(cause instanceof Prisma.PrismaClientKnownRequestError) ||
      cause.code !== 'P2002'
    ) {
      return cause;
    }

    return new AppException(
      ERROR_CODES.WITHDRAW_NONCE_DUPLICATED,
      HttpStatus.CONFLICT,
      '이미 사용된 서명입니다. 서명 재료를 다시 받아 주세요.',
    );
  }

  /**
   * 전송 실패를 응답으로 옮긴다. **예약을 해제할지도 여기서 정한다** ({@link RESTORE_ON}).
   *
   * @param cause 릴레이어가 던진 오류
   * @param id 원장 줄 ID
   * @param amount 로그에 남길 예약 금액
   * @returns 옮겨 담은 예외. 릴레이어 오류가 아니면 원래 오류를 그대로 돌려준다
   */
  private async toSendError(
    cause: unknown,
    id: bigint,
    amount: bigint,
  ): Promise<unknown> {
    if (!(cause instanceof RelayerTxError)) return cause;

    if (!RESTORE_ON.has(cause.failure)) {
      // 갔는지 모르므로 예약을 유지하고 `REQUESTED` 로 남긴다 ({@link RESTORE_ON} 의 표).
      return new AppException(
        ERROR_CODES.CHAIN_SEND_FAILED,
        HttpStatus.BAD_GATEWAY,
        '체인에 인출 요청을 보내지 못했습니다.',
        { failure: cause.failure },
      );
    }

    await this.restore(
      id,
      amount,
      cause.detail ?? '체인이 인출 요청을 거절했습니다.',
    );

    if (cause.failure === 'REVERTED') {
      // 리소스 상태 때문에 되돌아온 것이다(같은 논스 재사용, 온체인 잔액과의 짧은 시차).
      // `api_convention` §2 의 *"리소스 상태 때문이면 409"* 를 따른다.
      return new AppException(
        ERROR_CODES.WITHDRAW_CHAIN_REJECTED,
        HttpStatus.CONFLICT,
        '체인이 인출 요청을 거절했습니다.',
        { failure: cause.failure, detail: cause.detail },
      );
    }

    // 가스가 마른 것은 서비스 사정이지 사용자 잘못이 아니다.
    return new AppException(
      ERROR_CODES.CHAIN_SEND_FAILED,
      HttpStatus.BAD_GATEWAY,
      '체인에 인출 요청을 보내지 못했습니다.',
      { failure: cause.failure },
    );
  }

  /**
   * 잠가 둔 Hard 예약을 풀고 원장 줄을 `FAILED` 로 확정한 뒤, 사용자 앞으로 알림을 남긴다
   * (완료 기준 ⑤ · S15P21A503-892).
   *
   * **셋이 한 트랜잭션이다.** 갈라지면 *"예약은 풀렸는데 줄은 `REQUESTED`"* 이거나 그 반대가
   * 되어, 나중에 어느 쪽이 사실인지 판별할 수 없다. 알림도 같다 — 줄만 접히고 알림이 없으면
   * 사용자는 자기 인출이 죽은 것을 모른다.
   *
   * **전이는 조건부다** — `REQUESTED` 인 줄만 접는다. 이미 접혔거나 확정된 줄에는 아무것도
   * 하지 않는다(아래 주석). 호출자가 둘 이상이고 그중 하나는 체인 조회를 기다린 뒤 도착한다.
   *
   * 실패해도 던지지 않는다 — 원래 알리려던 전송 실패를 복구 실패가 덮으면 사용자는 원인을
   * 알 수 없게 된다. 남는 것은 예약이 걸린 채 `REQUESTED` 인 줄이고, 그건 전송 성패 불명인
   * 줄과 같은 모양이라 후속 복구 루틴이 같은 방법으로 걷어 간다.
   *
   * @param id 원장 줄 ID
   * @param amount 로그에 남길 예약 금액
   * @param detail 실패 사유 원문
   */
  private async restore(
    id: bigint,
    amount: bigint,
    detail: string,
  ): Promise<void> {
    await this.prisma
      .$transaction(async (tx) => {
        // 🔴 **조건부 전이다** (S15P21A503-892). 판단과 쓰기를 한 문장으로 합치고 바뀐 행
        // 수로 최초 처리 여부를 가른다 — `Withdrawn` 핸들러가 반대 방향에 건 자물쇠와 같은
        // 방식이고(`handlers/withdraw.ts`), {@link drainQueuedWithdrawals} 의
        // *"양쪽 다 조건부 갱신"* 이 이것을 말한다.
        //
        // 무조건 `update` 였을 때 두 가지가 열려 있었다.
        //
        // 1. **배출기와 복구기가 같은 줄을 함께 집는 창.** 둘은 서로 다른 스케줄러라 각자의
        //    `isRunning` 이 상대를 막지 못한다. 마감(10분)도 지나고 복구 임계값(30분)도
        //    넘긴 줄 — 30분 넘게 죽어 있다가 재기동할 때 생긴다 — 은 양쪽 후보에 함께 든다.
        // 2. 🔴 **`COMPLETED` 를 `FAILED` 로 뒤집는 창.** 복구기가 `isNonceUsed` 에 `false`
        //    를 받은 뒤(공개 RPC 로드밸런싱 — 위 `recoverStrandedWithdrawals` 의 경고)
        //    여기 닿기 전에 인덱서가 소각 로그로 그 줄을 확정하면, 실제로 태운 인출이
        //    원장에서 실패로 남았다.
        const { count } = await tx.pointTransaction.updateMany({
          where: { id, status: REQUESTED },
          data: {
            status: FAILED,
            failReason: truncate(detail),
          },
        });

        // 이미 누가 접었거나 확정한 줄이다. 해제도 알림도 하지 않는다.
        if (count === 0) return;

        // 증액이 아니라 **해제**다. 소각이 나가지 않았으므로 되돌릴 잔액이 없다 —
        // 잠금만 푼다. 해제는 멱등이라 복구 루틴이 두 번 돌아도 안전하다.
        await releaseReservation(tx, 'WITHDRAW', id);

        // 🔴 **인출이 `FAILED` 가 되는 곳은 이 메서드뿐이다** (S15P21A503-892). 그래서
        // 호출자마다 붙이지 않고 여기 한 곳에 둔다 — 배출기의 확정 실패(`RESTORE_ON`)·
        // 서명 마감 경과, 복구기의 미전송 판별이 전부 이리로 모인다.
        //
        // 티켓이 제외하라고 한 둘은 **이 위치가 구조로 막는다.** 입력 검증 실패는
        // `reserveAndInsert` 전에 던져 원장 줄 자체가 없고, 전송 성패 불명
        // (`NONCE_CONFLICT`·`CHAIN_UNREACHABLE`·`UNKNOWN`)은 {@link RESTORE_ON} 에 없어
        // 이 메서드를 아예 부르지 않는다. 그쪽에 알림이 새면 **나중에 `COMPLETED` 로 갈
        // 인출에 실패 알림이 간다.**
        //
        // 중복을 막는 것은 **위 `count === 0` 가드**다. `appendNotification` 은 중복을 막지
        // 않고 부르는 만큼 늘리며 DB 에도 막을 제약이 없다(`notification-log.ts` 의 경고).
        //
        // 한 번 더 읽는다. `updateMany` 는 갱신된 행을 돌려주지 않는다 — 바로 위
        // `releaseReservation` 이 어차피 읽는 그 줄이고, 같은 트랜잭션이라 값이 어긋나지
        // 않는다. 조건부 전이를 얻는 값으로 조회 한 번은 싸다.
        const { userId } = await tx.pointTransaction.findUniqueOrThrow({
          where: { id },
          select: { userId: true },
        });

        await appendNotification(tx, {
          userId,
          type: 'WITHDRAWAL_FAILED',
          targetId: id,
        });
      })
      .catch((error: unknown) => {
        this.logger.error(
          `인출 예약 해제 실패 — pointTransactionId=${id.toString()} ` +
            `amount=${amount.toString()} ${String(error)}`,
        );
      });
  }

  /**
   * 금액 문자열을 확인해 `bigint` 로 바꾼다.
   *
   * 형식(양의 정수)은 DTO 가 이미 걸렀다. 여기서 보는 것은 **컬럼이 담을 수 있는가**뿐이고,
   * 넘으면 INSERT 가 던져 500 이 나간다(S15P21A503-306).
   *
   * 충전은 같은 자리에서 400 을 쓰지만 **이쪽은 422 다.** 저쪽은 `details` 로 필드 오류를
   * 돌려주는 형식 검증에 가깝고, 이쪽은 인출 도메인 전용 코드가 있어 화면이 그 문구를 바로
   * 쓴다.
   *
   * @param raw 요청의 금액 문자열
   * @returns 인출 금액
   * @throws {AppException} 422 WITHDRAW_AMOUNT_INVALID
   */
  private toAmount(raw: string): bigint {
    const amount = BigInt(raw);

    if (amount > MAX_BIGINT) {
      throw new AppException(
        ERROR_CODES.WITHDRAW_AMOUNT_INVALID,
        HttpStatus.UNPROCESSABLE_ENTITY,
        '인출 금액이 처리 가능한 범위를 넘었습니다.',
      );
    }

    return amount;
  }

  /**
   * 포인트가 충분한지 본다. **발급 단계 전용의 빠른 실패다** — 진짜 판정은 접수의 조건부
   * 갱신이 한다. 여기서 통과해도 그 사이 다른 요청이 잔액을 쓰면 접수에서 막힌다.
   *
   * @param userId 사용자
   * @param amount 인출 금액
   * @throws {AppException} 422 WITHDRAW_INSUFFICIENT_BALANCE
   */
  private async assertBalance(userId: bigint, amount: bigint): Promise<void> {
    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id: userId },
      select: BALANCE_SELECT,
    });

    // 🔴 가용 **인출**액이다 — 베팅과 다른 값을 본다. 인출은 체인에 실재하는 토큰만
    // 소각할 수 있어 Soft 를 쓸 수 없다. 선지급(356) 이후 두 값이 갈라지기 시작한다.
    if (availableForWithdraw(user) < amount) {
      throw new AppException(
        ERROR_CODES.WITHDRAW_INSUFFICIENT_BALANCE,
        HttpStatus.UNPROCESSABLE_ENTITY,
        '포인트가 부족합니다.',
      );
    }
  }

  /**
   * 접수 요청의 `deadline` 이 아직 살아 있는지 본다.
   *
   * 컨트랙트가 `block.timestamp > deadline` 을 `SignatureExpired` 로 되돌린다. 미리 걸러
   * 릴레이어 가스를 아끼고, **헛되이 예약했다 푸는 일도 없앤다.**
   *
   * **상한은 두지 않는다** — 사용자가 서명한 값이고, 길다고 해서 잔액이 묶이지 않는다
   * (예약은 접수 시점에 일어나지 서명 시점이 아니다).
   *
   * @param deadline 요청의 만료(유닉스 초)
   * @throws {AppException} 400 VALIDATION_FAILED
   */
  private assertNotExpired(deadline: number): void {
    if (deadline > Math.floor(Date.now() / 1000)) return;

    throw new AppException(
      ERROR_CODES.VALIDATION_FAILED,
      HttpStatus.BAD_REQUEST,
      '입력값이 올바르지 않습니다.',
      [
        {
          field: 'deadline',
          reasons: ['서명이 만료됐습니다. 서명 재료를 다시 받아 주세요.'],
        },
      ],
    );
  }
}

/** 조회 행을 응답 항목으로 옮긴다. 목록과 단건이 같은 함수를 쓴다. */
function toWithdrawalItem(row: {
  id: bigint;
  status: string;
  amount: bigint;
  createdAt: Date;
  chainId: number | null;
  txHash: string | null;
  failReason: string | null;
  deadline: Date | null;
}): MyWithdrawalItemDto {
  return {
    id: row.id.toString(),
    // 저장값을 그대로 준다. 조회 시점 판정을 하지 않는 것이 이 API 의 계약이다 —
    // 화면이 보는 상태와 원장이 가진 상태가 갈라지면 안 된다(S15P21A503-289).
    status: row.status as WithdrawStatus,
    amount: row.amount.toString(),
    createdAt: row.createdAt.toISOString(),
    chainId: row.chainId,
    // `null` 을 숨기거나 빈 문자열로 바꾸지 않는다. **NULL 은 "보냈는지 모른다" 라는
    // 정보이고**, 그것을 지우면 복구가 필요한 줄과 정상 대기 줄을 구분할 수 없게 된다.
    txHash: row.txHash,
    failReason: row.failReason,
    recoverBy: recoverBy(row),
  };
}

/**
 * 잠긴 인출액이 **늦어도 언제 풀리는지** (S15P21A503-613).
 *
 * 아직 체인에 나가지 않은 줄만 자동 회수 대상이다. {@link
 * WithdrawalsService.drainQueuedWithdrawals} 가 `WITHDRAW_SEND_POLL_MS` 주기로 돌다가
 * 마감을 지난 줄을 보는 순간 예약을 풀어 준다.
 *
 * ## 🔴 왜 복구 임계(30분)가 아니라 마감(10분)인가
 *
 * `WITHDRAW_RECOVER_AFTER_MINUTES` 는 배출기가 죽어 있을 때의 최후 안전망이고, 정상
 * 상황에서 `txHash` NULL 인 줄은 **그 임계에 닿기 전에 배출기가 마감으로 정리한다.**
 * 30분을 안내하면 실제보다 세 배 비관적인 값을 말하게 된다.
 *
 * ## `null` 인 경우
 *
 * - `txHash` 가 있다 — 배출기가 집지 않는다. 소각이 성사됐는지는 논스 판정이 정하므로
 *   **예정 시각을 말할 수 없다** (`COMPLETED` 로 갈 수도, 되돌려질 수도 있다)
 * - `REQUESTED` 가 아니다 — 풀 예약이 이미 없다
 * - `deadline` 이 NULL 이다 — 배출기가 서명 재료 없음으로 걸러 내는 줄이라 자동 회수가
 *   일어나지 않는다. 없는 시각을 지어내지 않는다
 */
function recoverBy(row: {
  status: string;
  txHash: string | null;
  deadline: Date | null;
}): string | null {
  if (row.status !== REQUESTED || row.txHash !== null) return null;
  return row.deadline?.toISOString() ?? null;
}

/** 없는 줄과 남의 줄을 같은 결론으로 묶는다. */
function notFound(): AppException {
  return new AppException(
    ERROR_CODES.NOT_FOUND,
    HttpStatus.NOT_FOUND,
    '인출 건을 찾을 수 없습니다.',
  );
}

/**
 * `failReason` 컬럼 폭에 맞춘다. ethers 의 `shortMessage` 는 짧지만 `message` 는 트랜잭션
 * 전체를 붙여 수백 자가 되기도 한다 — 자르지 않으면 **컬럼 폭 초과로 UPDATE 가 던지고**,
 * 그러면 예약 해제까지 함께 되감긴다.
 */
function truncate(detail: string): string {
  return detail.length <= FAIL_REASON_MAX
    ? detail
    : detail.slice(0, FAIL_REASON_MAX);
}

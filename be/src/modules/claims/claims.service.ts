/**
 * @file 정산 수령 서비스
 * @description 수령 서명 문서를 발급하고, 서명된 요청을 릴레이어로 개별 전송하며, 내 수령 현황을 조회한다.
 * 수령 확정(`claimedAt`)과 잔액 증액은 이 서비스가 하지 않는다 — 인덱서가 온체인 지급 로그를 보고 한다.
 */

import { HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  BETTING_EVENT_STATUSES,
  BET_STATUSES,
  issueNonce,
  type ClaimSignaturePayload,
  type Eip712Domain,
} from '@app/shared';
import type { AuthenticatedUser } from '../../common/auth/authenticated-user';
import { MAX_BIGINT } from '../../common/bigint-range';
import {
  RELAYER_TX_PORT,
  RelayerTxError,
  type RelayerTxFailure,
  type RelayerTxPort,
} from '../../clients/chain/relayer-tx.port';
import type { Env } from '../../common/config/env.schema';
import { AppException } from '../../common/errors/app.exception';
import { ERROR_CODES } from '../../common/errors/codes';
import { PrismaService } from '../../common/prisma/prisma.service';
import { Prisma } from '../../generated/prisma/client';
import {
  buildClaimDomain,
  buildClaimSigningPayload,
  recoverClaimSigner,
} from './claim-signature';
import { resolveClaimStatus } from './claim-status';
import type { ClaimTxReceiptDto } from './dto/claim-tx-receipt.response.dto';
import type { CreateClaimIntentRequestDto } from './dto/create-claim-intent.request.dto';
import type { CreateClaimIntentResponseDto } from './dto/create-claim-intent.response.dto';
import type { CreateClaimRequestDto } from './dto/create-claim.request.dto';
import {
  DEFAULT_PAGE,
  DEFAULT_SIZE,
  type ListMyClaimsQueryDto,
} from './dto/list-my-claims.query.dto';
import type {
  MyClaimItemDto,
  MyClaimsPageDto,
} from './dto/my-claims.response.dto';

/**
 * `claim_requests.status` 의 값 (S15P21A503-693).
 *
 * 🔴 **`@app/shared` 에 올리지 않는다.** 화면이 보는 수령 상태는 `claim-status.ts` 가
 * 계산하는 파생값이고, 이 값은 큐의 내부 상태다 — 둘을 섞으면 저장값과 파생값의 경계가
 * 흐려진다. 그 판단은 `CLAIM_STATUSES` 주석이 이미 적어 뒀다.
 */
const CLAIM_REQUEST_ACCEPTED = 'ACCEPTED';
const CLAIM_REQUEST_SENT = 'SENT';
const CLAIM_REQUEST_FAILED = 'FAILED';

/**
 * 🔴 **체인에 아무것도 안 갔음이 확실한** 전송 실패 (S15P21A503-693).
 *
 * `withdrawals.service.ts` 의 같은 이름 목록과 값이 같다. 합치지 않은 것은 그 파일이
 * `modules/point-transactions` 라 **모듈 간 직접 import 를 `depcruise` 가 막기** 때문이고,
 * 공용으로 올리려면 `ChainTxFailure` 소비 규칙 전체를 한 자리로 모으는 별도 결정이
 * 필요하다. 지금은 값이 둘 다 두 개뿐이라 복제 비용이 작다.
 *
 * ⚠️ **`UNKNOWN` 을 넣지 마라.** 갔는지 모르는 것을 실패로 끝내면 실제로 성사된 수령을
 * 놓친다 (S15P21A503-442).
 */
const RESTORE_ON: ReadonlySet<RelayerTxFailure> = new Set([
  'REVERTED',
  'INSUFFICIENT_GAS_FUNDS',
]);

/** {@link ClaimsService.drainQueuedClaims} 의 한 틱 결과 (S15P21A503-693). */
export interface ClaimDrainResult {
  /** 후보로 집은 건수 */
  scanned: number;
  /** 릴레이어로 내보낸 건수 */
  sent: number;
  /** 서명 마감이 지나 보내지 않고 끝낸 건수 */
  expired: number;
}

/** 서명 마감이 지나 배출하지 못한 접수의 사유 (S15P21A503-693). */
const SIGNATURE_EXPIRED_REASON =
  '서명 마감이 지나 전송하지 못했습니다. 다시 요청해 주세요.';

const CONFIRMED = BET_STATUSES[1];
const REJECTED = BET_STATUSES[2];
/** 정산이 끝난 경기. 적중 판정이 성립하는 유일한 상태다. */
const SETTLED = BETTING_EVENT_STATUSES[2];

/** 적중률 소수 자릿수. 화면이 백분율 한 자리까지 그리므로 그보다 두 자리 여유를 둔다. */
const HIT_RATE_DIGITS = 4;

/** 온체인 이벤트 번호는 항상 10진수다. 시드가 넣은 `seed-1` 같은 값을 걸러낸다. */
const DECIMAL = /^\d+$/;

/**
 * 발급하는 수령 서명의 유효 기간(초).
 *
 * **베팅과 달리 경기 마감을 상한으로 두지 않는다.** 수령은 이미 마감·정산된 경기에서만
 * 일어나므로 `closesAt` 이 과거다. 그것을 상한으로 쓰면 항상 만료된 서명이 나간다.
 *
 * 환경변수로 빼지 않는다 — 환경마다 달라야 할 이유가 없다(CLAUDE.md §2-2).
 * 서명 → 전송이 한 화면에서 수 초 안에 끝나므로 10분이면 넉넉하다.
 */
const SIGNATURE_TTL_SECONDS = 600;

/** 수령 가능 여부 판정에 필요한 접수 건 정보. */
type ClaimableBet = {
  eventDbId: bigint;
  chainEventId: string;
};

/** 목록·단건이 공유하는 조회 모양. 두 응답이 같은 DTO 를 쓰므로 select 도 하나다. */
const CLAIM_SELECT = {
  eventId: true,
  optionIndex: true,
  amount: true,
  payoutAmount: true,
  claimedAt: true,
  claimTxHash: true,
  // 참여 축 (S15P21A503-205). `txHash` 는 **베팅이 기록된** 해시라 `claimTxHash` 와 다르다.
  status: true,
  createdAt: true,
  txHash: true,
  chainId: true,
  failReason: true,
  event: {
    select: {
      title: true,
      status: true,
      winningOptionIndex: true,
      settledAt: true,
      // 정산 근거 3종 (S15P21A503-408). 경기 단위 값이라 이미 있는 조인에 실린다 —
      // 행마다 질의를 더 내지 않는다.
      totalPool: true,
      winnerPool: true,
      rake: true,
      options: { select: { optionIndex: true, label: true } },
    },
  },
  // 실제 적립 기록 (S15P21A503-407). 선택적 1:1 이라 없으면 `null` 이 온다 —
  // 행마다 질의를 더 내지 않도록 이 select 에 함께 싣는다.
  mileageGrant: { select: { amount: true } },
} as const;

/**
 * 정산 수령 서비스.
 */
@Injectable()
export class ClaimsService {
  /** 서명 도메인. 배포마다 바뀌지 않으므로 기동 시 한 번 만든다. */
  private readonly domain: Eip712Domain;

  private readonly logger = new Logger(ClaimsService.name);

  /** 한 배출 틱이 다룰 최대 건수 (S15P21A503-693, 완료 기준 ②) */
  private readonly sendBatchSize: number;

  constructor(
    private readonly prisma: PrismaService,
    @Inject(RELAYER_TX_PORT) private readonly relayerTx: RelayerTxPort,
    config: ConfigService<Env, true>,
  ) {
    this.domain = buildClaimDomain(
      config.get('CHAIN_ID', { infer: true }),
      config.get('CHAIN_MARKET_ADDRESS', { infer: true }),
    );
    this.sendBatchSize = config.get('CLAIM_SEND_BATCH_SIZE', { infer: true });
  }

  /**
   * 수령 서명 문서를 발급한다 (Slice 1.7.1).
   *
   * **DB 에 아무것도 쓰지 않는다.** 논스도 저장하지 않는다 — 실패한 수령은 트랜잭션이 통째로
   * 되돌아가 온체인 논스 비트까지 풀리므로, 재시도는 새 문서를 받으면 그만이다. 중복 수령은
   * `claimedAt` 과 컨트랙트의 `_claimed` 표식이 막는다.
   *
   * 여기서 도는 검사는 **헛서명을 막기 위한 빠른 실패**다. 지갑 창을 띄우고 승인한 뒤에
   * 400 을 받는 것보다 그 전에 막는 편이 낫다.
   *
   * @param user 수령하는 사용자
   * @param request 대상 경기
   * @returns 지갑에 그대로 넘길 수 있는 EIP-712 서명 문서
   * @throws {AppException} 404 NOT_FOUND 경기가 없거나 그 경기에 확정된 내 베팅이 없을 때
   * @throws {AppException} 409 EVENT_NOT_ON_CHAIN · CLAIM_NOT_SETTLED · CLAIM_ALREADY_CLAIMED
   * @throws {AppException} 422 CLAIM_NOTHING_TO_CLAIM 받을 금액이 0 일 때
   */
  async createIntent(
    user: AuthenticatedUser,
    request: CreateClaimIntentRequestDto,
  ): Promise<CreateClaimIntentResponseDto> {
    const claimable = await this.loadClaimable(
      request.eventId,
      user.walletAddress,
    );

    return buildClaimSigningPayload(this.domain, {
      // 서명에 들어가는 것은 **온체인 번호**다. 요청의 eventId(DB 기본키)가 아니다 —
      // 컨트랙트는 우리 DB 를 모른다.
      eventId: claimable.chainEventId,
      // 남의 지갑으로 발급할 수 없다. 요청 본문에 주소가 없는 것이 그 보장이다.
      bettor: user.walletAddress,
      // 임의 uint256. 컨트랙트가 비트맵으로 사용 여부만 본다(-183).
      nonce: issueNonce(),
      deadline: Math.floor(Date.now() / 1000) + SIGNATURE_TTL_SECONDS,
    });
  }

  /**
   * 서명된 수령을 **접수만** 한다. 전송은 워커가 한다 (S15P21A503-693).
   *
   * 예전에는 이 자리에서 `claimFor` 를 보냈다. 그러면 동시 사용자 수만큼 전송이 한꺼번에
   * 나가고, 백오프를 넣어도 그 대기가 **그대로 HTTP 응답 지연**이 된다.
   *
   * (원래 설명: 서명된 수령을 릴레이어로 개별 전송한다 — Slice 1.7.1, 완료 기준 ②)
   *
   * ## 이 메서드가 DB 에 쓰는 것은 `claimTxHash` 하나뿐이다
   *
   * `claimedAt` 과 `users.hardBalance` 는 **인덱서가 온체인 지급 로그를 보고** 쓴다
   * (ADR-0002 · `modules/README.md` 불변식 2). 여기서 낙관적으로 찍으면 체인이 되돌렸을 때
   * *"화면엔 수령 완료인데 지갑엔 돈이 없는"* 상태가 되고 되돌릴 방법이 없다.
   *
   * `claimTxHash` 만 예외인 것은 그것이 **체인이 준 값이 아니라 우리가 보낸 값**이기
   * 때문이다(`pending_event_metadata.txHash` 와 같은 판단, S15P21A503-271). 이 값이 없으면
   * 사용자가 새로고침했을 때 다시 `CLAIMABLE` 로 보여 또 누르게 되고, 되돌아간 수령을
   * 추적할 단서도 사라진다.
   *
   * @param user 수령하는 사용자
   * @param request 서명 재료 발급 응답을 그대로 실은 접수 요청
   * @returns 온체인 트랜잭션 접수증
   * @throws {AppException} 400 VALIDATION_FAILED 만료된 `deadline` 일 때
   * @throws {AppException} 400 SIGNATURE_INVALID 서명자가 바인딩 지갑과 다를 때
   * @throws {AppException} 404 NOT_FOUND · 409 CLAIM_* · 422 CLAIM_NOTHING_TO_CLAIM
   * @throws {AppException} 409 CLAIM_CHAIN_REJECTED · 502 CHAIN_SEND_FAILED
   */
  async createClaim(
    user: AuthenticatedUser,
    request: CreateClaimRequestDto,
  ): Promise<ClaimTxReceiptDto> {
    const claimable = await this.loadClaimable(
      request.eventId,
      user.walletAddress,
    );

    this.assertNotExpired(request.deadline);

    const message: ClaimSignaturePayload = {
      eventId: claimable.chainEventId,
      bettor: user.walletAddress,
      nonce: request.nonce,
      deadline: request.deadline,
    };

    // 컨트랙트가 할 계산을 미리 한다(`claimFor` ③서명 검사). 여기서 걸러내지 않으면
    // 릴레이어 가스를 태우고 되돌아온다.
    if (
      recoverClaimSigner(this.domain, message, request.signature) !==
      user.walletAddress
    ) {
      throw new AppException(
        ERROR_CODES.SIGNATURE_INVALID,
        HttpStatus.BAD_REQUEST,
        '서명을 확인할 수 없습니다.',
      );
    }

    // 🔴 **여기서 보내지 않는다** (S15P21A503-693). 접수까지가 요청의 몫이고, 전송은
    // `claim-send.worker.ts` 가 배출한다. 인출이 609 에서 같은 전환을 했다.
    //
    // ⚠️ 부분 유니크(`claim_requests_event_wallet_pending_unique`)가 **미결 접수를 하나로
    // 묶는다.** 없으면 접수 둘이 쌓여 배출기가 같은 수령을 두 번 보낸다 — 예전에는 요청
    // 안에서 즉시 보내 구조적으로 불가능했던 일이다.
    try {
      await this.prisma.claimRequest.create({
        data: {
          eventId: claimable.eventDbId,
          walletAddress: user.walletAddress,
          userId: BigInt(user.userId),
          signature: request.signature,
          nonce: request.nonce,
          deadline: new Date(request.deadline * 1000),
          status: CLAIM_REQUEST_ACCEPTED,
        },
        select: { id: true },
      });
    } catch (cause) {
      throw this.toAcceptError(cause);
    }

    // 아직 보내지 않았으므로 좌표가 없다. 화면은 이 값을 쓰지 않고 곧바로 조회를 다시
    // 부른다 — 그 조회가 `ACCEPTED` 를 돌려준다.
    return { chainId: null, txHash: null, nonce: request.nonce };
  }

  /**
   * 접수 INSERT 가 부분 유니크에 걸렸을 때 409 로 옮긴다 (S15P21A503-693).
   *
   * 🔴 **이미 접수된 수령을 또 접수하는 것은 사용자 실수가 아니라 중복 요청이다.**
   * 큐에 둘이 쌓이면 배출기가 두 번 보내고, 릴레이어 가스를 두 번 태운 뒤 둘 다
   * *"처리 중"* 으로 보인다. 인출이 논스 UNIQUE 로 같은 것을 막는다(S15P21A503-446).
   */
  private toAcceptError(cause: unknown): unknown {
    if (
      cause instanceof Prisma.PrismaClientKnownRequestError &&
      cause.code === 'P2002'
    ) {
      return new AppException(
        ERROR_CODES.CLAIM_ALREADY_REQUESTED,
        HttpStatus.CONFLICT,
        '이미 접수된 수령입니다. 잠시 후 상태를 확인해 주세요.',
      );
    }
    return cause;
  }

  /**
   * 내 수령 현황 목록을 돌려준다 (완료 기준 ③).
   *
   * **범위는 내 `CONFIRMED` 베팅 전부다.** 정산이 끝난 것만 주면 결과 대기 중인 베팅을 볼
   * 자리가 없어져, 사용자는 자기 베팅이 사라진 것으로 본다.
   *
   * @param user 조회하는 사용자
   * @param query 페이지 조건
   * @returns 수령 현황 페이지
   */
  async listMyClaims(
    user: AuthenticatedUser,
    query: ListMyClaimsQueryDto,
  ): Promise<MyClaimsPageDto> {
    const page = query.page ?? DEFAULT_PAGE;
    const size = query.size ?? DEFAULT_SIZE;
    const userId = BigInt(user.userId);
    // 상태를 안 주면 세 상태가 다 온다 (S15P21A503-205). `-196` 이 보던 범위는
    // `?status=CONFIRMED` 로 그대로 얻어진다.
    const where = {
      userId,
      ...(query.status === undefined ? {} : { status: query.status }),
    };

    const [rows, totalElements, hitStats] = await Promise.all([
      this.prisma.bet.findMany({
        where,
        select: CLAIM_SELECT,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * size,
        take: size,
      }),
      this.prisma.bet.count({ where }),
      this.computeHitStats(userId),
    ]);

    // 🔴 접수는 `claim_requests` 에 있고 조회는 `bets` 를 읽는다 — 관계로 물리지 못해
    // 한 번 더 읽는다. 지갑이 고정이라 이벤트 목록만 좁히면 된다.
    //
    // 페이지 단위로 한 번이라 N+1 이 아니다.
    const pending = await this.findPendingClaimRequests(
      user.walletAddress,
      rows.map((row) => row.eventId),
    );

    return {
      items: rows.map((row) => toClaimItem(row, pending.get(row.eventId))),
      page,
      size,
      totalElements,
      // 0건이면 0이다. 1로 두면 화면이 "1페이지 중 1페이지" 라면서 목록은 비게 된다.
      totalPages: Math.ceil(totalElements / size),
      ...hitStats,
    };
  }

  /**
   * 적중률을 센다 (S15P21A503-205, 완료 기준 ⑤).
   *
   * ## 필터·페이지를 타지 않는다
   *
   * 목록이 `?status=QUEUED` 로 좁혀져 있어도 이 값은 **내 전적 전체**다. 한 쪽만의 적중률은
   * 의미가 없다. 그래서 페이지 조회와 별개의 질의를 한 번 더 한다.
   *
   * ## 세는 것을 JS 로 옮긴 이유
   *
   * 적중 판정은 `bet.optionIndex = event.winningOptionIndex` 라는 **두 표의 컬럼 비교**인데,
   * Prisma 의 `where` 는 그것을 표현하지 못한다. 남는 길은 raw SQL 인데 이 모듈의 조회가
   * 전부 Prisma 위에 있어 그 한 조건 때문에 패턴을 바꾸지 않았다.
   *
   * 대신 판정에 필요한 두 칸만 뽑는다. 한 사람이 정산까지 끝낸 베팅 수라 시연 규모에서는
   * 수십 건이다. **목록이 커져 이것이 보이면 그때 집계를 따로 뗀다.**
   *
   * @param userId 조회하는 사용자
   * @returns 분모·분자와 비율. 분모가 0이면 비율은 `null`
   */
  private async computeHitStats(userId: bigint): Promise<{
    hitRate: number | null;
    settledBets: number;
    hitBets: number;
  }> {
    const rows = await this.prisma.bet.findMany({
      // 취소된 경기는 분모에서 빠진다 — 없던 일이 됐으므로 맞고 틀리고가 없다.
      // `QUEUED`·`REJECTED` 도 빠진다 — 체인에 들어가지 않았다.
      where: {
        userId,
        status: CONFIRMED,
        event: { status: SETTLED, winningOptionIndex: { not: null } },
      },
      select: {
        optionIndex: true,
        event: { select: { winningOptionIndex: true } },
      },
    });

    const settledBets = rows.length;
    const hitBets = rows.filter(
      (row) => row.optionIndex === row.event.winningOptionIndex,
    ).length;

    return {
      settledBets,
      hitBets,
      // 0 은 "다 틀렸다" 이고 null 은 "아직 판정할 것이 없다" 다. 신규 회원에게 0% 를
      // 보여주면 안 된다.
      hitRate:
        settledBets === 0
          ? null
          : Number((hitBets / settledBets).toFixed(HIT_RATE_DIGITS)),
    };
  }

  /**
   * 내 수령 건 하나를 돌려준다. **화면의 확정 폴링이 부르는 자리다.**
   *
   * 목록을 폴링하지 않는 이유는 페이지네이션 때문이다 — 방금 수령한 건이 뒤 페이지에 있으면
   * 앞 페이지만 폴링해서는 상태가 바뀌어도 보이지 않는다.
   *
   * @param user 조회하는 사용자
   * @param rawEventId 경기의 DB 기본키
   * @returns 수령 현황 한 건
   * @throws {AppException} 404 NOT_FOUND 그 경기에 확정된 내 베팅이 없을 때
   */
  /**
   * 접수만 된 수령을 릴레이어로 배출한다 (S15P21A503-693).
   *
   * ## 🔴 인출(609)과 같은 제약, 다른 뒤처리
   *
   * 사용자 서명의 `deadline` 이 10분이고 **백엔드는 다시 서명할 수 없다.** 그래서 마감
   * 안에 보내거나, 지났으면 보내지 않고 접수를 끝낸다 — 보내 봐야 컨트랙트가 되돌리고
   * 릴레이어 가스만 탄다.
   *
   * ⚠️ **인출과 달리 풀어 줄 예약이 없다.** 수령은 접수가 잔액을 잠그지 않는다. 만료는
   * 접수 줄을 `FAILED` 로 끝내는 것으로 충분하고, 그러면 부분 유니크가 풀려 사용자가
   * 새 서명으로 다시 접수할 수 있다.
   *
   * ## 복구 루틴이 없다는 뜻
   *
   * 인출에는 `recoverStrandedWithdrawals` 가 있어 경합을 따져야 했다. 수령에는 그런
   * 루틴이 없다 — 대신 **불확실 실패를 그대로 두면** 다음 틱이 다시 집고, 마감이 지나면
   * 만료로 정리된다. **마감 자체가 상한**이다.
   *
   * @param now 기준 시각 (테스트 주입점)
   * @returns 훑은 건수와 전송·만료 건수
   */
  async drainQueuedClaims(now: Date = new Date()): Promise<ClaimDrainResult> {
    const result: ClaimDrainResult = { scanned: 0, sent: 0, expired: 0 };

    const rows = await this.prisma.claimRequest.findMany({
      where: { status: CLAIM_REQUEST_ACCEPTED },
      // 마감이 임박한 것부터. 늦게 접수됐어도 먼저 죽을 것을 먼저 보낸다.
      orderBy: { deadline: 'asc' },
      take: this.sendBatchSize,
      select: {
        id: true,
        eventId: true,
        walletAddress: true,
        signature: true,
        nonce: true,
        deadline: true,
        event: { select: { chainEventId: true } },
      },
    });

    for (const row of rows) {
      result.scanned += 1;

      if (row.deadline.getTime() <= now.getTime()) {
        await this.finishRequest(
          row.id,
          CLAIM_REQUEST_FAILED,
          SIGNATURE_EXPIRED_REASON,
        );
        result.expired += 1;
        continue;
      }

      // 정산 전 이벤트는 온체인 번호가 없다. 접수 때 `loadClaimable` 이 걸렀지만,
      // 그 사이 상태가 바뀔 수 있으므로 여기서도 보낸 뒤 실패하지 않게 막는다.
      if (row.event.chainEventId === null) {
        this.logger.warn(
          `수령 배출 건너뜀 — 온체인 이벤트 번호가 없다 claimRequestId=${row.id.toString()}`,
        );
        continue;
      }

      if (await this.sendQueuedClaim(row, row.event.chainEventId)) {
        result.sent += 1;
      }
    }

    return result;
  }

  /**
   * 배출 한 건을 보낸다. **던지지 않는다** — 한 줄의 실패가 나머지 배출을 막으면 안 된다.
   *
   * 🔴 **성공하면 두 곳을 쓴다.** 접수 줄을 `SENT` 로 끝내고, `bets.claimTxHash` 에 해시를
   * 남긴다. 후자가 화면의 `CLAIMING` 판정 재료다.
   *
   * `claimedAt: null` 조건을 함께 건다 — 그 사이 인덱서가 확정을 마쳤다면 그 행은 건드리지
   * 않는다. 확정된 건의 해시를 접수 해시로 덮으면 **실제로 성사된 트랜잭션이 무엇이었는지
   * 잃는다.** (요청 경로에 있던 판단을 그대로 옮겼다.)
   *
   * @returns 보냈으면 `true`
   */
  private async sendQueuedClaim(
    row: {
      id: bigint;
      eventId: bigint;
      walletAddress: string;
      signature: string;
      nonce: string;
      deadline: Date;
    },
    chainEventId: string,
  ): Promise<boolean> {
    let sent;
    try {
      sent = await this.relayerTx.claimFor({
        eventId: BigInt(chainEventId),
        bettor: row.walletAddress,
        nonce: row.nonce,
        deadline: row.deadline,
        signature: row.signature,
      });
    } catch (cause) {
      // 🔴 확정 실패만 끝낸다. "갔는지 모른다" 는 그대로 둬야 다음 틱이 다시 보고,
      // 마감이 지나면 만료로 정리된다 — 여기서 끝내면 실제로 나간 수령을 놓친다.
      if (cause instanceof RelayerTxError && RESTORE_ON.has(cause.failure)) {
        await this.finishRequest(
          row.id,
          CLAIM_REQUEST_FAILED,
          cause.detail ?? '체인이 수령 요청을 거절했습니다.',
        );
      } else {
        this.logger.warn(
          `수령 배출 보류 — 전송 결과 불명 claimRequestId=${row.id.toString()} ` +
            `${String(cause)}`,
        );
      }
      return false;
    }

    await this.prisma.bet.updateMany({
      where: {
        eventId: row.eventId,
        walletAddress: row.walletAddress,
        claimedAt: null,
      },
      data: { claimTxHash: sent.txHash },
    });

    await this.finishRequest(row.id, CLAIM_REQUEST_SENT, null, sent);
    return true;
  }

  /**
   * 접수 줄을 끝낸다. 실패해도 던지지 않는다 — 나머지 배출을 막지 않기 위해서다.
   *
   * ⚠️ 기록이 실패하면 그 줄은 `ACCEPTED` 로 남아 다음 틱이 다시 집는다. 이미 보낸
   * 뒤라면 두 번째 전송은 컨트랙트 논스 비트맵이 막는다 — **전송이 중복돼도 수령이
   * 두 번 되지는 않는다.**
   */
  private async finishRequest(
    id: bigint,
    status: string,
    failReason: string | null,
    sent?: { chainId: number; txHash: string },
  ): Promise<void> {
    await this.prisma.claimRequest
      .update({
        where: { id },
        data: {
          status,
          failReason,
          ...(sent === undefined
            ? {}
            : { chainId: sent.chainId, txHash: sent.txHash }),
        },
        select: { id: true },
      })
      .catch((error: unknown) => {
        this.logger.warn(
          `수령 접수 상태 기록 실패 — claimRequestId=${id.toString()} ${String(error)}`,
        );
      });
  }

  /**
   * 그 지갑의 **미결** 수령 접수를 이벤트별로 모은다 (S15P21A503-693).
   *
   * 부분 유니크(`claim_requests_event_wallet_pending_unique`)가 `ACCEPTED` 에만 걸려
   * 있어 이벤트당 최대 하나다 — 그래서 `Map` 으로 충분하다.
   *
   * @returns eventId → 접수 상태
   */
  private async findPendingClaimRequests(
    walletAddress: string,
    eventIds: readonly bigint[],
  ): Promise<Map<bigint, string>> {
    if (eventIds.length === 0) return new Map();

    const rows = await this.prisma.claimRequest.findMany({
      where: {
        walletAddress,
        status: CLAIM_REQUEST_ACCEPTED,
        eventId: { in: [...eventIds] },
      },
      select: { eventId: true, status: true },
    });

    return new Map(rows.map((row) => [row.eventId, row.status]));
  }

  async getMyClaim(
    user: AuthenticatedUser,
    rawEventId: string,
  ): Promise<MyClaimItemDto> {
    const eventId = BigInt(rawEventId);

    // 컬럼이 담을 수 없는 값은 가리킬 수 있는 경기가 아예 없다. 조회에 그대로 넣으면
    // 드라이버가 던져 500 이 된다.
    if (eventId > MAX_BIGINT) throw notFound();

    const row = await this.prisma.bet.findUnique({
      where: {
        eventId_walletAddress: { eventId, walletAddress: user.walletAddress },
      },
      select: { ...CLAIM_SELECT, status: true },
    });

    // 남의 건도, 참여하지 않은 경기도 같은 404 다 — 존재 여부를 흘리지 않는다.
    if (row === null || row.status !== CONFIRMED) throw notFound();

    // 화면이 접수 직후 이 조회를 폴링한다 — 접수를 안 보면 방금 누른 것이 `CLAIMABLE`
    // 로 보여 사용자가 두 번 누른다 (S15P21A503-693).
    const pending = await this.findPendingClaimRequests(user.walletAddress, [
      eventId,
    ]);

    return toClaimItem(row, pending.get(eventId));
  }

  /**
   * 수령할 수 있는 건인지 확인하고 필요한 정보를 읽어 온다.
   *
   * **발급과 접수가 같은 검사를 공유한다.** 갈라지면 발급은 통과하는데 접수가 막히는 조합이
   * 생기고, 사용자는 서명까지 하고 나서 거절당한다.
   *
   * @param rawEventId 경기의 DB 기본키
   * @param walletAddress 수령하는 지갑(소문자)
   * @returns 수령 가능한 건의 정보
   */
  private async loadClaimable(
    rawEventId: string,
    walletAddress: string,
  ): Promise<ClaimableBet> {
    const eventId = BigInt(rawEventId);

    if (eventId > MAX_BIGINT) throw notFound();

    const event = await this.prisma.bettingEvent.findUnique({
      where: { id: eventId },
      select: { id: true, chainEventId: true },
    });

    if (event === null) throw notFound();

    // 로컬 시드가 넣은 `seed-1` 같은 값은 온체인 번호가 아니다. 그대로 BigInt 로 바꾸면
    // 던져서 500 이 나간다(S15P21A503-191 이 확정·취소에서 겪은 자리와 같다).
    if (!DECIMAL.test(event.chainEventId)) {
      throw new AppException(
        ERROR_CODES.EVENT_NOT_ON_CHAIN,
        HttpStatus.CONFLICT,
        '체인에 등록되지 않은 경기입니다.',
        { chainEventId: event.chainEventId },
      );
    }

    const bet = await this.prisma.bet.findUnique({
      where: {
        eventId_walletAddress: { eventId: event.id, walletAddress },
      },
      select: {
        status: true,
        payoutAmount: true,
        claimedAt: true,
      },
    });

    // 참여하지 않았거나 체결되지 않은 건은 수령 대상이 아니다. `QUEUED` · `REJECTED` 는
    // 체인에 예치된 금액 자체가 없다.
    if (bet === null || bet.status !== CONFIRMED) throw notFound();

    if (bet.claimedAt !== null) {
      throw new AppException(
        ERROR_CODES.CLAIM_ALREADY_CLAIMED,
        HttpStatus.CONFLICT,
        '이미 수령한 경기입니다.',
      );
    }

    if (bet.payoutAmount === null) {
      throw new AppException(
        ERROR_CODES.CLAIM_NOT_SETTLED,
        HttpStatus.CONFLICT,
        '아직 결과가 확정되지 않은 경기입니다.',
      );
    }

    if (bet.payoutAmount === 0n) {
      throw new AppException(
        ERROR_CODES.CLAIM_NOTHING_TO_CLAIM,
        HttpStatus.UNPROCESSABLE_ENTITY,
        '수령할 금액이 없습니다.',
      );
    }

    return { eventDbId: event.id, chainEventId: event.chainEventId };
  }

  /**
   * 접수 요청의 `deadline` 이 아직 살아 있는지 본다.
   *
   * 컨트랙트가 `block.timestamp > deadline` 을 `SignatureExpired` 로 되돌린다. 미리 걸러
   * 릴레이어 가스를 아낀다. **상한은 두지 않는다** — 사용자가 서명한 값이고, 길다고 해서
   * 잔액이 묶이지 않는다(베팅과 달리 선지급이 없다).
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
function toClaimItem(
  row: {
    eventId: bigint;
    optionIndex: number;
    amount: bigint;
    payoutAmount: bigint | null;
    claimedAt: Date | null;
    claimTxHash: string | null;
    status: string;
    createdAt: Date;
    txHash: string | null;
    chainId: number | null;
    failReason: string | null;
    event: {
      title: string;
      status: string;
      winningOptionIndex: number | null;
      settledAt: Date | null;
      totalPool: bigint | null;
      winnerPool: bigint | null;
      rake: bigint | null;
      options: { optionIndex: number; label: string }[];
    };
    mileageGrant: { amount: bigint } | null;
  },
  /**
   * 그 (이벤트, 지갑) 의 미결 수령 접수 상태 (S15P21A503-693).
   *
   * 조회가 `bets` 를 읽는데 접수는 `claim_requests` 에 있어, 관계로 물리지 못하고
   * 호출자가 따로 읽어 넘긴다. 없으면 `undefined` 이고 판정은 예전과 같아진다.
   */
  activeClaimRequestStatus?: string | null,
): MyClaimItemDto {
  const option = row.event.options.find(
    (candidate) => candidate.optionIndex === row.optionIndex,
  );

  return {
    eventId: row.eventId.toString(),
    eventTitle: row.event.title,
    // 저장된 값을 그대로 쓴다. 목록 API 와 달리 조회 시점 마감 판정을 하지 않는다 —
    // 이미 체결된 베팅만 보여주므로 마감 여유 구간이 의미가 없다.
    eventStatus: row.event.status as MyClaimItemDto['eventStatus'],
    optionIndex: row.optionIndex,
    // 선택지 줄은 EventCreated 핸들러가 optionCount 만큼 만들어서 없을 수 없지만,
    // `noUncheckedIndexedAccess` 를 우회하지 않고 빈 문자열로 메운다.
    optionLabel: option?.label ?? '',
    amount: row.amount.toString(),
    winningOptionIndex: row.event.winningOptionIndex,
    settledAt: row.event.settledAt?.toISOString() ?? null,
    payoutAmount: row.payoutAmount?.toString() ?? null,
    // 정산 근거 3종 (S15P21A503-408). 저장된 값을 옮기기만 한다 — 세 값의 관계를
    // 검산하거나 보정하지 않는다. 온체인 값이 정본이다.
    // `?? null` 이라 저장된 0n 은 `"0"` 으로 남는다 (`0n?.toString()` 은 `'0'`).
    totalPool: row.event.totalPool?.toString() ?? null,
    winnerPool: row.event.winnerPool?.toString() ?? null,
    rake: row.event.rake?.toString() ?? null,
    // 기록된 금액을 그대로 옮긴다 (S15P21A503-407). 적중 여부·수령액으로 적립을 추측하지
    // 않는다 — 적립기는 적중자 0명 분기에서도 기록을 만든다.
    mileageAmount: row.mileageGrant?.amount.toString() ?? null,
    // 체결되지 않은 건은 수령 판정을 하지 않는다 (S15P21A503-205). `resolveClaimStatus` 는
    // `payoutAmount === null` 을 "정산 전" 으로 읽는데, 거절된 건에는 정산될 것이 없다.
    claimStatus:
      row.status === CONFIRMED
        ? resolveClaimStatus({ ...row, activeClaimRequestStatus })
        : null,
    claimedAt: row.claimedAt?.toISOString() ?? null,
    claimTxHash: row.claimTxHash,
    betStatus: row.status as MyClaimItemDto['betStatus'],
    createdAt: row.createdAt.toISOString(),
    betTxHash: row.txHash,
    chainId: row.chainId,
    // 만료와 온체인 거절이 같은 REJECTED 라, 둘을 구분하는 것은 이 값뿐이다.
    //
    // 🔴 **`REJECTED` 일 때만 채운다** (S15P21A503-458). 예전에는 `CONFIRMED` 가
    // 아니기만 하면 채웠는데, `QUEUED` 행의 `failReason` 이 항상 `null` 이던 시절에만
    // 같은 결과였다. 지금은 `QUEUED` 에도 **운영자용 표식**이 붙는다 —
    // `STRANDED_MANUAL_REVIEW:batch=90`(S15P21A503-450) ·
    // `REORG_MANUAL_REVIEW:`(S15P21A503-431). 사용자에게 보여 줄 값이 아니고
    // 배치 id 같은 내부 식별자까지 달고 있다.
    rejectReason: row.status === REJECTED ? row.failReason : null,
    isHit: resolveIsHit(row),
  };
}

/**
 * 이 베팅이 적중했는지 판정한다 (S15P21A503-205, 완료 기준 ⑤).
 *
 * **`null` 이 세 번째 값이다.** `false` 는 "틀렸다" 이지 "아직 모른다" 가 아니다 — 둘을 같은
 * 값으로 만들면 화면이 대기 중인 베팅을 미적중으로 그린다.
 *
 * `payoutAmount > 0` 으로 판정하지 않는 이유는 **취소 환불** 때문이다. 취소된 경기는 원금이
 * 돌아와 수령액이 양수인데 적중이 아니다. 그래서 승리 선택지와 직접 대조한다.
 */
function resolveIsHit(row: {
  status: string;
  optionIndex: number;
  event: { status: string; winningOptionIndex: number | null };
}): boolean | null {
  if (row.status !== CONFIRMED) return null;
  if (row.event.status !== SETTLED) return null;
  if (row.event.winningOptionIndex === null) return null;

  return row.optionIndex === row.event.winningOptionIndex;
}

/** 없는 경기·남의 건·참여하지 않은 경기를 같은 결론으로 묶는다. */
function notFound(): AppException {
  return new AppException(
    ERROR_CODES.NOT_FOUND,
    HttpStatus.NOT_FOUND,
    '수령할 참여 내역을 찾을 수 없습니다.',
  );
}

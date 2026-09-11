/**
 * @file 정산 수령 서비스
 * @description 수령 서명 문서를 발급하고, 서명된 요청을 릴레이어로 개별 전송하며, 내 수령 현황을 조회한다.
 * 수령 확정(`claimedAt`)과 잔액 증액은 이 서비스가 하지 않는다 — 인덱서가 온체인 지급 로그를 보고 한다.
 */

import { HttpStatus, Inject, Injectable } from '@nestjs/common';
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
  type RelayerTxPort,
} from '../../clients/chain/relayer-tx.port';
import type { Env } from '../../common/config/env.schema';
import { AppException } from '../../common/errors/app.exception';
import { ERROR_CODES } from '../../common/errors/codes';
import { PrismaService } from '../../common/prisma/prisma.service';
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

  constructor(
    private readonly prisma: PrismaService,
    @Inject(RELAYER_TX_PORT) private readonly relayerTx: RelayerTxPort,
    config: ConfigService<Env, true>,
  ) {
    this.domain = buildClaimDomain(
      config.get('CHAIN_ID', { infer: true }),
      config.get('CHAIN_MARKET_ADDRESS', { infer: true }),
    );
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
   * 서명된 수령을 릴레이어로 **개별** 전송한다 (Slice 1.7.1, 완료 기준 ②).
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

    let sent;
    try {
      sent = await this.relayerTx.claimFor({
        eventId: BigInt(claimable.chainEventId),
        bettor: user.walletAddress,
        nonce: request.nonce,
        deadline: new Date(request.deadline * 1000),
        signature: request.signature,
      });
    } catch (cause) {
      throw toChainError(cause);
    }

    // 전송에 성공한 뒤에만 쓴다. 실패한 요청의 해시를 남기면 화면이 영영 "처리 중" 이 된다.
    //
    // `claimedAt: null` 조건을 함께 건다. 이 사이에 인덱서가 확정을 마쳤다면 그 행은
    // 건드리지 않는다 — 확정된 건의 해시를 접수 해시로 덮으면 **실제로 성사된 트랜잭션이
    // 무엇이었는지 잃는다.**
    await this.prisma.bet.updateMany({
      where: {
        eventId: claimable.eventDbId,
        walletAddress: user.walletAddress,
        claimedAt: null,
      },
      data: { claimTxHash: sent.txHash },
    });

    return {
      chainId: sent.chainId,
      txHash: sent.txHash,
      nonce: sent.nonce.toString(),
    };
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

    return {
      items: rows.map(toClaimItem),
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

    return toClaimItem(row);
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
function toClaimItem(row: {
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
}): MyClaimItemDto {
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
    claimStatus: row.status === CONFIRMED ? resolveClaimStatus(row) : null,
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

/**
 * 릴레이어 전송 실패를 응답으로 옮긴다.
 *
 * **`REVERTED` 를 409 로 답한다.** 관리자 확정·취소(S15P21A503-191)가 같은 자리에서 422 를
 * 쓴 것과 다른데, 되돌아오는 이유의 성질이 다르기 때문이다 — 확정은 잘못된 선택지 번호처럼
 * *요청 값* 이 틀려서 거절될 수 있지만, 수령은 서명·만료를 이미 앞에서 검증했으므로 여기까지
 * 오는 것은 사실상 **리소스 상태**뿐이다(정산 프로젝션과의 짧은 시차, 두 번 눌러 걸린
 * `AlreadyClaimed`). `api_convention` §2 의 *"리소스 상태 때문이면 409"* 를 따른다.
 * 화면이 할 일도 목록 새로고침 하나다.
 *
 * @param cause 릴레이어가 던진 오류
 * @returns 옮겨 담은 예외. 릴레이어 오류가 아니면 원래 오류를 그대로 돌려준다
 */
function toChainError(cause: unknown): unknown {
  if (!(cause instanceof RelayerTxError)) return cause;

  if (cause.failure === 'REVERTED') {
    return new AppException(
      ERROR_CODES.CLAIM_CHAIN_REJECTED,
      HttpStatus.CONFLICT,
      '체인이 수령 요청을 거절했습니다.',
      { failure: cause.failure, detail: cause.detail },
    );
  }

  return new AppException(
    ERROR_CODES.CHAIN_SEND_FAILED,
    HttpStatus.BAD_GATEWAY,
    '체인에 요청을 보내지 못했습니다.',
    { failure: cause.failure },
  );
}

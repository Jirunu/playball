/**
 * @file 베팅 접수 서비스
 * @description 서명할 문서를 발급하고, 서명된 요청을 받아 포인트를 예약하며 대기열에 넣는다.
 * 예약과 접수를 한 트랜잭션으로 확정하고, 접수 시점에 1인 1이벤트·금액 범위를 검증한다.
 */

import { HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  BET_STATUSES,
  BETTING_EVENT_STATUSES,
  issueNonce,
  overpromisesAgainstChain,
  quotePayout,
  type BetSignaturePayload,
  type Eip712Domain,
} from '@app/shared';
import {
  CHAIN_PORT,
  WATCHED_ADDRESSES,
  type ChainPort,
  type WatchedAddress,
} from '../../clients/chain/chain.port';
import { ChainReadBreaker } from '../../clients/chain/chain-read-breaker';
import {
  BALANCE_SELECT,
  availableForBet,
  reserveForBet,
} from '../../balance/ledger';
import type { AuthenticatedUser } from '../../common/auth/authenticated-user';
import { MAX_BIGINT } from '../../common/bigint-range';
import type { Env } from '../../common/config/env.schema';
import { AppException } from '../../common/errors/app.exception';
import { ERROR_CODES } from '../../common/errors/codes';
import { PrismaService } from '../../common/prisma/prisma.service';
import { Prisma } from '../../generated/prisma/client';
import {
  buildBetDomain,
  buildSigningPayload,
  recoverBetSigner,
} from './bet-signature';
import type { CreateBetIntentRequestDto } from './dto/create-bet-intent.request.dto';
import type { CreateBetIntentResponseDto } from './dto/create-bet-intent.response.dto';
import type { CreateBetRequestDto } from './dto/create-bet.request.dto';
import type { CreateBetResponseDto } from './dto/create-bet.response.dto';
import type { PayoutQuoteQueryDto } from './dto/payout-quote.query.dto';
import type { PayoutQuoteDto } from './dto/payout-quote.response.dto';

const QUEUED = BET_STATUSES[0];
const CONFIRMED = BET_STATUSES[1];
const REJECTED = BET_STATUSES[2];
const OPEN = BETTING_EVENT_STATUSES[0];

/** 온체인 이벤트 번호의 형식. `chainEventId` 를 `BigInt` 로 되돌리기 전에 본다 (S15P21A503-191). */
const DECIMAL = /^\d+$/;

/**
 * 발급하는 서명의 유효 기간(초).
 *
 * **상한이 필요한 이유는 잔액이 묶이기 때문이다.** 접수는 포인트를 먼저 예약한다. 배치가
 * 계속 실패하면 그 건은 `QUEUED` 로 남는데, 릴레이어가 예약을 풀어 주는 시점은 `deadline` 이
 * 임박했을 때다(`relayer.service.ts` 의 `expireStaleBets`). 만료가 멀수록 **예약된 포인트가
 * 오래 묶인다.**
 *
 * 환경변수로 빼지 않는다 — 환경마다 달라야 할 이유가 없고, 요청받지 않은 설정 옵션을
 * 만들지 않는다(CLAUDE.md §2-2). 배치는 정상적으로는 수 초 안에 나간다
 * (`RELAYER_MAX_WAIT_MS` 기본 5000ms).
 */
const SIGNATURE_TTL_SECONDS = 600;

/**
 * 견적이 블록 번호를 다시 묻지 않고 재사용하는 시간(ms) (S15P21A503-472, 감사 BET-14).
 *
 * ## 왜 캐시인가 — 이 경로는 **금액 한 글자마다** 불린다
 *
 * 견적 한 번에 RPC 왕복이 둘이다 — `getLatestBlockNumber` 로 시점을 잡고 그 블록에서
 * `previewOdds` 를 읽는다. 감사가 *"서버 측 캐시·레이트리밋 없음"* 을 결함의 일부로 들었다.
 *
 * 🔴 **`'latest'` 로 바꿔 왕복을 없앨 수는 없다.** 그 번호는 버리는 값이 아니라 응답의
 * `oddsBlockNumber` 로 나가고(`payout-quote.response.dto.ts`), *"이 견적이 언제의 판인지"*
 * 를 가리킨다. `eth_call` 은 평가된 블록을 알려주지 않으므로 **한 왕복으로 둘 다 얻을 수
 * 없다** — 그러려면 컨트랙트가 `block.number` 를 함께 반환해야 하고 그건 체인 쪽 작업이다.
 *
 * ## 정확성을 잃지 않는다
 *
 * 캐시된 번호는 **여전히 실재한 블록**이고 `previewOdds` 가 그 블록에 고정되므로, 풀과
 * 번호가 어긋나지 않는다. 대가는 견적이 최대 이 시간만큼 뒤처지는 것뿐이고, 응답 DTO 가
 * 이미 *"확정값이 아니다 — 뒤에 들어오는 남의 베팅이 풀을 다시 바꾼다"* 라고 적고 있다.
 *
 * Amoy 블록 시간이 약 2초라 그보다 짧게 잡는다. 환경변수로 빼지 않는다 — 환경마다 달라야
 * 할 이유가 없고 요청받지 않은 설정 옵션을 만들지 않는다(CLAUDE.md §2-2).
 */
const BLOCK_NUMBER_TTL_MS = 1000;

/**
 * 접수 응답이 필요로 하는 열.
 *
 * 신규 INSERT 와 거절 건 재활용이 **같은 모양을 돌려줘야** 응답을 만드는 자리가 둘로
 * 갈라지지 않는다.
 */
type PlacedBetRow = {
  id: bigint;
  eventId: bigint;
  optionIndex: number;
  amount: bigint;
  nonce: string;
  deadline: Date;
};

/** 베팅 가능 여부를 판정하는 데 필요한 이벤트 정보. */
type BetEventRow = {
  id: bigint;
  chainEventId: string;
  status: string;
  closesAt: Date;
  minBet: bigint;
  maxBet: bigint;
  options: { optionIndex: number }[];
};

/**
 * 베팅 접수 서비스.
 */
@Injectable()
export class BetsService {
  private readonly logger = new Logger(BetsService.name);

  /** 화면 마감 여유(초). 화면 마감 = `closesAt` − 이 값. */
  private readonly closeMarginSeconds: number;

  /** 릴레이어가 만료로 판정하는 여유(초). 이보다 임박한 서명은 받아도 곧 거절된다. */
  private readonly expiryMarginSeconds: number;

  /** 서명 도메인. 배포마다 바뀌지 않으므로 기동 시 한 번 만든다. */
  private readonly domain: Eip712Domain;

  /** 풀을 물어볼 마켓 주소. mock 모드에서는 자리표시자다. */
  private readonly marketAddress: string;

  /**
   * 최근에 물어본 블록 번호 (S15P21A503-472). {@link BLOCK_NUMBER_TTL_MS} 참조.
   *
   * **값이 아니라 진행 중인 프로미스를 담는다.** 금액을 연타하면 견적 요청이 거의 동시에
   * 여러 개 들어오는데, 값만 담으면 전부 캐시 미스라 **그 수만큼 RPC 가 나간다.**
   * 프로미스를 담으면 뒤따라온 요청들이 앞선 한 번의 결과를 함께 기다린다.
   */
  private blockNumberCache: { at: number; value: Promise<bigint> } | null =
    null;

  constructor(
    private readonly prisma: PrismaService,
    @Inject(CHAIN_PORT) private readonly chain: ChainPort,
    @Inject(WATCHED_ADDRESSES) watched: readonly WatchedAddress[],
    config: ConfigService<Env, true>,
    /**
     * 체인 조회 차단기 (S15P21A503-901). `ChainModule` 이 제공하는 **한 인스턴스**를
     * `BettingEventsService` 와 나눠 쓴다 — 체인이 배당 조회에 죽어 있으면 견적에도 죽어 있다.
     */
    private readonly breaker: ChainReadBreaker,
  ) {
    this.closeMarginSeconds = config.get('CLOSE_MARGIN_SECONDS', {
      infer: true,
    });
    this.expiryMarginSeconds = config.get('RELAYER_EXPIRY_MARGIN_SECONDS', {
      infer: true,
    });
    this.domain = buildBetDomain(
      config.get('CHAIN_ID', { infer: true }),
      config.get('CHAIN_MARKET_ADDRESS', { infer: true }),
    );

    // 조회용 주소는 설정에서 새로 읽지 않는다. 인덱서가 보는 주소와 갈라지면 풀은 A
    // 컨트랙트에 묻고 로그는 B 에서 받는 셈이 된다 (S15P21A503-317 과 같은 판단).
    const market = watched.find((address) => address.label === 'market');
    if (market === undefined) {
      throw new Error('감시 주소 목록에 market 이 없습니다');
    }
    this.marketAddress = market.address;
  }

  /**
   * 견적이 쓸 블록 번호를 얻는다. 짧은 시간 동안 재사용한다 (S15P21A503-472).
   *
   * 🔴 **실패는 캐시에 남기지 않는다.** 남기면 RPC 가 한 번 끊긴 것이 TTL 내내 모든 견적을
   * 막는다 — `rpc-chain.adapter.ts` 의 `assertContractDeployed` 캐시가 같은 이유로
   * *"성공만 캐시한다"* 를 택했다(S15P21A503-452).
   *
   * @returns 최신(또는 최대 {@link BLOCK_NUMBER_TTL_MS} 이전) 블록 번호
   */
  private latestBlockNumber(): Promise<bigint> {
    const now = Date.now();
    const cached = this.blockNumberCache;
    if (cached !== null && now - cached.at < BLOCK_NUMBER_TTL_MS) {
      return cached.value;
    }

    const pending = this.chain.getLatestBlockNumber();
    const entry = { at: now, value: pending };
    this.blockNumberCache = entry;

    void pending.catch(() => {
      // 그 사이 다른 요청이 새로 채웠으면 그것을 지우지 않는다.
      if (this.blockNumberCache === entry) this.blockNumberCache = null;
    });

    return pending;
  }

  /**
   * 입력한 금액을 걸었을 때의 예상 수령액을 낸다 (Slice 1.4.1, S15P21A503-319).
   *
   * ## 상세 조회의 배당률로는 이 값을 못 만든다
   *
   * `GET /betting-events/{id}` 의 `oddsBp`(S15P21A503-317)는 **요청자의 베팅이 반영되기 전**
   * 값이다. 내가 걸면 그 금액이 분모(내 선택지 풀)와 분자(전체 순풀)에 함께 들어가 배당이
   * 내려간다. 현재 값으로 곱하면 **항상 실제보다 후한 숫자**가 나온다.
   *
   * ## 판정은 접수와 같다
   *
   * {@link createIntent} · {@link createBet} 과 같은 `loadBettableEvent` 를 쓴다. 견적은 바로
   * 다음에 이어질 접수의 예고편이라, **"견적은 나오는데 접수는 거절되는"** 조합이 생기면
   * 안 된다. 다만 잔액·중복 참여는 보지 않는다 — 견적은 *"걸 수 있는가"* 가 아니라
   * *"걸면 얼마인가"* 를 답하고, 잔액이 모자란 사람도 금액을 가늠해 볼 수 있어야 한다.
   *
   * ## 풀은 두 곳에서 온다
   *
   * 선택지 풀은 체인이 답한 값(`previewOdds`)을 쓰고, 전체 풀은 DB 의 확정 베팅 합을 쓴다.
   * 컨트랙트에 전체 풀 게터가 없고, `netPool` 에서 역산하는 것은 내림 때문에 불가능하다.
   * 대신 그 `netPool` 로 **서버 산식이 체인보다 후해지지 않았는지** 대조한다
   * (`overpromisesAgainstChain`).
   *
   * @param query 대상 이벤트·선택지·금액
   * @returns 원금을 포함한 예상 수령액과 그때의 배당률
   * @throws {AppException} 400 VALIDATION_FAILED 그 이벤트에 없는 선택지일 때
   * @throws {AppException} 404 NOT_FOUND 그런 이벤트가 없을 때
   * @throws {AppException} 409 BET_EVENT_CLOSED 마감됐거나 OPEN 이 아닐 때
   * @throws {AppException} 422 BET_AMOUNT_OUT_OF_RANGE 금액이 범위 밖일 때
   */
  async getPayoutQuote(query: PayoutQuoteQueryDto): Promise<PayoutQuoteDto> {
    const amount = BigInt(query.amount);
    const event = await this.loadBettableEvent(
      query.eventId,
      query.optionIndex,
      amount,
      new Date(),
    );

    const echo = {
      eventId: query.eventId,
      optionIndex: query.optionIndex,
      amount: query.amount,
    };

    // 온체인 번호가 아닌 행(시드 데이터)은 물어볼 대상이 아니다. 조회 실패가 아니므로
    // 체인을 부르지 않고 바로 답한다.
    if (!DECIMAL.test(event.chainEventId)) return unavailableQuote(echo);

    /*
      체인이 연속 실패 중이면 묻지 않고 바로 폴백을 준다 (S15P21A503-901).

      **목록 배당과 같은 차단기를 공유한다.** 체인이 배당 조회에 죽어 있으면 견적에도 죽어
      있으므로, 각자 임계까지 헛되이 백오프를 기다릴 이유가 없다.

      ⚠️ 부작용을 알고 받는다 — 목록 조회 때문에 열린 차단이 견적의 예상 수령액도 빈칸으로
      만든다. 그 화면에는 이미 폴백이 있고, 429 상황에서는 어차피 둘 다 실패한다.
    */
    if (this.breaker.isOpen()) return unavailableQuote(echo);

    try {
      const blockNumber = await this.latestBlockNumber();
      const preview = await this.chain.previewOdds(
        this.marketAddress,
        BigInt(event.chainEventId),
        query.optionIndex,
        blockNumber,
      );

      /*
        🔴 **여기가 성공 지점이다** — 아래의 `unavailableQuote` 반환들보다 앞이다.

        아래에서 견적을 못 내고 돌아가는 경우(산식이 체인보다 후함 · 체인이 모르는 풀)는
        **체인 조회가 아니라 값 판정의 결과**다. 체인은 정상으로 답했다. 그것을 실패로 세면
        데이터가 이상한 이벤트 셋을 조회한 것만으로 **멀쩡한 체인에 차단이 열린다.**
      */
      this.breaker.recordSuccess();

      const pools = await this.sumConfirmedPools(event.id, query.optionIndex);
      const totalPool = pools.total;

      if (preview.available) {
        if (overpromisesAgainstChain(totalPool, preview.netPool)) {
          this.logger.error(
            `견적 산식이 체인보다 후하다 — 견적을 내지 않는다: ` +
              `eventId=${event.id} totalPool=${totalPool} netPool=${preview.netPool}`,
          );
          return unavailableQuote(echo);
        }
      } else if (pools.option !== 0n) {
        // 체인은 그 선택지에 아무것도 없다는데 DB 에는 확정 베팅이 있다. **DB 가 체인보다
        // 앞설 수 없으므로** 이 조합은 성립하지 않는다 — 체인이 우리가 아는 그 판을 보고
        // 있지 않다는 뜻이다(`CHAIN_ADAPTER=mock` 인 로컬 개발이 여기 걸린다).
        // 없는 풀로 계산하면 분모만 작아져 **터무니없이 후한 숫자**가 나온다.
        this.logger.warn(
          `체인이 모르는 풀이 DB 에 있다 — 견적을 내지 않는다: ` +
            `eventId=${event.id} optionIndex=${query.optionIndex} dbPool=${pools.option}`,
        );
        return unavailableQuote(echo);
      }

      // 여기까지 온 `available === false` 는 산정 불가가 아니다. 마감·취소·정산은 위에서
      // 이미 걸러졌고 DB 도 0 이므로, 남는 뜻은 "그 선택지에 아직 아무도 걸지 않았다" 뿐이다.
      // 내 금액을 더하면 분모가 생겨 견적은 그대로 나온다.
      const optionPool = preview.available ? preview.optionPool : 0n;

      const quote = quotePayout(totalPool, optionPool, amount);

      return {
        ...echo,
        available: true,
        expectedPayout: quote.expectedPayout.toString(),
        oddsBp: quote.oddsBp.toString(),
        oddsBlockNumber: blockNumber.toString(),
      };
    } catch (cause) {
      // 체인 조회가 실패했다. 연속되면 차단이 열려 다음 견적은 기다리지 않는다 (-901).
      this.breaker.recordFailure();

      // 견적 한 칸 때문에 베팅 창을 통째로 막지 않는다 (S15P21A503-317 과 같은 정책).
      this.logger.warn(
        `견적 조회 실패 — 금액 없이 응답한다: ${String(cause)}`,
        cause instanceof Error ? cause.stack : undefined,
      );

      return unavailableQuote(echo);
    }
  }

  /**
   * 이벤트의 전체 풀과 한 선택지의 풀을 DB 에서 합친다.
   *
   * **확정(`CONFIRMED`)만 센다.** 접수 대기 중인 돈은 아직 체인에 없어서, 더하면 같은 요청
   * 안에서 비교하는 온체인 `netPool` 과 반드시 어긋난다(S15P21A503-181 의 판단과 같다).
   *
   * 선택지별로 나눠 받는 이유는 **체인이 그 선택지를 모른다고 답했을 때** 그 말이 맞는지
   * 보기 위해서다. 전체 합만으로는 "빈 선택지" 와 "체인이 다른 판을 보고 있음" 이 구분되지
   * 않는다.
   *
   * @param eventId 대상 이벤트의 DB 기본키
   * @param optionIndex 따로 떼어 볼 선택지 번호
   * @returns 전체 합과 그 선택지의 합. 한 건도 없으면 각각 0
   */
  private async sumConfirmedPools(
    eventId: bigint,
    optionIndex: number,
  ): Promise<{ total: bigint; option: bigint }> {
    const sums = await this.prisma.bet.groupBy({
      by: ['optionIndex'],
      where: { eventId, status: CONFIRMED },
      _sum: { amount: true },
    });

    return sums.reduce(
      (pools, sum) => ({
        total: pools.total + (sum._sum.amount ?? 0n),
        option:
          sum.optionIndex === optionIndex
            ? pools.option + (sum._sum.amount ?? 0n)
            : pools.option,
      }),
      { total: 0n, option: 0n },
    );
  }

  /**
   * 서명할 문서를 발급한다 (Slice 1.4.1).
   *
   * **DB 에 아무것도 쓰지 않는다.** 논스가 영속화되는 지점은 {@link createBet} 의 트랜잭션
   * 하나뿐이다. 발급용 저장소를 두면 쓰이지 않은 논스를 청소해야 하고, 예약과 논스 저장이
   * 서로 다른 트랜잭션으로 갈라진다 — 완료 기준 ②가 금지하는 상태다.
   *
   * 여기서 도는 검사는 **헛서명을 막기 위한 빠른 실패**다. 사용자가 지갑 창을 띄우고 승인한
   * 뒤에 400 을 받는 것보다, 그 전에 막는 편이 낫다. 진짜 판정은 접수와 체인이 한다.
   *
   * @param user 베팅하는 사용자
   * @param request 대상 이벤트·선택지·금액
   * @returns 지갑에 그대로 넘길 수 있는 EIP-712 서명 문서
   * @throws {AppException} 404 NOT_FOUND 그런 이벤트가 없을 때
   * @throws {AppException} 409 BET_EVENT_CLOSED 마감됐거나 OPEN 이 아닐 때
   * @throws {AppException} 409 BET_ALREADY_PLACED 이미 그 이벤트에 참여했을 때
   * @throws {AppException} 422 BET_AMOUNT_OUT_OF_RANGE 금액이 범위 밖일 때
   * @throws {AppException} 422 BET_INSUFFICIENT_BALANCE 포인트가 모자랄 때
   */
  async createIntent(
    user: AuthenticatedUser,
    request: CreateBetIntentRequestDto,
  ): Promise<CreateBetIntentResponseDto> {
    const now = new Date();
    const amount = BigInt(request.amount);
    const event = await this.loadBettableEvent(
      request.eventId,
      request.optionIndex,
      amount,
      now,
    );

    await this.assertNotPlaced(event.id, user.walletAddress);
    await this.assertBalance(BigInt(user.userId), amount);

    return buildSigningPayload(this.domain, {
      // 서명에 들어가는 것은 **온체인 번호**다. 요청의 eventId(DB 기본키)가 아니다 —
      // 컨트랙트는 우리 DB 를 모른다.
      eventId: event.chainEventId,
      // 남의 지갑으로 발급할 수 없다. 요청 본문에 주소가 없는 것이 그 보장이다.
      bettor: user.walletAddress,
      optionIndex: request.optionIndex,
      amount: amount.toString(),
      // 임의 uint64. 컨트랙트가 비트맵으로 사용 여부만 보므로 순차일 필요가 없다(-183).
      nonce: issueNonce(),
      deadline: this.resolveDeadline(event.closesAt, now),
    });
  }

  /**
   * 베팅을 접수하고 포인트를 예약한다 (Slice 1.4.1 ~ 1.4.3).
   *
   * ## 검사 순서가 곧 안전장치다
   *
   * ```
   * ① eventId 범위 가드   ← DB 조회 전에 막는다 (BIGINT 초과가 500 이 되는 것을 막음)
   * ② 이벤트·선택지 조회
   * ③ 상태 · 화면 마감
   * ④ 선택지 실재
   * ⑤ 금액 범위          ← 여기서 amount 가 BIGINT 안에 들어옴이 보장된다
   * ⑥ deadline 범위
   * ⑦ 서명 검증
   * ⑧ 단일 트랜잭션: 접수 행 → 조건부 예약
   * ```
   *
   * 🔴 **⑤가 ⑧보다 앞이어야 한다.** `amount` 가 DB 로 가는 유일한 지점이 ⑧이고, 그때는
   * 이미 `maxBet` 이하임이 보장돼 있다(`maxBet` 자체가 BIGINT 컬럼값이다). 순서를 바꾸면
   * 20자리 금액이 드라이버까지 내려가 **500 이 조용히 돌아온다.**
   *
   * @param user 베팅하는 사용자
   * @param request 서명 재료 발급 응답을 그대로 실은 접수 요청
   * @returns 접수된 베팅과 예약 직후 가용 베팅액
   * @throws {AppException} 400 VALIDATION_FAILED 선택지가 없거나 deadline 이 범위 밖일 때
   * @throws {AppException} 400 SIGNATURE_INVALID 서명자가 바인딩 지갑과 다를 때
   * @throws {AppException} 404 NOT_FOUND 그런 이벤트가 없을 때
   * @throws {AppException} 409 BET_EVENT_CLOSED · BET_ALREADY_PLACED · BET_NONCE_DUPLICATED
   * @throws {AppException} 422 BET_AMOUNT_OUT_OF_RANGE · BET_INSUFFICIENT_BALANCE
   */
  async createBet(
    user: AuthenticatedUser,
    request: CreateBetRequestDto,
  ): Promise<CreateBetResponseDto> {
    const now = new Date();
    const amount = BigInt(request.amount);
    const event = await this.loadBettableEvent(
      request.eventId,
      request.optionIndex,
      amount,
      now,
    );

    this.assertDeadline(request.deadline, event.closesAt, now);

    const message: BetSignaturePayload = {
      eventId: event.chainEventId,
      bettor: user.walletAddress,
      optionIndex: request.optionIndex,
      amount: amount.toString(),
      nonce: request.nonce,
      deadline: request.deadline,
    };

    // 컨트랙트가 할 계산을 미리 한다. 여기서 걸러내지 않으면 접수는 성공하고
    // 수십 초 뒤 온체인에서 SIGNATURE_INVALID 로 거절된다 — 그동안 잔액이 묶인다.
    if (
      recoverBetSigner(this.domain, message, request.signature) !==
      user.walletAddress
    ) {
      throw new AppException(
        ERROR_CODES.SIGNATURE_INVALID,
        HttpStatus.BAD_REQUEST,
        '서명을 확인할 수 없습니다.',
      );
    }

    const userId = BigInt(user.userId);
    let created;
    try {
      created = await this.placeBet(
        userId,
        user.walletAddress,
        event.id,
        request,
        amount,
      );
    } catch (cause) {
      // UNIQUE 위반을 여기서 가른다. **되감긴 트랜잭션 밖이어야** 어느 제약이 걸렸는지
      // 다시 물어볼 수 있다.
      throw await this.toInsertError(cause, event.id, user.walletAddress);
    }

    return {
      id: created.bet.id.toString(),
      // 방금 이 서비스가 공유 상수로 넣은 값이라 다시 검사하지 않는다.
      status: QUEUED,
      eventId: created.bet.eventId.toString(),
      optionIndex: created.bet.optionIndex,
      amount: created.bet.amount.toString(),
      nonce: created.bet.nonce,
      deadlineAt: created.bet.deadline.toISOString(),
      pointBalance: created.pointBalance.toString(),
    };
  }

  /**
   * 예약과 접수를 한 트랜잭션으로 확정한다 (완료 기준 ①·②).
   *
   * @param userId 사용자
   * @param walletAddress 바인딩 지갑(소문자)
   * @param eventId 대상 이벤트
   * @param request 접수 요청
   * @param amount 베팅 금액
   * @returns 만들어진 접수 행과 예약 직후 가용 베팅액
   */
  private async placeBet(
    userId: bigint,
    walletAddress: string,
    eventId: bigint,
    request: CreateBetRequestDto,
    amount: bigint,
  ) {
    return this.prisma.$transaction(async (tx) => {
      // 🔴 **접수는 차감하지 않는다. 예약한다** (S15P21A503-355).
      //
      // 잔액이 실제로 주는 것은 온체인 확정(`indexer/handlers/bet.ts`) 하나뿐이고,
      // 거절·만료는 예약을 **해제**한다. 잔액이 두 번 움직이지 않으므로 이중 지급이
      // 구조적으로 불가능해진다.
      //
      // 예약이 행보다 **뒤에** 오는 것은 `reserveForBet` 이 `betId` 를 필요로 하기
      // 때문이다(배정 내역을 그 행에 적는다). 같은 트랜잭션이라 예약이 실패하면 방금
      // 만든 행도 함께 사라진다.
      const bet = await this.insertOrRecycleBet(
        tx,
        userId,
        walletAddress,
        eventId,
        request,
        amount,
      );

      // 판정과 갱신이 한 문장이라 DB 가 직렬화한다. 읽고 비교한 뒤 쓰면 동시 요청 둘이
      // 같은 잔액을 읽어 **둘 다 통과한다** (완료 기준 ①).
      const reserved = await reserveForBet(tx, userId, bet.id, amount);

      if (!reserved.ok) {
        throw new AppException(
          ERROR_CODES.BET_INSUFFICIENT_BALANCE,
          HttpStatus.UNPROCESSABLE_ENTITY,
          '포인트가 부족합니다.',
        );
      }

      // 같은 트랜잭션 안에서 읽어야 방금 잠근 값이 반영된 잔액이 나온다. 밖에서 읽으면
      // 그 사이 다른 요청이 끼어들어 응답과 실제가 어긋날 수 있다.
      const after = await tx.user.findUniqueOrThrow({
        where: { id: userId },
        select: BALANCE_SELECT,
      });

      return { bet, pointBalance: availableForBet(after) };
    });
  }

  /**
   * 접수 행을 만든다. **거절된 행이 있으면 그 자리에 덮어쓴다** (S15P21A503-315).
   *
   * ## 왜 재활용인가
   *
   * `@@unique([eventId, walletAddress])` 는 상태를 보지 않아, 거절·환불된 사용자가 같은
   * 경기에 다시 걸 수 없었다. 컨트랙트는 **성사된 베팅만** 참가로 치므로 DB 가 온체인보다
   * 엄격한 상태였다. 유니크를 빼면 1인 1이벤트가 무너지고 "거절된 건 제외" 같은 조건부
   * 유니크는 Prisma 가 표현하지 못해, 스키마를 건드리지 않는 길은 제자리 재활용뿐이다.
   *
   * ## 조건부 UPDATE 가 동시성 방어다
   *
   * 선조회(`existing`)는 **분기를 고르는 데만** 쓴다. `SELECT` 는 락을 잡지 않아, 동시 요청
   * 둘이 같은 거절 행을 보고 둘 다 덮으면 **예약은 두 번, 남는 행은 하나**가 된다.
   * 그래서 실제 쓰기는 `status: REJECTED` 를 조건으로 달아 DB 가 직렬화하게 한다 — 잔액
   * 예약(`balance/ledger` 의 조건부 갱신 한 문장)이 쓰는 것과 같은 관용구다. 진 쪽은 0건을
   * 받고 409 가 된다.
   *
   * 순서를 뒤집어 **P2002 에서 재활용으로 넘어갈 수는 없다.** PostgreSQL 은 트랜잭션 안에서
   * 에러가 나면 트랜잭션 전체를 abort 시켜 이후 쿼리를 받지 않는다.
   *
   * @param tx 활성 트랜잭션 클라이언트 (예약과 같은 트랜잭션이어야 한다)
   * @param userId 사용자
   * @param walletAddress 바인딩 지갑(소문자)
   * @param eventId 대상 이벤트
   * @param request 접수 요청
   * @param amount 베팅 금액
   * @returns 만들어졌거나 재활용된 접수 행
   * @throws {AppException} 409 BET_ALREADY_PLACED 재활용 직전에 다른 요청이 자리를 가져갔을 때
   */
  private async insertOrRecycleBet(
    tx: Prisma.TransactionClient,
    userId: bigint,
    walletAddress: string,
    eventId: bigint,
    request: CreateBetRequestDto,
    amount: bigint,
  ): Promise<PlacedBetRow> {
    // 받은 문자열을 그대로 넣지 않는다. 인덱서는 체인 로그의 논스를 BigInt(...).toString()
    // 으로 정규화해 대조하므로, 저장값도 같은 정규형이어야 한다. DTO 정규식이 앞자리 0 을
    // 막지만 정규형을 **만드는** 것은 이 왕복이다.
    const nonce = BigInt(request.nonce).toString();
    const deadline = new Date(request.deadline * 1000);

    const existing = await tx.bet.findUnique({
      where: { eventId_walletAddress: { eventId, walletAddress } },
      select: { id: true, status: true, nonce: true },
    });

    if (existing?.status !== REJECTED) {
      // 행이 없으면 신규 접수다. 있는데 거절 상태가 아니면 UNIQUE 가 막고,
      // 어느 제약이었는지는 `toInsertError` 가 트랜잭션 밖에서 가른다.
      //
      // 체인 컬럼 4종과 failReason 은 **비워 둔다** — 인덱서가 소유한다. 미리 채우면
      // 확정 핸들러의 좌표 유니크와 다툰다(-189 담당자 확인 사항).
      return tx.bet.create({
        data: {
          eventId,
          userId,
          walletAddress,
          optionIndex: request.optionIndex,
          amount,
          status: QUEUED,
          signature: request.signature,
          nonce,
          deadline,
        },
        select: {
          id: true,
          eventId: true,
          optionIndex: true,
          amount: true,
          nonce: true,
          deadline: true,
        },
      });
    }

    const [recycled] = await tx.bet.updateManyAndReturn({
      where: { id: existing.id, status: REJECTED },
      data: {
        optionIndex: request.optionIndex,
        amount,
        status: QUEUED,
        signature: request.signature,
        nonce,
        deadline,
        // 거절 흔적을 지운다.
        failReason: null,
        // 🔴 예약 두 칸도 반드시 0 으로 덮는다 (S15P21A503-355).
        //
        // 거절 시 `releaseReservation` 이 0 으로 만들지만, 해제와 재활용이 경쟁하면
        // 예약이 남은 행을 덮어쓸 수 있다. 여기서 명시적으로 0 을 쓰면 순서와 무관하게
        // 수렴한다 — 아래 `reserveForBet` 이 곧바로 새 값을 채운다.
        reservedSoft: 0,
        reservedHard: 0,
        // 🔴 온체인 거절(`handleBetRejected`)은 batchId 를 비우지 않는다. 그대로 두면
        // 대기열 조회(`status=QUEUED AND batchId IS NULL`)에 걸리지 않아, 접수는 됐는데
        // 배치에 영영 실리지 않고 만료 처리도 되지 않는다 — 잔액만 묶인다.
        batchId: null,
        // 사용자에게는 방금 건 베팅이다. 두지 않으면 마이페이지 이력(-205)의 최신순
        // 정렬이 **거절됐던 옛 시각**을 말한다.
        createdAt: new Date(),
      },
    });

    if (recycled === undefined) {
      // 읽고 나서 쓰기 전에 다른 요청이 같은 자리를 재활용해 갔다.
      throw alreadyPlaced();
    }

    // 재활용은 정상 경로라 warn 이 아니다. 이 줄이 필요한 이유는 **옛 논스가 여기서
    // 사라지기 때문**이다 — 뒤늦게 도착한 그 논스의 체인 로그는 인덱서에서
    // "접수 건을 찾을 수 없어 건너뜀" 으로만 남고, 이 로그가 없으면 어느 행이었는지
    // 되짚을 수 없다.
    this.logger.log(
      `거절 건 재활용 — betId=${recycled.id} eventId=${eventId} ` +
        `wallet=${walletAddress} 옛 논스=${existing.nonce} → 새 논스=${nonce}`,
    );

    return recycled;
  }

  /**
   * 접수 INSERT 가 UNIQUE 에 걸렸을 때 어느 제약인지 가려 응답을 나눈다.
   *
   * 둘의 **사용자 행동이 다르다** — 중복 참가는 다시 시도해도 소용없지만, 논스 중복은
   * 서명 재료부터 다시 받으면 된다. 하나로 묶으면 화면이 그 안내를 나눌 수 없다.
   *
   * **오류에 실린 제약 이름을 믿지 않는다.** Prisma 7 은 드라이버에 따라 `meta.target` 을
   * 비워 보내고, 그러면 두 경우가 한 응답으로 뭉개진다. 대신 **DB 에 직접 물어본다** —
   * 같은 (이벤트, 지갑) 행이 **거절 상태가 아닌 채로** 있으면 중복 참가, 아니면 남은
   * 후보는 논스뿐이다.
   * 세 번째 UNIQUE(`chainId, txHash, logIndex`)는 걸릴 수 없다 — 셋 다 NULL 로 들어가고
   * PostgreSQL 은 NULL 을 서로 다른 값으로 본다.
   *
   * ⚠️ **거절 상태를 빼는 것이 -315 의 요구다.** 거절된 행은 재활용 대상이라 그 자리에
   * 남아 있어도 중복 참가가 아니다. 그때 P2002 가 났다면 걸린 것은 논스 쪽이다
   * (`insertOrRecycleBet` 의 UPDATE 가 `(walletAddress, nonce)` 에 부딪힌 경우).
   * 상태를 안 보면 "서명 재료를 다시 받으라" 고 해야 할 자리에 "이미 참여한 경기" 를
   * 돌려주게 된다 — 사용자가 할 수 있는 행동이 정반대다.
   *
   * @param cause 트랜잭션이 던진 오류
   * @param eventId 대상 이벤트
   * @param walletAddress 베팅한 지갑
   * @returns 옮겨 담은 예외. UNIQUE 위반이 아니면 원래 오류를 그대로 돌려준다
   */
  private async toInsertError(
    cause: unknown,
    eventId: bigint,
    walletAddress: string,
  ): Promise<unknown> {
    if (
      !(cause instanceof Prisma.PrismaClientKnownRequestError) ||
      cause.code !== 'P2002'
    ) {
      return cause;
    }

    const placed = await this.prisma.bet.findUnique({
      where: { eventId_walletAddress: { eventId, walletAddress } },
      select: { status: true },
    });

    return placed !== null && placed.status !== REJECTED
      ? alreadyPlaced()
      : new AppException(
          ERROR_CODES.BET_NONCE_DUPLICATED,
          HttpStatus.CONFLICT,
          '이미 사용된 서명입니다. 서명 재료를 다시 받아 주세요.',
        );
  }

  /**
   * 베팅할 수 있는 이벤트인지 확인하고 필요한 정보를 읽어 온다.
   *
   * 발급과 접수가 **같은 검사를 공유한다.** 갈라지면 발급은 통과하는데 접수가 막히는
   * 조합이 생기고, 사용자는 서명까지 하고 나서 거절당한다.
   *
   * @param rawEventId 요청의 이벤트 ID(DB 기본키 문자열)
   * @param optionIndex 요청의 선택지 번호
   * @param amount 요청 금액
   * @param now 판정 기준 시각
   * @returns 베팅 가능한 이벤트
   */
  private async loadBettableEvent(
    rawEventId: string,
    optionIndex: number,
    amount: bigint,
    now: Date,
  ): Promise<BetEventRow> {
    const eventId = BigInt(rawEventId);

    // 컬럼이 담을 수 없는 값은 **가리킬 수 있는 경기가 아예 없다.** 조회에 그대로 넣으면
    // 드라이버가 던져 500 이 된다(-277 이 충전 건 조회에서 겪은 자리와 같다).
    // 형식은 정수라 400 이 아니라, 조회 실패와 같은 결론인 404 로 답한다.
    if (eventId > MAX_BIGINT) {
      throw notFound();
    }

    const event = await this.prisma.bettingEvent.findUnique({
      where: { id: eventId },
      select: {
        id: true,
        chainEventId: true,
        status: true,
        closesAt: true,
        minBet: true,
        maxBet: true,
        options: { select: { optionIndex: true } },
      },
    });

    if (event === null) {
      throw notFound();
    }

    this.assertOpen(event, now);

    // 컨트랙트가 이 검사를 우리에게 맡겼다 — `_checkBet` 주석이
    // *"접수 API(-185)가 betting_options 로 이미 막으므로"* 라고 적고 있다.
    if (!event.options.some((option) => option.optionIndex === optionIndex)) {
      throw new AppException(
        ERROR_CODES.VALIDATION_FAILED,
        HttpStatus.BAD_REQUEST,
        '입력값이 올바르지 않습니다.',
        [{ field: 'optionIndex', reasons: ['존재하지 않는 선택지입니다.'] }],
      );
    }

    if (amount < event.minBet || amount > event.maxBet) {
      throw new AppException(
        ERROR_CODES.BET_AMOUNT_OUT_OF_RANGE,
        HttpStatus.UNPROCESSABLE_ENTITY,
        '베팅 금액이 허용 범위를 벗어났습니다.',
        {
          minBet: event.minBet.toString(),
          maxBet: event.maxBet.toString(),
        },
      );
    }

    return event;
  }

  /**
   * 아직 베팅을 받는 이벤트인지 본다.
   *
   * **저장된 상태만으로는 부족하다.** 마감 잡은 폴링 주기만큼 늦게 돌아서, 화면 마감이
   * 지났는데 `status` 가 아직 `OPEN` 인 구간이 있다. 목록 조회(-179)가 같은 식으로 조회
   * 시점에 판정한다.
   *
   * **화면 마감으로 끊는 이유**는 배치가 체인에 도착할 때까지 걸리는 시간 때문이다.
   * 온체인 마감까지 받으면 막판 접수가 배치 도착 전에 마감을 넘겨 **전부 거절된다.**
   *
   * @param event 대상 이벤트
   * @param now 판정 기준 시각
   * @throws {AppException} 409 BET_EVENT_CLOSED
   */
  private assertOpen(
    event: Pick<BetEventRow, 'status' | 'closesAt'>,
    now: Date,
  ): void {
    const displayClosesAt =
      event.closesAt.getTime() - this.closeMarginSeconds * 1000;

    if (event.status !== OPEN || now.getTime() >= displayClosesAt) {
      throw new AppException(
        ERROR_CODES.BET_EVENT_CLOSED,
        HttpStatus.CONFLICT,
        '베팅이 마감된 경기입니다.',
      );
    }
  }

  /**
   * 이미 그 이벤트에 참여했는지 본다. **발급 단계 전용의 빠른 실패다** —
   * 접수의 최종 판정은 `bets` 의 UNIQUE 가 한다.
   *
   * **거절(`REJECTED`)된 건은 통과시킨다** (S15P21A503-315). 그 행은 접수 때 재활용되므로
   * 여기서 막으면 사용자는 서명 창까지 가 보지도 못한다 — 이 검사는 `createIntent` 에서만
   * 도는데, 그 앞에서 409 를 받으면 재활용 경로 자체에 도달하지 못한다.
   *
   * @param eventId 대상 이벤트
   * @param walletAddress 베팅하는 지갑(소문자)
   * @throws {AppException} 409 BET_ALREADY_PLACED
   */
  private async assertNotPlaced(
    eventId: bigint,
    walletAddress: string,
  ): Promise<void> {
    const placed = await this.prisma.bet.findUnique({
      where: { eventId_walletAddress: { eventId, walletAddress } },
      select: { status: true },
    });

    if (placed !== null && placed.status !== REJECTED) {
      throw alreadyPlaced();
    }
  }

  /**
   * 포인트가 충분한지 본다. **발급 단계 전용의 빠른 실패다** — 진짜 판정은 접수의 조건부
   * 갱신이 한다. 여기서 통과해도 그 사이 다른 요청이 잔액을 쓰면 접수에서 막힌다.
   *
   * @param userId 사용자
   * @param amount 베팅 금액
   * @throws {AppException} 422 BET_INSUFFICIENT_BALANCE
   */
  private async assertBalance(userId: bigint, amount: bigint): Promise<void> {
    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id: userId },
      select: BALANCE_SELECT,
    });

    // 베팅은 Soft·Hard 양쪽을 쓸 수 있으므로 가용 **베팅**액으로 본다. 인출은 Hard 만
    // 쓰므로 다른 값을 본다(`withdrawals.service.ts`) — 선지급(356) 이후 두 값이 갈라진다.
    if (availableForBet(user) < amount) {
      throw new AppException(
        ERROR_CODES.BET_INSUFFICIENT_BALANCE,
        HttpStatus.UNPROCESSABLE_ENTITY,
        '포인트가 부족합니다.',
      );
    }
  }

  /**
   * 발급할 서명의 만료 시각을 정한다.
   *
   * `min(지금 + TTL, 온체인 마감)` 이다. **상한을 `closesAt` 으로 두는 이유**: 그 뒤에는
   * 컨트랙트가 어차피 `EVENT_NOT_OPEN` 으로 거절한다. 새 상수를 만들지 않고 도메인 값에서
   * 끌어온다.
   *
   * @param closesAt 온체인 마감
   * @param now 기준 시각
   * @returns 유닉스 초
   */
  private resolveDeadline(closesAt: Date, now: Date): number {
    const closesAtSeconds = Math.floor(closesAt.getTime() / 1000);
    const ttlSeconds = Math.floor(now.getTime() / 1000) + SIGNATURE_TTL_SECONDS;

    return Math.min(ttlSeconds, closesAtSeconds);
  }

  /**
   * 접수 요청의 `deadline` 이 쓸 만한 값인지 본다.
   *
   * **하한** — 릴레이어는 `deadline` 이 임박한 건을 배치에 싣지 않고 만료 처리한다
   * (`expireStaleBets`). 그보다 임박한 서명을 받으면 **접수되자마자 거절될 건에 잔액을
   * 묶는 셈**이다.
   *
   * **상한** — 온체인 마감을 넘는 만료는 의미가 없다. 컨트랙트가 마감 이후 요청을 거절하므로
   * 그 구간은 잔액만 오래 묶는다.
   *
   * @param deadline 요청의 만료(유닉스 초)
   * @param closesAt 온체인 마감
   * @param now 기준 시각
   * @throws {AppException} 400 VALIDATION_FAILED
   */
  private assertDeadline(deadline: number, closesAt: Date, now: Date): void {
    const nowSeconds = Math.floor(now.getTime() / 1000);
    const closesAtSeconds = Math.floor(closesAt.getTime() / 1000);
    const tooSoon = deadline <= nowSeconds + this.expiryMarginSeconds;

    if (tooSoon || deadline > closesAtSeconds) {
      throw new AppException(
        ERROR_CODES.VALIDATION_FAILED,
        HttpStatus.BAD_REQUEST,
        '입력값이 올바르지 않습니다.',
        [
          {
            field: 'deadline',
            reasons: [
              '서명 만료가 너무 임박했거나 경기 마감을 넘었습니다. 서명 재료를 다시 받아 주세요.',
            ],
          },
        ],
      );
    }
  }
}

/** 없는 경기와 가리킬 수 없는 번호를 같은 결론으로 묶는다. */
function notFound(): AppException {
  return new AppException(
    ERROR_CODES.NOT_FOUND,
    HttpStatus.NOT_FOUND,
    '경기를 찾을 수 없습니다.',
  );
}

/** 1인 1이벤트 위반. 발급 단계의 선조회와 접수의 UNIQUE 가 같은 응답을 준다. */
function alreadyPlaced(): AppException {
  return new AppException(
    ERROR_CODES.BET_ALREADY_PLACED,
    HttpStatus.CONFLICT,
    '이미 참여한 경기입니다.',
  );
}

/**
 * 견적을 내지 못했을 때의 응답 (S15P21A503-319).
 *
 * **사유를 담지 않는다.** 체인이 `available=false` 의 사유를 구분하지 않으므로, 서버가
 * 지어내면 화면에 근거 없는 문구가 뜬다. 경기 상태 때문이 아니라는 것은 **200 으로 답했다는
 * 사실 자체**가 말해 준다 — 마감·정산·취소는 409 다.
 *
 * @param echo 되울릴 요청값
 * @returns 세 값이 비어 있는 견적 응답
 */
function unavailableQuote(echo: {
  eventId: string;
  optionIndex: number;
  amount: string;
}): PayoutQuoteDto {
  return {
    ...echo,
    available: false,
    expectedPayout: null,
    oddsBp: null,
    oddsBlockNumber: null,
  };
}

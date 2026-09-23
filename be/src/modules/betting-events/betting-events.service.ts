/**
 * @file betting-events.service.ts
 * @description 베팅 이벤트 생성 및 조회 비즈니스 로직 서비스.
 * 메타데이터 해시 생성, Pending 저장소 선반영 후 온체인 트랜잭션 발행, 동적 상태 파생 목록 조회 및 장기 잔류 감지를 수행한다.
 */

import { HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  BET_STATUSES,
  BETTING_EVENT_STATUSES,
  computeMetadataHash,
  NO_WINNER_OPTION_INDEX,
  overpromisesAgainstChain,
  quotePayout,
} from '@app/shared';
import type { BettingEventStatus, KboGameStatus } from '@app/shared';
import {
  ADMIN_TX_PORT,
  AdminTxError,
  type AdminTxFailure,
  type AdminTxPort,
  type SentTx,
} from '../../clients/chain/admin-tx.port';
import {
  CHAIN_PORT,
  WATCHED_ADDRESSES,
  type ChainPort,
  type OddsQuery,
  type PreviewOdds,
  type WatchedAddress,
} from '../../clients/chain/chain.port';
import { ChainReadBreaker } from '../../clients/chain/chain-read-breaker';
import type { AuthenticatedUser } from '../../common/auth/authenticated-user';
import { MAX_BIGINT } from '../../common/bigint-range';
import type { Env } from '../../common/config/env.schema';
import { AppException } from '../../common/errors/app.exception';
import { ERROR_CODES } from '../../common/errors/codes';
import { PrismaService } from '../../common/prisma/prisma.service';
import { KST_OFFSET_MS } from '../../common/time/kst';
import { Prisma } from '../../generated/prisma/client';
import type {
  AdminBettingEventItemDto,
  AdminBettingEventsPageDto,
  FinalizationKind,
  PendingFinalizationDto,
} from './dto/admin-betting-events-page.response.dto';
import {
  BASIS_POINT_SCALE,
  ODDS_UNAVAILABLE,
  type BettingEventDetailDto,
  type BettingEventDetailOptionDto,
  type BettingEventGameDto,
  type MyBetDto,
} from './dto/betting-event-detail.response.dto';
import type { ChainTxReceiptDto } from './dto/chain-tx-receipt.response.dto';
import type {
  BettingEventItemDto,
  BettingEventsPageDto,
} from './dto/betting-events-page.response.dto';
import type { CreateBettingEventRequestDto } from './dto/create-betting-event.request.dto';
import type { CreateBettingEventResponseDto } from './dto/create-betting-event.response.dto';
import {
  DEFAULT_PAGE,
  DEFAULT_SIZE,
  type EventSort,
  type ListBettingEventsQueryDto,
  type MineFilter,
} from './dto/list-betting-events.query.dto';
import { DEFAULT_STALE_MINUTES } from './dto/stale-pending-events.query.dto';
import type { StalePendingEventsResponseDto } from './dto/stale-pending-events.response.dto';

const [OPEN, CLOSED, SETTLED, CANCELLED] = BETTING_EVENT_STATUSES;
const [QUEUED, CONFIRMED] = BET_STATUSES;

/**
 * 장기 잔류 조회가 한 번에 싣는 최대 건수 (S15P21A503-469, 감사 DB-12).
 *
 * 이 목록은 **정상 운영이면 비어 있어야 한다.** 200건이 잡혔다면 이미 한 건씩 확인할
 * 단계가 아니라 릴레이어·체인 쪽 원인을 찾을 단계다 — 그래서 *"충분히 넉넉하되 화면이
 * 감당하는"* 수로 잡았다. 넘치면 응답의 `truncated` 가 그 사실을 알린다.
 */
const STALE_PENDING_LIMIT = 200;

/** 하루 (밀리초). `to` 상한을 다음 날 자정으로 잡는 데 쓴다. */
const ONE_DAY_MS = 24 * 60 * 60 * 1000;

/**
 * 장기 잔류 조회의 raw 결과 한 줄.
 *
 * `$queryRaw` 는 Prisma 가 타입을 만들어 주지 않으므로 여기서 선언한다. **컬럼 이름과
 * 순서가 SQL 과 짝**이라 한쪽만 고치면 런타임에 `undefined` 가 흐른다 — 함께 고친다.
 */
interface StalePendingRow {
  metadataHash: string;
  title: string;
  category: string;
  startsAt: Date;
  createdAt: Date;
  chainId: number | null;
  txHash: string | null;
}

/**
 * 풀에 세는 베팅 상태 — **확정(`CONFIRMED`)만** (S15P21A503-181).
 *
 * ## 접수(`QUEUED`)를 왜 빼는가
 *
 * 티켓 원문은 *"접수와 확정 상태 베팅의 합"* 이었다. **구현 중에 확정만으로 좁혔다.**
 *
 * `CONFIRMED` 합은 인덱서가 온체인 로그로 유지하는 값이라 **체인의 풀과 같다.** 반면
 * `QUEUED` 를 더하면 아직 체인에 없는 돈이 섞여 **온체인 풀과 반드시 달라진다.** 같은 화면에
 * 온체인 기준 예상 수령액(S15P21A503-317)이 함께 뜨면 사용자가 `내 금액 × oddsBp` 를 계산해
 * 대조할 수 있고, 그때 두 숫자가 어긋난다. 같은 개념에 정본이 둘이 되는 것이 더 나쁘다.
 *
 * 대가는 신선도다. 릴레이어 배치와 블록 시간만큼 풀 반영이 늦다(로컬은 거의 즉시, Sepolia 는
 * 십수 초~1분). 그러나 **그것이 체인의 실제 상태**이고, 이 배당률은 애초에 약속이 아니라
 * 마감 시점 풀로 정해지므로(§`oddsBp` 설명) 몇 초 빠른 추정보다 다른 화면과 일치하는 편이 낫다.
 */
const POOLED_BET_STATUSES = [CONFIRMED];

/**
 * "걸었다" 로 보는 베팅 상태 — 접수와 확정 (S15P21A503-554).
 *
 * ## 위 `POOLED_BET_STATUSES` 와 기준이 다른 것이 의도다
 *
 * 풀은 *"체인에 얼마가 있나"* 를 묻기에 확정만 센다. `myBetPlaced` 가 묻는 것은
 * *"내가 이 경기에 손을 댔나"* 다 — 접수(`QUEUED`)는 체인에 없어도 **사용자는 이미 걸었고**
 * 포인트도 예약돼 있다. 빼면 방금 건 사람에게 `베팅 가능` 카드를 다시 보여주게 된다.
 *
 * **거절(`REJECTED`)은 넣지 않는다.** 그 행은 접수 경로가 제자리에서 재활용하므로
 * (S15P21A503-315) 다시 걸 수 있는 상태인데, `베팅 완료` 로 칠하면 걸 수 있는 경기를
 * 못 걸게 막는다.
 */
const PLACED_BET_STATUSES = [QUEUED, CONFIRMED];

/**
 * 구장 검색 별칭 (S15P21A503-635).
 *
 * **임의로 고른 둘이 아니다.** AI 변환표(`ai/.../routers/schedule.py` 의
 * `_STADIUM_ABBR_TO_FULL`)가 쓰는 축약명 아홉 중, **정식명에 그 글자가 남지 않은 전부**다.
 * 나머지 일곱은 축약명이 정식명 안에 그대로 있어(`잠실` → `잠실야구장`) 부분 일치만으로
 * 걸린다. 그래서 이 표는 *"새 매핑표"* 가 아니라 **"이미 있는 표에서 빠진 글자를 되살린
 * 것"** 이고, 규칙상 더 늘 수 없다.
 *
 * ## 구장→지역 매핑표를 두지 않기로 한 판단과 충돌하지 않는다
 *
 * 그 판단(`kbo_games.awayTeam` 주석)이 막으려던 것은 *"두 곳이 어긋나 **틀린 값**이 나오는
 * 것"* 이다. 이 표의 실패 모드는 틀린 값이 아니라 **넓히기 실패**다 — AI 가 정식명을 또
 * 개명하면 `대전` 검색이 0건이 되는데, **그건 이 기능이 생기기 전과 같은 상태**다. 더
 * 나빠지는 경로가 없다. 그래서 `region` 파라미터는 여전히 만들지 않는다.
 *
 * ⚠️ 값 타입에 `| undefined` 를 적는다. 이 저장소의 tsconfig 에는
 * `noUncheckedIndexedAccess` 가 없어(`strict` 만 켜져 있다) `Record<string, string>` 이면
 * 없는 열쇠도 `string` 으로 보이고, 조회 결과의 `undefined` 검사를 타입이 도와주지 않는다.
 */
const STADIUM_SEARCH_ALIASES: Record<string, string | undefined> = {
  대전: '한화생명 볼파크',
  문학: '인천SSG랜더스필드',
};

/**
 * 목록 카드가 읽는 칸. **세 조회(최신순 · 참여 가능 · 나머지)가 같은 것을 읽어야** 한 쪽 안에서
 * 카드 모양이 갈리지 않는다 (S15P21A503-584).
 */
const EVENT_CARD_SELECT = {
  id: true,
  chainEventId: true,
  title: true,
  description: true,
  category: true,
  status: true,
  // 정산 결과 (S15P21A503-823). **select 에서 빠지면 응답에서 칸이 통째로 사라진다** —
  // Prisma 가 컬럼을 읽지 않아 `undefined` 가 되고 JSON 직렬화가 그것을 버린다.
  winningOptionIndex: true,
  startsAt: true,
  closesAt: true,
  minBet: true,
  maxBet: true,
  createdAt: true,
  options: {
    select: { optionIndex: true, label: true },
    orderBy: { optionIndex: 'asc' },
  },
  // 상세와 같은 7칸이다 (S15P21A503-553·555). 자동 생성 이벤트에만 붙어 있고,
  // 그 null 이 카드에서 홈/원정 표시를 그릴지 정하는 스위치다.
  kboGame: {
    select: {
      id: true,
      gameDate: true,
      startsAt: true,
      awayTeam: true,
      homeTeam: true,
      status: true,
      stadium: true,
    },
  },
} satisfies Prisma.BettingEventSelect;

/**
 * 마감 시각이 같을 때 **DB 가 쓰는** 순서 — `id` 오름차순 (S15P21A503-584).
 *
 * `closesAt = startsAt − 30분` 으로 일정하게 계산되므로 **같은 시각에 시작하는 그날 경기들은
 * 마감이 정확히 같다.** 동률은 예외가 아니라 일상이고, 순서를 정해 두지 않으면 DB 가 매번
 * 다르게 줘서 쪽 경계에서 카드가 중복되거나 빠진다.
 *
 * **참여자 수는 여기서 쓰지 않는다.** 화면에 보이는 순서는 `reorderTiesByParticipants` 가
 * 조회 뒤에 정확한 수로 다시 세운다 — 그 이유는 그 함수에 적혀 있다.
 */
const EVENT_TIE_BREAKER = [
  { id: 'asc' },
] satisfies Prisma.BettingEventOrderByWithRelationInput[];

/**
 * 조회자가 건 이벤트의 ID 집합. **`null` 은 비로그인** 이고 빈 Set 은 "로그인했는데 없다" 다.
 *
 * 둘을 같게 두면 화면이 비로그인 방문자의 카드를 전부 `베팅 가능` 으로 칠한다 — 서버가
 * 알지 못하는 사실이다.
 */
type MyBetSnapshot = ReadonlySet<bigint> | null;

/** 상세 조회자 본인의 베팅 한 건 (S15P21A503-570). */
interface MyBetRow {
  optionIndex: number;
  amount: bigint;
  /** `QUEUED` 또는 `CONFIRMED`. 이 값이 산식을 가른다 — {@link BettingEventsService.estimatePayout} */
  status: string;
}

/**
 * 예상 수령액을 내는 데 필요한 이벤트 쪽 값들 (S15P21A503-570).
 *
 * 인자 여섯 개를 나열하는 대신 묶는다 — 전부 같은 이벤트 하나에서 나온 값이고, 순서가
 * 바뀌어도 타입이 같아 컴파일러가 못 잡는 조합(`totalPool` ↔ `eventId`)이 있다.
 */
interface MyBetContext {
  /** 이벤트의 DB 기본키. `odds` 조회 열쇠를 만드는 데 쓴다 */
  eventId: bigint;
  /** 조회 시점에 판정한 상태. 저장값이 아니다 */
  status: BettingEventStatus;
  /** DB 의 확정 베팅 전체 합 */
  totalPool: bigint;
  /** 선택지별 확정 베팅 합. 없는 열쇠는 0 이다 */
  poolByOption: ReadonlyMap<number, bigint>;
  /** 같은 블록에서 읽은 선택지별 분자·분모 */
  odds: OddsSnapshot;
}

/**
 * 트랜잭션이 블록체인 노드 브로드캐스트 전에 로컬에서 확실히 실패하여 대기 행(Pending)을 안전하게 삭제해야 하는 사유 목록.
 */
const DISCARD_PENDING_ON: ReadonlySet<AdminTxFailure> = new Set([
  'REVERTED',
  'INSUFFICIENT_GAS_FUNDS',
]);

/** 온체인 이벤트 번호의 형식. `chainEventId` 를 `BigInt` 로 되돌리기 전에 본다 (S15P21A503-191). */
const DECIMAL = /^\d+$/;

/**
 * 한 응답에 실을 배당률 묶음.
 *
 * **블록 번호를 값과 함께 들고 다닌다.** 선택지마다 따로 읽으면 그 사이 체결로 분자와 분모가
 * 어긋나므로, 한 응답의 모든 선택지가 같은 블록에서 나왔다는 사실 자체가 계약이다.
 */
interface OddsSnapshot {
  /** 조회 기준 블록. `null` 이면 체인에 물어보지 못했다 */
  blockNumber: string | null;
  /**
   * `이벤트ID:선택지번호` → 컨트랙트가 돌려준 분자·분모 **그대로**.
   *
   * **표시용 배당률로 눌러 담지 않는다** (S15P21A503-570). `netPool ÷ optionPool` 을 여기서
   * 끝내면 표시용 내림이 섞여 원래 분수를 되살릴 수 없고(`ChainPort` 의 `PreviewOdds` 주석),
   * 예상 수령액은 그 분수가 있어야 나온다 — `amount × netPool ÷ optionPool` 이 컨트랙트
   * `claimFor` 와 같은 식이다. 나눗셈은 응답을 조립하는 `toOddsBp` 한 곳에서만 한다.
   */
  byOption: ReadonlyMap<string, PreviewOdds>;
}

/** 체인에 물어보지 못했을 때의 묶음. 모든 조회가 센티널로 떨어진다. */
const ODDS_UNREACHABLE: OddsSnapshot = {
  blockNumber: null,
  byOption: new Map(),
};

/** 한 선택지의 확정 베팅 집계 (S15P21A503-553). */
interface OptionPool {
  /** 그 선택지에 걸린 금액의 합 */
  amount: bigint;
  /** 그 선택지에 건 사람 수. 1인 1이벤트 1회라 행 수가 곧 사람 수다 */
  bettors: number;
}

/**
 * 목록 한 페이지의 이벤트별 풀 집계 — `이벤트ID` → `선택지번호` → 집계.
 *
 * **없는 열쇠는 "0" 이지 "모른다" 가 아니다.** 아무도 걸지 않은 선택지는 집계 결과에 아예
 * 나오지 않으므로, 읽는 쪽이 기본값 0 으로 채운다. 체인 조회 실패를 센티널로 구분해야 하는
 * `OddsSnapshot` 과 다른 점이다 — 이 값은 DB 라 실패하면 조회 전체가 던진다.
 */
type PoolSnapshot = ReadonlyMap<bigint, ReadonlyMap<number, OptionPool>>;

/**
 * 목록 한 페이지의 이벤트별 댓글 수 — `이벤트ID` → 살아 있는 댓글 수 (S15P21A503-809).
 *
 * **없는 열쇠는 "0" 이다.** 댓글이 하나도 없는 이벤트는 집계 결과에 행이 아예 나오지 않으므로
 * 읽는 쪽이 0 으로 채운다 — `PoolSnapshot` 과 같은 성질이다.
 */
type CommentCountSnapshot = ReadonlyMap<bigint, number>;

/** `toGameDto` 가 읽는 경기 행. 목록·상세가 같은 7칸을 고른다 (S15P21A503-553·555). */
interface GameRow {
  id: bigint;
  gameDate: Date;
  startsAt: Date;
  awayTeam: string;
  homeTeam: string;
  status: string;
  stadium: string | null;
}

/**
 * 베팅 이벤트 관리 서비스.
 */
@Injectable()
export class BettingEventsService {
  private readonly logger = new Logger(BettingEventsService.name);

  /** 화면 마감 임계 여유 시간 (초 단위: closesAt - closeMarginSeconds). */
  private readonly closeMarginSeconds: number;

  /** 배당률을 물어볼 마켓 주소. mock 모드에서는 자리표시자다. */
  private readonly marketAddress: string;

  /** 배당률 조회 한 번이 만들 수 있는 `eth_call` 상한 (S15P21A503-641). */
  private readonly oddsMaxCalls: number;

  constructor(
    private readonly prisma: PrismaService,
    @Inject(ADMIN_TX_PORT) private readonly adminTx: AdminTxPort,
    @Inject(CHAIN_PORT) private readonly chain: ChainPort,
    @Inject(WATCHED_ADDRESSES) watched: readonly WatchedAddress[],
    config: ConfigService<Env, true>,
    /**
     * 체인 조회 차단기 (S15P21A503-901). `ChainModule` 이 제공하는 **한 인스턴스**를
     * `BetsService` 와 나눠 쓴다 — 체인이 배당 조회에 죽어 있으면 견적에도 죽어 있다.
     */
    private readonly breaker: ChainReadBreaker,
  ) {
    this.closeMarginSeconds = config.get('CLOSE_MARGIN_SECONDS', {
      infer: true,
    });
    this.oddsMaxCalls = config.get('ODDS_MAX_CALLS', { infer: true });

    // 주소를 설정에서 새로 읽지 않는다. 인덱서가 보는 주소와 갈라지면 배당은 A 컨트랙트에
    // 묻고 로그는 B 에서 받는 셈이 된다.
    const market = watched.find((address) => address.label === 'market');
    if (market === undefined) {
      throw new Error('감시 주소 목록에 market 이 없습니다');
    }
    this.marketAddress = market.address;
  }

  /**
   * 여러 이벤트의 선택지별 배당률을 **한 번의 `eth_call` 로** 읽어 온다 (S15P21A503-900).
   *
   * ## 한 건이라도 실패하면 전부 버린다
   *
   * 일부만 살리면 그 칸의 센티널이 *"배당이 없다"* 인지 *"못 물어봤다"* 인지 구분되지 않는다.
   * 묶음 단위로 `blockNumber` 를 비워, 두 사실이 응답에서 갈라지도록 한다.
   *
   * 온체인 번호가 아닌 이벤트(시드 데이터 등)는 **묻지 않는다.** 조회 실패가 아니라 물어볼
   * 대상이 아니므로, `blockNumber` 는 그대로 두고 그 선택지만 센티널이 된다.
   *
   * ## 🔴 질의와 열쇠를 한 루프에서 만든다 — 순서가 곧 짝이다
   *
   * `previewOddsMany` 는 **질의 순서 그대로** 답하고, 반환값 안에는 어느 질의의 답인지 알려
   * 주는 것이 없다(세 값에 이벤트 번호가 없다). 즉 **인덱스가 유일한 연결 고리**다.
   *
   * ⚠️ **열쇠와 질의가 서로 다른 ID 를 쓴다.** 열쇠(`oddsKey`)는 **DB `id`**, 질의는
   * **`chainEventId`** 다. 둘은 다른 값이고 서로 다른 DB 이벤트가 같은 `chainEventId` 를 가질
   * 수도 있어, 반환값을 보고 되짚어 맞추는 것은 **불가능하다.**
   *
   * 그래서 열쇠 배열을 따로 한 번 더 도는 코드를 쓰지 않는다. 같은 `continue` 를 두 번 적으면
   * 한쪽만 고쳐지는 날 짝이 통째로 밀리고, **다른 경기의 배당이 그럴듯한 숫자로 표시된다.**
   *
   * @param rows 조회할 이벤트와 그 선택지 번호
   * @returns 조회 기준 블록과 선택지별 기준점 정수 문자열
   */
  private async fetchOdds(
    rows: readonly {
      id: bigint;
      chainEventId: string;
      options: readonly { optionIndex: number }[];
    }[],
  ): Promise<OddsSnapshot> {
    /*
      🔴 **한 배치의 쌍 수에 상한을 둔다** (S15P21A503-641 도입 · S15P21A503-900 에서 의미 변경).

      **콜 수를 막던 가드였다.** 예전에는 이벤트 × 선택지만큼 `eth_call` 을 만들어, 페이지
      상한 100(`MAX_SIZE`)과 선택지 최대 255(`@ArrayMaxSize(255)`)가 곱해져 한 번의 목록
      조회가 25,500 건까지 갈 수 있었다.

      **지금은 `eth_call` 이 몇 쌍이든 1건이다**(ADR-0017 의 `previewOddsMany`). 그래서 이
      가드가 막는 것이 바뀌었다 — 콜 수가 아니라 **노드의 `eth_call` 가스 상한**이다. ADR 이
      200쌍 = 573,306 가스로 재 두었고(같은 이벤트 반복이라 warm 인 값이다), 실사용 경로인
      공개 목록은 8×2 = 16쌍이라 상한의 8% 다.

      ⚠️ **값과 동작은 그대로 둔다.** 바뀐 것은 이유뿐이라 `ODDS_MAX_CALLS` 라는 이름과 기본값
      200 을 유지한다 — 이름을 고치면 env 와 배포 설정을 함께 바꿔야 하는데, 이 티켓이 사려는
      것은 그 값이 아니다.

      넘으면 기존 실패 경로(`ODDS_UNREACHABLE`)를 그대로 탄다. 화면은 *"배당을 못 가져왔다"*
      를 이미 그릴 줄 알고, **느리게 성공하는 것보다 빠르게 비는 편이 낫다.**
    */
    const calls = rows.reduce(
      (total, row) =>
        total + (DECIMAL.test(row.chainEventId) ? row.options.length : 0),
      0,
    );

    // 온체인 이벤트가 아니면 애초에 묻지 않으므로 세지 않는다 — 세면 물어보지도 않을 쌍
    // 때문에 정상 페이지가 막힌다.
    if (calls > this.oddsMaxCalls) {
      this.logger.warn(
        `배당률 조회 생략 — 질의 ${String(calls)}쌍이 상한 ${String(this.oddsMaxCalls)}쌍을 넘었다`,
      );

      /*
        🔴 **브레이커를 건드리지 않는다** (S15P21A503-901).

        이 경로는 체인이 죽어서가 아니라 **물어보면 안 되는 요청**이라 끊는 것이다. 실패로
        세면 선택지가 많은 페이지를 세 번 조회한 것만으로 **멀쩡한 체인에 대해 차단이 열린다.**

        성공으로도 세지 않는다 — 조회를 안 했으므로 체인이 살아 있다는 증거가 없다.
        그래서 아래 `try` 블록 **앞에서** 반환한다. 이 순서가 분리의 전부다.
      */
      return ODDS_UNREACHABLE;
    }

    /*
      체인이 연속 실패 중이면 **묻지 않고 바로 센티널을 준다** (S15P21A503-901).

      429 로 막혀 있을 때 이 경로는 재시도 백오프(1초 → 2초)를 끝까지 기다린 뒤 어차피
      `ODDS_UNREACHABLE` 로 떨어진다. **2~3초 기다려 빈 배당을 받느니 즉시 받는 편이 낫다** —
      상한 가드가 *"느리게 성공하는 것보다 빠르게 비는 편이 낫다"* 고 적은 것과 같은 판단이다.

      여기서 로그를 남기지 않는다. 차단 중 요청마다 찍으면 30초 동안 수십 줄이 쌓여 **정작
      원인인 첫 실패가 묻힌다.** 여는 순간의 한 줄은 브레이커가 남긴다.
    */
    if (this.breaker.isOpen()) return ODDS_UNREACHABLE;

    /*
      질의와 열쇠를 **같은 루프에서 같은 순서로** 만든다. 위 머리말의 "순서가 곧 짝이다" 가
      여기서 지켜진다 — 두 배열은 항상 같은 길이이고 `i` 번째끼리 대응한다.
    */
    const queries: OddsQuery[] = [];
    const keys: string[] = [];

    for (const row of rows) {
      if (!DECIMAL.test(row.chainEventId)) continue;

      for (const option of row.options) {
        queries.push({
          eventId: BigInt(row.chainEventId),
          optionIndex: option.optionIndex,
        });
        keys.push(oddsKey(row.id, option.optionIndex));
      }
    }

    try {
      // 상한을 넘을 것을 아는데 블록 번호를 물을 이유가 없다 — 그래서 위에서 먼저 끊는다.
      const blockNumber = await this.chain.getLatestBlockNumber();

      /*
        온체인 이벤트가 한 건도 없으면 체인에 묻지 않는다. 컨트랙트는 빈 배열에 빈 배열 셋을
        돌려줄 뿐이라 답이 같고, 429 로 막혀 있는 동안에는 왕복 한 번도 아깝다.

        ⚠️ 그래도 `blockNumber` 는 위에서 이미 물었다. `oddsBlockNumber` 는 *"조회를 했고 그
        블록이었다"* 를 뜻하는데, **물어볼 대상이 없는 것은 조회 실패가 아니다.**
      */
      const previews =
        queries.length === 0
          ? []
          : await this.chain.previewOddsMany(
              this.marketAddress,
              queries,
              blockNumber,
            );

      this.breaker.recordSuccess();

      return {
        blockNumber: blockNumber.toString(),
        byOption: new Map(
          // 길이가 어긋나면 어댑터가 이미 던졌다. 여기서는 인덱스로만 짝짓는다.
          previews.map((preview, index) => [keys[index] ?? '', preview]),
        ),
      };
    } catch (cause) {
      /*
        ⚠️ **어댑터의 길이 검증 실패도 여기로 온다** (S15P21A503-900 의 가드). 그것은 체인
        장애가 아니라 ABI·코드 버그인데, 브레이커는 구분하지 않고 실패로 센다.

        그대로 둔다 — 차단이 열려도 결과는 같고(배당이 빔), 사유를 가르려면 예외 타입을 새로
        만들어 계층을 하나 늘려야 한다. **아래 로그에 원래 사유가 그대로 남으므로** 운영에서는
        둘이 구분된다.
      */
      this.breaker.recordFailure();

      this.logger.warn(
        `배당률 조회 실패 — 배당 없이 응답한다: ${String(cause)}`,
        cause instanceof Error ? cause.stack : undefined,
      );

      return ODDS_UNREACHABLE;
    }
  }

  /**
   * 목록 한 페이지의 확정 베팅을 **한 번에** 집계한다 (S15P21A503-553).
   *
   * ## 건마다 돌지 않는다
   *
   * 상세(`getEvent`)는 이벤트 하나를 `groupBy` 하지만, 목록이 그것을 건마다 부르면 페이지당
   * 최대 100회가 된다. **페이지의 이벤트 ID 들에 `IN` 을 거는 `groupBy` 한 번**으로 같은 값을
   * 얻는다 — `by` 에 `eventId` 를 더한 것이 차이의 전부다. `bets` 의
   * `@@index([eventId, status, batchId])` 선두 두 칸을 그대로 탄다.
   *
   * ## 금액과 인원이 같은 결과에서 나온다
   *
   * `_sum`(지분)과 `_count`(인원)를 한 번에 받으므로 쿼리가 둘로 늘지 않는다. **인원에
   * `DISTINCT` 가 필요 없다** — `bets` 의 `@@unique([eventId, walletAddress])`(1인 1이벤트
   * 1회)와 `users.walletAddress` 의 unique 가 겹쳐 이벤트당 유저는 최대 1행이다.
   *
   * ## 기준은 상세와 같은 `POOLED_BET_STATUSES` 다
   *
   * 금액·인원 둘 다 확정(`CONFIRMED`)만 센다. 접수(`QUEUED`)를 섞으면 *"참여 1명인데 풀 0"*
   * 인 카드가 생기고, 같은 화면의 온체인 배당과도 어긋난다.
   *
   * @param eventIds 집계할 이벤트 ID 들. 비어 있으면 조회하지 않는다
   * @returns 이벤트별·선택지별 집계. 아무도 걸지 않은 선택지는 열쇠가 아예 없다
   */
  private async fetchPools(eventIds: readonly bigint[]): Promise<PoolSnapshot> {
    // 빈 페이지에 IN () 을 만들지 않는다. 쓸모없는 왕복이다.
    if (eventIds.length === 0) return new Map();

    const sums = await this.prisma.bet.groupBy({
      by: ['eventId', 'optionIndex'],
      where: {
        eventId: { in: [...eventIds] },
        status: { in: POOLED_BET_STATUSES },
      },
      _sum: { amount: true },
      _count: true,
    });

    const byEvent = new Map<bigint, Map<number, OptionPool>>();

    for (const sum of sums) {
      const options = byEvent.get(sum.eventId) ?? new Map<number, OptionPool>();

      options.set(sum.optionIndex, {
        amount: sum._sum.amount ?? 0n,
        bettors: sum._count,
      });
      byEvent.set(sum.eventId, options);
    }

    return byEvent;
  }

  /**
   * 목록 한 쪽의 댓글 수를 **한 번에** 센다 (S15P21A503-809).
   *
   * ## 🔴 `deletedAt: null` 은 댓글창 헤더와 같은 조건이어야 한다
   *
   * `CommentsService.list` 의 `totalCount` 가 같은 조건으로 센다. 갈리면 카드의 `댓글 3개` 와
   * 상세로 들어가서 보는 헤더의 `댓글 3개` 가 **서로 다른 숫자**가 된다.
   *
   * ⚠️ 비교 대상은 그 응답의 `items.length` 가 **아니다.** 목록은 지워진 댓글도 묘비로 싣고
   * (S15P21A503-743) 이 값은 살아 있는 것만 세므로, 둘이 다른 것이 정상이다.
   *
   * ## 건마다 돌지 않는다
   *
   * 이벤트마다 `count` 를 부르면 한 쪽에 쿼리 20개다. `fetchPools` 와 같은 모양으로 **쪽의
   * 이벤트 ID 들에 `IN` 을 거는 `groupBy` 한 번**으로 끝낸다.
   * `event_comments` 의 `@@index([eventId, id DESC])` 선두 칸을 탄다.
   *
   * @param eventIds 집계할 이벤트 ID 들. 비어 있으면 조회하지 않는다
   * @returns 이벤트별 댓글 수. **댓글이 없는 이벤트는 열쇠가 아예 없다** — 읽는 쪽이 0 으로 받는다
   */
  private async fetchCommentCounts(
    eventIds: readonly bigint[],
  ): Promise<CommentCountSnapshot> {
    // 빈 페이지에 IN () 을 만들지 않는다. `fetchPools` 와 같은 이유다.
    if (eventIds.length === 0) return new Map();

    const counts = await this.prisma.eventComment.groupBy({
      by: ['eventId'],
      where: { eventId: { in: [...eventIds] }, deletedAt: null },
      _count: true,
    });

    return new Map(counts.map((row) => [row.eventId, row._count]));
  }

  /**
   * 조회자가 이 페이지의 어느 이벤트에 걸었는지 읽는다 (S15P21A503-554).
   *
   * **비로그인이면 쿼리를 아예 던지지 않는다** — 값이 `null` 로 정해져 있어 물어볼 것이 없다.
   *
   * `walletAddress` 가 아니라 `userId` 로 좁힌다. 둘 다 같은 답을 주지만(`users.walletAddress`
   * 가 unique) `userId` 가 FK 이고 `walletAddress` 는 체인 대조용 비정규화 칸이다.
   * `@@index([userId, createdAt])` 이 한 사람의 행만 먼저 좁혀 준다.
   *
   * @param eventIds 이 페이지의 이벤트 ID 목록
   * @param user 조회자. 비로그인이면 null
   * @returns 건 이벤트의 ID 집합. 비로그인이면 null
   */
  private async fetchMyBets(
    eventIds: readonly bigint[],
    user: AuthenticatedUser | null,
  ): Promise<MyBetSnapshot> {
    if (user === null) return null;
    // 빈 페이지에 IN () 을 만들지 않는다. `fetchPools` 와 같은 이유다.
    if (eventIds.length === 0) return new Set();

    const rows = await this.prisma.bet.findMany({
      where: {
        userId: BigInt(user.userId),
        eventId: { in: [...eventIds] },
        status: { in: PLACED_BET_STATUSES },
      },
      select: { eventId: true },
    });

    return new Set(rows.map((row) => row.eventId));
  }

  /**
   * 상세 조회자가 이 이벤트에 건 베팅 한 건을 읽는다 (S15P21A503-570).
   *
   * **행이 최대 하나인 것은 스키마가 보장한다** — `bets` 의 `@@unique([eventId, walletAddress])`
   * 와 `users.walletAddress` 의 unique 가 겹쳐 1인 1이벤트 1회다. 그래서 응답도 배열이 아니라
   * 객체 하나다.
   *
   * 상태 기준은 목록의 `myBetPlaced` 와 같은 {@link PLACED_BET_STATUSES} 다.
   * **비로그인이면 쿼리를 아예 던지지 않는다** — 답이 `null` 로 정해져 있다.
   *
   * @param eventId 대상 이벤트의 DB 기본키
   * @param user 조회자. 비로그인이면 null
   * @returns 내 베팅의 선택지·금액·상태. 안 걸었으면 null
   */
  private async fetchMyBet(
    eventId: bigint,
    user: AuthenticatedUser | null,
  ): Promise<MyBetRow | null> {
    if (user === null) return null;

    return this.prisma.bet.findFirst({
      where: {
        userId: BigInt(user.userId),
        eventId,
        status: { in: PLACED_BET_STATUSES },
      },
      select: { optionIndex: true, amount: true, status: true },
    });
  }

  /**
   * 내 베팅을 응답 칸으로 옮긴다 (S15P21A503-570).
   *
   * **금액과 예상 수령액을 한 칸으로 묶지 않는다.** `amount` 는 DB 값이라 항상 나오고
   * `estimatedPayout` 은 체인에 달려 있어 `null` 일 수 있다.
   *
   * @param bet 내 베팅. 비로그인이거나 안 걸었으면 null
   * @param context 산식에 필요한 이벤트 쪽 값들
   * @returns 상세 응답의 `myBet` 칸
   */
  private toMyBet(
    bet: MyBetRow | null,
    context: MyBetContext,
  ): MyBetDto | null {
    if (bet === null) return null;

    const payout = this.estimatePayout(bet, context);

    return {
      optionIndex: bet.optionIndex,
      amount: bet.amount.toString(),
      estimatedPayout: payout === null ? null : payout.toString(),
    };
  }

  /**
   * 내 선택지가 이겼을 때 받을 금액을 추정한다 (S15P21A503-570).
   *
   * ## 확정과 접수의 산식이 다르다
   *
   * | 내 베팅 | 내 돈의 위치 | 식 |
   * |---|---|---|
   * | `CONFIRMED` | **이미 온체인 풀 안** | `amount × netPool ÷ optionPool` |
   * | `QUEUED` | 아직 체인에 없다 | `quotePayout` — 두 풀에 내 금액을 더한다 |
   *
   * 확정 베팅에 금액을 다시 더하면 **두 번 세어진다.** 반대로 접수 베팅을 더하지 않으면
   * 체결된 뒤 값이 뛴다 — 두 산식은 같은 판을 다른 시점에서 말하는 것이고, 접수 때 가정한
   * 판이 그대로 확정되므로 **두 값은 일치한다.**
   *
   * ## 확정 베팅에는 `overpromisesAgainstChain` 대조가 없다
   *
   * 분자(`netPool`)와 분모(`optionPool`)가 **둘 다 컨트랙트가 답한 값**이라 서버가 수수료를
   * 계산하는 자리가 없다. `previewOdds` 의 `net = total - _rake(total, pool)` 과 `claimFor` 의
   * `staked * (totalPool - _rake(...)) / winnerPool` 을 합치면 이 식 그대로이므로, 체인보다
   * 후해질 방법이 없다. 대조가 필요한 쪽은 DB 집계를 쓰는 접수 갈래다.
   *
   * @param bet 내 베팅
   * @param context 산식에 필요한 이벤트 쪽 값들
   * @returns 원금을 포함한 추정 수령액. 낼 수 없으면 null
   */
  private estimatePayout(bet: MyBetRow, context: MyBetContext): bigint | null {
    const preview = context.odds.byOption.get(
      oddsKey(context.eventId, bet.optionIndex),
    );

    // 체인에 못 물어봤거나(`blockNumber === null`) 온체인 이벤트가 아니다.
    // **이 칸만 비운다** — 배당 한 칸 때문에 상세 전체를 막지 않는 것과 같은 정책이다.
    if (preview === undefined) return null;

    if (bet.status === CONFIRMED) {
      if (!preview.available) {
        // 취소·정산 패배 선택지는 컨트랙트가 정상적으로 거부하는 경우라 조용히 비운다.
        // 그 둘이 아닌데 거부당했다면 **체인이 우리가 아는 판을 보고 있지 않다는 뜻**이다 —
        // 내 확정 베팅이 DB 에 있으니 그 선택지 풀이 0 일 수 없다(로컬 `CHAIN_ADAPTER=mock`).
        if (context.status === OPEN || context.status === CLOSED) {
          this.logger.warn(
            `체인이 모르는 확정 베팅이 DB 에 있다 — 예상 수령액을 내지 않는다: ` +
              `eventId=${context.eventId} optionIndex=${bet.optionIndex}`,
          );
        }
        return null;
      }

      // 내 금액을 더하지 않는다. 이미 두 풀 안에 들어 있다.
      return (bet.amount * preview.netPool) / preview.optionPool;
    }

    // ── 접수(QUEUED) ──
    //
    // 확정을 가정한 값이므로 **확정될 수 있는 이벤트에서만** 낸다. 정산·취소된 이벤트의
    // 접수 베팅은 체인에 오르지 못하고 거절되므로, 그 가정 자체가 성립하지 않는다.
    if (context.status !== OPEN && context.status !== CLOSED) return null;

    if (preview.available) {
      if (overpromisesAgainstChain(context.totalPool, preview.netPool)) {
        this.logger.error(
          `서버 산식이 체인보다 후하다 — 예상 수령액을 내지 않는다: ` +
            `eventId=${context.eventId} totalPool=${context.totalPool} ` +
            `netPool=${preview.netPool}`,
        );
        return null;
      }
    } else if ((context.poolByOption.get(bet.optionIndex) ?? 0n) !== 0n) {
      this.logger.warn(
        `체인이 모르는 풀이 DB 에 있다 — 예상 수령액을 내지 않는다: ` +
          `eventId=${context.eventId} optionIndex=${bet.optionIndex}`,
      );
      return null;
    }

    // 여기까지 온 `available === false` 는 **그 선택지에 아직 확정 베팅이 하나도 없다**는
    // 뜻뿐이다. 내 금액을 더하면 분모가 생겨 견적은 그대로 나온다 (`bets/quotes` 와 같다).
    const optionPool = preview.available ? preview.optionPool : 0n;

    return quotePayout(context.totalPool, optionPool, bet.amount)
      .expectedPayout;
  }

  /**
   * 관리자 베팅 이벤트를 생성한다.
   * 메타데이터를 pendingEventMetadata에 먼저 기록한 후 관리자 트랜잭션을 전송한다.
   *
   * @param userId 생성 요청한 관리자 사용자 ID
   * @param request 이벤트 생성 요청 DTO
   * @returns 온체인 트랜잭션 전송 결과 (체인 ID, 트랜잭션 해시, 논스)
   * @throws {AppException} 400 입력값 불일치 (시각/베팅액 제약 위반)
   * @throws {AppException} 409 동일 메타데이터 해시 중복
   * @throws {AppException} 422 온체인 Revert 거절
   * @throws {AppException} 502 체인 전송 실패
   */
  async createEvent(
    userId: string,
    request: CreateBettingEventRequestDto,
  ): Promise<CreateBettingEventResponseDto> {
    const startsAt = new Date(request.startsAt);
    const closesAt = new Date(request.closesAt);
    const minBet = BigInt(request.minBet);
    const maxBet = BigInt(request.maxBet);

    assertConsistent({ startsAt, closesAt, minBet, maxBet });

    const metadataHash = computeMetadataHash({
      title: request.title,
      description: null,
      labels: request.labels,
      startsAt,
    });

    await this.savePending(userId, request, metadataHash, startsAt);

    try {
      const sent = await this.adminTx.createEvent({
        metadataHash,
        closesAt,
        optionCount: request.labels.length,
        minAmount: minBet,
        maxAmount: maxBet,
      });

      await this.recordSentTx(metadataHash, sent);

      return {
        chainId: sent.chainId,
        txHash: sent.txHash,
        nonce: sent.nonce.toString(),
      };
    } catch (cause) {
      throw await this.toSendError(cause, metadataHash);
    }
  }

  /**
   * 이벤트 목록을 페이지네이션 및 상태 필터링하여 조회한다.
   * 마감 임계 시각(closesAt - closeMarginSeconds)을 기준으로 조회 시점에 OPEN/CLOSED 상태를 동적 파생한다.
   *
   * @param query 페이지네이션 및 필터 조건 DTO
   * @returns 이벤트 목록 및 페이지 메타데이터
   */
  async listEvents(
    user: AuthenticatedUser | null,
    query: ListBettingEventsQueryDto,
  ): Promise<BettingEventsPageDto> {
    // **화면 마감 기준이다.** 베팅 접수를 거절하는 시각(`bets.service.ts`)과 같아야
    // 카드가 `CLOSED` 로 바뀌는 순간과 접수가 닫히는 순간이 맞는다.
    const closingThreshold = new Date(
      Date.now() + this.closeMarginSeconds * 1000,
    );
    const { rows, odds, pools, commentCounts, myBets, meta } =
      await this.queryEventPage(query, user, 'closesAt', closingThreshold);

    return {
      ...meta,
      items: rows.map((row) =>
        this.toItem(row, closingThreshold, odds, pools, commentCounts, myBets),
      ),
    };
  }

  /**
   * 관리자용 이벤트 목록을 조회한다 (S15P21A503-325).
   *
   * 공개 목록과 같은 페이지를 읽고 **체인 반영을 기다리는 확정·취소 요청 한 칸을 더한다.**
   *
   * ## 공개 목록에 이 칸을 넣지 않는 이유
   *
   * 취소는 마감 전에도 가능하다. 아직 체인에 박히지도 않은 관리자의 취소 의도가 로그인 없이
   * 부르는 목록에 실리면, 확정되지 않은 사실로 일반 사용자의 판단이 바뀐다.
   *
   * ## 마감 판정만 공개 목록과 다르다 (S15P21A503-789)
   *
   * **여기만 온체인 마감(`closesAt`)으로 판정한다.** 이 목록이 여는 다음 동작이 「결과 확정」
   * 이고, 그것을 막는 것은 `settleEvent` 의 `closesAt` 가드이기 때문이다. 화면 마감으로
   * 판정하면 마감 `CLOSE_MARGIN_SECONDS` 초 전부터 목록은 `CLOSED` 라고 내주는데 확정 요청은
   * 409 `EVENT_NOT_CLOSED` 로 거절되는 구간이 생긴다. KBO 는 경기가 같은 시각에 마감되므로
   * 그날 경기가 한꺼번에 걸린다.
   *
   * 공개 목록은 반대로 화면 마감이 맞다 — 그쪽이 여는 다음 동작은 베팅 접수이고, 접수는
   * 화면 마감에 닫힌다. **두 목록은 "다음에 할 수 있는 일" 이 달라서 기준도 다르다.**
   *
   * ⚠️ **그런데 `status` 만으로는 여기까지다** (S15P21A503-806). 위 기준은 저장값이 `OPEN`
   * 인 동안에만 산다 — 릴레이어 마감 잡이 화면 마감에 저장값을 `CLOSED` 로 바꾸고 나면
   * `deriveStatus` 가 손댈 것이 없다(파생은 열린 것을 닫기만 한다). 그 조기 `CLOSED` 는
   * 같은 틱의 잔여 베팅 드레인을 여는 방아쇠라 없앨 수 없다. **그래서 "확정을 눌러도
   * 되는가" 는 `settleable` 이 따로 답한다** — `toAdminItem` 참고.
   *
   * @param query 페이지네이션 및 필터 조건 DTO
   * @returns 이벤트 목록 및 페이지 메타데이터
   */
  async listEventsForAdmin(
    user: AuthenticatedUser,
    query: ListBettingEventsQueryDto,
  ): Promise<AdminBettingEventsPageDto> {
    // **온체인 마감 기준이다 — `settleEvent` 가드와 같은 값을 본다.** 여유 구간을 빼면
    // 누를 수 없는 「결과 확정」 버튼이 열린다. 위 주석 참고 (S15P21A503-789).
    const closingThreshold = new Date();
    const { rows, odds, pools, commentCounts, myBets, meta } =
      await this.queryEventPage(query, user, 'createdAt', closingThreshold);
    const pending = await this.loadPendingFinalizations(rows);

    return {
      ...meta,
      items: rows.map((row) =>
        this.toAdminItem(
          row,
          closingThreshold,
          odds,
          pools,
          commentCounts,
          myBets,
          pending,
        ),
      ),
    };
  }

  /**
   * 목록 한 페이지를 읽는다 — 공개·관리자 목록이 공유하는 부분.
   *
   * @param query 페이지네이션 및 필터 조건 DTO
   * @param user 조회자. 비로그인이면 null 이고 `myBets` 가 null 로 나간다.
   *   `mine` 필터도 이 값을 보므로 비로그인 + `mine` 은 400 이다 (S15P21A503-634)
   * @param closingThreshold 마감 판정 기준 시각. **부르는 쪽이 정한다** — 공개 목록은 화면
   *   마감, 관리자 목록은 온체인 마감이다 (S15P21A503-789). 이 한 값이 표시(`deriveStatus`) ·
   *   필터(`buildStatusFilter`) · 정렬(그룹 가르기와 동률 재배열) 네 곳에 모두 흘러가므로,
   *   여기서 계산하지 않는 것만으로 한 경로 안에서는 기준이 갈리지 않는다
   * @returns 조회된 행 · 배당률 묶음 · 내 베팅 · 페이지 메타데이터
   */
  private async queryEventPage(
    query: ListBettingEventsQueryDto,
    user: AuthenticatedUser | null,
    defaultSort: EventSort,
    closingThreshold: Date,
  ) {
    const page = query.page ?? DEFAULT_PAGE;
    const size = query.size ?? DEFAULT_SIZE;
    const skip = (page - 1) * size;

    const where = buildEventListFilter(query, closingThreshold, user);

    const closingSoon = (query.sort ?? defaultSort) === 'closesAt';
    const { totalElements, rows } = closingSoon
      ? await this.readClosingSoonPage(where, closingThreshold, skip, size)
      : await this.readNewestPage(where, skip, size);

    // 페이지 결과가 나와야 집계할 ID 를 안다. 목록 조회와 함께 던질 수 없는 이유다.
    const eventIds = rows.map((row) => row.id);
    const pools = await this.fetchPools(eventIds);
    const commentCounts = await this.fetchCommentCounts(eventIds);
    const myBets = await this.fetchMyBets(eventIds, user);
    const odds = await this.fetchOdds(rows);

    return {
      // 참여자 수는 지금(`pools`)에야 정확히 알 수 있다. DB 는 그것으로 정렬할 수 없어
      // 마감이 같은 구간만 여기서 다시 세운다 (S15P21A503-584).
      rows: closingSoon
        ? reorderTiesByParticipants(rows, pools, closingThreshold)
        : rows,
      odds,
      pools,
      commentCounts,
      myBets,
      meta: {
        page,
        size,
        totalElements,
        totalPages: Math.ceil(totalElements / size),
        oddsBlockNumber: odds.blockNumber,
      },
    };
  }

  /**
   * 등록 최신순 한 쪽 (`sort=createdAt`). 관리자 목록의 기본이다.
   *
   * ## 🔴 `id` 가 2차 키인 이유 — 동률은 예외가 아니라 상시다 (S15P21A503-600)
   *
   * **한 인덱서 틱이 통째로 한 트랜잭션이다**(`indexer.service.ts` 의 `$transaction` 루프).
   * `createdAt` 의 `DEFAULT CURRENT_TIMESTAMP` 는 Postgres 에서 **트랜잭션 시작 시각**이라,
   * 그 틱이 만든 `betting_events` 행은 밀리초까지 값이 같다. 이벤트 생성 워커가 그날 경기를
   * 한 번에 만들고 틱은 블록 **범위**를 읽으므로, 하루치가 통째로 같은 `createdAt` 이 된다.
   *
   * 유일한 칸을 2차 키로 두지 않으면 DB 가 동률 순서를 매 쿼리 다르게 줄 수 있고, 쪽마다
   * 쿼리가 새로 나가므로 **경계에서 카드가 중복되거나 빠진다.**
   *
   * ⚠️ `EVENT_TIE_BREAKER` 를 쓰지 않는다. 그쪽은 **마감** 축의 규칙이고 `id: 'asc'` 다.
   * 여기서 `asc` 를 쓰면 최신 먼저인 목록에서 동률 구간만 가장 오래된 것부터 나온다 —
   * 같은 `createdAt` 이면 나중에 들어온 행(`id` 가 큰 쪽)이 더 최신이다.
   *
   * @param where 목록 필터
   * @param skip 건너뛸 행 수
   * @param size 한 쪽 건수
   * @returns 전체 건수와 그 쪽의 행
   */
  private async readNewestPage(
    where: Prisma.BettingEventWhereInput,
    skip: number,
    size: number,
  ) {
    const [totalElements, rows] = await Promise.all([
      this.prisma.bettingEvent.count({ where }),
      this.prisma.bettingEvent.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip,
        take: size,
        select: EVENT_CARD_SELECT,
      }),
    ]);

    return { totalElements, rows };
  }

  /**
   * 마감 임박순 한 쪽 (`sort=closesAt`). 공개 목록의 기본이다 (S15P21A503-584).
   *
   * ## 왜 쿼리를 둘로 가르나
   *
   * *"참여 가능"* 은 컬럼이 아니라 두 컬럼의 조합(`status='OPEN' AND closesAt > 임계`)이라
   * Prisma `orderBy` 로 표현되지 않는다. **저장된 `status` 로 정렬하면 화면 마감이 지난
   * `OPEN` 행이 참여 가능 그룹 맨 앞에 앉는다** — 응답에는 `CLOSED` 라고 적힌 카드가.
   * 그래서 그룹을 쿼리로 갈라 각각 DB 가 정렬하게 하고, 쪽에 걸친 만큼씩 잘라 잇는다.
   *
   * SQL 이라면 `ORDER BY` 식 하나로 끝나지만 그러면 **필터 조건을 손으로 쓴 SQL 에 한 벌 더
   * 적게 된다**(`buildEventListFilter` 와 두 벌이 되어 조용히 갈라진다). 왕복 한 번을 더
   * 쓰더라도 필터의 정본을 하나로 두는 쪽을 골랐다 (계획서 6-2).
   *
   * ## 왜 한 트랜잭션인가
   *
   * 네 쿼리가 **같은 스냅샷**을 봐야 한다. 두 조회 사이에 인덱서가 `status` 를 커밋하면
   * 1그룹에서 읽힌 행이 2그룹에서도 읽혀 **한 쪽에 같은 카드가 두 번** 실린다. 마감 임계는
   * 요청 시각으로 고정돼 있어 시간이 흘러서 생기는 문제가 아니라, 커밋이 그 사이에 끼는
   * 문제다. 읽기 전용이라 직렬화 실패는 나지 않는다.
   *
   * @param where 목록 필터
   * @param closingThreshold 마감 판정 기준 시각. 두 그룹이 같은 값을 본다
   * @param skip 건너뛸 행 수
   * @param size 한 쪽 건수
   * @returns 전체 건수와 그 쪽의 행 (참여 가능 → 나머지 순서로 이어 붙인 것)
   */
  private async readClosingSoonPage(
    where: Prisma.BettingEventWhereInput,
    closingThreshold: Date,
    skip: number,
    size: number,
  ) {
    // 참여 가능의 정의를 다시 적지 않는다 — `?status=OPEN` 이 쓰는 바로 그 조각이다.
    const participable = buildStatusFilter(OPEN, closingThreshold);
    // ⚠️ 스프레드가 아니라 AND 다. where 는 status=CLOSED 일 때 최상위 `OR` 을 쓰고
    //    participable 은 status·closesAt 키를 써서, 합치면 서로를 덮어쓴다.
    const openWhere = { AND: [where, participable] };
    const restWhere = { AND: [where, { NOT: participable }] };

    return this.prisma.$transaction(
      async (tx) => {
        const [totalElements, openCount] = await Promise.all([
          tx.bettingEvent.count({ where }),
          tx.bettingEvent.count({ where: openWhere }),
        ]);

        // 요청한 쪽이 두 그룹에 걸친 만큼씩 자른다. 한쪽이 0칸이면 그 쿼리는 보내지 않는다.
        const openTake = Math.min(Math.max(openCount - skip, 0), size);
        const restTake = size - openTake;
        const restSkip = Math.max(skip - openCount, 0);
        const restCount = totalElements - openCount;

        const [openRows, restRows] = await Promise.all([
          openTake === 0
            ? []
            : tx.bettingEvent.findMany({
                where: openWhere,
                orderBy: [{ closesAt: 'asc' }, ...EVENT_TIE_BREAKER],
                skip,
                take: openTake,
                select: EVENT_CARD_SELECT,
              }),
          restTake === 0 || restSkip >= restCount
            ? []
            : tx.bettingEvent.findMany({
                where: restWhere,
                orderBy: [{ closesAt: 'desc' }, ...EVENT_TIE_BREAKER],
                skip: restSkip,
                take: restTake,
                select: EVENT_CARD_SELECT,
              }),
        ]);

        return { totalElements, rows: [...openRows, ...restRows] };
      },
      { isolationLevel: 'RepeatableRead' },
    );
  }

  /**
   * 이벤트 상세를 선택지별 풀·풀 비율·예상 배당률과 함께 조회한다 (S15P21A503-181).
   *
   * 상태 판정은 목록과 같다 — 화면 마감이 지난 `OPEN` 은 `CLOSED` 로 나온다.
   *
   * 로그인한 조회자에게는 **본인의 베팅 한 칸(`myBet`)을 얹는다** (S15P21A503-570).
   * 나머지 칸은 누가 보든 같다.
   *
   * @param rawId 경로 파라미터로 받은 이벤트 ID 문자열 (형식은 DTO 가 이미 검증했다)
   * @param user 조회자. 비로그인이면 null 이고 `myBet` 이 null 로 나간다
   * @returns 이벤트 상세 및 선택지별 풀 파생값
   * @throws {AppException} 404 그 ID 의 이벤트가 없음
   */
  async getEvent(
    rawId: string,
    user: AuthenticatedUser | null,
  ): Promise<BettingEventDetailDto> {
    const id = BigInt(rawId);

    // 컬럼이 담을 수 없는 값은 **가리킬 수 있는 경기가 아예 없다.** 조회에 그대로 넣으면
    // 드라이버가 던져 500 이 된다(-277 이 충전 건 조회에서 겪은 자리와 같다).
    // 형식은 정수라 400 이 아니라, 조회 실패와 같은 결론인 404 로 답한다.
    if (id > MAX_BIGINT) throw eventNotFound();

    const row = await this.prisma.bettingEvent.findUnique({
      where: { id },
      select: {
        id: true,
        chainEventId: true,
        title: true,
        description: true,
        category: true,
        status: true,
        // 목록(`EVENT_CARD_SELECT`)과 같은 칸이다 (S15P21A503-823). 한쪽에만 넣으면
        // 같은 이벤트를 목록에서 볼 때와 상세에서 볼 때 결과가 있다 없다 한다.
        winningOptionIndex: true,
        startsAt: true,
        closesAt: true,
        minBet: true,
        maxBet: true,
        createdAt: true,
        options: {
          select: { optionIndex: true, label: true },
          orderBy: { optionIndex: 'asc' },
        },
        // 자동 생성 이벤트에만 붙어 있다. 관리자가 손으로 만들었으면 null 이고,
        // 그 null 이 화면에서 AI 영역 넷을 그릴지 정하는 스위치다 (S15P21A503-492).
        kboGame: {
          select: {
            id: true,
            gameDate: true,
            startsAt: true,
            awayTeam: true,
            homeTeam: true,
            status: true,
            stadium: true,
          },
        },
      },
    });

    if (row === null) throw eventNotFound();

    const sums = await this.prisma.bet.groupBy({
      by: ['optionIndex'],
      where: { eventId: id, status: { in: POOLED_BET_STATUSES } },
      _sum: { amount: true },
    });
    const poolByOption = new Map(
      sums.map((sum) => [sum.optionIndex, sum._sum.amount ?? 0n]),
    );

    // **이벤트에 선언된 선택지만 더한다.** 그래야 `totalPool` 이 화면에 보이는 `pool` 들의
    // 합과 같다. 집계 결과를 통째로 더하면 둘이 어긋날 여지가 생긴다.
    const options = row.options.map((option) => ({
      ...option,
      pool: poolByOption.get(option.optionIndex) ?? 0n,
    }));
    const totalPool = options.reduce((sum, option) => sum + option.pool, 0n);

    const odds = await this.fetchOdds([row]);
    const myBet = await this.fetchMyBet(id, user);

    const closingThreshold = new Date(
      Date.now() + this.closeMarginSeconds * 1000,
    );
    const displayClosesAt = new Date(
      row.closesAt.getTime() - this.closeMarginSeconds * 1000,
    );
    const status = deriveStatus(row.status, row.closesAt, closingThreshold);

    return {
      id: row.id.toString(),
      title: row.title,
      description: row.description,
      category: row.category,
      options: options.map((option) =>
        toDetailOption(
          option,
          totalPool,
          odds.byOption.get(oddsKey(row.id, option.optionIndex)),
        ),
      ),
      status,
      // 목록(`toItem`)과 같은 값·같은 규칙이다 (S15P21A503-823).
      // 🔴 무승부 255 를 번역하지 않는 이유도 같다 — 거기 적어 두었다.
      winningOptionIndex: row.winningOptionIndex,
      startsAt: row.startsAt.toISOString(),
      closesAt: row.closesAt.toISOString(),
      displayClosesAt: displayClosesAt.toISOString(),
      minBet: row.minBet.toString(),
      maxBet: row.maxBet.toString(),
      totalPool: totalPool.toString(),
      createdAt: row.createdAt.toISOString(),
      oddsBlockNumber: odds.blockNumber,
      game: toGameDto(row.kboGame),
      myBet: this.toMyBet(myBet, {
        eventId: row.id,
        status,
        totalPool,
        poolByOption,
        odds,
      }),
    };
  }

  /**
   * 이벤트 결과를 승리 선택지로 확정 요청한다 (S15P21A503-191).
   *
   * **DB 를 바꾸지 않는다.** 여기서 하는 일은 온체인 트랜잭션을 보내고 접수증을 돌려주는
   * 것까지다. `status` 를 `SETTLED` 로 바꾸고 배당을 산출하는 것은 `EventSettled` 로그를
   * 받은 인덱서(`be/src/indexer/handlers/settle.ts`)뿐이다 — 여기서 같이 하면 같은 사실에
   * 정본이 둘이 된다.
   *
   * @param rawId 경로 파라미터로 받은 이벤트 ID 문자열 (형식은 DTO 가 이미 검증했다)
   * @param winningOptionIndex 승리 선택지 번호
   * @returns 온체인 트랜잭션 접수증
   * @throws {AppException} 404 NOT_FOUND 그 ID 의 이벤트가 없음
   * @throws {AppException} 409 EVENT_ALREADY_FINALIZED 이미 정산·취소됨
   * @throws {AppException} 409 EVENT_NOT_CLOSED 온체인 마감 전
   * @throws {AppException} 409 EVENT_NOT_STARTED 경기 시작 전 (S15P21A503-781)
   * @throws {AppException} 422 EVENT_INVALID_OPTION 그 이벤트에 없는 선택지 번호
   * @throws {AppException} 409 EVENT_CHAIN_REJECTED 체인이 거절 (S15P21A503-196 에서 422 → 409)
   * @throws {AppException} 502 CHAIN_SEND_FAILED 체인에 보내지 못함
   */
  async settleEvent(
    rawId: string,
    winningOptionIndex: number,
  ): Promise<ChainTxReceiptDto> {
    const event = await this.loadFinalizable(rawId);

    // **화면 마감이 아니라 온체인 마감이 기준이다.** 컨트랙트가 보는 값이 `closesAt` 이라
    // (`PredictionMarket.settle` 의 `EventNotClosed`), 여유 구간을 뺀 값으로 판정하면
    // 여기는 통과시키고 체인이 되돌리는 구간이 생긴다.
    if (event.closesAt.getTime() > Date.now()) {
      throw new AppException(
        ERROR_CODES.EVENT_NOT_CLOSED,
        HttpStatus.CONFLICT,
        '아직 마감되지 않은 경기입니다.',
      );
    }

    // **마감만으로는 부족하다** (S15P21A503-781). `closesAt = startsAt − 30분` 이라 위
    // 검사만 두면 **결과가 나오기 30분 전부터** 승리 선택지를 박을 수 있다. 온체인 확정은
    // 되돌릴 수 없고, 컨트랙트도 이 구간을 막지 못한다 — `Event` 구조체에 `startsAt` 이
    // 아예 없다.
    //
    // 순서가 뜻을 만든다. 마감 전 구간은 두 조건을 모두 어기지만 위 검사가 먼저라
    // `EVENT_NOT_CLOSED` 로 답하고, 이 검사가 답하는 구간은 `[closesAt, startsAt)` 이다.
    if (event.startsAt.getTime() > Date.now()) {
      throw new AppException(
        ERROR_CODES.EVENT_NOT_STARTED,
        HttpStatus.CONFLICT,
        '경기가 시작되기 전에는 결과를 확정할 수 없습니다.',
      );
    }

    // 무승부는 선언된 선택지 중 하나가 아니다 — **고를 선택지가 없는 것이 무승부다**
    // (S15P21A503-557). 그래서 예약 번호만 아래 검사를 건너뛴다. 그 번호가 왜 안전한지는
    // `NO_WINNER_OPTION_INDEX` 에 있다.
    //
    // 예외를 이 한 값으로 좁히는 것이 중요하다. 아래 검사는 **관리자 오타로 엉뚱한 팀에
    // 배당이 나가는 것**을 막는 자리이고, 넓히면 그 방어가 사라진다.
    if (winningOptionIndex !== NO_WINNER_OPTION_INDEX) {
      // 상한은 이벤트마다 달라 DTO 가 볼 수 없다. 선언된 선택지에 그 번호가 실제로 있는지 본다.
      const declared = event.options.some(
        (option) => option.optionIndex === winningOptionIndex,
      );
      if (!declared) {
        throw new AppException(
          ERROR_CODES.EVENT_INVALID_OPTION,
          HttpStatus.UNPROCESSABLE_ENTITY,
          '그 경기에 없는 선택지입니다.',
        );
      }
    }

    return this.sendFinalization(
      () => this.adminTx.settle(BigInt(event.chainEventId), winningOptionIndex),
      '체인이 확정 요청을 거절했습니다.',
      { chainEventId: event.chainEventId, kind: 'SETTLE', winningOptionIndex },
    );
  }

  /**
   * 이벤트를 취소 요청한다 (S15P21A503-191).
   *
   * **마감 여부를 보지 않는다.** 컨트랙트의 `cancel` 도 보지 않는다 — 경기 연기·우천 취소는
   * 마감 전에 결정되는 일이라, 마감 후로 제한하면 정작 그 상황에서 할 수 있는 일이 없어진다.
   *
   * 아직 체인에 못 간 `QUEUED` 베팅은 릴레이어가 그대로 보내고 컨트랙트가
   * `EVENT_NOT_OPEN` 으로 거절하며, 그 `BetRejected` 로그를 받은 인덱서가 접수 때 잡아 둔
   * 예약을 푼다. 확정된 베팅의 원금 환불은 수령(`claimFor`) 경로이고 아직 열려 있지 않다.
   *
   * @param rawId 경로 파라미터로 받은 이벤트 ID 문자열 (형식은 DTO 가 이미 검증했다)
   * @returns 온체인 트랜잭션 접수증
   * @throws {AppException} 404 NOT_FOUND 그 ID 의 이벤트가 없음
   * @throws {AppException} 409 EVENT_ALREADY_FINALIZED 이미 정산·취소됨
   * @throws {AppException} 409 EVENT_CHAIN_REJECTED 체인이 거절 (S15P21A503-196 에서 422 → 409)
   * @throws {AppException} 502 CHAIN_SEND_FAILED 체인에 보내지 못함
   */
  async cancelEvent(rawId: string): Promise<ChainTxReceiptDto> {
    const event = await this.loadFinalizable(rawId);

    return this.sendFinalization(
      () => this.adminTx.cancel(BigInt(event.chainEventId)),
      '체인이 취소 요청을 거절했습니다.',
      {
        chainEventId: event.chainEventId,
        kind: 'CANCEL',
        winningOptionIndex: null,
      },
    );
  }

  /**
   * 확정·취소 대상 이벤트를 읽고 두 경로가 공유하는 사전 검사를 수행한다 (S15P21A503-191).
   *
   * 사전 검사는 컨트랙트가 어차피 되돌릴 것을 미리 걸러 주는 것이지 판정 주체를 옮기는 것이
   * 아니다. 체인까지 갔다 오면 가스를 태우고, 관리자에게 남는 답은 어느 경우든
   * `EVENT_CHAIN_REJECTED` 하나로 뭉뚱그려진다.
   *
   * ## `chainEventId` 가 십진수인지 왜 검사하나
   *
   * 컨트랙트 호출에는 `bigint` 가 필요해서 이 값을 되돌려야 한다. **인덱서가 만든 줄은
   * 항상 십진수다** — RPC 어댑터가 로그 인자를 정규화할 때 `uint256` 을
   * `bigint.toString()` 으로 넣는다(`rpc-chain.adapter.ts`).
   *
   * 그런데 이 표는 인덱서만 쓰는 것이 아니다. **로컬 시드가 `seed-1` 같은 값을 직접
   * 넣는다**(`be/prisma/seed.ts`). 컬럼도 `opaqueId` 도 형식을 강제하지 않아서, 검사가
   * 없으면 `BigInt('seed-1')` 이 던져 **500 으로 나간다** — 실제로 그렇게 났고
   * (S15P21A503-191 수동 확인) 이 검사가 그 자리를 막는다.
   *
   * @param rawId 경로 파라미터로 받은 이벤트 ID 문자열
   * @returns 온체인 ID · 경기 시작 시각 · 마감 시각 · 선언된 선택지 번호들
   * @throws {AppException} 404 NOT_FOUND · 409 EVENT_ALREADY_FINALIZED · 409 EVENT_NOT_ON_CHAIN
   */
  private async loadFinalizable(rawId: string): Promise<{
    chainEventId: string;
    startsAt: Date;
    closesAt: Date;
    options: { optionIndex: number }[];
  }> {
    const id = BigInt(rawId);

    // 컬럼이 담을 수 없는 값은 가리킬 수 있는 경기가 아예 없다. 상세 조회와 같은 판단이다.
    if (id > MAX_BIGINT) throw eventNotFound();

    const row = await this.prisma.bettingEvent.findUnique({
      where: { id },
      select: {
        chainEventId: true,
        status: true,
        startsAt: true,
        closesAt: true,
        options: { select: { optionIndex: true } },
      },
    });

    if (row === null) throw eventNotFound();

    if (row.status === SETTLED || row.status === CANCELLED) {
      throw new AppException(
        ERROR_CODES.EVENT_ALREADY_FINALIZED,
        HttpStatus.CONFLICT,
        '이미 종결된 경기입니다.',
      );
    }

    if (!DECIMAL.test(row.chainEventId)) {
      throw new AppException(
        ERROR_CODES.EVENT_NOT_ON_CHAIN,
        HttpStatus.CONFLICT,
        '체인에 등록되지 않은 경기입니다.',
        { chainEventId: row.chainEventId },
      );
    }

    return row;
  }

  /**
   * 확정·취소 트랜잭션을 보내고 접수증으로 옮긴다 (S15P21A503-191).
   *
   * **전송에 성공한 뒤 요청 사실을 남긴다** (S15P21A503-325). 생성 경로가 대기 줄을 전송
   * **전에** 넣는 것은 제목·라벨을 잃으면 복구할 수 없어서인데, 확정·취소는 로그가 필요한
   * 값을 전부 싣고 오므로 전송 전에 남길 것이 없다. 그래서 순서가 반대다.
   *
   * @param send 실제 전송을 수행하는 포트 호출
   * @param rejectedMessage 체인이 되돌렸을 때 관리자에게 보일 문구
   * @param request 기록할 요청 내용 (온체인 이벤트 번호 · 종류 · 승리 선택지)
   * @returns 온체인 트랜잭션 접수증
   */
  private async sendFinalization(
    send: () => Promise<SentTx>,
    rejectedMessage: string,
    request: {
      chainEventId: string;
      kind: FinalizationKind;
      winningOptionIndex: number | null;
    },
  ): Promise<ChainTxReceiptDto> {
    try {
      const sent = await send();

      await this.recordFinalizationRequest(request, sent);

      return {
        chainId: sent.chainId,
        txHash: sent.txHash,
        nonce: sent.nonce.toString(),
      };
    } catch (cause) {
      // 확정·취소는 409 다 — 값 검사를 먼저 하므로 여기까지 오는 되돌림은 리소스 상태
      // (이미 종결됨·마감 전)뿐이고, 관리자가 할 일은 목록 새로고침 하나다.
      throw toChainError(cause, rejectedMessage, HttpStatus.CONFLICT);
    }
  }

  /**
   * 전송된 확정·취소 요청을 기록한다 (S15P21A503-325).
   *
   * ## 두 번째 요청이 첫 행을 덮지 않는다
   *
   * 관리자 지갑은 논스를 순차 배정하므로(`NonceManager`) 계정별 논스는 순서대로만 실행된다.
   * **결과를 정하는 것은 언제나 첫 트랜잭션**이고 두 번째는 앞의 것이 박힌 뒤 되돌려지거나
   * 뒤에 밀려 있을 뿐이다. 마지막 해시로 덮으면 관리자에게 체인에 물어볼 대상을 틀리게
   * 알려주게 된다. 그래서 UNIQUE 위반(P2002)은 정상 경로이고 조용히 넘긴다.
   *
   * ## 실패해도 던지지 않는다
   *
   * 전송은 이미 끝났다. DB 를 못 썼다고 502 를 돌려주면 관리자는 *"안 갔구나"* 로 읽고 다시
   * 누른다 — 막으려던 일이 그대로 일어난다. 잃는 것은 추적 정보뿐이다
   * (생성 경로의 `recordSentTx` 와 같은 판단).
   *
   * @param request 기록할 요청 내용
   * @param sent 전송 완료된 트랜잭션 정보
   */
  private async recordFinalizationRequest(
    request: {
      chainEventId: string;
      kind: FinalizationKind;
      winningOptionIndex: number | null;
    },
    sent: SentTx,
  ): Promise<void> {
    await this.prisma.eventFinalizationRequest
      .create({
        data: {
          chainEventId: request.chainEventId,
          kind: request.kind,
          winningOptionIndex: request.winningOptionIndex,
          chainId: sent.chainId,
          txHash: sent.txHash,
          nonce: sent.nonce,
        },
      })
      .catch((error: unknown) => {
        if (
          error instanceof Prisma.PrismaClientKnownRequestError &&
          error.code === 'P2002'
        ) {
          return;
        }
        this.logger.warn(
          `확정·취소 요청 기록 실패 — chainEventId=${request.chainEventId} ` +
            `txHash=${sent.txHash} ${String(error)}`,
        );
      });
  }

  /**
   * 목록에 실을 확정·취소 요청을 이벤트별로 읽는다 (S15P21A503-325).
   *
   * **FK 로 조인하지 않고 `chainEventId` 로 결합한다.** replay 의 `resetProjections` 가
   * `betting_events` 행을 지우므로(S15P21A503-263) FK 를 걸면 replay 가 다시 멈추거나
   * DB 소유 데이터가 프로젝션과 함께 사라진다. 장기 잔류 조회가 `metadataHash` 로 결합하는
   * 것과 같은 방식이다.
   *
   * @param rows 이번 페이지의 이벤트 행
   * @returns `chainEventId` → 요청 응답 조각
   */
  private async loadPendingFinalizations(
    rows: readonly { chainEventId: string }[],
  ): Promise<ReadonlyMap<string, PendingFinalizationDto>> {
    if (rows.length === 0) return new Map();

    const requests = await this.prisma.eventFinalizationRequest.findMany({
      where: { chainEventId: { in: rows.map((row) => row.chainEventId) } },
    });

    return new Map(
      requests.map((request) => [
        request.chainEventId,
        {
          kind: request.kind as FinalizationKind,
          winningOptionIndex: request.winningOptionIndex,
          chainId: request.chainId,
          txHash: request.txHash,
          nonce: request.nonce.toString(),
          requestedAt: request.requestedAt.toISOString(),
        },
      ]),
    );
  }

  /**
   * DB 조회 행 객체를 API 응답 DTO 규격으로 변환한다.
   *
   * 선택지 변환은 상세와 같은 `toDetailOption` 을 쓴다 (S15P21A503-553) — 만드는 모양이
   * 같아서다. 두 응답의 DTO 클래스는 나뉘어 있지만 **계산은 한 곳뿐**이다.
   *
   * @param row DB 이벤트 레코드
   * @param closingThreshold 마감 판정 기준 시각
   * @param odds 같은 블록에서 읽은 선택지별 배당률. 없는 선택지는 센티널이 된다
   * @param pools 페이지를 통째로 집계한 선택지별 풀. 없는 선택지는 0 이다
   * @param commentCounts 페이지를 통째로 집계한 댓글 수. 없는 이벤트는 0 이다 (S15P21A503-809)
   * @param myBets 조회자가 건 이벤트 ID 집합. 비로그인이면 null
   * @returns 변환된 단일 이벤트 항목 DTO
   */
  private toItem(
    row: {
      id: bigint;
      title: string;
      description: string | null;
      category: string;
      status: string;
      /** 정산 결과. 정산 전·취소면 `null`, 무승부면 `255` 다 (S15P21A503-823). */
      winningOptionIndex: number | null;
      startsAt: Date;
      closesAt: Date;
      minBet: bigint;
      maxBet: bigint;
      createdAt: Date;
      options: { optionIndex: number; label: string }[];
      kboGame: GameRow | null;
    },
    closingThreshold: Date,
    odds: OddsSnapshot,
    pools: PoolSnapshot,
    commentCounts: CommentCountSnapshot,
    myBets: MyBetSnapshot,
  ): BettingEventItemDto {
    const displayClosesAt = new Date(
      row.closesAt.getTime() - this.closeMarginSeconds * 1000,
    );

    // **이벤트에 선언된 선택지만 본다.** 집계 결과를 통째로 더하면 화면에 보이는 `pool` 들의
    // 합·인원과 어긋날 여지가 생긴다 — 상세의 `totalPool` 이 쓰는 규칙과 같다.
    const byOption = pools.get(row.id);
    const options = row.options.map((option) => ({
      ...option,
      pool: byOption?.get(option.optionIndex)?.amount ?? 0n,
    }));
    const totalPool = options.reduce((sum, option) => sum + option.pool, 0n);

    return {
      id: row.id.toString(),
      title: row.title,
      description: row.description,
      category: row.category,
      options: options.map((option) =>
        toDetailOption(
          option,
          totalPool,
          odds.byOption.get(oddsKey(row.id, option.optionIndex)),
        ),
      ),
      status: deriveStatus(row.status, row.closesAt, closingThreshold),
      // 저장된 값을 **그대로** 옮긴다 (S15P21A503-823).
      //
      // 🔴 **무승부 255 를 `null` 로 바꾸지 않는다.** `betting_options` 에 없는 번호라
      // 이상해 보이지만 예약 번호(`NO_WINNER_OPTION_INDEX`)이고, 그것이 "적중자 없음" 을
      // 뜻하는 정상값이다. 번역하면 *"아직 정산 전"*(`null`)과 구분이 사라진다.
      //
      // `packages/shared/src/settlement.ts` 가 세운 원칙이 **"끝에서 끝까지 같은 값이다 ·
      // 번역 지점이 없다"** 다 — 관리자가 보낸 값, 온체인 로그, 인덱서가 쓴 DB 값
      // (`be/src/indexer/handlers/settle.ts:94`), 그리고 이 응답이 전부 같은 숫자여야
      // 어디서 갈라졌는지 추적할 수 있다. 여기에 변환을 하나 끼우면 그 사슬이 끊긴다.
      //
      // 255 를 화면에서 어떻게 보여줄지는 프론트가 정한다 (S15P21A503-824).
      winningOptionIndex: row.winningOptionIndex,
      startsAt: row.startsAt.toISOString(),
      closesAt: row.closesAt.toISOString(),
      displayClosesAt: displayClosesAt.toISOString(),
      minBet: row.minBet.toString(),
      maxBet: row.maxBet.toString(),
      createdAt: row.createdAt.toISOString(),
      // 마감 동률 재배열(`reorderTiesByParticipants`)이 보는 수와 **같은 함수**여야 한다.
      // 두 곳에서 따로 세면 순서와 표시가 갈린다.
      participantCount: countParticipants(pools, row),
      // 열쇠가 없으면 "모른다" 가 아니라 **댓글이 없다** 다 (S15P21A503-809). 집계가 실패하면
      // 조회 전체가 던지므로, 0 이 조용한 폴백이 되는 경로는 없다.
      commentCount: commentCounts.get(row.id) ?? 0,
      game: toGameDto(row.kboGame),
      // 로그인했는데 안 건 경우가 false 이고, 비로그인은 null 이다.
      myBetPlaced: myBets === null ? null : myBets.has(row.id),
    };
  }

  /**
   * 목록 항목에 체인 반영 대기 중인 확정·취소 요청을 붙인다 (S15P21A503-325).
   *
   * ## "반영되면 사라진다" 를 저장값이 아니라 판정으로 만든다
   *
   * 요청 행은 아무도 지우지 않는다 — 인덱서가 DB 원본을 지우는 것은 소유권 위반이고
   * (S15P21A503-178), 지우면 인덱서가 이 표를 알아야 한다. 대신 **저장된 상태가 종결이면
   * 응답에서 뺀다.** 상태를 조회 시점에 파생하는 것(`deriveStatus`)과 같은 성질이다.
   *
   * 파생 상태가 아니라 **저장 상태**로 판단한다. 파생은 `OPEN` 을 `CLOSED` 로 바꿀 뿐
   * `SETTLED`·`CANCELLED` 를 만들지 않으므로 결과는 같지만, 보려는 사실이 "인덱서가 반영했는가"
   * 하나라 그 값을 직접 보는 편이 뜻이 분명하다.
   *
   * @param row DB 이벤트 레코드
   * @param closingThreshold 마감 판정 기준 시각
   * @param odds 같은 블록에서 읽은 선택지별 배당률
   * @param pools 페이지를 통째로 집계한 선택지별 풀
   * @param commentCounts 페이지를 통째로 집계한 댓글 수 (S15P21A503-809). 공개 항목이
   *   그대로 이 응답에도 실린다 — 댓글 수는 관리자만의 사실이 아니다
   * @param myBets 조회자가 건 이벤트 ID 집합. 비로그인이면 null
   * ## 확정 가능 여부를 `status` 에서 떼어낸다 (S15P21A503-806)
   *
   * 「결과 확정」 버튼이 마감 여유 구간(로컬 15초 · 운영 45초) 동안 미리 뜨고 누르면 409
   * `EVENT_NOT_CLOSED` 로 거절되던 문제를 `settleable` 한 칸으로 닫는다. `status` 는
   * *"이 이벤트가 어느 단계인가"*, `settleable` 은 *"지금 확정 요청이 통과하는가"* 로 **묻는
   * 것이 다르다.** 한 칸으로 답하려 하면 둘 중 하나가 틀린다.
   *
   * `status` 는 릴레이어 것으로 둔다 — 그 조기 `CLOSED` 를 늦추면 잔여 베팅 드레인이 같이
   * 늦어져 막판 베팅이 체인에서 거절된다.
   *
   * @param pending `chainEventId` 로 미리 읽어 둔 요청들
   * @returns 관리자 목록 항목 DTO
   */
  private toAdminItem(
    row: {
      id: bigint;
      chainEventId: string;
      title: string;
      description: string | null;
      category: string;
      status: string;
      /** 정산 결과. 정산 전·취소면 `null`, 무승부면 `255` 다 (S15P21A503-823). */
      winningOptionIndex: number | null;
      startsAt: Date;
      closesAt: Date;
      minBet: bigint;
      maxBet: bigint;
      createdAt: Date;
      options: { optionIndex: number; label: string }[];
      kboGame: GameRow | null;
    },
    closingThreshold: Date,
    odds: OddsSnapshot,
    pools: PoolSnapshot,
    commentCounts: CommentCountSnapshot,
    myBets: MyBetSnapshot,
    pending: ReadonlyMap<string, PendingFinalizationDto>,
  ): AdminBettingEventItemDto {
    const reflected = row.status === SETTLED || row.status === CANCELLED;

    return {
      ...this.toItem(row, closingThreshold, odds, pools, commentCounts, myBets),
      // `settleEvent` 의 시각 가드와 **같은 비교**다 — 여유 구간을 빼지 않은 `closesAt`,
      // 그리고 경기 시작(S15P21A503-781). 이 칸이 답하는 질문이 *"지금 확정 요청이
      // 통과하는가"* 라 가드와 조건이 어긋나면 버튼이 떠 있는데 409 가 나는 구간이 생긴다.
      //
      // `deriveStatus` 를 재사용할 수 없다: 파생 `CLOSED` 는 릴레이어가 여유 구간에 미리
      // 쓴 저장값과 진짜 마감을 구분하지 못한다. 그 구분이 이 칸의 존재 이유다
      // (S15P21A503-806).
      //
      // `startsAt > closesAt` 불변식 때문에 뒤 비교만으로도 논리적으로는 같지만, 그
      // 불변식은 생성 API(`assertConsistent`)가 지키는 것이고 이 칸은 시드·수기 입력 행도
      // 지나간다. 두 비교를 그대로 둔다.
      settleable:
        !reflected &&
        row.closesAt.getTime() <= closingThreshold.getTime() &&
        row.startsAt.getTime() <= closingThreshold.getTime(),
      pendingFinalization: reflected
        ? null
        : (pending.get(row.chainEventId) ?? null),
    };
  }

  /**
   * 온체인 인덱서와 결합되지 못한 채 장기 잔류 중인 대기 이벤트 목록을 조회한다.
   *
   * ## 🔴 왜 한 쿼리이고 왜 `take` 를 Prisma 로 못 붙였나 (S15P21A503-469, 감사 DB-12)
   *
   * 예전에는 세 단계였다 — ① 임계 시간을 넘긴 대기 줄을 **전부** 읽고, ② 그 `metadataHash`
   * 를 **전부** `IN` 절에 넣어 결합된 것을 찾고, ③ **JS 에서** 결합 안 된 것만 남겼다.
   * `pending_event_metadata` 는 *"결합 후에도 이 줄은 남는다"* 가 설계라 **단조 증가**하고,
   * 임계 시간을 넘긴 줄은 곧 사실상 전체가 된다.
   *
   * **여기에 `take` 만 붙이면 기능이 조용히 망가진다.** 필터가 ③(JS)에 있어서, ①에
   * `take: N` 을 걸면 *"가장 오래된 N 건"* 을 가져오는데 그것들은 **거의 전부 이미 결합된
   * 정상 건**이다. ③에서 다 걸러져 **응답이 빈 배열이 된다** — 잔류 건이 실제로 있는데
   * *"문제 없음"* 으로 보이는 것은 느린 것보다 나쁘다.
   *
   * 그래서 필터를 SQL 로 내렸다. `NOT EXISTS` 안으로 들어가야 `LIMIT` 이 **결과 기준**으로
   * 걸린다. Prisma 로는 표현할 수 없다 — 두 테이블 사이에 관계가 없고(`metadataHash` 는
   * 그냥 같은 값을 쓰는 컬럼이다), 관계를 만들려면 `betting_events.metadataHash` 에
   * `@unique` 를 거는 **마이그레이션**이 필요하다. 상한을 붙이는 것이 목적인 변경에
   * 스키마를 바꾸지 않는다.
   *
   * 부수적으로 쿼리가 둘에서 하나로 줄고, 거대 `IN` 절도 사라진다.
   *
   * ✅ **인덱스가 붙었다** (S15P21A503-588) — `pending_event_metadata.createdAt` 과
   * `betting_events.metadataHash`. 앞은 `WHERE` + `ORDER BY` 를, 뒤는 `NOT EXISTS` 를
   * 받친다. **상한만으로는 부족했다** — 바깥이 유계여도 안쪽 `NOT EXISTS` 가 후보 줄마다
   * `betting_events` 를 훑으면 곱이 무계다.
   *
   * 🔴 뒤쪽은 `@unique` 가 **아니다.** 걸면 같은 해시의 온체인 이벤트가 둘 왔을 때
   * 인덱서 틱이 롤백돼 커서가 선다 — 근거는 `schema.prisma` 의 그 인덱스 주석에 있다.
   *
   * @param staleMinutes 지연 판단 기준 시간 (분)
   * @returns 미체결 잔류 대기 이벤트 목록. 상한을 넘으면 `truncated` 가 `true` 다
   */
  async listStalePending(
    staleMinutes: number = DEFAULT_STALE_MINUTES,
  ): Promise<StalePendingEventsResponseDto> {
    const threshold = new Date(Date.now() - staleMinutes * 60_000);

    // 상한 + 1 을 읽어 **잘렸는지 판별**한다. 세어 보려고 COUNT 를 한 번 더 돌리면
    // 유계로 만들려던 조회에 무계 집계를 도로 붙이는 셈이다.
    const rows = await this.prisma.$queryRaw<StalePendingRow[]>`
      SELECT p."metadataHash", p."title", p."category",
             p."startsAt", p."createdAt", p."chainId", p."txHash"
        FROM "pending_event_metadata" p
       WHERE p."createdAt" < ${threshold}
         AND NOT EXISTS (
               SELECT 1 FROM "betting_events" b
                WHERE b."metadataHash" = p."metadataHash"
             )
       ORDER BY p."createdAt" ASC
       LIMIT ${STALE_PENDING_LIMIT + 1}
    `;

    const truncated = rows.length > STALE_PENDING_LIMIT;

    return {
      items: rows.slice(0, STALE_PENDING_LIMIT).map((row) => ({
        metadataHash: row.metadataHash,
        title: row.title,
        category: row.category,
        startsAt: row.startsAt.toISOString(),
        createdAt: row.createdAt.toISOString(),
        chainId: row.chainId,
        txHash: row.txHash,
      })),
      truncated,
    };
  }

  /**
   * 메타데이터를 pendingEventMetadata 테이블에 사전 저장한다.
   *
   * @param userId 생성자 사용자 ID
   * @param request 이벤트 생성 요청 DTO
   * @param metadataHash 계산된 메타데이터 해시
   * @param startsAt 경기 시작 일시
   */
  private async savePending(
    userId: string,
    request: CreateBettingEventRequestDto,
    metadataHash: string,
    startsAt: Date,
  ): Promise<void> {
    try {
      await this.prisma.pendingEventMetadata.create({
        data: {
          metadataHash,
          category: request.category,
          title: request.title,
          description: null,
          labels: JSON.stringify(request.labels),
          startsAt,
          createdBy: BigInt(userId),
        },
      });
    } catch (cause) {
      if (
        cause instanceof Prisma.PrismaClientKnownRequestError &&
        cause.code === 'P2002'
      ) {
        throw new AppException(
          ERROR_CODES.EVENT_METADATA_DUPLICATED,
          HttpStatus.CONFLICT,
          '같은 내용의 이벤트가 이미 등록돼 있습니다.',
        );
      }
      throw cause;
    }
  }

  /**
   * 전송된 트랜잭션 정보(chainId, txHash)를 대기 행에 기록한다.
   * 전송 자체는 이미 완료된 상태이므로 DB 기록 실패는 예외를 던지지 않고 경고 로그만 남긴다.
   *
   * @param metadataHash 대상 이벤트의 메타데이터 해시
   * @param sent 전송 완료된 트랜잭션 정보
   */
  private async recordSentTx(
    metadataHash: string,
    sent: SentTx,
  ): Promise<void> {
    await this.prisma.pendingEventMetadata
      .update({
        where: { metadataHash },
        data: { chainId: sent.chainId, txHash: sent.txHash },
      })
      .catch((error: unknown) => {
        this.logger.warn(
          `트랜잭션 해시 기록 실패 — metadataHash=${metadataHash} ` +
            `txHash=${sent.txHash} ${String(error)}`,
        );
      });
  }

  /**
   * 생성 트랜잭션 전송 에러를 처리한다 — 대기 줄을 정리하고 비즈니스 예외로 옮긴다.
   *
   * 대기 줄 정리는 **생성 경로에만 있다.** 확정·취소는 대기 줄을 만들지 않으므로
   * 매핑 규칙만 `toChainError` 로 공유한다 (S15P21A503-191).
   *
   * @param cause 원본 발생 에러
   * @param metadataHash 대상 이벤트의 메타데이터 해시
   * @returns 변환된 AppException 또는 원본 에러
   */
  private async toSendError(
    cause: unknown,
    metadataHash: string,
  ): Promise<unknown> {
    if (
      cause instanceof AdminTxError &&
      DISCARD_PENDING_ON.has(cause.failure)
    ) {
      await this.prisma.pendingEventMetadata
        .delete({ where: { metadataHash } })
        .catch((error: unknown) => {
          this.logger.warn(
            `대기 줄 정리 실패 — metadataHash=${metadataHash} ${String(error)}`,
          );
        });
    }

    // 생성만 422 다 — 되돌림의 원인이 우리가 검증하지 못한 **입력 오류**이고,
    // 관리자가 마감 시각·베팅 범위를 고쳐 다시 시도할 수 있다 (S15P21A503-177).
    return toChainError(
      cause,
      '체인이 생성 요청을 거절했습니다. 마감 시각과 베팅 범위를 확인해 주세요.',
      HttpStatus.UNPROCESSABLE_ENTITY,
    );
  }
}

/**
 * 관리자 트랜잭션 실패를 HTTP 응답으로 옮긴다. 생성·확정·취소가 공유하는 규칙이다.
 *
 * **되돌림(`REVERTED`)만 4xx 다.** 체인이 요청을 읽고 거절했으므로 고쳐서 다시 시도할 수 있다.
 * 나머지(노드 불통·가스 부족·논스 충돌)는 갔는지조차 알 수 없어 5xx 로 답한다.
 *
 * ## 되돌림의 상태 코드가 경로마다 다르다 (S15P21A503-196 에서 정정)
 *
 * `api_convention` §2 는 **리소스 상태 때문이면 409, 요청 값 자체가 규칙 위반이면 422** 로
 * 나눈다. 세 경로의 되돌림은 성격이 다르다.
 *
 * | 경로 | 되돌리는 이유 | 코드 |
 * |---|---|---|
 * | 생성 | 마감 시각·선택지 개수·베팅 범위 등 **입력 오류**. ethers 가 `eth_estimateGas` 에서 던진다 | 422 |
 * | 확정·취소 | 이미 종결됨·마감 전 등 **리소스 상태**. 값 검사(`EVENT_INVALID_OPTION`)는 서버가 먼저 한다 | 409 |
 *
 * 원래 셋 다 422 였다. 확정·취소에서 되돌아오는 것은 관리자가 고칠 값이 없고 **목록을
 * 새로고침하면 되는 경우**뿐이라, 422 는 *"보낸 값을 고쳐라"* 는 틀린 신호를 준다.
 * 수령(S15P21A503-196)이 같은 성격의 `CLAIM_CHAIN_REJECTED` 를 409 로 두면서 드러났다.
 *
 * @param cause 원본 발생 에러. `AdminTxError` 가 아니면 그대로 돌려준다
 * @param rejectedMessage 되돌림일 때 보일 문구. 경로마다 다르다
 * @param rejectedStatus 되돌림일 때의 상태 코드. 위 표를 따른다
 * @returns 변환된 AppException 또는 원본 에러
 */
function toChainError(
  cause: unknown,
  rejectedMessage: string,
  rejectedStatus: HttpStatus,
): unknown {
  if (!(cause instanceof AdminTxError)) return cause;

  if (cause.failure === 'REVERTED') {
    return new AppException(
      ERROR_CODES.EVENT_CHAIN_REJECTED,
      rejectedStatus,
      rejectedMessage,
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

/**
 * 저장된 상태와 마감 시각을 비교하여 노출용 파생 상태를 계산한다.
 *
 * @param stored DB에 저장된 상태 문자열
 * @param closesAt 온체인 마감 일시
 * @param closingThreshold 마감 임계 기준 일시
 * @returns 최종 결정된 베팅 이벤트 상태
 */
function deriveStatus(
  stored: string,
  closesAt: Date,
  closingThreshold: Date,
): BettingEventStatus {
  if (stored === OPEN && closesAt.getTime() <= closingThreshold.getTime()) {
    return CLOSED;
  }
  return stored as BettingEventStatus;
}

/** 이 이벤트의 참여 인원. **이벤트에 선언된 선택지만** 센다 — 카드의 `pool` 과 같은 규칙이다. */
function countParticipants(
  pools: PoolSnapshot,
  row: { id: bigint; options: { optionIndex: number }[] },
): number {
  const byOption = pools.get(row.id);

  // 이벤트당 유저는 최대 1행이라(`@@unique([eventId, walletAddress])`) 선택지별 행 수를
  // 더하면 그것이 참여 인원이다.
  return row.options.reduce(
    (sum, option) => sum + (byOption?.get(option.optionIndex)?.bettors ?? 0),
    0,
  );
}

/**
 * 마감이 같은 구간만 **정확한 참여자 수**로 다시 세운다 (S15P21A503-584).
 *
 * ## 왜 DB 가 아니라 여기서 하나
 *
 * 카드에 찍히는 참여자 수는 확정된 베팅만 센다(`POOLED_BET_STATUSES`). 그런데 **Prisma 의
 * 관계 `_count` 정렬에는 조건을 걸 수 없어**(`BetOrderByRelationAggregateInput` 에 `where`
 * 칸이 없다) DB 에게 그 수로 정렬시키면 접수·거절 행까지 세어진다. 그러면 *"2명 카드가 3명
 * 카드 위에 있는"* 화면이 만들어진다 — **보이는 값과 순서가 어긋나는 것이 가장 나쁘다.**
 *
 * 그래서 DB 는 마감과 `id` 로만 세우고(정확하고 결정적이다), 정확한 수를 손에 쥔 뒤
 * **마감이 같은 구간 안에서만** 다시 세운다. 구간 밖은 건드리지 않으므로 그룹 순서와 마감
 * 순서는 DB 가 정한 그대로다.
 *
 * ## 남는 한 가지
 *
 * ⚠️ **마감이 같은 묶음이 쪽 경계에 걸치면 그 너머는 손이 닿지 않는다.** DB 가 쪽을 자를 때
 * `id` 로 갈랐으므로, 1쪽에 올 자격이 있는 카드가 2쪽 머리에 남을 수 있다. 한 묶음은 보통
 * 같은 시각 시작 경기 수(≈5)이고 한 쪽은 8건이라 자주 걸리지는 않는다. 쪽과 무관하게
 * 정확하려면 참여자 수를 컬럼으로 들고 있어야 하고, 그건 별건이다.
 *
 * @param rows 조회 순서 그대로의 행 (그룹 → 마감 → id)
 * @param pools 이 쪽의 확정 베팅 집계
 * @param closingThreshold 마감 판정 기준 시각. 그룹 경계를 다시 알아내는 데 쓴다
 * @returns 마감 동률 구간만 재배열한 행
 */
function reorderTiesByParticipants<
  T extends {
    id: bigint;
    status: string;
    closesAt: Date;
    options: { optionIndex: number }[];
  },
>(rows: T[], pools: PoolSnapshot, closingThreshold: Date): T[] {
  /** 참여 가능 여부. 두 그룹의 경계를 넘어 섞지 않기 위해 본다. */
  const participable = (row: T) =>
    deriveStatus(row.status, row.closesAt, closingThreshold) === OPEN;

  const ordered: T[] = [];
  let tied: T[] = [];

  const flush = () => {
    if (tied.length > 1) {
      tied.sort(
        (a, b) =>
          countParticipants(pools, b) - countParticipants(pools, a) ||
          // id 는 BigInt 다. 빼서 Number 로 바꾸면 큰 값에서 부호가 흐려진다.
          (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
      );
    }
    ordered.push(...tied);
    tied = [];
  };

  for (const row of rows) {
    const head = tied[0];
    const sameTie =
      head !== undefined &&
      head.closesAt.getTime() === row.closesAt.getTime() &&
      participable(head) === participable(row);

    if (!sameTie) flush();
    tied.push(row);
  }
  flush();

  return ordered;
}

/**
 * 선택지 하나의 응답 항목을 만든다 — **상세와 목록이 공유한다** (S15P21A503-553).
 *
 * 두 응답의 DTO 클래스는 나뉘어 있지만(쓰이는 자리가 달라 설명이 달라야 한다) 만드는 모양이
 * 같으므로 계산은 여기 한 곳뿐이다. 값이 어긋날 위험은 선언이 아니라 계산 쪽에 있다.
 *
 * ⚠️ **`pool` 과 `oddsBp` 는 출처가 다르다.** 앞은 DB 의 확정 베팅 집계이고 뒤는 체인이 센
 * 풀이라, 인덱서가 밀린 구간에서 잠시 어긋날 수 있다. 온체인 값으로 `pool` 을 대신 채우지
 * 않는 이유는 조회 함수가 전체 풀을 돌려주지 않아 `poolShareBp` 를 만들 수 없기 때문이다.
 *
 * @param option 선택지와 그 선택지에 걸린 금액
 * @param totalPool 이벤트 전체 풀
 * @param preview 온체인에서 읽은 분자·분모. 없으면 산정 불가로 답한다
 * @returns 상세·목록 응답의 선택지 항목
 */
function toDetailOption(
  option: { optionIndex: number; label: string; pool: bigint },
  totalPool: bigint,
  preview: PreviewOdds | undefined,
): BettingEventDetailOptionDto {
  return {
    optionIndex: option.optionIndex,
    label: option.label,
    pool: option.pool.toString(),
    poolShareBp:
      totalPool === 0n
        ? 0
        : Number((option.pool * BASIS_POINT_SCALE) / totalPool),
    oddsBp: toOddsBp(preview),
  };
}

/**
 * 이벤트에 연결된 경기를 상세 응답의 `game` 칸으로 옮긴다 (S15P21A503-492).
 *
 * **`null` 을 그대로 통과시키는 것이 이 함수의 절반이다** — 관리자가 손으로 만든 이벤트라는
 * 뜻이고, 화면은 그 값으로 AI 영역 넷을 그릴지 정한다.
 *
 * 팀명은 **손대지 않는다.** 스크래퍼가 준 축약명 그대로 내보내고 정규화는 AI 서버가 맡는다 —
 * 변환 표를 여기 두면 팀 추가·개명 때 두 곳이 어긋난다.
 *
 * @param game 조회된 경기 행. 연결이 없으면 `null`
 * @returns 상세 응답의 `game` 칸
 */
function toGameDto(game: GameRow | null): BettingEventGameDto | null {
  if (game === null) return null;

  return {
    id: game.id.toString(),
    // `@db.Date` 라 UTC 자정으로 온다. 그대로 ISO 로 내보내면 계약(`YYYY-MM-DD`)과 달리
    // 시각과 `Z` 가 붙고, 화면이 그것을 현지 시각으로 읽으면 날짜가 하루 밀린다.
    gameDate: game.gameDate.toISOString().slice(0, 10),
    startsAt: game.startsAt.toISOString(),
    awayTeam: game.awayTeam,
    homeTeam: game.homeTeam,
    // 저장된 상태를 그대로 쓴다 — 이벤트 상태와 달리 조회 시점에 파생시킬 것이 없다.
    // `deriveStatus` 가 저장 문자열을 좁히는 방식과 같다.
    status: game.status as KboGameStatus,
    // 팀명과 같이 손대지 않는다 (S15P21A503-555). 정식명 변환은 AI 가 이미 마쳤고,
    // `null` 은 수집이 이 칸을 채우기 전에 만들어진 줄이라는 뜻이다.
    stadium: game.stadium,
  };
}

/** 배당률 묶음의 열쇠. DB 이벤트 ID 와 선택지 번호를 함께 쓴다. */
function oddsKey(eventId: bigint, optionIndex: number): string {
  return `${eventId}:${optionIndex}`;
}

/**
 * 온체인 반환값을 표시용 배당률로 바꾼다.
 *
 * **곱셈을 먼저 하고 나눗셈은 마지막 한 번만 한다.** 비율을 먼저 내리면 대부분의 배분에서
 * 0 이 된다. 수수료는 컨트랙트가 이미 뗐으므로 여기서 다시 계산하지 않는다.
 *
 * @param preview 컨트랙트가 돌려준 산정 가능 여부와 분자·분모. `undefined` 는 체인에 물어보지
 * 못했거나 온체인 이벤트가 아니라는 뜻이다 — 화면 처리가 같아 산정 불가와 같은 값을 준다
 * @returns 기준점 정수 문자열, 또는 산정 불가를 뜻하는 `ODDS_UNAVAILABLE`
 */
function toOddsBp(preview: PreviewOdds | undefined): string {
  // 산정 불가일 때 숫자 두 개는 의미가 없다. 사유도 알 수 없으므로 추정하지 않는다.
  if (preview === undefined || !preview.available) return ODDS_UNAVAILABLE;

  return (
    (preview.netPool * BASIS_POINT_SCALE) /
    preview.optionPool
  ).toString();
}

/** 그 ID 의 이벤트가 없다. 범위를 넘은 ID 도 같은 결론이라 같은 응답을 준다. */
function eventNotFound(): AppException {
  return new AppException(
    ERROR_CODES.NOT_FOUND,
    HttpStatus.NOT_FOUND,
    '경기를 찾을 수 없습니다.',
  );
}

/**
 * 목록 조회의 Where 조건을 조립한다 — 상태 · 키워드 · 경기일 범위 · 내 참여 여부 · 구장
 * (S15P21A503-583 · -634 · -635).
 *
 * 다섯 조각은 **AND 로 묶인다.** Prisma 는 한 Where 객체 안의 형제 필드를 전부 AND 로
 * 이어 붙이므로, 최상위 `OR` 을 쓰는 상태 조각 옆에 `title`·`startsAt`·`bets`·`kboGame` 을
 * 얹어도 `(닫힘 OR 마감지남) AND 제목 AND 날짜 AND 내가_걺 AND 구장` 으로 나간다.
 *
 * ⚠️ **조각을 스프레드로 합친다.** 조각끼리 같은 키를 쓰면 뒤엣것이 앞엣것을 조용히
 * 덮어쓴다 — 타입 에러도 런타임 에러도 나지 않는다. 지금 쓰이는 최상위 키는 상태 조각의
 * `OR`·`status`·`closesAt`, 키워드의 `title`, 날짜의 `startsAt`, 참여 여부의 `bets`,
 * 구장의 `kboGame` 으로 **서로 겹치지 않아** 안전하다.
 *
 * **`OR` 을 쓰는 조각이 하나라도 더 생기면 그때 `AND: [ ... ]` 로 바꿔야 한다** — 예를 들어
 * `q` 를 팀명까지 넓히면 (`OR: [제목, 홈팀, 원정팀]`) 상태 조건이 통째로 사라진다.
 *
 * ⚠️ **위험한 것은 최상위 `OR` 이지 중첩된 `OR` 이 아니다.** 구장 조각은 안쪽에서
 * `OR`·`AND` 를 쓰지만(`buildStadiumFilter`) 최상위 키는 `kboGame` 하나뿐이라 형제와 겹칠
 * 수 없다. **다만 `q` 를 팀명까지 넓히는 작업이 `kboGame` 을 쓰게 되면 그때는 구장 조각과
 * 열쇠가 정면으로 겹친다** — 그 티켓에서 `AND: [ ... ]` 전환이 필요한 이유가 하나 더 있다.
 *
 * @param query 상태 · 키워드 · 경기일 범위 · 내 참여 여부 · 구장 필터 조건 DTO
 * @param closingThreshold 마감 임계 기준 일시
 * @param user 조회자. 비로그인이면 null
 * @returns Prisma BettingEventWhereInput 필터 객체
 * @throws {AppException} 400 `from`·`to` 가 없는 날짜이거나 `from > to` 일 때,
 *   또는 비로그인 요청에 `mine` 이 왔을 때
 */
function buildEventListFilter(
  query: ListBettingEventsQueryDto,
  closingThreshold: Date,
  user: AuthenticatedUser | null,
): Prisma.BettingEventWhereInput {
  const startsAt = buildStartsAtRange(query.from, query.to);

  return {
    ...buildStatusFilter(query.status, closingThreshold),
    ...(query.q === undefined
      ? {}
      : { title: { contains: query.q, mode: 'insensitive' } }),
    ...(startsAt === undefined ? {} : { startsAt }),
    ...buildMineFilter(query.mine, user),
    ...buildStadiumFilter(query.stadium),
  };
}

/**
 * 구장으로 거르는 조각을 만든다 (S15P21A503-635).
 *
 * ## 정확 일치가 아니라 부분 일치다
 *
 * 값을 정하는 것은 **AI 의 변환표**라 BE 에 열거로 복사하지 않는다(`stadium` DTO 주석).
 * 그리고 목록 화면의 구장 컨트롤은 **입력창**이다 — 팀 드롭다운이 이미 *"검색어 칸을
 * 채우는 단축키"* 로 만들어져 있고(S15P21A503-631) 사용자가 직접 칠 수 있다. **사람이
 * 치는 값은 `잠실` 이지 `잠실야구장` 이 아니다.**
 *
 * 저장값의 띄어쓰기에 규칙이 없다는 것도 이유다 — `잠실야구장`(붙임) · `한화생명
 * 볼파크`(공백) · `광주-기아 챔피언스필드`(하이픈). 정확 일치는 이것을 한 글자도 안 틀리게
 * 요구하는데 외울 방법이 없다. `mode: 'insensitive'` 는 정식명에 영문이 섞여 있어서다
 * (`수원KT위즈파크` · `창원NC파크` · `인천SSG랜더스필드`).
 *
 * ## 공백을 무시하는 방법 — 토큰 AND
 *
 * `contains` 는 리터럴이라 **저장값 쪽의 공백을 지울 수 없다.** 그래서 반대로 **입력을
 * 쪼갠다** — 조각을 전부 포함하는 구장만 남기므로 `잠실 야구장` 이 `잠실야구장` 에 걸리고,
 * 덤으로 순서도 안 가린다(`야구장 잠실`). AND 라서 **더 치면 좁아진다** — 검색창의 기대와
 * 맞는 방향이다.
 *
 * ⚠️ **반대 방향은 못 푼다.** 저장값에 있는 공백을 빼고 붙여 친 `한화생명볼파크` 는 토큰이
 * 하나인데 저장값에는 공백이 있어 0건이다. 이것까지 풀려면 정규화 컬럼을 두거나 raw SQL 로
 * 가야 하는데, 후자는 `count` 와 `findMany` 가 **같은 where 객체를 공유하는** 지금 구조와
 * 정렬 두 경로를 전부 다시 짜야 한다. `한화` 나 `볼파크` 로 치면 걸리므로 감수한다.
 *
 * ## 빈 입력에 조건을 걸면 안 된다
 *
 * 공백뿐인 입력에 `contains: ''` 를 걸면 거르지는 않지만 **`kboGame: { is: ... }` 가 연결된
 * 경기가 없는 이벤트를 통째로 제외해 버린다.** 거르지 않느니만 못하므로 빈 객체를 준다.
 *
 * ## 무엇이 조건에서 빠지는가
 *
 * ① `stadium` 이 비어 있는 과거 경기(S15P21A503-555 가 소급 입력을 안 하기로 했다)
 * ② **연결된 경기가 없는 이벤트 전부** — 관리자 수동 생성분에는 구장 정보 자체가 없어
 * *"구장이 X 인 이벤트"* 에 넣을 근거가 없다. 둘 다 **틀린 결과가 아니라 덜 나오는 결과**라
 * 막지 않고 Swagger 에 적는다.
 *
 * @param stadium 구장 검색어. 생략하거나 공백뿐이면 걸지 않는다
 * @returns Prisma BettingEventWhereInput 조각. 걸 것이 없으면 빈 객체
 */
function buildStadiumFilter(
  stadium: string | undefined,
): Prisma.BettingEventWhereInput {
  if (stadium === undefined) return {};

  const keyword = stadium.trim();
  const tokens = keyword.split(/\s+/).filter((token) => token !== '');
  if (tokens.length === 0) return {};

  const contains = (value: string) => ({
    stadium: { contains: value, mode: 'insensitive' as const },
  });
  const allTokens = { AND: tokens.map(contains) };

  // 별칭 열쇠는 정확 일치로 본다 — `대전` 은 별칭이고 `대전구장` 은 아니다. 검색 자체는
  // 부분 일치라 공백이 섞여도 되지만, 열쇠 대조는 어긋날 여지를 두지 않는다.
  const alias = STADIUM_SEARCH_ALIASES[keyword];

  // ⚠️ 치환이 아니라 OR 로 **더한다.** `대전` 을 정식명으로 바꿔치기하면 원래 의미의
  // `대전` 이 사라진다 — 지금은 이름에 `대전` 이 든 구장이 없지만 생기면 조용히 샌다.
  return {
    kboGame: {
      is:
        alias === undefined ? allTokens : { OR: [allTokens, contains(alias)] },
    },
  };
}

/**
 * 조회자의 참여 여부로 거르는 조각을 만든다 (S15P21A503-634).
 *
 * ## 기준이 `myBetPlaced` 와 **같은 상수**여야 한다
 *
 * {@link PLACED_BET_STATUSES} 를 그대로 쓴다. 여기서 따로 정하면 *"참여 완료 도장이 찍힌
 * 카드가 '안 건 것' 목록에 나오는"* 화면이 된다. 그래서 **거절(`REJECTED`)만 있는 이벤트는
 * `unplaced` 에 나온다** — 그 행은 재접수로 재활용되므로(S15P21A503-315) 아직 걸 수 있고,
 * 카드의 `myBetPlaced` 도 `false` 다. 필터와 도장이 네 경우 모두에서 일치한다.
 *
 * ## `none` 은 "내 베팅이 없다" 가 아니다
 *
 * **조건 전체를 만족하는 행이 없다**는 뜻이라, 정확히는 *"내 접수·확정 베팅이 없다"* 다.
 * 상태가 조건 안에 들어 있어서 위의 `REJECTED` 갈래가 성립한다. `some` 과 `none` 은 서로의
 * 정확한 부정이므로 두 값이 전체를 빈틈없이 반으로 가른다.
 *
 * ## 비로그인은 400 이지 401 이 아니다
 *
 * 공개 목록은 `@OptionalAuth()` 라 **비로그인이 정상 경로**다. 그 상태로 `mine` 이 오면
 * 답이 없다 — 조건을 무시하면 사용자가 건 줄 아는 조건이 조용히 안 걸리고, 빈 목록을 주면
 * *"안 건 경기가 하나도 없다"* 는 사실과 반대다(전부 안 걸었으므로).
 *
 * **401 로 내면 안 된다.** `UNAUTHORIZED` 401 은 이 저장소에서 *"세션이 끝났다"* 를 뜻하고
 * 프론트가 그것을 잡아 로그인 상태를 내린다 — 로그인 실패만 `INVALID_CREDENTIALS` 로 덜어낸
 * 이유가 그 부작용이었다(S15P21A503-514, `common/errors/codes.ts`). 보내면 안 되는 파라미터를
 * 보낸 것은 인증 실패가 아니라 **입력 오류**라, 401 이면 목록을 보던 멀쩡한 화면이 로그아웃된다.
 *
 * ⚠️ `mine === undefined` 검사가 **반드시 먼저**다. 순서를 뒤집으면 비로그인 사용자가
 * 목록을 아예 못 본다.
 *
 * @param mine 참여 여부 필터 값. 생략하면 걸지 않는다
 * @param user 조회자. 비로그인이면 null
 * @returns Prisma BettingEventWhereInput 조각. `mine` 이 없으면 빈 객체
 * @throws {AppException} 400 비로그인 요청에 `mine` 이 왔을 때
 */
function buildMineFilter(
  mine: MineFilter | undefined,
  user: AuthenticatedUser | null,
): Prisma.BettingEventWhereInput {
  if (mine === undefined) return {};

  if (user === null) {
    // `buildStartsAtRange` 와 같은 클래스·같은 코드로 던진다 — 전역 ValidationPipe 의
    // exceptionFactory 도 AppException 을 만들어서, 프론트가 보는 봉투가 일관된다.
    throw new AppException(
      ERROR_CODES.VALIDATION_FAILED,
      HttpStatus.BAD_REQUEST,
      '조회 조건이 올바르지 않습니다.',
      [{ field: 'mine', reasons: ['mine requires an authenticated request'] }],
    );
  }

  // `walletAddress` 가 아니라 `userId` 로 좁히는 이유는 `fetchMyBets` 와 같다 — 둘 다 같은
  // 답을 주지만 `userId` 가 FK 이고, `bets` 의 `@@index([userId, createdAt])` 이 조회자 행을
  // 먼저 좁혀 준다. 그래서 이 조건에 새 인덱스를 두지 않았다.
  const myPlacedBet = {
    userId: BigInt(user.userId),
    status: { in: PLACED_BET_STATUSES },
  };

  return mine === 'placed'
    ? { bets: { some: myPlacedBet } }
    : { bets: { none: myPlacedBet } };
}

/**
 * KST 달력 날짜 범위를 `startsAt`(UTC) 조건으로 바꾼다.
 *
 * ## 왜 `closesAt` 이 아니라 `startsAt` 인가
 *
 * 카드에 날짜로 찍히는 값이 `startsAt` 이다. `closesAt` 으로 거르면 마감과 경기가 날짜
 * 경계를 넘는 이벤트에서 *"9월 14일로 검색했는데 09.15 카드가 나온다"* 가 된다.
 * **필터 기준과 눈에 보이는 값은 같아야 한다.**
 *
 * ## 왜 상한이 `lte 23:59:59.999` 가 아니라 `lt 다음 날 자정` 인가
 *
 * 결과는 같고(`startsAt` 은 밀리초 정밀도), 밀리초 미만 정밀도에서 새는 구멍이 없다.
 *
 * @param from KST 달력 날짜 하한 `YYYY-MM-DD`. 생략하면 하한을 걸지 않는다
 * @param to KST 달력 날짜 상한 `YYYY-MM-DD`. 생략하면 상한을 걸지 않는다
 * @returns Prisma DateTime 필터. 둘 다 생략이면 undefined
 * @throws {AppException} 400 없는 날짜이거나 `from > to` 일 때
 */
function buildStartsAtRange(
  from: string | undefined,
  to: string | undefined,
): Prisma.DateTimeFilter | undefined {
  if (from === undefined && to === undefined) return undefined;

  const details: { field: string; reasons: string[] }[] = [];
  const gte = from === undefined ? undefined : kstMidnightUtc(from);
  const toMidnight = to === undefined ? undefined : kstMidnightUtc(to);

  if (from !== undefined && gte === null) {
    details.push({ field: 'from', reasons: ['from must be a real date'] });
  }
  if (to !== undefined && toMidnight === null) {
    details.push({ field: 'to', reasons: ['to must be a real date'] });
  }

  if (
    gte != null &&
    toMidnight != null &&
    gte.getTime() > toMidnight.getTime()
  ) {
    details.push({
      field: 'from',
      reasons: ['from must be earlier than or equal to to'],
    });
  }

  if (details.length > 0) {
    // 전역 ValidationPipe 와 **같은 클래스·같은 코드**로 던진다 (bootstrap.ts 의
    // exceptionFactory 도 AppException 을 만든다). 두 필드를 함께 봐야 하는 판정이라
    // 데코레이터로는 커스텀 validator 를 새로 만들어야 해서 여기서 본다 —
    // 같은 파일 `assertConsistent` 와 같은 자리다.
    throw new AppException(
      ERROR_CODES.VALIDATION_FAILED,
      HttpStatus.BAD_REQUEST,
      '조회 조건이 올바르지 않습니다.',
      details,
    );
  }

  return {
    ...(gte == null ? {} : { gte }),
    ...(toMidnight == null
      ? {}
      : { lt: new Date(toMidnight.getTime() + ONE_DAY_MS) }),
  };
}

/**
 * `YYYY-MM-DD`(KST 달력)를 그날 00:00:00 KST 의 UTC 시각으로 바꾼다.
 *
 * 달력에 없는 날짜(`2026-02-31`)는 `Date.UTC` 가 다음 달로 굴려 버리므로 **왕복 비교로
 * 걸러 `null` 을 돌려준다.** 모양(`\d{4}-\d{2}-\d{2}`)은 DTO 가 이미 봤다.
 *
 * @param date KST 달력 날짜 `YYYY-MM-DD`
 * @returns 그날 00:00 KST 에 해당하는 UTC Date. 없는 날짜면 null
 */
function kstMidnightUtc(date: string): Date | null {
  const [year, month, day] = date.split('-').map(Number);
  const midnightKst = Date.UTC(year, month - 1, day);

  // 굴러간 날짜를 잡는다 — 2026-02-31 은 2026-03-03 이 되어 원문과 달라진다.
  if (new Date(midnightKst).toISOString().slice(0, 10) !== date) return null;

  return new Date(midnightKst - KST_OFFSET_MS);
}

/**
 * 동적 상태 파생 기준에 부합하도록 Prisma Where 조건을 구성한다.
 *
 * @param status 필터링할 이벤트 상태
 * @param closingThreshold 마감 임계 기준 일시
 * @returns Prisma BettingEventWhereInput 필터 객체
 */
function buildStatusFilter(
  status: BettingEventStatus | undefined,
  closingThreshold: Date,
): Prisma.BettingEventWhereInput {
  if (status === undefined) return {};

  if (status === OPEN) {
    return { status: OPEN, closesAt: { gt: closingThreshold } };
  }

  if (status === CLOSED) {
    return {
      OR: [
        { status: CLOSED },
        { status: OPEN, closesAt: { lte: closingThreshold } },
      ],
    };
  }

  return { status };
}

/**
 * 이벤트 생성 입력값 간의 시간 및 금액 정합성을 검증한다.
 *
 * @param values 검증할 시각 및 베팅 금액 객체
 * @throws {AppException} 400 정합성 검증 실패 시 상세 오류 내역 포함
 */
function assertConsistent(values: {
  startsAt: Date;
  closesAt: Date;
  minBet: bigint;
  maxBet: bigint;
}): void {
  const details: { field: string; reasons: string[] }[] = [];

  if (values.closesAt.getTime() <= Date.now()) {
    details.push({
      field: 'closesAt',
      reasons: ['closesAt must be in the future'],
    });
  }

  if (values.closesAt.getTime() >= values.startsAt.getTime()) {
    details.push({
      field: 'startsAt',
      reasons: ['startsAt must be later than closesAt'],
    });
  }

  if (values.maxBet < values.minBet) {
    details.push({
      field: 'maxBet',
      reasons: ['maxBet must be greater than or equal to minBet'],
    });
  }

  // **여기서 막지 않으면 API 가 아니라 인덱서에서 터진다** (S15P21A503-311).
  // minBet/maxBet 은 pendingEventMetadata 에 컬럼 자체가 없어서 이 시점에는 DB 에 닿지
  // 않는다. 값이 BIGINT 컬럼(betting_events)에 처음 쓰이는 곳은 EventCreated 를 받은
  // 인덱서이고, 그때는 이미 202 를 돌려준 뒤다. 인덱서는 적재·핸들러·커서 갱신이 한
  // 트랜잭션이라 거기서 실패하면 커서가 전진하지 못하고 조용히 멈춘다.
  //
  // maxBet >= minBet 이 위에서 검사되므로 maxBet 만 봐도 논리적으로는 막히지만, 20자리
  // minBet 을 보냈을 때 minBet 을 지적해야 관리자가 고칠 칸을 안다. 두 필드를 각각 본다.
  for (const field of ['minBet', 'maxBet'] as const) {
    if (values[field] > MAX_BIGINT) {
      details.push({
        field,
        reasons: [`${field} must not exceed ${MAX_BIGINT.toString()}`],
      });
    }
  }

  if (details.length > 0) {
    throw new AppException(
      ERROR_CODES.VALIDATION_FAILED,
      HttpStatus.BAD_REQUEST,
      '입력값이 올바르지 않습니다.',
      details,
    );
  }
}

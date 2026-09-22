import { ApiError, apiRequest } from '@/app/api/client'
import {
  BETTING_EVENT_STATUSES,
  KBO_GAME_STATUSES,
  type BettingEvent,
  type BettingEventDetail,
  type BettingEventDetailOption,
  type BettingEventGame,
  type BettingEventListQuery,
  type BettingEventOption,
  type BettingEventPage,
  type BettingEventStatus,
  type KboGameStatus,
} from '@/features/betting-events/model/types'

const PUBLIC_BETTING_EVENTS = '/api/v1/betting-events'

/**
 * 공개 목록의 한 쪽 건수. 화면(`PublicEventList`)이 같은 값으로 요청해야 쪽 번호가 맞으므로
 * 여기서 내보낸다 — 양쪽에 같은 수를 따로 적으면 한쪽만 고쳤을 때 조용히 어긋난다.
 *
 * 관리자 목록·내 참가 내역은 20 인데 여기만 8 이다. 카드 한 장이 세로로 길어(선택지 두 칸 ·
 * 경기장 · 마감) 20장이면 한 쪽을 다 보는 데 스크롤이 한참 걸린다. 쪽 이동이 생긴 이상
 * 한 쪽은 훑을 수 있는 길이여야 한다.
 */
export const PUBLIC_PAGE_SIZE = 8

export function validateBettingEventId(id: string): void {
  if (!/^[1-9]\d*$/.test(id)) {
    throw new ApiError('VALIDATION_FAILED', 400, '이벤트 주소가 올바르지 않습니다.')
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function isStatus(value: unknown): value is BettingEventStatus {
  return typeof value === 'string' && BETTING_EVENT_STATUSES.some((status) => status === value)
}

function isKboGameStatus(value: unknown): value is KboGameStatus {
  return typeof value === 'string' && KBO_GAME_STATUSES.some((status) => status === value)
}

/**
 * 연결된 KBO 경기 (S15P21A503-580). **관리자 파서도 이것을 쓴다** — 갈라지면 한쪽만 필드
 * 검증이 빠진다.
 *
 * 🔴 **필수 칸이 하나라도 어긋나면 통째로 `null`** 이다. 반쯤 채워진 객체를 내려보내면
 * 화면이 `undefined` 를 그린다 — 객체가 있다는 것 자체가 "AI 영역을 그려도 된다" 는
 * 신호라, 그 신호가 켜진 채로 속이 비면 안 된다.
 *
 * 그렇다고 `TypeError` 를 던지지도 않는다. 이 칸은 **정상적으로 `null` 이 오는 칸**이라
 * (수동 생성 이벤트) 화면이 이미 없는 경우를 그릴 줄 알고, 경기 정보 하나 때문에 목록
 * 전체가 안 뜨는 쪽이 더 나쁘다. `null` 로 떨어지면 AI 영역이 안 그려질 뿐이다.
 *
 * `stadium` 만 `null` 을 허용한다 — BE DTO 에서 나머지는 필수다.
 */
export function parseBettingEventGame(value: unknown): BettingEventGame | null {
  if (
    !isRecord(value) ||
    typeof value.id !== 'string' ||
    typeof value.gameDate !== 'string' ||
    typeof value.startsAt !== 'string' ||
    typeof value.awayTeam !== 'string' ||
    typeof value.homeTeam !== 'string' ||
    !isKboGameStatus(value.status) ||
    !(typeof value.stadium === 'string' || value.stadium === null)
  ) {
    return null
  }

  return {
    id: value.id,
    gameDate: value.gameDate,
    startsAt: value.startsAt,
    awayTeam: value.awayTeam,
    homeTeam: value.homeTeam,
    status: value.status,
    stadium: value.stadium,
  }
}

function parseOption(value: unknown): BettingEventOption {
  if (
    !isRecord(value) ||
    typeof value.optionIndex !== 'number' ||
    typeof value.label !== 'string' ||
    // 목록 응답에도 온다(`betting-events-page.response.dto.ts`). 전에는 버리고 있었다.
    typeof value.oddsBp !== 'string'
  ) {
    throw new TypeError('이벤트 선택지 응답 형식이 올바르지 않습니다.')
  }

  const option: BettingEventOption = {
    optionIndex: value.optionIndex,
    label: value.label,
    oddsBp: value.oddsBp,
  }

  /*
    `poolShareBp` 는 목록·상세 양쪽에 온다 — BE DTO(`BettingEventOptionDto`)에 필수다.
    그래도 **있으면 받는다** 로 두는 이유는, 형식이 어긋났을 때 던지면 비율 한 칸 때문에
    목록 전체가 안 뜨기 때문이다. 없으면 카드가 비율 바를 안 그릴 뿐이다.

    🔴 **홈 구분(`isHome`)은 받지 않는다. 서버에 그런 칸이 없다** (S15P21A503-590).
    홈은 `game.homeTeam` 이다. 선택지 쪽으로 알고 싶다면 생성 워커가
    `labels = [game.awayTeam, game.homeTeam]` 로 만드는 규칙상 **`optionIndex 1` 이 홈**
    이지만, 그 규칙은 `game !== null` 인 자동 생성분에만 성립한다.
  */
  if (typeof value.poolShareBp === 'number') option.poolShareBp = value.poolShareBp

  return option
}

/**
 * 이벤트 한 건. **목록과 상세가 이 파서를 공유한다** — 갈라지면 한쪽만 필드 검증이 빠진다.
 * 상세에만 있는 풀 관련 필드는 {@link parseBettingEventDetail} 이 덧붙인다.
 */
function parseBettingEvent(value: unknown): BettingEvent {
  if (!isRecord(value) || !Array.isArray(value.options) || value.options.length !== 2) {
    throw new TypeError('이벤트 응답 형식이 올바르지 않습니다.')
  }

  const options = value.options.map(parseOption)

  if (
    typeof value.id !== 'string' ||
    typeof value.title !== 'string' ||
    !(typeof value.description === 'string' || value.description === null) ||
    typeof value.category !== 'string' ||
    !isStatus(value.status) ||
    typeof value.startsAt !== 'string' ||
    typeof value.closesAt !== 'string' ||
    typeof value.displayClosesAt !== 'string' ||
    typeof value.minBet !== 'string' ||
    typeof value.maxBet !== 'string' ||
    typeof value.createdAt !== 'string'
  ) {
    throw new TypeError('이벤트 응답 형식이 올바르지 않습니다.')
  }

  const event: BettingEvent = {
    id: value.id,
    title: value.title,
    description: value.description,
    game: parseBettingEventGame(value.game),
    category: value.category,
    options,
    status: value.status,
    startsAt: value.startsAt,
    closesAt: value.closesAt,
    displayClosesAt: value.displayClosesAt,
    minBet: value.minBet,
    maxBet: value.maxBet,
    createdAt: value.createdAt,
  }

  /*
    🔴 **경기장(`venue`)은 받지 않는다. 최상위에 그런 칸이 없다** (S15P21A503-590).
    경기장은 `game.stadium` 이고 {@link parseBettingEventGame} 이 이미 검증했다.

    참여 인원은 BE 가 필수로 보내지만 `poolShareBp` 와 같은 이유로 **있으면 받는다** —
    이 칸 하나가 어긋나게 왔다고 목록 전체를 죽이지 않는다.
  */
  if (typeof value.participantCount === 'number') event.participantCount = value.participantCount

  /*
    댓글 수 (S15P21A503-809). **참여 인원과 같은 이유로 있으면 받는다.**

    관리자 목록 응답에는 이 칸이 없고, 이 칸 하나가 어긋나게 왔다고 목록 전체를 죽이지
    않는다. 없으면 카드가 그 조각만 안 그린다.
  */
  if (typeof value.commentCount === 'number') event.commentCount = value.commentCount

  /*
    내 참여 여부 (S15P21A503-579). **`null` 도 받는다** — 비로그인이라는 뜻이고 `false`
    와 다르다.

    필수로 검증하지 않는 이유: 이 칸 하나가 어긋나게 왔다고 목록 전체를 `TypeError` 로
    죽이는 것은 과하다. 취소 상태값 철자 하나 때문에 목록이 통째로 안 뜨던 일이 이미 있었다.
    형식이 아니면 조용히 버리고, 카드는 `=== true` 만 보므로 스티커가 안 붙을 뿐이다.
  */
  if (typeof value.myBetPlaced === 'boolean' || value.myBetPlaced === null) {
    event.myBetPlaced = value.myBetPlaced
  }

  /*
    승리 선택지 (S15P21A503-823). **`null` 도 받는다** — 정산 전·취소라는 뜻이고, 칸이
    아예 없는 것(관리자 목록 응답)과 구분되지는 않지만 화면 판정이 둘을 같게 다룬다.

    🔴 **`options` 안의 번호인지 여기서 보지 않는다.** 무승부는 어떤 선택지도 아닌 예약
    번호(`NO_WINNER_OPTION_INDEX`)로 오는 정상값이라, 여기서 걸러 내면 목록이 통째로
    죽거나 무승부만 조용히 사라진다. 번호의 뜻을 가르는 일은
    `lib/settlementResult.ts` 가 한다 — 파서는 **형식만** 본다.

    형식이 아니면 조용히 버린다. 다른 선택 필드와 같은 이유다 (바로 위 주석).
  */
  if (typeof value.winningOptionIndex === 'number' || value.winningOptionIndex === null) {
    event.winningOptionIndex = value.winningOptionIndex
  }

  return event
}

/**
 * 목록 한 쪽. **목업 어댑터도 이 파서를 거친다** (S15P21A503-590).
 *
 * 전에는 목업이 `BettingEventPage` 를 직접 조립해 돌려줬다. 파서를 안 거치니 **FE 타입에만
 * 있고 서버에는 없는 칸**(`venue`·`isHome`)을 채울 수 있었고, 그래서 화면은 멀쩡해 보이는데
 * `http` 로 바꾸면 조용히 사라지는 상태가 한동안 남아 있었다.
 */
export function parseBettingEventPage(value: unknown): BettingEventPage {
  if (!isRecord(value) || !Array.isArray(value.items)) {
    throw new TypeError('이벤트 목록 응답 형식이 올바르지 않습니다.')
  }

  const items = value.items.map(parseBettingEvent)

  if (
    typeof value.page !== 'number' ||
    typeof value.size !== 'number' ||
    typeof value.totalElements !== 'number' ||
    typeof value.totalPages !== 'number'
  ) {
    throw new TypeError('이벤트 목록 응답 형식이 올바르지 않습니다.')
  }

  return {
    items,
    page: value.page,
    size: value.size,
    totalElements: value.totalElements,
    totalPages: value.totalPages,
  }
}

/**
 * 상세에만 있는 칸을 덧붙인다.
 *
 * `oddsBp` 는 이미 {@link parseOption} 이 검증했다 — 목록·상세가 같은 필드를 준다.
 * 여기서는 상세에만 있는 `pool` 과, 상세에서는 **필수인** `poolShareBp` 만 본다.
 */
function parseDetailOption(base: BettingEventOption, raw: unknown): BettingEventDetailOption {
  if (!isRecord(raw) || typeof raw.pool !== 'string' || typeof raw.poolShareBp !== 'number') {
    throw new TypeError('이벤트 선택지 응답 형식이 올바르지 않습니다.')
  }

  return { ...base, pool: raw.pool, poolShareBp: raw.poolShareBp }
}

/**
 * 상세 응답. 목록 항목의 검증을 그대로 거친 뒤 풀 관련 필드를 덧붙인다.
 *
 * 목업 어댑터도 이 파서를 거친다. 우회하면 연동 시점에 검증 안 된 채로 붙는다.
 */
export function parseBettingEventDetail(value: unknown): BettingEventDetail {
  const base = parseBettingEvent(value)

  if (!isRecord(value) || !Array.isArray(value.options) || typeof value.totalPool !== 'string') {
    throw new TypeError('이벤트 상세 응답 형식이 올바르지 않습니다.')
  }

  const rawOptions = value.options
  const options = base.options.map((option, index) => parseDetailOption(option, rawOptions[index]))

  return { ...base, options, totalPool: value.totalPool }
}

/**
 * 이벤트 목록 한 쪽.
 *
 * `page` 는 **1부터**다. BE 가 0 이나 음수를 400 으로 막는다.
 *
 * 조건들은 **값이 있을 때만 싣는다.** BE 의 `ValidationPipe` 는 `forbidNonWhitelisted` 라
 * 빈 문자열도 검증을 타는데, `status=`·`from=` 은 400 이고 `q=` 는 통과해서 빈 문자열로
 * 검색한 셈이 된다. 사용자가 조건을 "전체" 로 되돌린 것뿐이라 오류가 날 일이 아니다.
 *
 * `sort` 도 마찬가지다. **기본 진입에서는 보내지 않는다** — 안 보내면 BE 가 공개 목록의
 * 기본값(`closesAt`, 마감 임박순)을 쓴다(S15P21A503-584). 여기서 `createdAt` 을 굳이
 * 실으면 그 정렬을 화면에서 되돌리는 것이 된다.
 *
 * 조회라서 `AbortSignal` 을 받는다. 로그인 없이도 200 이다.
 */
export async function getPublicBettingEvents(
  query: BettingEventListQuery,
  signal?: AbortSignal,
): Promise<BettingEventPage> {
  const search = new URLSearchParams({ page: String(query.page), size: String(query.size) })
  if (query.status !== undefined) search.set('status', query.status)
  if (query.q !== undefined) search.set('q', query.q)
  if (query.from !== undefined) search.set('from', query.from)
  if (query.to !== undefined) search.set('to', query.to)
  if (query.sort !== undefined) search.set('sort', query.sort)
  // 비로그인에 실으면 400 이다(S15P21A503-638). 실을지 말지는 화면이 세션을 보고 정한다 —
  // 여기는 도메인 계층이라 세션을 모른다.
  if (query.mine !== undefined) search.set('mine', query.mine)
  if (query.stadium !== undefined) search.set('stadium', query.stadium)

  const response = await apiRequest<unknown>(`${PUBLIC_BETTING_EVENTS}?${search}`, { signal })
  return parseBettingEventPage(response)
}

/**
 * 이벤트 한 건의 상세.
 *
 * `id` 는 **DB 기본키**다. 베팅 API 도 이 값을 받는다 — 서명 안의 온체인 번호와 다른 값이며,
 * 프론트는 온체인 번호를 알 필요가 없다.
 *
 * 조회라서 `AbortSignal` 을 받는다. 로그인 없이도 200 이다.
 */
export async function getPublicBettingEvent(
  id: string,
  signal?: AbortSignal,
): Promise<BettingEventDetail> {
  // 주소창에서 바로 들어오는 값이라 형식부터 본다. `/events/abc` 로 서버를 부르면
  // 어차피 404 인데, 왕복 한 번을 버리고 화면이 같은 오류 화면을 그린다.
  validateBettingEventId(id)

  const response = await apiRequest<unknown>(`${PUBLIC_BETTING_EVENTS}/${encodeURIComponent(id)}`, {
    signal,
  })
  return parseBettingEventDetail(response)
}

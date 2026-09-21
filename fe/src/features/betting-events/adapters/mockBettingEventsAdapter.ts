import { NO_WINNER_OPTION_INDEX } from '@app/shared'

import { ApiError } from '@/app/api/client'
import {
  parseCancelResult,
  parseCreateResult,
  parseStalePendingEvents,
} from '@/features/betting-events/api/adminBettingEventsApi'
import { parseBettingEventPage } from '@/features/betting-events/api/publicBettingEventsApi'
import type { BettingEventsAdapter } from '@/features/betting-events/adapters/bettingEventsAdapter'
import {
  MOCK_CANCELLED_EVENT_ID,
  MOCK_PAST_EVENTS,
  buildMockEventTitle,
  mockBetPlaced,
  mockOptionOdds,
  mockCommentCount,
  mockParticipantCount,
  mockPastGameDate,
  mockVenue,
  mockWinningOptionIndex,
} from '@/features/betting-events/adapters/mockEventSeeds'
import { teamNameOf } from '@/features/betting-events/lib/optionLabel'
import type {
  CreateBettingEventRequest,
  CreateBettingEventResponse,
  BettingEvent,
  BettingEventGame,
  BettingEventListQuery,
  BettingEventPage,
  EventSort,
  StalePendingEvent,
  SettleBettingEventRequest,
  SettleBettingEventResponse,
  CancelBettingEventRequest,
  CancelBettingEventResponse,
} from '@/features/betting-events/model/types'
import {
  canCancelBettingEvent,
  canSettleBettingEvent,
  CANCELLATION_BLOCKED_MESSAGE,
  SETTLEMENT_BLOCKED_MESSAGE,
} from '@/features/betting-events/model/types'

// 실제 응답 모양을 그대로 흉내 낸다.
//
//   · id 와 금액은 문자열 (체인 값이 number 범위를 넘는다)
//   · 선택지 식별자는 optionIndex 이고 0부터. **0 이 원정, 1 이 홈** (S15P21A503-590)
//   · 선택지 라벨은 팀 축약명 한 마디(`두산`). BE 워커가 `labels = [awayTeam, homeTeam]` 로
//     만드는 값 그대로다 — `승` 을 붙이지 않는다 (S15P21A503-684)
//   · 제목은 `M/D {원정} vs {홈}` — BE 생성 워커가 만드는 형식 그대로다. 팀 이름은
//     **축약명**이고, 목록의 팀 필터가 `q` 로 `SSG vs` 조각을 보내므로 이 형식에 달려 있다
//   · 단 `game` 이 없는 이벤트(59)는 관리자가 손으로 쓴 제목이라 이 형식이 아니다
//   · 상태는 @app/shared 의 4종. SCHEDULED 는 백엔드에 없다
//   · displayClosesAt < closesAt < startsAt
//
// 취소된 이벤트를 반드시 하나 둔다 — 그 한 건이 목록 전체를 무너뜨리던 버그를
// 목업으로 재현할 수 있어야 한다.
/**
 * 마감이 임박한 이벤트의 시각 (S15P21A503-528).
 *
 * **고정 문자열로 둘 수 없다.** 남은 시간 뱃지는 12시간 미만에서 붉어지는데, 날짜를 박아
 * 두면 하루만 지나도 그 경계가 지나가 버려 붉은 상태를 다시 볼 수 없다. 호출 시점 기준
 * 상대값으로 만든다.
 */
const CLOSING_SOON_MS = Date.now() + 5 * 60 * 60 * 1000
const closingSoon = (offsetMinutes: number) =>
  new Date(CLOSING_SOON_MS + offsetMinutes * 60_000).toISOString()

/**
 * 씨앗은 배당·지분을 적어 두지 않는다 (S15P21A503-528).
 *
 * 그 값은 **풀에서 파생**되므로(`mockOptionOdds`) 여기에 또 적으면 두 숫자가 갈라진다.
 * 읽을 때 얹는다.
 */
type MockEventSeed = Omit<BettingEvent, 'options' | 'game'> & {
  options: { optionIndex: number; label: string }[]
  /**
   * 연결된 KBO 경기의 상태. `null` 이면 **관리자가 손으로 만든 이벤트**라 `game` 이 안 붙는다
   * (S15P21A503-580).
   *
   * 경기 자체(번호·날짜·팀·구장)는 씨앗의 다른 칸에서 파생시키므로 여기 적지 않는다. 상태만
   * 적는 이유는 **이벤트의 `status` 로 추측할 수 없어서**다 — 두 값은 다른 축이고, *취소된
   * 경기에 아직 `OPEN` 인 이벤트* 조합이 실서버에서 실제로 성립한다.
   */
  gameStatus: BettingEventGame['status'] | null
}

/**
 * 씨앗의 KBO 경기 (S15P21A503-580).
 *
 * 팀·구장·날짜를 씨앗에 또 적지 않고 파생시킨다. 따로 적으면 같은 경기가 제목과 경기 정보에서
 * 다른 대진으로 보인다 — 배당을 풀에서 파생시키는 것과 같은 이유다.
 *
 * 🔴 **`id` 를 이벤트 번호와 같게 둔다.** 실서버에서는 다른 축의 번호지만, 목업 사전 정보
 * (`mockGameInfoAdapter`)가 `gameId` 를 이벤트 번호로 적어 두었다. 여기서 다른 번호를 만들면
 * 두 목업이 서로 다른 경기를 가리킨다.
 */
function mockGame(
  seed: Pick<MockEventSeed, 'id' | 'startsAt'>,
  homeTeam: string,
  awayTeam: string,
  status: BettingEventGame['status'],
): BettingEventGame {
  return {
    id: seed.id,
    gameDate: kstDate(seed.startsAt),
    // 실서버에서는 순연되면 이벤트의 startsAt 과 갈라진다. 목업은 그 경우를 만들지 않는다.
    startsAt: new Date(seed.startsAt).toISOString(),
    // 라벨이 이미 축약명이다 (S15P21A503-684). BE 도 `game.awayTeam` 을 그대로 라벨에 쓴다.
    awayTeam,
    homeTeam,
    status,
    stadium: mockVenue(homeTeam) ?? null,
  }
}

/**
 * KST 달력 날짜(`YYYY-MM-DD`).
 *
 * 문자열을 자르지 않는다 — 씨앗의 `startsAt` 은 `+09:00` 과 UTC(`closingSoon`)가 섞여 있어서
 * 자르면 UTC 로 적힌 쪽만 하루 어긋난다.
 */
function kstDate(iso: string): string {
  return new Date(new Date(iso).getTime() + 9 * 3_600_000).toISOString().slice(0, 10)
}

/**
 * 씨앗에 파생값을 얹어 **BE 목록 응답 모양**으로 만든다 (S15P21A503-590).
 *
 * 🔴 **반환 타입이 `unknown` 인 것이 핵심이다.** `BettingEvent` 로 두면 FE 타입에만 있고
 * 서버에는 없는 칸을 채울 수 있게 되고, 실제로 그렇게 해서 `venue`·`isHome` 두 칸이
 * 목업에서만 살아 있었다. 여기서 만든 값은 `getAll` 이 실서버와 **같은 파서**에 통과시킨다.
 *
 * 🔴 **`options[0]` 이 원정, `[1]` 이 홈이다.** BE 생성 워커가
 * `labels = [game.awayTeam, game.homeTeam]` 로 만들기 때문이다
 * (`kbo-games/event-creation.worker.ts`). 씨앗 제목도 그래서 `원정 vs 홈` 으로 읽는다 —
 * 전에는 목업만 반대로(`0` 이 홈) 적혀 있어서, 목업 화면의 홈 배지가 원정 팀에 붙어 있었다.
 *
 * 배당·지분은 풀에서 나오고, 경기장은 `game.stadium` 이다.
 */
function withDerived({ gameStatus, ...event }: MockEventSeed): unknown {
  const awayTeam = teamNameOf(event.options[0]?.label ?? '')
  const homeTeam = teamNameOf(event.options[1]?.label ?? '')

  return {
    ...event,
    /*
      승리 선택지 (S15P21A503-824). **정산된 경기에만 값이 있고 나머지는 `null`** 이다 —
      서버가 그렇게 준다(정산 전·취소는 `null`). 무승부 씨앗은 여기서 예약 번호를 그대로
      내보낸다: 번역하면 목업이 서버보다 관대해져 `255` 를 만나는 경로가 로컬에서 안 돈다.
    */
    winningOptionIndex: event.status === 'SETTLED' ? mockWinningOptionIndex(event.id) : null,
    participantCount: mockParticipantCount(event.id),
    // 댓글 수 (S15P21A503-810). 번호에서 만든다 — 근거는 `mockCommentCount` 주석에 있다.
    commentCount: mockCommentCount(event.id),
    // 내 참여 여부 (S15P21A503-579). 씨앗 파일이 bets 목업과 같은 범위를 들고 있다.
    myBetPlaced: mockBetPlaced(event.id),
    game: gameStatus === null ? null : mockGame(event, homeTeam, awayTeam, gameStatus),
    options: event.options.map((option) => ({
      ...option,
      ...mockOptionOdds(event.id, option.optionIndex),
    })),
  }
}

const MOCK_EVENTS: MockEventSeed[] = [
  {
    /*
      마감이 5시간 뒤인 경기. **남은 시간 뱃지가 붉어지는 경우를 재현한다**
      (S15P21A503-528). 나머지 진행 중 이벤트는 마감이 2주 이상 남아 회색으로만 보인다.

      🔴 **이 목록에서 유일하게 `game` 이 없는 이벤트다** (S15P21A503-580). 관리자가 손으로
      만든 이벤트를 재현하며, 상세에서 사전 정보 영역이 **아예 안 그려지는** 것을 확인하는
      자리다. 다른 이벤트들은 씨앗이 없어 "준비 중" 으로 접히는데, 그것과 눈으로 구분된다.

      🔴 **제목과 라벨이 혼자 정식명인 것도 의도다** (S15P21A503-590). 자동 생성분은 워커가
      `M/D {원정} vs {홈}` 을 축약명으로 만들지만, 이것은 관리자가 폼에 직접 친 값이라
      규칙이 없다. 팀 필터가 정식명 제목에도 걸리는지를 확인하는 자리다.

      🔴 **그래서 이 카드만 구단색이 없다** (S15P21A503-684). 색표 열쇠가 축약명이라
      `한화 이글스` 로는 안 걸린다. 버그가 아니라 ADR-0013 이 감수한 한계이고 — 제목이
      온체인 메타데이터 해시의 입력이라 만들어진 이벤트의 표기를 못 고친다 — 목업에서
      **중립색 폴백을 눈으로 확인할 수 있는 유일한 카드**다.
    */
    id: '59',
    title: '한화 이글스 vs 롯데 자이언츠',
    description: null,
    gameStatus: null,
    category: 'KBO',
    options: [
      { optionIndex: 0, label: '한화 이글스 승' },
      { optionIndex: 1, label: '롯데 자이언츠 승' },
    ],
    status: 'OPEN',
    displayClosesAt: closingSoon(0),
    closesAt: closingSoon(1),
    startsAt: closingSoon(31),
    minBet: '100',
    maxBet: '10000',
    createdAt: '2026-08-26T09:00:00+09:00',
  },
  {
    // 온체인 경기가 아니다. 예상 수령액이 `available: false` 로 오는 경우를 재현한다
    // (`MOCK_OFFCHAIN_EVENT_ID`, S15P21A503-419). 배당률은 정상으로 보인다 — 상세 조회는
    // DB 집계라 체인을 묻지 않기 때문이고, 실서버에서도 그 둘은 출처가 다르다.
    id: '58',
    title: '10/2 SSG vs 키움',
    description: null,
    gameStatus: 'SCHEDULED',
    category: 'KBO',
    options: [
      { optionIndex: 0, label: 'SSG' },
      { optionIndex: 1, label: '키움' },
    ],
    status: 'OPEN',
    displayClosesAt: '2026-10-02T17:59:00+09:00',
    closesAt: '2026-10-02T18:00:00+09:00',
    startsAt: '2026-10-02T18:30:00+09:00',
    minBet: '100',
    maxBet: '10000',
    createdAt: '2026-08-26T09:00:00+09:00',
  },
  {
    id: '57',
    title: '9/30 두산 vs LG',
    description: null,
    gameStatus: 'SCHEDULED',
    category: 'KBO',
    options: [
      { optionIndex: 0, label: '두산' },
      { optionIndex: 1, label: 'LG' },
    ],
    status: 'OPEN',
    displayClosesAt: '2026-09-30T17:59:00+09:00',
    closesAt: '2026-09-30T18:00:00+09:00',
    startsAt: '2026-09-30T18:30:00+09:00',
    minBet: '100',
    maxBet: '10000',
    createdAt: '2026-08-25T08:30:00+09:00',
  },
  {
    id: '56',
    title: '9/28 삼성 vs KIA',
    description: '우천 시 순연되며 순연되면 이벤트가 취소됩니다.',
    gameStatus: 'SCHEDULED',
    category: 'KBO',
    options: [
      { optionIndex: 0, label: '삼성' },
      { optionIndex: 1, label: 'KIA' },
    ],
    status: 'OPEN',
    displayClosesAt: '2026-09-28T18:29:00+09:00',
    closesAt: '2026-09-28T18:30:00+09:00',
    startsAt: '2026-09-28T19:00:00+09:00',
    minBet: '500',
    maxBet: '50000',
    createdAt: '2026-08-24T14:00:00+09:00',
  },
  {
    id: '55',
    title: '8/20 롯데 vs 한화',
    description: null,
    // 이벤트는 CLOSED(마감)지만 경기는 아직 SCHEDULED 다. 두 상태는 다른 축이다.
    gameStatus: 'SCHEDULED',
    category: 'KBO',
    options: [
      { optionIndex: 0, label: '롯데' },
      { optionIndex: 1, label: '한화' },
    ],
    status: 'CLOSED',
    displayClosesAt: '2026-08-20T17:59:00+09:00',
    closesAt: '2026-08-20T18:00:00+09:00',
    startsAt: '2026-08-20T18:30:00+09:00',
    minBet: '100',
    maxBet: '10000',
    createdAt: '2026-07-30T10:00:00+09:00',
  },
  {
    /*
      🔴 **무승부로 끝난 경기다** (S15P21A503-824, `MOCK_NO_WINNER_EVENT_ID`). 승리 선택지
      자리에 예약 번호(`NO_WINNER_OPTION_INDEX`)가 실린다 — 서버가 번역 없이 그 값을 싣기
      때문이다. 이 씨앗이 없으면 **화면의 `255` 경로를 로컬에서 한 번도 볼 수 없다.**

      번호를 고른 이유와 `53` 을 쓰지 않는 이유는 `mockEventSeeds` 의 상수 주석에 있다.
    */
    id: '54',
    title: '8/14 NC vs KT',
    description: null,
    gameStatus: 'FINISHED',
    category: 'KBO',
    options: [
      { optionIndex: 0, label: 'NC' },
      { optionIndex: 1, label: 'KT' },
    ],
    status: 'SETTLED',
    displayClosesAt: '2026-08-14T17:59:00+09:00',
    closesAt: '2026-08-14T18:00:00+09:00',
    startsAt: '2026-08-14T18:30:00+09:00',
    minBet: '100',
    maxBet: '10000',
    createdAt: '2026-08-09T11:00:00+09:00',
  },
  {
    // ⚠️ 이 한 건이 목록 전체를 무너뜨리던 것이다 (CANCELED vs CANCELLED).
    id: '53',
    title: '8/31 키움 vs SSG',
    description: '우천으로 순연되어 취소되었습니다.',
    gameStatus: 'CANCELLED',
    category: 'KBO',
    options: [
      { optionIndex: 0, label: '키움' },
      { optionIndex: 1, label: 'SSG' },
    ],
    status: 'CANCELLED',
    displayClosesAt: '2026-08-31T17:59:00+09:00',
    closesAt: '2026-08-31T18:00:00+09:00',
    startsAt: '2026-08-31T18:30:00+09:00',
    minBet: '100',
    maxBet: '10000',
    createdAt: '2026-08-08T13:00:00+09:00',
  },
  ...pastEvents(),
]

/**
 * 지난 경기 (S15P21A503-384).
 *
 * **내 참가 내역 목업이 참조하는 경기를 여기서 실재하게 만든다.** 전에는 참가 내역이 목록에
 * 없는 번호를 쓰고 있어서, 그 행의 제목을 누르면 `이벤트를 찾을 수 없습니다` 가 떴다
 * (21행 중 16행). 목업 두 개가 서로 다른 세계를 들고 있었던 것이다.
 *
 * **경기 하나가 확인할 경우 하나**다. 같은 것을 두 번 보여주는 줄은 두지 않는다 —
 * 어느 번호가 무엇을 재현하는지는 `mockBetsAdapter`·`mockClaimsAdapter` 의 표에 있다.
 * 여기서는 전부 종료된 경기라 참가 버튼이 없고, 목록 아래쪽에 쌓인다.
 */
function pastEvents(): MockEventSeed[] {
  // 씨앗은 mockEventSeeds 하나뿐이다 — 참가 내역·수령 목업이 같은 표를 본다.
  // 날짜와 제목도 거기 함수를 쓴다. 여기서 따로 만들면 `mockEventTitle` 과 갈라져
  // 같은 경기가 목록과 참가 내역에서 다른 이름으로 나온다.
  const dayOf = mockPastGameDate

  return MOCK_PAST_EVENTS.map(({ id, home, away }, index) => {
    return {
      id,
      // BE 제목 형식 `M/D {원정} vs {홈}` (S15P21A503-590).
      title: buildMockEventTitle(dayOf(index), away, home),
      description: null,
      // 전부 끝난 경기다. 취소분만 경기도 취소로 남는다 — 재편성분은 다른 날짜의 새 줄이다.
      gameStatus: id === MOCK_CANCELLED_EVENT_ID ? 'CANCELLED' : 'FINISHED',
      category: 'KBO',
      // `0` 이 원정, `1` 이 홈이다 — `mockOptionLabel` 과 같은 규칙이어야 한다.
      options: [
        { optionIndex: 0, label: away },
        { optionIndex: 1, label: home },
      ],
      status: id === MOCK_CANCELLED_EVENT_ID ? 'CANCELLED' : 'SETTLED',
      displayClosesAt: `${dayOf(index)}T17:59:00+09:00`,
      closesAt: `${dayOf(index)}T18:00:00+09:00`,
      startsAt: `${dayOf(index)}T18:30:00+09:00`,
      minBet: '100',
      maxBet: '10000',
      createdAt: `${dayOf(index + 5)}T10:00:00+09:00`,
    }
  })
}

/**
 * 짝 없이 남은 대기 줄 목업.
 *
 * createdAt 을 고정 문자열로 두지 않는다 — 며칠 뒤에는 전부 "실패 가능" 으로 굳어서
 * "반영 대기" 등급을 눈으로 확인할 수 없다. 호출 시점 기준 상대값으로 만든다.
 *
 * 네 경우를 다 둔다. 화면 분기가 이만큼이다.
 *
 *   경과 10분 미만                → 반영 대기
 *   경과 10분 이상 + txHash 있음  → 실패 가능 + 익스플로러 링크
 *   chainId · txHash 가 null      → 실패 가능 + 사유 문장 (물어볼 대상이 없다)
 *   chainId 31337 (로컬)          → 실패 가능 + 링크 없이 텍스트
 */
function mockStalePendingItems(): unknown {
  const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString()

  // 서버는 오래된 순으로 준다.
  return {
    items: [
      {
        metadataHash: `0x${'9f3c'.repeat(16)}`,
        title: '두산 베어스 vs LG 트윈스',
        category: 'KBO',
        startsAt: '2026-09-05T18:30:00+09:00',
        createdAt: minutesAgo(3_060),
        chainId: 11155111,
        txHash: `0x${'a12b'.repeat(16)}`,
      },
      {
        metadataHash: `0x${'4d81'.repeat(16)}`,
        title: '롯데 자이언츠 vs 한화 이글스',
        category: 'KBO',
        startsAt: '2026-09-07T18:30:00+09:00',
        createdAt: minutesAgo(72),
        chainId: null,
        txHash: null,
      },
      {
        metadataHash: `0x${'7a1b'.repeat(16)}`,
        title: 'NC 다이노스 vs KT 위즈',
        category: 'KBO',
        startsAt: '2026-09-08T18:30:00+09:00',
        createdAt: minutesAgo(25),
        chainId: 31337,
        txHash: `0x${'04ce'.repeat(16)}`,
      },
      {
        metadataHash: `0x${'c50e'.repeat(16)}`,
        title: '삼성 라이온즈 vs KIA 타이거즈',
        category: 'KBO',
        startsAt: '2026-09-06T18:30:00+09:00',
        createdAt: minutesAgo(4),
        chainId: 11155111,
        txHash: `0x${'6f27'.repeat(16)}`,
      },
    ],
  }
}

/**
 * 목록 조건 (S15P21A503-574). **BE 규칙을 그대로 흉내 낸다** — 목업이 조건을 무시하면
 * 연동 전까지 조건 바를 눈으로 검증할 수단이 없다.
 *
 * 날짜는 `closesAt` 이 아니라 **`startsAt` 기준**이다. 카드에 날짜로 찍히는 값이 그것이라,
 * `closesAt` 으로 거르면 마감과 경기가 날짜 경계를 넘는 이벤트에서 "9월 14일로 검색했는데
 * 09.15 카드가 나온다" 가 된다.
 *
 * `startsAt` 을 문자열로 자르지 않는다 — 씨앗은 `+09:00` 과 UTC(`closingSoon`)가 섞여 있어
 * 자르면 UTC 로 적힌 쪽만 하루 어긋난다. `kstDate` 가 환산한다.
 */
/**
 * 구장 별칭 (S15P21A503-645). **BE 의 `STADIUM_SEARCH_ALIASES` 와 같은 표**다.
 *
 * 축약명이 정식명에서 사라진 두 구장만 되살린다. 나머지 일곱은 축약명이 정식명 안에 그대로
 * 있어 부분 일치로 걸린다. ⚠️ **`부산` 은 여기 없다** — 저장값이 `사직야구장` 이라 `사직` 으로
 * 쳐야 한다. BE 에 한 줄 추가를 물어봐야 할 자리다.
 */
const MOCK_STADIUM_ALIASES: Record<string, string | undefined> = {
  대전: '한화생명 볼파크',
  문학: '인천SSG랜더스필드',
}

/**
 * 구장이 검색어에 걸리는가. **BE 의 `buildStadiumFilter` 를 그대로 흉내 낸다.**
 *
 * 입력을 공백으로 쪼개 **조각을 전부 포함**하는 구장만 남긴다(토큰 AND). 그래서 `잠실 야구장` 이
 * `잠실야구장` 에 걸리고 순서도 안 가린다. 대소문자를 가리지 않는 것은 정식명에 영문이 섞여
 * 있어서다(`수원KT위즈파크`).
 *
 * 별칭은 **치환이 아니라 OR 로 더한다** — BE 와 같다. 바꿔치기하면 원래 의미의 `대전` 이 사라진다.
 * 별칭 열쇠는 **입력 전체 정확 일치**로 본다: `대전` 은 별칭이고 `대전 한화생명 볼파크` 는 아니다.
 */
function matchesStadium(venue: string, keyword: string): boolean {
  const tokens = keyword
    .trim()
    .split(/\s+/)
    .filter((token) => token !== '')
  if (tokens.length === 0) return true

  const haystack = venue.toLowerCase()
  const allTokens = tokens.every((token) => haystack.includes(token.toLowerCase()))

  const alias = MOCK_STADIUM_ALIASES[keyword.trim()]
  if (alias === undefined) return allTokens
  return allTokens || haystack.includes(alias.toLowerCase())
}

function matchesConditions(event: MockEventSeed, query: BettingEventListQuery): boolean {
  if (query.status !== undefined && event.status !== query.status) return false
  // BE 도 대소문자를 가리지 않는다(`mode: 'insensitive'`).
  if (query.q !== undefined && !event.title.toLowerCase().includes(query.q.toLowerCase())) {
    return false
  }

  // `YYYY-MM-DD` 는 사전순 비교가 곧 날짜 비교다. 양끝을 포함한다.
  const gameDate = kstDate(event.startsAt)
  if (query.from !== undefined && gameDate < query.from) return false
  if (query.to !== undefined && gameDate > query.to) return false

  /*
    참여 여부 (S15P21A503-638). **카드의 `myBetPlaced` 를 만드는 것과 같은 함수**를 쓴다 —
    다른 근거로 거르면 목업에서 `참여 완료` 도장과 필터가 어긋나, BE 가 상수를 공유해 막아
    둔 바로 그 모순을 목업이 만들어 낸다.

    ⚠️ **비로그인 400 은 흉내 내지 못한다.** 이 어댑터는 로그인 상태를 모른다
    (`mockEventSeeds.ts` 의 `mockBetPlaced` 주석). 화면이 세션을 보고 `mine` 을 싣지 않는
    쪽으로 막으므로, 그 방어가 뚫렸는지는 `http` 모드에서만 드러난다.
  */
  if (query.mine !== undefined && mockBetPlaced(event.id) !== (query.mine === 'placed')) {
    return false
  }

  /*
    구장 (S15P21A503-645).

    🔴 **연결된 경기가 없으면 통째로 빠진다.** BE 의 조건이 `kboGame: { is: … }` 라 `kboGame` 이
    `NULL` 인 이벤트(관리자 수동 생성분)는 *"구장이 X 인 이벤트"* 에 넣을 근거가 없다. 목업에서
    그 신호는 `gameStatus === null` 이다 — 이 줄이 없으면 목업만 관리자 이벤트를 내보내고,
    연동하는 날 "목업에서는 나오던 게 안 나온다" 가 된다.

    구장은 씨앗에 적혀 있지 않고 **홈 팀에서 파생**된다(`withDerived` 와 같은 길). 여기서 따로
    적으면 같은 경기가 카드와 필터에서 다른 구장이 된다.
  */
  if (query.stadium !== undefined) {
    if (event.gameStatus === null) return false
    const venue = mockVenue(teamNameOf(event.options[1]?.label ?? ''))
    if (venue === undefined || !matchesStadium(venue, query.stadium)) return false
  }

  return true
}

/**
 * 정렬 (S15P21A503-584 의 규칙).
 *
 * 🔴 `closesAt` 을 **단순 오름차순으로 두지 않는다.** 그러면 가장 오래전에 끝난 경기가
 * 맨 위로 온다. 참여 가능한 것이 먼저(마감 임박순) 오고, 그다음 나머지가 마감 내림차순
 * (최근에 끝난 것 먼저)으로 붙는다.
 *
 * 마감 동률에서 참여자 많은 순으로 가르는 것까지는 흉내 내지 않는다 — 실서버가 조회 뒤
 * 재배열하는 몫이고, 목업 씨앗에는 마감이 정확히 같은 경기가 없다.
 */
function sortSeeds(seeds: MockEventSeed[], sort: EventSort): MockEventSeed[] {
  const at = (iso: string) => new Date(iso).getTime()

  if (sort === 'createdAt') return [...seeds].sort((a, b) => at(b.createdAt) - at(a.createdAt))

  // 화면 마감이 지나지 않은 `OPEN` 만 "지금 걸 수 있는" 것이다. 저장된 상태값 하나로는
  // 판정되지 않는다 — 실서버도 두 컬럼의 조합으로 본다.
  const now = Date.now()
  const bettable = (seed: MockEventSeed) => seed.status === 'OPEN' && at(seed.displayClosesAt) > now

  return [
    ...seeds.filter(bettable).sort((a, b) => at(a.closesAt) - at(b.closesAt)),
    ...seeds.filter((seed) => !bettable(seed)).sort((a, b) => at(b.closesAt) - at(a.closesAt)),
  ]
}

export class MockBettingEventsAdapter implements BettingEventsAdapter {
  private createdCount = 0
  private readonly settlementRequests = new Set<string>()
  private readonly cancellationRequests = new Set<string>()

  async getAll(query: BettingEventListQuery, signal?: AbortSignal): Promise<BettingEventPage> {
    await Promise.resolve()
    if (signal?.aborted) throw new DOMException('요청이 취소되었습니다.', 'AbortError')

    const filtered = MOCK_EVENTS.filter((event) => matchesConditions(event, query))
    // 안 주면 씨앗 순서 그대로다. 관리자 목록이 이 어댑터를 함께 쓰는데, 거기 기본 정렬은
    // 이 티켓의 범위가 아니다 — 공개 목록은 자기 기본값을 어댑터에서 채워 넣는다.
    const ordered = query.sort === undefined ? filtered : sortSeeds(filtered, query.sort)
    const start = (query.page - 1) * query.size

    /*
      🔴 **실서버와 같은 파서를 거친다** (S15P21A503-590). 전에는 `BettingEventPage` 를 직접
      조립해 돌려줬는데, 그러면 목업이 **서버에 없는 칸도 채울 수 있다.** 실제로 `venue` 와
      `isHome` 이 그렇게 살아 있었고, 화면은 멀쩡한데 `http` 로 바꾸면 조용히 사라지는
      상태가 한동안 남아 있었다. 상세(`MockPublicBettingEventsAdapter.getById`)는 이미
      파서를 거치고 있어서 이 구멍이 목록 쪽에만 있었다.

      배당·지분은 풀에서 파생한다. 씨앗에 적어 두면 두 숫자가 갈라진다.
    */
    return parseBettingEventPage({
      items: ordered.slice(start, start + query.size).map(withDerived),
      page: query.page,
      size: query.size,
      totalElements: filtered.length,
      totalPages: Math.ceil(filtered.length / query.size),
    })
  }

  async create(request: CreateBettingEventRequest): Promise<CreateBettingEventResponse> {
    await Promise.resolve()

    // ⚠️ 연동 시점에 지울 임시 코드. 실패 경로를 눈으로 확인하려고 둔다.
    if (request.title.startsWith('ERROR')) {
      throw new ApiError('INVALID_REQUEST', 400, '이벤트를 생성하지 못했습니다.')
    }

    this.createdCount += 1
    const sequence = String(this.createdCount).padStart(4, '0')

    // 실제 서버도 목록 번호가 아니라 트랜잭션 정보를 준다. 같은 파서를 거친다.
    return parseCreateResult({
      chainId: 31337,
      txHash: `0x${sequence.repeat(16)}`,
      nonce: String(1000 + this.createdCount),
    })
  }

  async getStalePending(signal?: AbortSignal): Promise<StalePendingEvent[]> {
    await Promise.resolve()
    if (signal?.aborted) throw new DOMException('요청이 취소되었습니다.', 'AbortError')

    return parseStalePendingEvents(mockStalePendingItems())
  }

  async settle(request: SettleBettingEventRequest): Promise<SettleBettingEventResponse> {
    await Promise.resolve()

    const event = MOCK_EVENTS.find((item) => item.id === request.eventId)
    if (event === undefined) {
      throw new ApiError('NOT_FOUND', 404, '확정할 이벤트를 찾을 수 없습니다.')
    }
    if (!canSettleBettingEvent(event)) {
      throw new ApiError('INVALID_REQUEST', 400, SETTLEMENT_BLOCKED_MESSAGE)
    }
    /*
      🔴 **무승부만 이 검사를 건너뛴다** (S15P21A503-659). 예약 번호는 어떤 이벤트의
      선택지도 아니어서 — 고를 선택지가 없는 것이 무승부다 — 아래 검사에 그대로 걸렸다.
      **목업이 실서버보다 좁아 무승부를 로컬에서 한 번도 보낼 수 없었다.** BE 는 같은
      예외를 둔다 (`betting-events.service.ts` 의 `winningOptionIndex !== NO_WINNER_OPTION_INDEX`).

      예외를 이 한 값으로 좁히는 것이 중요하다. 아래 검사는 관리자 오타로 엉뚱한 팀에
      배당이 나가는 것을 막는 자리이고, 넓히면 그 방어가 사라진다.
    */
    if (
      request.winningOptionIndex !== NO_WINNER_OPTION_INDEX &&
      !event.options.some((option) => option.optionIndex === request.winningOptionIndex)
    ) {
      throw new ApiError('INVALID_REQUEST', 400, '이벤트에 속한 선택지를 골라 주세요.')
    }
    if (this.settlementRequests.has(request.eventId)) {
      throw new ApiError('CONFLICT', 409, '이 이벤트의 확정 요청은 이미 접수되었습니다.')
    }

    this.settlementRequests.add(request.eventId)
    return {
      chainId: 31337,
      txHash: `0x${request.eventId
        .replace(/[^a-f0-9]/gi, '')
        .padStart(64, '0')
        .slice(-64)}`,
      nonce: String(2000 + this.settlementRequests.size),
    }
  }

  async cancel(request: CancelBettingEventRequest): Promise<CancelBettingEventResponse> {
    await Promise.resolve()

    const event = MOCK_EVENTS.find((item) => item.id === request.eventId)
    if (event === undefined) {
      throw new ApiError('NOT_FOUND', 404, '취소할 이벤트를 찾을 수 없습니다.')
    }
    if (!canCancelBettingEvent(event)) {
      throw new ApiError('EVENT_ALREADY_FINALIZED', 409, CANCELLATION_BLOCKED_MESSAGE)
    }
    if (this.cancellationRequests.has(request.eventId)) {
      throw new ApiError('CONFLICT', 409, '이 이벤트의 취소 요청은 이미 접수되었습니다.')
    }

    this.cancellationRequests.add(request.eventId)
    return parseCancelResult({
      chainId: 31337,
      txHash: `0x${request.eventId
        .replace(/[^a-f0-9]/gi, '')
        .padStart(64, '0')
        .slice(-64)}`,
      nonce: String(3000 + this.cancellationRequests.size),
    })
  }
}

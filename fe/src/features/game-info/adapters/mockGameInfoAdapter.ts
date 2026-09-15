import { ApiError } from '@/app/api/client'
import { parsePregameBrief } from '@/features/game-info/api/pregameBriefApi'
import { parseGameRelay } from '@/features/game-info/api/relayApi'
import type { GameInfoAdapter } from '@/features/game-info/adapters/gameInfoAdapterPort'
import { RELAY_NOT_AVAILABLE, type GameRelay } from '@/features/game-info/model/relayTypes'
import { PREGAME_BRIEF_NOT_READY, type PregameBrief } from '@/features/game-info/model/types'

const LATENCY_MS = 200

/**
 * 사전 정보 목업.
 *
 * **같은 파서를 거친다** — 목업이 파서를 우회하면 연동 시점에 검증되지 않은 모양으로 붙는다.
 *
 * 🔴 **키는 `mockBettingEventsAdapter` 의 이벤트 id 와 맞춰야 한다.** 안 맞으면 목록에서
 * 어떤 경기를 눌러도 404 갈래만 보인다. 팀 이름도 그 이벤트의 제목과 같아야 한다 —
 * 다르면 화면에서 대진이 어긋나 보인다.
 *
 * | 이벤트 | 제목 | 재현하는 것 |
 * |---|---|---|
 * | `58` | SSG 랜더스 vs 키움 히어로즈 | 전부 채워진 정상 표 |
 * | `57` | 두산 베어스 vs LG 트윈스 | **한쪽만 비어 있다** — 대칭 확인용 |
 * | `56` | 삼성 라이온즈 vs KIA 타이거즈 | 값이 하나도 없다 — 영역을 접는다 |
 * | 그 외(`55`·`54`·`53`) | — | 씨앗 없음 → 404 `PREGAME_BRIEF_NOT_READY` |
 */
const SEEDS: Record<string, unknown> = {
  // ① 전부 채워진 정상 경기
  '58': {
    gameId: '58',
    generatedAt: '2026-09-11T03:00:00Z',
    away: {
      team: 'SSG',
      rank: '3',
      wins: '8',
      losses: '7',
      draws: '0',
      winRate: '0.533',
      gamesBehind: '2.0',
      newsSummary:
        'SSG는 최근 5경기 중 3승을 거두며 상승세다. 오늘 선발투수로는 김광현이 나설 예정이다.',
      recentForm: '최근 5경기 3승 2패',
      headToHead: '8승 0무 4패',
    },
    home: {
      team: '키움',
      rank: '9',
      wins: '4',
      losses: '11',
      draws: '0',
      winRate: '0.267',
      gamesBehind: '6.5',
      newsSummary:
        '키움은 최근 5경기에서 1승 4패로 부진하다. 오늘은 안우진 선수가 선발투수로 나선다.',
      recentForm: '최근 5경기 1승 4패',
      headToHead: '4승 0무 8패',
    },
  },

  /*
    ② 🔴 **한쪽만 비었다.** 이 티켓이 지켜야 할 대칭을 확인하는 씨앗이다.

    원정(두산)만 recentForm·headToHead 가 null 이다. 화면은 그 행을 감추면 안 되고, 양쪽 다
    보이되 없는 쪽만 "정보 없음" 이어야 한다 (ai/CLAUDE.md 의 선별 편향 금지).

    뉴스도 한쪽만 비워 둔다 — 그 칸은 null 이 아니라 "관련 뉴스 없음" 문자열로 온다.
  */
  '57': {
    gameId: '57',
    generatedAt: '2026-09-11T03:00:00Z',
    away: {
      team: '두산',
      rank: '5',
      wins: '7',
      losses: '8',
      draws: '1',
      winRate: '0.467',
      gamesBehind: '3.0',
      newsSummary: '관련 뉴스 없음',
      recentForm: null,
      headToHead: null,
    },
    home: {
      team: 'LG',
      rank: '1',
      wins: '12',
      losses: '3',
      draws: '0',
      winRate: '0.800',
      gamesBehind: '0',
      newsSummary: 'LG는 최근 5경기에서 4승 1패로 선두를 지키고 있다.',
      recentForm: '최근 5경기 4승 1패',
      headToHead: '9승 1무 5패',
    },
  },

  // ③ 표에 쓸 값이 하나도 없다 — 영역을 "이용 불가" 로 접는 갈래
  '56': {
    gameId: '56',
    generatedAt: '2026-09-11T03:00:00Z',
    away: {
      team: '삼성',
      rank: null,
      wins: null,
      losses: null,
      draws: null,
      winRate: null,
      gamesBehind: null,
      newsSummary: '관련 뉴스 없음',
      recentForm: null,
      headToHead: null,
    },
    home: {
      team: 'KIA',
      rank: null,
      wins: null,
      losses: null,
      draws: null,
      winRate: null,
      gamesBehind: null,
      newsSummary: '관련 뉴스 없음',
      recentForm: null,
      headToHead: null,
    },
  },
}

/**
 * 실시간 중계 목업 (S15P21A503-581).
 *
 * **사전 정보와 같은 어댑터·같은 파서를 거친다.** 두 조회가 한 포트를 쓰기 때문이고,
 * 목업이 파서를 우회하면 연동 시점에 검증되지 않은 모양으로 붙는다.
 *
 * 🔴 **`SEEDS` 와 같은 이벤트 번호를 쓴다.** 사전 정보와 중계가 서로 다른 경기 번호를
 * 가리키면 한 화면에서 두 영역이 다른 대진을 말한다.
 *
 * | 이벤트 | `status` | 재현하는 것 |
 * |---|---|---|
 * | `58` | `STARTED` | 진행 중. 3초마다 갱신되는 것을 본다 (검증 1) |
 * | `57` | `BEFORE` | 경기 전. 스코어보드만 있고 중계는 비어 있다. 30초 주기 |
 * | `56` | `RESULT` | 종료. **폴링이 멈추는 것을 본다** (검증 4) |
 * | 그 외(`55`·`54`·`53`) | — | 씨앗 없음 → 404 `RELAY_NOT_AVAILABLE` (검증 6) |
 *
 * 🔴 **팀 이름은 `홈 vs 원정` 규칙을 따른다** — `mockBettingEventsAdapter` 가 `options[0]` 을
 * 홈으로 두고 그것으로 경기장까지 파생시킨다(`mockVenue`). 그래서 `58` 은 홈이 SSG 이고
 * 아래 `stadium` 도 그 팀의 홈 구장이다.
 *
 * ⚠️ 위 `SEEDS`(사전 정보)는 같은 이벤트에서 **반대로** 적혀 있다(`58` 의 `away` 가 SSG).
 * 이 티켓이 만든 차이가 아니라 원래 있던 어긋남이라 건드리지 않았다.
 */
const RELAY_SEEDS: Record<string, Record<string, unknown>> = {
  // ① 진행 중 — 7회초 1사 1·3루
  '58': {
    status: 'STARTED',
    awayTeamName: '키움',
    homeTeamName: 'SSG',
    awayScore: 3,
    homeScore: 2,
    inning: 7,
    topBottom: 'top',
    ball: 2,
    strike: 1,
    out: 1,
    bases: { first: true, second: false, third: true },
    // 양 팀의 칸 수가 같다. 7회말은 아직 치르지 않아 `-` 다.
    inningLine: {
      away: ['0', '1', '0', '0', '1', '1', '0'],
      home: ['0', '0', '2', '0', '0', '0', '-'],
    },
    // 최신순이다. 화면이 순서를 뒤집지 않는다.
    recentPlays: [
      '7회초 1사 1·3루, 김혜성 좌전 안타로 1루 주자 3루 진루',
      '7회초 1사 1루, 이정후 볼넷으로 출루',
      '7회초 무사, 송성문 3루수 땅볼 아웃',
      '6회말 2사 만루, 최정 중견수 뜬공으로 이닝 종료',
      '6회말 2사 만루, 한유섬 볼넷으로 밀어내기 득점',
    ],
    stadium: '인천 SSG 랜더스필드',
    weather: '맑음',
    broadChannel: 'SPOTV',
  },

  /*
    ② 경기 전. **중계가 아직 없어도 200 이다** — 스코어보드는 채워 주고 이닝은 1회초,
    중계 배열은 비어 있다(컨트롤러 주석). 영역이 갑자기 나타나지 않게 이때도 그린다.

    `broadChannel` 을 `null` 로 둔다 — 단건 보강 조회가 실패했을 때를 재현한다.
  */
  '57': {
    status: 'BEFORE',
    awayTeamName: 'LG',
    homeTeamName: '두산',
    awayScore: 0,
    homeScore: 0,
    inning: 1,
    topBottom: 'top',
    ball: 0,
    strike: 0,
    out: 0,
    bases: { first: false, second: false, third: false },
    inningLine: { away: [], home: [] },
    recentPlays: [],
    stadium: '잠실 야구장',
    weather: '흐림',
    broadChannel: null,
  },

  // ③ 🔴 종료. **이 씨앗으로 폴링이 멈추는 것을 확인한다** (검증 4). 갱신 시각이 더 이상
  //    움직이지 않으면 멈춘 것이다 — 네트워크 탭 없이도 눈으로 보인다.
  '56': {
    status: 'RESULT',
    awayTeamName: 'KIA',
    homeTeamName: '삼성',
    awayScore: 5,
    homeScore: 4,
    inning: 9,
    topBottom: 'bottom',
    ball: 0,
    strike: 0,
    out: 3,
    bases: { first: false, second: false, third: false },
    inningLine: {
      away: ['1', '0', '0', '2', '0', '0', '1', '0', '1'],
      home: ['0', '2', '0', '0', '1', '0', '0', '1', '0'],
    },
    recentPlays: [
      '9회말 2사 1루, 구자욱 유격수 땅볼로 경기 종료',
      '9회말 1사, 김영웅 삼진',
      '9회초 2사 2루, 나성범 좌중간 2루타로 추가 득점',
    ],
    stadium: '대구 라이온즈파크',
    weather: '맑음',
    broadChannel: 'KBSN',
  },
}

function delay(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, LATENCY_MS))
}

export class MockGameInfoAdapter implements GameInfoAdapter {
  async getPregameBrief(eventId: string): Promise<PregameBrief> {
    await delay()

    const seed = SEEDS[eventId]
    if (seed === undefined) {
      // 씨앗이 없는 이벤트는 "아직 안 채워짐" 으로 둔다. 실서버의 가장 흔한 갈래이고,
      // 목록의 아무 경기나 눌러도 그 화면을 볼 수 있다.
      throw new ApiError(PREGAME_BRIEF_NOT_READY, 404, '경기 정보가 아직 준비되지 않았습니다.')
    }

    return parsePregameBrief(seed)
  }

  async getRelay(eventId: string): Promise<GameRelay> {
    await delay()

    const seed = RELAY_SEEDS[eventId]
    if (seed === undefined) {
      throw new ApiError(RELAY_NOT_AVAILABLE, 404, '이 경기의 중계 정보를 제공할 수 없습니다.')
    }

    /*
      🔴 **`fetchedAt` 만 호출 시각으로 덮는다.** 씨앗에 고정 문자열을 박아 두면 폴링이
      도는지 멈췄는지 화면에서 구분할 수 없다 — 값이 그대로인 것이 *갱신이 안 되는 것*인지
      *같은 값이 다시 온 것*인지 알 방법이 없다.

      실서버 의미도 "서버가 네이버에서 값을 받아온 시각" 이라 매 응답 달라지는 칸이다.
      나머지 칸은 씨앗 그대로다 — 목업이 경기를 진행시키지는 않는다.
    */
    return parseGameRelay({ ...seed, fetchedAt: new Date().toISOString() })
  }
}

import { ApiError } from '@/app/api/client'
import { parsePregameBrief } from '@/features/game-info/api/pregameBriefApi'
import type { GameInfoAdapter } from '@/features/game-info/adapters/gameInfoAdapterPort'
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
}

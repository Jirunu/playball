import { ApiError } from '@/app/api/client'
import { parseAiAnswer } from '@/features/game-info/api/aiQuestionApi'
import { parsePregameBrief } from '@/features/game-info/api/pregameBriefApi'
import { parseGameRelay } from '@/features/game-info/api/relayApi'
import { parseResultSummary } from '@/features/game-info/api/resultSummaryApi'
import type { GameInfoAdapter } from '@/features/game-info/adapters/gameInfoAdapterPort'
import { RELAY_NOT_AVAILABLE, type GameRelay } from '@/features/game-info/model/relayTypes'
import {
  PREGAME_BRIEF_NOT_READY,
  RESULT_SUMMARY_NOT_READY,
  type AiAnswer,
  type AskQuestionParams,
  type PregameBrief,
  type ResultSummary,
} from '@/features/game-info/model/types'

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
 * | `58` | 10/2 SSG vs 키움 | 전부 채워진 정상 표 |
 * | `57` | 9/30 두산 vs LG | **한쪽만 비어 있다** — 대칭 확인용 |
 * | `56` | 9/28 삼성 vs KIA | 값이 하나도 없다 — 영역을 접는다 |
 * | `54` | 8/14 NC vs KT | 끝난 경기. **세 영역이 한 화면에 다 뜬다** |
 * | `53` | 8/31 키움 vs SSG | 취소된 경기. **CANCELLED 노출 규칙 확인용** (S15P21A503-656) |
 * | 그 외(`55`) | — | 씨앗 없음 → 404 `PREGAME_BRIEF_NOT_READY` |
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

  /*
    ④ 끝난 경기 (S15P21A503-655).

    `54` 는 `game.status` 가 `FINISHED` 라 **세 영역이 한 화면에 다 뜨는 유일한 번호**다.
    전에는 결과 요약만 씨앗이 있어서, 세 패널의 모양을 나란히 놓고 볼 수가 없었다.
  */
  '54': {
    gameId: '54',
    generatedAt: '2026-08-14T03:00:00Z',
    away: {
      team: 'NC',
      rank: '4',
      wins: '9',
      losses: '6',
      draws: '0',
      winRate: '0.600',
      gamesBehind: '1.5',
      newsSummary:
        'NC는 최근 5경기에서 3승 2패를 기록했다. 이 경기 선발투수로는 구창모가 예고됐다.',
      recentForm: '최근 5경기 3승 2패',
      headToHead: '7승 1무 5패',
    },
    home: {
      team: 'KT',
      rank: '6',
      wins: '7',
      losses: '8',
      draws: '0',
      winRate: '0.467',
      gamesBehind: '3.5',
      newsSummary: 'KT는 최근 5경기에서 2승 3패를 기록했다. 선발투수는 고영표가 예고됐다.',
      recentForm: '최근 5경기 2승 3패',
      headToHead: '5승 1무 7패',
    },
  },

  /*
    ⑤ 취소된 경기 (S15P21A503-656).

    노출 규칙이 `CANCELLED` 에서 **경기 정보만 펼친다.** 중계도 결과 요약도 영원히 생기지
    않지만 사전 정보는 취소 전에 이미 만들어져 있고, 그것은 여전히 사실이다.

    🔴 **씨앗이 없으면 그 자리에 `"아직 준비되지 않았습니다"` 가 뜬다** — 취소된 경기에
    *기다리면 생긴다*고 말하는 셈이라, 규칙이 의도한 것과 정반대가 된다. 그래서 채운다.
  */
  '53': {
    gameId: '53',
    generatedAt: '2026-08-31T03:00:00Z',
    away: {
      team: '키움',
      rank: '9',
      wins: '4',
      losses: '11',
      draws: '0',
      winRate: '0.267',
      gamesBehind: '6.5',
      newsSummary: '키움은 최근 5경기에서 1승 4패를 기록했다.',
      recentForm: '최근 5경기 1승 4패',
      headToHead: '4승 0무 8패',
    },
    home: {
      team: 'SSG',
      rank: '3',
      wins: '8',
      losses: '7',
      draws: '0',
      winRate: '0.533',
      gamesBehind: '2.0',
      newsSummary: 'SSG는 최근 5경기에서 3승 2패를 기록했다.',
      recentForm: '최근 5경기 3승 2패',
      headToHead: '8승 0무 4패',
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
 * | `54` | `RESULT` | 끝난 경기. 사전 정보·결과 요약과 **같은 화면에 함께** 뜬다 |
 * | `55` | `STARTED` | 베팅 마감 + 경기 진행 중. **CLOSED 노출 규칙 확인용** (S15P21A503-656) |
 * | 그 외(`53`) | — | 씨앗 없음 → 404 `RELAY_NOT_AVAILABLE` (검증 6) |
 *
 * 🔴 **팀 이름은 `원정 vs 홈` 규칙을 따른다** (S15P21A503-590). 이벤트 목업의 제목·선택지가
 * BE 생성 워커와 같은 순서(`labels = [awayTeam, homeTeam]`)가 되면서, 그래서 `58` 은
 * **원정이 SSG · 홈이 키움**이고 아래 `stadium` 도 홈 팀(키움)의 구장이다.
 *
 * ⚠️ 전에는 이벤트 목업이 `홈 vs 원정` 이라 위 `SEEDS`(사전 정보)와 **반대**였다. `-590` 이
 * 이벤트 쪽을 BE 규칙에 맞추면서 그 어긋남이 해소됐고, 반대로 이 `RELAY_SEEDS` 가 옛 규칙에
 * 맞춰져 있어 **여기를 뒤집었다** — 점수·이닝별 득점은 그대로 두고 팀 이름만 바꾸면 같은
 * 경기가 유지된다. 대신 중계 문장의 타자는 초(원정)·말(홈)에 맞게 바꿨다.
 */
/*
  경기 종료 후 요약 씨앗 (S15P21A503-582).

  🔴 **`54` 하나만 둔다.** 화면은 **이벤트가 `SETTLED` 일 때만** 이 영역을 그리고
  (S15P21A503-656 `lib/aiPanelVisibility.ts`), 목업 이벤트 중 그 상태인 것이 `54` 뿐이다.
  씨앗이 없는 다른 정산 이벤트(시드 범위 밖의 id)는 **"아직 준비되지 않음"** 갈래로 떨어져,
  그 화면도 목업만으로 볼 수 있다.

  ⚠️ 전에는 판정 근거가 `game.status === 'FINISHED'`(경기) 였다. `-656` 이 이벤트 상태로
  옮겼다 — 둘은 다른 축이다.

  ⚠️ **`53`(CANCELLED)·`58`(OPEN)에는 두지 않는다.** 둬도 화면이 부르지 않는다 — 그쪽은
  영역 자체가 안 그려진다. 씨앗을 두면 "왜 안 보이지" 를 씨앗에서 찾게 만든다.

  문장은 사실 서술만 담는다. 승패 예측·추천 표현을 넣지 않는다 (`ai/CLAUDE.md`).
*/
const RESULT_SUMMARY_SEEDS: Record<string, Record<string, unknown>> = {
  '54': {
    eventId: '54',
    generatedAt: '2026-09-12T15:00:00.000Z',
    // ⚠️ 전에는 이 문단이 두산·한화 경기였다 — `54` 는 `8/14 NC vs KT` 다. 대진에 맞게
    //    고쳤다 (S15P21A503-655). 점수는 아래 RELAY_SEEDS['54'] 와 같아야 한다.
    summary:
      'NC가 6대 4로 앞선 채 경기를 마쳤다. 선발 구창모는 6이닝 3실점으로 물러났고 타선에서는 ' +
      '손아섭이 3안타 2타점을 기록했다. KT는 8회 박영현을 올려 추가 실점을 막았으나 9회 공격에서 ' +
      '주자를 두고 득점하지 못했다. 양 팀 합계 안타는 NC 12개, KT 9개였다.',
  },
}

const RELAY_SEEDS: Record<string, Record<string, unknown>> = {
  // ① 진행 중 — 7회초 1사 1·3루
  '58': {
    status: 'STARTED',
    awayTeamName: 'SSG',
    homeTeamName: '키움',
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
    // 초는 원정(SSG), 말은 홈(키움) 타자다.
    recentPlays: [
      '7회초 1사 1·3루, 최정 좌전 안타로 1루 주자 3루 진루',
      '7회초 1사 1루, 한유섬 볼넷으로 출루',
      '7회초 무사, 박성한 3루수 땅볼 아웃',
      '6회말 2사 만루, 이정후 중견수 뜬공으로 이닝 종료',
      '6회말 2사 만루, 김혜성 볼넷으로 밀어내기 득점',
    ],
    stadium: '고척 스카이돔',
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
    awayTeamName: '두산',
    homeTeamName: 'LG',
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
    awayTeamName: '삼성',
    homeTeamName: 'KIA',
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
    // 초는 원정(삼성), 말은 홈(KIA) 타자다.
    recentPlays: [
      '9회말 2사 1루, 나성범 유격수 땅볼로 경기 종료',
      '9회말 1사, 김도영 삼진',
      '9회초 2사 2루, 구자욱 좌중간 2루타로 추가 득점',
    ],
    stadium: '광주 기아 챔피언스 필드',
    weather: '맑음',
    broadChannel: 'KBSN',
  },

  /*
    ⑤ 🔴 **베팅은 마감됐고 경기는 진행 중** (S15P21A503-656).

    `55` 는 목업에서 **유일한 `CLOSED` 이벤트**이고, 노출 규칙이 그 상태에서 중계를 펼치라고
    한다. 씨앗이 없으면 404 로 영역이 통째로 접혀 **규칙을 눈으로 확인할 수 없다.**

    ⚠️ `gameStatus` 는 `SCHEDULED` 인데 중계는 `STARTED` 다 — **어긋난 것이 아니다.**
    `KBO_GAME_STATUSES` 에는 *"진행 중"* 이 없어서(`SCHEDULED`·`FINISHED`·`CANCELLED`) 경기가
    도는 동안에도 `SCHEDULED` 로 남는다. 지금 경기 중인지는 중계 응답만 안다.

    홈이 한화(`#FC4E00`)라 **40px 점수의 대비가 가장 아슬아슬한 조합**도 여기서 보인다.
  */
  '55': {
    status: 'STARTED',
    awayTeamName: '롯데',
    homeTeamName: '한화',
    awayScore: 2,
    homeScore: 4,
    inning: 5,
    topBottom: 'bottom',
    ball: 1,
    strike: 2,
    out: 2,
    bases: { first: false, second: true, third: false },
    inningLine: {
      away: ['0', '0', '1', '0', '1'],
      home: ['2', '0', '0', '1', '1'],
    },
    // 초는 원정(롯데), 말은 홈(한화) 타자다.
    recentPlays: [
      '5회말 2사 2루, 문현빈 우전 안타로 1점 추가',
      '5회말 1사, 채은성 좌익수 뜬공 아웃',
      '5회초 2사 1루, 전준우 삼진',
      '4회말 무사, 노시환 좌월 솔로 홈런',
    ],
    stadium: '대전 한화생명 볼파크',
    weather: '흐림',
    broadChannel: 'SBS Sports',
  },

  /*
    ④ 끝난 경기 — 세 영역이 한 화면에 다 뜨는 번호 (S15P21A503-655).

    점수는 `RESULT_SUMMARY_SEEDS['54']` 의 문단(`6대 4`)과 같아야 한다. 어긋나면 같은 화면이
    같은 경기를 두 가지로 말한다. 폴링은 `RESULT` 라 `56` 과 같이 멈춘다.
  */
  '54': {
    status: 'RESULT',
    awayTeamName: 'NC',
    homeTeamName: 'KT',
    awayScore: 6,
    homeScore: 4,
    inning: 9,
    topBottom: 'bottom',
    ball: 0,
    strike: 0,
    out: 3,
    bases: { first: false, second: false, third: false },
    inningLine: {
      away: ['2', '0', '1', '0', '0', '1', '0', '2', '0'],
      home: ['0', '1', '0', '2', '0', '0', '1', '0', '0'],
    },
    // 초는 원정(NC), 말은 홈(KT) 타자다.
    recentPlays: [
      '9회말 2사 1·2루, 황재균 중견수 뜬공으로 경기 종료',
      '9회말 1사, 강백호 좌전 안타로 출루',
      '9회초 2사 2루, 손아섭 우중간 2루타로 추가 득점',
    ],
    stadium: '수원 KT 위즈 파크',
    weather: '맑음',
    broadChannel: 'SPOTV2',
  },
}

function delay(ms: number = LATENCY_MS): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/* ── 질의응답 씨앗 ── */

/**
 * 질의응답만 지연이 길다. 실서버가 5초 안팎이라 200ms 로 두면 **로딩 상태를 한 번도 못 보고
 * 만들게 된다.** 개발이 답답하지 않을 만큼만 줄였다.
 */
const AI_LATENCY_MS = 2400

/**
 * 가드레일을 재현하는 낱말.
 *
 * ⚠️ **실서버의 판정 규칙이 아니다.** 진짜 판정은 AI 안에서 끝나고
 * (`ai/kbo-chatbot/guardrails.py`) 목록도 여기보다 넓다. 여기 있는 것은 **화면이 가드레일
 * 응답을 그리는 갈래를 개발 중에 눌러 볼 수단**이다. 두 곳을 맞추려 하지 않는다 — 맞출 수도
 * 없고, 맞추려 들면 목업이 사양인 척하게 된다.
 */
const BANNED_HINTS = ['이길', '이겨', '승패', '예측', '추천', '확률'] as const

/**
 * 아는 질문과 답.
 *
 * 배열인 이유는 `noUncheckedIndexedAccess` 다 — 객체로 두면 조회 결과가 `string | undefined`
 * 라 화면에 닿기 전에 한 번 더 걸러야 한다. 튜플 배열은 `find` 가 준 원소를 그대로 쓴다.
 *
 * 문구는 **전부 사실 정보다.** 목업이라도 예측·추천을 쓰지 않는다 — 여기 한 줄이 그대로
 * 시연 화면에 뜬다.
 */
const ANSWERS: readonly (readonly [string, string])[] = [
  [
    '일정',
    '오늘은 5경기가 열려요. 잠실 LG-두산, 광주 KIA-삼성, 문학 SSG-한화, 사직 롯데-NC, 수원 KT-키움. 전부 18:30 시작이에요.',
  ],
  ['전적', 'LG는 최근 5경기 3승 2패, 두산은 2승 3패예요. 올 시즌 맞대결은 8승 8패로 같아요.'],
  ['선발', '오늘 두산 선발은 벤자민, LG는 켈리예요. 벤자민은 시즌 8승 5패 평균자책점 3.12예요.'],
  ['순위', '현재 1위는 LG 트윈스예요. 2위 KIA, 3위 SSG 순이고 LG와 KIA는 2게임 차예요.'],
  ['충전', '상단 메뉴의 충전에서 테스트 토큰으로 포인트를 채울 수 있어요. 현금 결제는 없어요.'],
  ['마일리지', '베팅 보상으로 쌓이는 화폐예요. 응모 이벤트 참여에 쓰고, 충전과 인출은 없어요.'],
  ['정산', '경기 결과가 확정되면 스마트 컨트랙트가 정산해요. 끝나면 내 베팅에서 받아갈 수 있어요.'],
]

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

  /**
   * 질의응답 목업.
   *
   * 🔴 **지연이 `LATENCY_MS`(200ms)가 아니라 2.4초다.** 실서버가 5초 안팎이라
   * 200ms 로 두면 **로딩 상태를 한 번도 못 보고 만든다** — 스피너가 뜨자마자 사라져서
   * 붙었는지 아닌지 알 수가 없다. 개발이 답답하지 않을 만큼만 줄인 값이다.
   *
   * 씨앗은 화면이 그려야 하는 **네 갈래**를 전부 재현한다. 하나라도 빠지면 그 갈래는
   * 실서버를 붙이는 날 처음 그려진다.
   */
  async getResultSummary(eventId: string): Promise<ResultSummary> {
    await delay()

    const seed = RESULT_SUMMARY_SEEDS[eventId]
    if (seed === undefined) {
      // 씨앗이 없으면 "아직 안 만들어짐" 으로 둔다. 실서버에서도 경기 다음 날 자정 전까지는
      // 이 응답이라 가장 흔한 갈래다.
      throw new ApiError(
        RESULT_SUMMARY_NOT_READY,
        404,
        '경기 결과 요약이 아직 준비되지 않았습니다.',
      )
    }

    return parseResultSummary(seed)
  }

  async askQuestion(params: AskQuestionParams): Promise<AiAnswer> {
    await delay(AI_LATENCY_MS)

    const question = params.question.trim()

    // ① 재시도 갈래. 502 는 `isRetryableError` 가 참으로 보므로 재시도 버튼이 뜬다.
    if (question.includes('502') || question.includes('오류')) {
      throw new ApiError(
        'AI_UNAVAILABLE',
        502,
        'AI 응답을 받지 못했습니다. 잠시 후 다시 시도해 주세요.',
      )
    }

    // ② 가드레일 갈래. **오류가 아니다** — 200 에 정형 문구가 실려 온다.
    if (BANNED_HINTS.some((hint) => question.includes(hint))) {
      return parseAiAnswer({
        answer:
          '경기 결과 예측이나 승패 전망은 알려드릴 수 없어요. 대신 팀 순위, 최근 전적, ' +
          '선발투수 같은 기록 정보는 얼마든지 알려드릴게요!',
        isGuardrailTriggered: true,
      })
    }

    // ③ 아는 질문. ④ 모르는 질문은 폴백 한 줄이다.
    const known = ANSWERS.find(([keyword]) => question.includes(keyword))

    return parseAiAnswer({
      answer:
        known === undefined
          ? '그 질문은 아직 준비된 답이 없어요. 예시 질문을 눌러보시면 어떤 걸 물어볼 수 있는지 알 수 있어요.'
          : known[1],
      isGuardrailTriggered: false,
    })
  }
}

import { ApiError } from '@/app/api/client'
import { parseAiAvailability } from '@/features/game-info/api/aiAvailabilityApi'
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
  type AiAvailability,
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
 * | `58` | 10/2 SSG vs 키움 | 전부 채워진 정상 표. 라인업 **개수 불일치**(9 vs 7) · `pitches: []` |
 * | `57` | 9/30 두산 vs LG | **한쪽만 비어 있다** — 대칭 확인용. 새 세 칸이 **서로 반대 방향**으로 빈다 |
 * | `56` | 9/28 삼성 vs KIA | 값이 하나도 없다 — 영역을 접는다 |
 * | `54` | 8/14 NC vs KT | 끝난 경기. **세 영역이 한 화면에 다 뜬다**. **모르는 범주(`slg`)** 포함 |
 * | `53` | 8/31 키움 vs SSG | 취소된 경기. **CANCELLED 노출 규칙 확인용** (S15P21A503-656). 팀 기록만 있다 |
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
      // 🔴 홈(7명)과 **개수가 다르다.** 9개 고정이 아니라는 것을 화면이 견디는지 본다.
      recentLineup: [
        { order: 1, position: '중견수', player: '최지훈', war: 1.2 },
        { order: 2, position: '유격수', player: '박성한', war: 3.4 },
        { order: 3, position: '좌익수', player: '에레디아', war: 2.8 },
        { order: 4, position: '3루수', player: '최정', war: 4.1 },
        { order: 5, position: '우익수', player: '한유섬', war: 1.9 },
        { order: 6, position: '1루수', player: '오태곤', war: 0.6 },
        { order: 7, position: '2루수', player: '김성현', war: null },
        { order: 8, position: '포수', player: '조형우', war: 0.3 },
        { order: 9, position: '지명타자', player: '하재훈', war: 0.8 },
      ],
      keyPlayers: [
        {
          category: 'win_contribution',
          rank: '1위',
          player: '최정',
          value: '+41.0% (07월19일)',
          // detail 은 win_contribution 1위에만 붙는다.
          detail: '4타수 2득점 2안타 3타점',
        },
        {
          category: 'win_contribution',
          rank: '2위',
          player: '박성한',
          value: '+28.5% (08월02일)',
          detail: null,
        },
        {
          category: 'win_contribution',
          rank: '3위',
          player: '한유섬',
          value: '+22.1% (08월15일)',
          detail: null,
        },
        { category: 'avg', rank: '1위', player: '에레디아', value: '0.308', detail: null },
        { category: 'avg', rank: '2위', player: '박성한', value: '0.295', detail: null },
        { category: 'avg', rank: '3위', player: '최지훈', value: '0.281', detail: null },
        { category: 'ops', rank: '1위', player: '최정', value: '0.921', detail: null },
        { category: 'ops', rank: '2위', player: '한유섬', value: '0.845', detail: null },
        { category: 'ops', rank: '3위', player: '에레디아', value: '0.833', detail: null },
      ],
      teamRecord: { era: 4.82, avg: 0.269, avgRunsScored: 4.7, avgRunsAllowed: 5.3 },
      starterAnalysis: {
        pitcher: {
          player: '김광현',
          style: '좌투좌타',
          // 시즌 성적과 상대전적이 한 문자열이다. 화면이 쪼개지 않는 것을 본다.
          record: '시즌 9승 6패 VS 키움 2승 1패',
          era: 3.42,
          war: 2.81,
          games: 24,
          avgInnings: 5.8,
          qs: 14,
          whip: 1.21,
        },
        pitches: [
          { type: '직구', usageRate: '48.3%', avgSpeed: '146.2km/h' },
          { type: '슬라이더', usageRate: '27.1%', avgSpeed: '132.5km/h' },
          { type: '커브', usageRate: '14.6%', avgSpeed: '118.9km/h' },
          { type: '체인지업', usageRate: '10.0%', avgSpeed: '130.4km/h' },
        ],
      },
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
      recentLineup: [
        { order: 1, position: '중견수', player: '이용규', war: 0.9 },
        { order: 2, position: '2루수', player: '김혜성', war: 3.1 },
        { order: 3, position: '우익수', player: '이정후', war: 4.6 },
        { order: 4, position: '1루수', player: '최주환', war: 1.1 },
        { order: 5, position: '3루수', player: '송성문', war: 2.2 },
        { order: 6, position: '유격수', player: '김휘집', war: 0.4 },
        { order: 7, position: '포수', player: '김재현', war: null },
      ],
      keyPlayers: [
        {
          category: 'win_contribution',
          rank: '1위',
          player: '이정후',
          value: '+38.2% (08월07일)',
          detail: '5타수 1득점 3안타 2타점',
        },
        {
          category: 'win_contribution',
          rank: '2위',
          player: '김혜성',
          value: '+24.9% (07월28일)',
          detail: null,
        },
        {
          category: 'win_contribution',
          rank: '3위',
          player: '송성문',
          value: '+19.4% (08월21일)',
          detail: null,
        },
        { category: 'avg', rank: '1위', player: '이정후', value: '0.331', detail: null },
        { category: 'avg', rank: '2위', player: '김혜성', value: '0.302', detail: null },
        { category: 'avg', rank: '3위', player: '송성문', value: '0.274', detail: null },
        { category: 'ops', rank: '1위', player: '이정후', value: '0.958', detail: null },
        { category: 'ops', rank: '2위', player: '송성문', value: '0.802', detail: null },
        { category: 'ops', rank: '3위', player: '김혜성', value: '0.781', detail: null },
      ],
      teamRecord: { era: 5.14, avg: 0.251, avgRunsScored: 4.1, avgRunsAllowed: 5.6 },
      starterAnalysis: {
        pitcher: {
          player: '안우진',
          style: '우투우타',
          record: '시즌 11승 5패 VS SSG 1승 2패',
          era: 2.98,
          war: 3.44,
          games: 25,
          avgInnings: 6.2,
          qs: 17,
          whip: 1.08,
        },
        /*
          🔴 **빈 배열이다 — 바깥 `null` 과 다르다.**

          "구종 정보만 없음" 이고 투수 기록은 위에 있다. 화면이 둘을 같이 처리하면 이 경우에
          투수 기록까지 사라진다. 그것을 잡는 씨앗이다.
        */
        pitches: [],
      },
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
      /*
        🔴 **`-773` 이 지켜야 할 대칭을 여기서 확인한다.**

        세 칸이 **서로 독립으로** 비어 있다 — AI 가 게임센터 탭을 순서대로 누르는데 탭마다
        성공 여부가 갈리기 때문에 실제로 이런 응답이 나온다.

        | | 원정(두산) | 홈(LG) |
        |---|---|---|
        | `recentLineup` | 없음 | 있음 |
        | `teamRecord` | 있음 | **없음** ← 방향이 반대다 |
        | `starterAnalysis` | 없음 | 있음 |

        화면은 셋 다 **블록을 유지하고 빈 쪽에만 "정보 없음"** 을 적어야 한다. 한쪽이 없다고
        블록을 감추면 값이 있는 팀만 보여 비교가 기운다.

        `keyPlayers` 만 양쪽 다 채운다 — 개수가 어긋나면 BE 가 양쪽 다 `null` 로 만들어서,
        화면이 "한쪽만 있는 상태" 를 만날 일이 애초에 없다.
      */
      recentLineup: null,
      keyPlayers: [
        {
          category: 'win_contribution',
          rank: '1위',
          player: '양의지',
          value: '+33.7% (08월11일)',
          detail: '4타수 2안타 2타점',
        },
        {
          category: 'win_contribution',
          rank: '2위',
          player: '김재환',
          value: '+21.2% (07월30일)',
          detail: null,
        },
        {
          category: 'win_contribution',
          rank: '3위',
          player: '정수빈',
          value: '+15.8% (08월24일)',
          detail: null,
        },
        { category: 'avg', rank: '1위', player: '양의지', value: '0.312', detail: null },
        { category: 'avg', rank: '2위', player: '정수빈', value: '0.288', detail: null },
        { category: 'avg', rank: '3위', player: '강승호', value: '0.266', detail: null },
        { category: 'ops', rank: '1위', player: '김재환', value: '0.887', detail: null },
        { category: 'ops', rank: '2위', player: '양의지', value: '0.874', detail: null },
        { category: 'ops', rank: '3위', player: '정수빈', value: '0.742', detail: null },
      ],
      teamRecord: { era: 4.35, avg: 0.258, avgRunsScored: 4.4, avgRunsAllowed: 4.9 },
      starterAnalysis: null,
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
      recentLineup: [
        { order: 1, position: '좌익수', player: '홍창기', war: 3.8 },
        { order: 2, position: '2루수', player: '신민재', war: 1.4 },
        { order: 3, position: '지명타자', player: '김현수', war: 2.0 },
        { order: 4, position: '1루수', player: '오스틴', war: 4.3 },
        { order: 5, position: '3루수', player: '문보경', war: 2.6 },
        { order: 6, position: '포수', player: '박동원', war: 1.7 },
        { order: 7, position: '중견수', player: '박해민', war: 1.1 },
        { order: 8, position: '우익수', player: '문성주', war: 0.9 },
        { order: 9, position: '유격수', player: '오지환', war: 2.3 },
      ],
      keyPlayers: [
        {
          category: 'win_contribution',
          rank: '1위',
          player: '오스틴',
          value: '+45.3% (08월09일)',
          detail: '4타수 3안타 4타점',
        },
        {
          category: 'win_contribution',
          rank: '2위',
          player: '홍창기',
          value: '+27.6% (08월18일)',
          detail: null,
        },
        {
          category: 'win_contribution',
          rank: '3위',
          player: '문보경',
          value: '+20.4% (07월26일)',
          detail: null,
        },
        { category: 'avg', rank: '1위', player: '홍창기', value: '0.336', detail: null },
        { category: 'avg', rank: '2위', player: '오스틴', value: '0.319', detail: null },
        { category: 'avg', rank: '3위', player: '김현수', value: '0.293', detail: null },
        { category: 'ops', rank: '1위', player: '오스틴', value: '0.974', detail: null },
        { category: 'ops', rank: '2위', player: '문보경', value: '0.861', detail: null },
        { category: 'ops', rank: '3위', player: '홍창기', value: '0.849', detail: null },
      ],
      teamRecord: null,
      starterAnalysis: {
        pitcher: {
          player: '임찬규',
          style: '우투우타',
          record: '시즌 10승 4패 VS 두산 3승 0패',
          era: 3.11,
          war: 3.02,
          games: 23,
          avgInnings: 6.0,
          // 한 칸만 비는 경우도 섞는다 — 투수 기록 안에서도 null 은 칸 단위다.
          qs: null,
          whip: 1.14,
        },
        pitches: [
          { type: '직구', usageRate: '42.7%', avgSpeed: '143.8km/h' },
          { type: '체인지업', usageRate: '31.5%', avgSpeed: '128.1km/h' },
          { type: '커브', usageRate: '25.8%', avgSpeed: '116.4km/h' },
        ],
      },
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
      recentLineup: [
        { order: 1, position: '우익수', player: '손아섭', war: 2.9 },
        { order: 2, position: '2루수', player: '박민우', war: 2.1 },
        { order: 3, position: '1루수', player: '데이비슨', war: 3.5 },
        { order: 4, position: '지명타자', player: '박건우', war: 1.8 },
        { order: 5, position: '3루수', player: '서호철', war: 0.7 },
        { order: 6, position: '유격수', player: '김주원', war: 1.3 },
        { order: 7, position: '좌익수', player: '권희동', war: 0.5 },
        { order: 8, position: '포수', player: '김형준', war: 1.0 },
        { order: 9, position: '중견수', player: '김성욱', war: 0.2 },
      ],
      /*
        🔴 **모르는 범주(`slg`)를 섞어 뒀다.**

        AI 가 범주를 늘리면 BE 를 거쳐 그대로 흘러온다. 화면은 던지지도 감추지도 말고
        **영문 원문을 라벨로** 써야 한다 — 죽거나 조용히 사라지는 것보다 낫다.
      */
      keyPlayers: [
        {
          category: 'win_contribution',
          rank: '1위',
          player: '손아섭',
          value: '+36.1% (08월14일)',
          detail: '5타수 3안타 2타점',
        },
        {
          category: 'win_contribution',
          rank: '2위',
          player: '데이비슨',
          value: '+25.7% (07월22일)',
          detail: null,
        },
        {
          category: 'win_contribution',
          rank: '3위',
          player: '박민우',
          value: '+18.3% (08월03일)',
          detail: null,
        },
        { category: 'avg', rank: '1위', player: '손아섭', value: '0.324', detail: null },
        { category: 'avg', rank: '2위', player: '박민우', value: '0.301', detail: null },
        { category: 'avg', rank: '3위', player: '박건우', value: '0.287', detail: null },
        { category: 'ops', rank: '1위', player: '데이비슨', value: '0.902', detail: null },
        { category: 'ops', rank: '2위', player: '손아섭', value: '0.858', detail: null },
        { category: 'ops', rank: '3위', player: '박건우', value: '0.796', detail: null },
        { category: 'slg', rank: '1위', player: '데이비슨', value: '0.551', detail: null },
      ],
      teamRecord: { era: 4.11, avg: 0.277, avgRunsScored: 5.1, avgRunsAllowed: 4.6 },
      starterAnalysis: {
        pitcher: {
          player: '구창모',
          style: '좌투좌타',
          record: '시즌 8승 5패 VS KT 2승 1패',
          era: 3.05,
          war: 2.94,
          games: 21,
          avgInnings: 5.9,
          qs: 13,
          whip: 1.12,
        },
        pitches: [
          { type: '직구', usageRate: '45.9%', avgSpeed: '147.0km/h' },
          { type: '슬라이더', usageRate: '30.2%', avgSpeed: '135.7km/h' },
          { type: '포크', usageRate: '23.9%', avgSpeed: '133.2km/h' },
        ],
      },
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
      recentLineup: [
        { order: 1, position: '중견수', player: '배정대', war: 1.5 },
        { order: 2, position: '유격수', player: '김상수', war: 1.0 },
        { order: 3, position: '1루수', player: '문상철', war: 2.4 },
        { order: 4, position: '지명타자', player: '강백호', war: 3.2 },
        { order: 5, position: '우익수', player: '로하스', war: 3.9 },
        { order: 6, position: '3루수', player: '황재균', war: 0.8 },
        { order: 7, position: '2루수', player: '오윤석', war: 0.4 },
        { order: 8, position: '포수', player: '장성우', war: 1.6 },
        { order: 9, position: '좌익수', player: '송민섭', war: null },
      ],
      keyPlayers: [
        {
          category: 'win_contribution',
          rank: '1위',
          player: '로하스',
          value: '+39.5% (08월06일)',
          detail: '4타수 2안타 3타점',
        },
        {
          category: 'win_contribution',
          rank: '2위',
          player: '강백호',
          value: '+26.8% (07월31일)',
          detail: null,
        },
        {
          category: 'win_contribution',
          rank: '3위',
          player: '문상철',
          value: '+17.2% (08월19일)',
          detail: null,
        },
        { category: 'avg', rank: '1위', player: '로하스', value: '0.315', detail: null },
        { category: 'avg', rank: '2위', player: '강백호', value: '0.298', detail: null },
        { category: 'avg', rank: '3위', player: '장성우', value: '0.271', detail: null },
        { category: 'ops', rank: '1위', player: '로하스', value: '0.943', detail: null },
        { category: 'ops', rank: '2위', player: '강백호', value: '0.869', detail: null },
        { category: 'ops', rank: '3위', player: '문상철', value: '0.788', detail: null },
        { category: 'slg', rank: '1위', player: '로하스', value: '0.572', detail: null },
      ],
      teamRecord: { era: 4.63, avg: 0.264, avgRunsScored: 4.5, avgRunsAllowed: 5.0 },
      starterAnalysis: {
        pitcher: {
          player: '고영표',
          style: '우언우타',
          record: '시즌 7승 8패 VS NC 1승 2패',
          era: 3.87,
          war: 2.15,
          games: 24,
          avgInnings: 5.6,
          qs: 11,
          whip: 1.27,
        },
        pitches: [
          { type: '직구', usageRate: '38.4%', avgSpeed: '138.5km/h' },
          { type: '체인지업', usageRate: '41.1%', avgSpeed: '124.8km/h' },
          { type: '슬라이더', usageRate: '20.5%', avgSpeed: '129.3km/h' },
        ],
      },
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
      /*
        취소된 경기라 **라인업·선발이 나오기 전에 멈췄다.** 팀 기록만 남는 모양이 자연스럽다.
        네 칸이 서로 독립이라는 것을 한 번 더 보여 주는 씨앗이기도 하다.
      */
      recentLineup: null,
      keyPlayers: null,
      teamRecord: { era: 5.14, avg: 0.251, avgRunsScored: 4.1, avgRunsAllowed: 5.6 },
      starterAnalysis: null,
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
      recentLineup: null,
      keyPlayers: null,
      teamRecord: { era: 4.82, avg: 0.269, avgRunsScored: 4.7, avgRunsAllowed: 5.3 },
      starterAnalysis: null,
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
      // 네 칸도 함께 비운다 — 새 블록 넷이 전부 접히는지 보는 씨앗이다.
      recentLineup: null,
      keyPlayers: null,
      teamRecord: null,
      starterAnalysis: null,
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
      recentLineup: null,
      keyPlayers: null,
      teamRecord: null,
      starterAnalysis: null,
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
 * | `58` | `STARTED` | 진행 중(7회**초**). 3초 갱신 (검증 1). **투구 좌표가 `null` 인 투구** 포함 |
 * | `57` | `BEFORE` | 경기 전. `rheb`·`lineups`·현재 타석이 전부 `null`. 선발만 예고돼 있다 |
 * | `56` | `RESULT` | 종료. **폴링이 멈추는 것을 본다** (검증 4). 승패투수·`winner` |
 * | `54` | `RESULT` | 끝난 경기. 사전 정보·결과 요약과 **같은 화면에 함께** 뜬다 |
 * | `55` | `STARTED` | 진행 중(5회**말**) — `58` 과 **타자·투수의 팀이 반대**다. CLOSED 노출 규칙(S15P21A503-656) |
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

    /* ── S15P21A503-774 ── */

    // 7회초라 타자는 원정(SSG), 투수는 홈(키움)이다.
    batterStats: {
      name: '최정',
      pcode: '76290',
      seasonAvg: '.287',
      todayLine: '3타수 1안타 1타점',
    },
    pitcherStats: {
      name: '안우진',
      pcode: '65890',
      seasonEra: '2.98',
      todayLine: '6이닝 2실점 7삼진',
    },
    currentBatterPcode: '76290',
    /*
      🔴 **세 번째 투구의 좌표가 `null` 이다.** PTS 를 주지 않는 구장·경기가 있어서 실제로
      자주 생긴다. 화면은 이 투구를 **목록에는 남기고 존에는 안 찍어야** 한다 — 목록에서까지
      빼면 투구 수가 카운트(2볼 1스트라이크)와 안 맞는다.
    */
    currentAtBatPitches: [
      {
        num: 1,
        result: 'B',
        resultText: '볼',
        stuff: '슬라이더',
        speedKmh: 133,
        x: -1.1,
        z: 2.1,
        topSz: 3.4,
        bottomSz: 1.6,
        stance: 'R',
      },
      {
        num: 2,
        result: 'S',
        resultText: '스트라이크',
        stuff: '직구',
        speedKmh: 148,
        x: 0.1,
        z: 2.7,
        topSz: 3.4,
        bottomSz: 1.6,
        stance: 'R',
      },
      {
        num: 3,
        result: 'B',
        resultText: '볼',
        stuff: '포크',
        speedKmh: 131,
        x: null,
        z: null,
        topSz: 3.4,
        bottomSz: 1.6,
        stance: 'R',
      },
    ],
    // 오래된 순이다 — recentPlays(최신순)와 방향이 반대인 것을 화면이 견디는지 본다.
    inningPlays: [
      {
        inning: 6,
        topBottom: 'bottom',
        texts: [
          '6회말 무사, 이용규 중전 안타로 출루',
          '6회말 2사 만루, 김혜성 볼넷으로 밀어내기 득점',
          '6회말 2사 만루, 이정후 중견수 뜬공으로 이닝 종료',
        ],
      },
      {
        inning: 7,
        topBottom: 'top',
        texts: [
          '7회초 무사, 박성한 3루수 땅볼 아웃',
          '7회초 1사 1루, 한유섬 볼넷으로 출루',
          '7회초 1사 1·3루, 최정 좌전 안타로 1루 주자 3루 진루',
        ],
      },
    ],
    lineups: {
      away: [
        { batOrder: 1, pos: '중', name: '최지훈', pcode: '76001', todayAvg: '.250', hitAb: '1-4' },
        { batOrder: 2, pos: '유', name: '박성한', pcode: '76002', todayAvg: '.333', hitAb: '1-3' },
        {
          batOrder: 3,
          pos: '좌',
          name: '에레디아',
          pcode: '76003',
          todayAvg: '.500',
          hitAb: '2-4',
        },
        { batOrder: 4, pos: '3', name: '최정', pcode: '76290', todayAvg: '.333', hitAb: '1-3' },
        { batOrder: 5, pos: '우', name: '한유섬', pcode: '76004', todayAvg: '.000', hitAb: '0-2' },
        { batOrder: 6, pos: '1', name: '오태곤', pcode: '76005', todayAvg: '.250', hitAb: '1-4' },
        { batOrder: 7, pos: '2', name: '김성현', pcode: '76006', todayAvg: null, hitAb: null },
        { batOrder: 8, pos: '포', name: '조형우', pcode: '76007', todayAvg: '.000', hitAb: '0-3' },
        { batOrder: 9, pos: '지', name: '하재훈', pcode: '76008', todayAvg: '.333', hitAb: '1-3' },
      ],
      home: [
        { batOrder: 1, pos: '중', name: '이용규', pcode: '65001', todayAvg: '.250', hitAb: '1-4' },
        { batOrder: 2, pos: '2', name: '김혜성', pcode: '65002', todayAvg: '.333', hitAb: '1-3' },
        { batOrder: 3, pos: '우', name: '이정후', pcode: '65003', todayAvg: '.250', hitAb: '1-4' },
        { batOrder: 4, pos: '1', name: '최주환', pcode: '65004', todayAvg: '.000', hitAb: '0-3' },
        { batOrder: 5, pos: '3', name: '송성문', pcode: '65005', todayAvg: '.500', hitAb: '2-4' },
        { batOrder: 6, pos: '유', name: '김휘집', pcode: '65006', todayAvg: '.000', hitAb: '0-3' },
        { batOrder: 7, pos: '포', name: '김재현', pcode: '65007', todayAvg: null, hitAb: null },
        { batOrder: 8, pos: '좌', name: '임지열', pcode: '65008', todayAvg: '.250', hitAb: '1-4' },
        { batOrder: 9, pos: '지', name: '이형종', pcode: '65009', todayAvg: '.333', hitAb: '1-3' },
      ],
    },
    awayRheb: { r: 3, h: 8, e: 0, b: 4 },
    homeRheb: { r: 2, h: 6, e: 1, b: 3 },
    awayStarter: '김광현',
    homeStarter: '안우진',
    // 진행 중이라 셋 다 비어 있다.
    winPitcher: null,
    losePitcher: null,
    winner: null,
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

    /*
      ── S15P21A503-774 ──

      🔴 **경기 전이라 거의 다 비어 있다.** 이 씨앗이 잡는 것:
        · `rheb` 가 `null` → 득점표에 **H·E·B 열이 아예 안 생긴다**
        · `batterStats`·`pitcherStats` 가 `null` → **현재 타석 영역이 접힌다**
        · `lineups` 가 `null` → **타순표만 접힌다** (다른 영역은 멀쩡해야 한다)

      선발은 **예고돼 있다** — 경기 전에도 그 줄이 뜨는지 본다.
    */
    batterStats: null,
    pitcherStats: null,
    currentBatterPcode: null,
    inningPlays: [],
    currentAtBatPitches: [],
    lineups: null,
    awayRheb: null,
    homeRheb: null,
    awayStarter: '곽빈',
    homeStarter: '임찬규',
    winPitcher: null,
    losePitcher: null,
    winner: null,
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

    /*
      ── S15P21A503-774 ──

      **끝난 경기라 현재 타석이 없다** — `batterStats`·`pitcherStats` 가 `null` 이고
      투구 배열도 비어 있다. 진행 중(`58`)과 같은 코드가 이 상태에서도 안 깨지는지 본다.

      승패투수와 `winner` 는 **여기서만 채워진다** (경기가 끝나야 오는 값).
    */
    batterStats: null,
    pitcherStats: null,
    currentBatterPcode: null,
    inningPlays: [
      {
        inning: 9,
        topBottom: 'top',
        texts: ['9회초 2사 2루, 구자욱 좌중간 2루타로 추가 득점'],
      },
      {
        inning: 9,
        topBottom: 'bottom',
        texts: ['9회말 1사, 김도영 삼진', '9회말 2사 1루, 나성범 유격수 땅볼로 경기 종료'],
      },
    ],
    currentAtBatPitches: [],
    lineups: {
      away: [
        { batOrder: 1, pos: '중', name: '김지찬', pcode: '55001', todayAvg: '.250', hitAb: '1-4' },
        { batOrder: 2, pos: '우', name: '구자욱', pcode: '55002', todayAvg: '.500', hitAb: '2-4' },
        {
          batOrder: 3,
          pos: '1',
          name: '르윈디아즈',
          pcode: '55003',
          todayAvg: '.250',
          hitAb: '1-4',
        },
      ],
      home: [
        { batOrder: 1, pos: '좌', name: '최형우', pcode: '56001', todayAvg: '.250', hitAb: '1-4' },
        { batOrder: 2, pos: '3', name: '김도영', pcode: '56002', todayAvg: '.000', hitAb: '0-4' },
        { batOrder: 3, pos: '우', name: '나성범', pcode: '56003', todayAvg: '.333', hitAb: '1-3' },
      ],
    },
    awayRheb: { r: 5, h: 11, e: 0, b: 3 },
    homeRheb: { r: 4, h: 9, e: 2, b: 5 },
    awayStarter: '원태인',
    homeStarter: '양현종',
    winPitcher: '원태인',
    losePitcher: '양현종',
    winner: 'AWAY',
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

    /*
      ── S15P21A503-774 ──

      5회**말**이라 `58`(초)과 **타자·투수의 팀이 반대**다 — 타자는 홈(한화), 투수는
      원정(롯데). 화면이 초/말로 팀을 뒤집어 읽지 않고 응답이 준 대로 쓰는지 본다.

      ⚠️ 여기서는 **투구 좌표가 전부 있다.** 좌표가 빠지는 경우는 `58` 이 잡는다.
    */
    batterStats: {
      name: '문현빈',
      pcode: '77001',
      seasonAvg: '.301',
      todayLine: '2타수 1안타 1타점',
    },
    pitcherStats: { name: '박세웅', pcode: '78001', seasonEra: '3.87', todayLine: '4이닝 4실점' },
    currentBatterPcode: '77001',
    currentAtBatPitches: [
      {
        num: 1,
        result: 'S',
        resultText: '스트라이크',
        stuff: '직구',
        speedKmh: 145,
        x: 0.2,
        z: 2.5,
        topSz: 3.3,
        bottomSz: 1.5,
        stance: 'L',
      },
      {
        num: 2,
        result: 'F',
        resultText: '파울',
        stuff: '커브',
        speedKmh: 119,
        x: -0.4,
        z: 2.2,
        topSz: 3.3,
        bottomSz: 1.5,
        stance: 'L',
      },
      {
        num: 3,
        result: 'B',
        resultText: '볼',
        stuff: '체인지업',
        speedKmh: 128,
        x: 1.3,
        z: 1.2,
        topSz: 3.3,
        bottomSz: 1.5,
        stance: 'L',
      },
    ],
    inningPlays: [
      {
        inning: 4,
        topBottom: 'bottom',
        texts: ['4회말 무사, 노시환 좌월 솔로 홈런'],
      },
      {
        inning: 5,
        topBottom: 'top',
        texts: ['5회초 2사 1루, 전준우 삼진'],
      },
      {
        inning: 5,
        topBottom: 'bottom',
        texts: ['5회말 1사, 채은성 좌익수 뜬공 아웃', '5회말 2사 2루, 문현빈 우전 안타로 1점 추가'],
      },
    ],
    lineups: {
      away: [
        { batOrder: 1, pos: '좌', name: '전준우', pcode: '78002', todayAvg: '.000', hitAb: '0-3' },
        { batOrder: 2, pos: '2', name: '고승민', pcode: '78003', todayAvg: '.333', hitAb: '1-3' },
        { batOrder: 3, pos: '1', name: '나승엽', pcode: '78004', todayAvg: '.500', hitAb: '1-2' },
      ],
      home: [
        { batOrder: 1, pos: '중', name: '문현빈', pcode: '77001', todayAvg: '.500', hitAb: '1-2' },
        { batOrder: 2, pos: '3', name: '노시환', pcode: '77002', todayAvg: '.333', hitAb: '1-3' },
        { batOrder: 3, pos: '지', name: '채은성', pcode: '77003', todayAvg: '.000', hitAb: '0-3' },
      ],
    },
    awayRheb: { r: 2, h: 5, e: 1, b: 2 },
    homeRheb: { r: 4, h: 7, e: 0, b: 3 },
    awayStarter: '박세웅',
    homeStarter: '류현진',
    winPitcher: null,
    losePitcher: null,
    winner: null,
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

    /*
      ── S15P21A503-774 ──

      사전 정보·결과 요약과 **한 화면에 같이 뜨는 번호**라, 세 영역이 나란히 놓였을 때
      길이가 어떤지 여기서 본다.

      승패투수는 `RESULT_SUMMARY_SEEDS['54']` 의 문단(*"선발 구창모는 6이닝 3실점"*)과
      어긋나지 않게 맞춘다.
    */
    batterStats: null,
    pitcherStats: null,
    currentBatterPcode: null,
    inningPlays: [
      { inning: 8, topBottom: 'top', texts: ['8회초 1사 1·3루, 박건우 우전 적시타로 2점 추가'] },
      {
        inning: 9,
        topBottom: 'top',
        texts: ['9회초 2사 2루, 손아섭 우중간 2루타로 추가 득점'],
      },
      {
        inning: 9,
        topBottom: 'bottom',
        texts: [
          '9회말 1사, 강백호 좌전 안타로 출루',
          '9회말 2사 1·2루, 황재균 중견수 뜬공으로 경기 종료',
        ],
      },
    ],
    currentAtBatPitches: [],
    lineups: {
      away: [
        { batOrder: 1, pos: '우', name: '손아섭', pcode: '54001', todayAvg: '.600', hitAb: '3-5' },
        { batOrder: 2, pos: '2', name: '박민우', pcode: '54002', todayAvg: '.250', hitAb: '1-4' },
        { batOrder: 3, pos: '1', name: '데이비슨', pcode: '54003', todayAvg: '.250', hitAb: '1-4' },
        { batOrder: 4, pos: '지', name: '박건우', pcode: '54004', todayAvg: '.500', hitAb: '2-4' },
      ],
      home: [
        { batOrder: 1, pos: '중', name: '배정대', pcode: '52001', todayAvg: '.250', hitAb: '1-4' },
        { batOrder: 2, pos: '유', name: '김상수', pcode: '52002', todayAvg: '.000', hitAb: '0-4' },
        { batOrder: 3, pos: '1', name: '문상철', pcode: '52003', todayAvg: '.333', hitAb: '1-3' },
        { batOrder: 4, pos: '지', name: '강백호', pcode: '52004', todayAvg: '.500', hitAb: '2-4' },
      ],
    },
    awayRheb: { r: 6, h: 12, e: 0, b: 4 },
    homeRheb: { r: 4, h: 9, e: 1, b: 3 },
    awayStarter: '구창모',
    homeStarter: '고영표',
    winPitcher: '구창모',
    losePitcher: '고영표',
    winner: 'AWAY',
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

/**
 * 🔴 **경기가 붙어 있지 않은 유일한 목업 이벤트** (S15P21A503-799). 관리자가 손으로 만든
 * 이벤트를 재현하는 자리이고, 정본은 `mockBettingEventsAdapter` 의 id `59`
 * (`gameStatus: null`)다 — 그쪽에서 번호가 바뀌면 여기도 바꾼다. 위 표의 씨앗 키와 같은 규칙.
 *
 * 🔴 **연결 여부를 `SEEDS` 로 답하지 않는다.** 그 씨앗이 답하는 것은 *사전 정보가
 * 채워졌는가*라 **질문이 다르다** — 씨앗이 없는 `55` 는 경기가 붙어 있는데 사전 정보만 없는
 * 자리다(위 표 마지막 줄). 씨앗으로 답하면 `55` 가 `hasGame: false` 가 되어 **목업에서만
 * 고정 질문 창이 열린다.**
 */
const NO_GAME_EVENT_ID = '59'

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

  /**
   * 경기 연결 여부 목업 (S15P21A503-799).
   *
   * ⚠️ **404 갈래가 없다.** 없는 이벤트는 실서버에서만 404 이고, 목업 도크는 목록에 있는
   * 이벤트에서만 이 값을 묻는다. 없는 갈래를 흉내 내려고 씨앗 표를 하나 더 만들 이유가 없다.
   */
  async getAiAvailability(eventId: string): Promise<AiAvailability> {
    await delay()

    return parseAiAvailability({ hasGame: eventId !== NO_GAME_EVENT_ID })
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

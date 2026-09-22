/**
 * @file FallbackAiAdapter
 * @description AI 서버 없이도 백엔드가 뜨고 e2e 가 돌게 하는 AiPort 어댑터. 고정된 안전 응답을 돌려준다.
 */

import {
  AiError,
  type AiAnswer,
  type AiPort,
  type DailySchedule,
  type FetchPregameBriefParams,
  type FetchScheduleParams,
  type GameRecap,
  type PregameBrief,
  type PregameTeamBrief,
} from '../ai.port';

/**
 * 뉴스 요약이 없을 때의 문구.
 *
 * AI 서버가 뉴스를 못 찾았을 때 주는 문구와 **같은 값**이다
 * (`ai/server/src/kbo_ai_server/services/news_extraction_service.py` 의
 * `extract_team_info`). 화면에 이미 나올 수 있는 문구라 여기서 새 문구를 만들지 않는다.
 *
 * 전적 두 칸에는 이런 상수가 없다 — S15P21A503-518 이후 AI 가 `null` 을 주므로 여기서도
 * `null` 이다.
 */
const NO_NEWS = '관련 뉴스 없음';

/**
 * 근거가 부족할 때 AI 가 주는 보류 문구.
 *
 * `ai/server/src/kbo_ai_server/services/qna_service.py` 의 `_INSUFFICIENT_RESPONSE` 와
 * **같은 값**이다. 여기서 새 문구를 만들지 않는다 — 화면에 이미 나올 수 있는 문장이다.
 */
const INSUFFICIENT_ANSWER =
  '죄송하지만 현재 제공되는 데이터로는 확인이 어렵습니다.';

/**
 * 고정 응답 AI 어댑터.
 *
 * **복기(`createRecap`) 하나를 빼고는 던지지 않는다.** `mock` 체인 어댑터들과 같은 판단이다 —
 * `mock-finality.adapter.ts` 의
 * *"기본이 `FINAL` 인 것이 mock 에서 옳다. 기본을 `PENDING` 으로 두면 로컬 개발에서 충전이
 * 영원히 확정되지 않는다"* 와 같은 자리다. 여기서 던지면 `AI_ADAPTER=fallback` 인 로컬에서
 * `ai_contents` 에 아무것도 생기지 않아, 그것을 읽는 S15P21A503-182 를 붙여 볼 수 없다.
 *
 * 예측·추천 표현이 섞일 여지도 없다 — 전부 고정값이다 (CLAUDE.md §7 의 AI 불변식).
 */
export class FallbackAiAdapter implements AiPort {
  fetchPregameBrief(params: FetchPregameBriefParams): Promise<PregameBrief> {
    return Promise.resolve({
      away: emptyTeamBrief(params.awayTeam),
      home: emptyTeamBrief(params.homeTeam),
    });
  }

  /**
   * 빈 일정을 돌려준다 (S15P21A503-490).
   *
   * **사전 정보와 판단이 갈리는 자리다.** 위쪽은 팀명이 인자로 들어오니 "그 경기의 값 없음"
   * 을 흉내낼 수 있지만, 일정은 **경기 목록 자체가 응답**이라 흉내내려면 없는 팀·없는 경기를
   * 지어내야 한다. 그러면 로컬에서 본 `kbo_games` 가 실제와 다르고, 시드 스크립트가 할 일을
   * 어댑터가 하게 된다.
   *
   * `games: []` 는 **휴식일과 같은 모양**이라 워커가 이미 정상 경로로 다루는 값이다
   * (`AI_ADAPTER=fallback` 인 로컬은 "매일이 휴식일" 인 셈이다). 실제 경기로 뒤를
   * 붙여 보려면 `AI_ADAPTER=http` 로 두고 `ai` 컨테이너를 띄운다.
   */
  fetchSchedule(params: FetchScheduleParams): Promise<DailySchedule> {
    return Promise.resolve({ date: params.date, games: [] });
  }

  /**
   * **이 어댑터에서 유일하게 던진다** (S15P21A503-494).
   *
   * 위 셋과 판단이 갈리는 이유는 **복기에 "값 없음" 모양이 없기** 때문이다. 사전 정보는 빈
   * 팀 정보를 흉내낼 수 있고 일정은 `games: []` 가 휴식일과 같은 모양이지만, `summary` 는
   * 필수 문자열이라 무엇을 넣든 **지어낸 문장**이다. 그리고 그 문장은 `ai_contents` 에
   * 이벤트당 한 번 쓰이고 **영구히 남는다** — AI 가 스크래퍼의 실패 안내 문구를 200 대신
   * 502 로 바꿔 주는(S15P21A503-499) 이유를 어댑터가 되살리는 셈이 된다.
   *
   * 실제로는 **닿지 않는 경로다.** 위 `fetchSchedule` 이 `games: []` 를 주므로
   * `AI_ADAPTER=fallback` 인 로컬에서 복기 생성 잡은 후보를 하나도 판정하지 못한다.
   * 실제 요약을 붙여 보려면 `AI_ADAPTER=http` 로 두고 `ai` 컨테이너를 띄운다.
   */
  createRecap(): Promise<GameRecap> {
    return Promise.reject(
      new AiError(
        'AI 서버 없이는 경기 복기를 만들 수 없다 (AI_ADAPTER=fallback)',
      ),
    );
  }

  /**
   * 질문을 보지 않고 보류 문구를 돌려준다.
   *
   * **`isGuardrailTriggered` 는 `false` 다.** 가드레일에 걸린 것이 아니라 **AI 서버가 없어서**
   * 답하지 못한 것이라, `true` 로 주면 화면이 "답하지 않기로 했다"로 잘못 읽는다
   * (`AiAnswer.isGuardrailTriggered` 주석).
   */
  // 질문을 보지 않으므로 인자를 받지 않는다. `AiPort` 를 통해 부르는 쪽은 계약대로
  // 인자를 넘기면 되고, 여기서 받아만 두면 미사용 인자로 린트에 걸린다.
  askQuestion(): Promise<AiAnswer> {
    return Promise.resolve({
      answer: INSUFFICIENT_ANSWER,
      isGuardrailTriggered: false,
    });
  }
}

/**
 * 받은 팀명만 그대로 싣고 나머지는 비운다.
 *
 * **실제 AI 응답의 "값 없음" 모양을 그대로 흉내낸다.** 여기서 문자열을 주면
 * `AI_ADAPTER=fallback` 인 로컬에서는 `null` 분기가 한 번도 안 밟혀, 그 분기를 붙이는
 * S15P21A503-492 를 로컬에서 확인할 수 없다.
 *
 * ⚠️ **전적 두 칸만 예외로 값을 준다** (S15P21A503-549). 수집 처리기가 `recentForm` 이
 * 양 팀 다 비면 저장을 막게 되어, 여기를 `null` 로 두면 `AI_ADAPTER=fallback` 인 로컬에
 * `ai_contents` 가 **한 줄도 안 쌓인다** — 이 어댑터의 존재 이유(AI 없이도 그것을 읽는
 * -182 를 붙여 본다)가 그대로 깨진다. `headToHead` 는 판정 대상이 아니지만 화면의
 * "상대 전적" 을 로컬에서 눈으로 보려고 같이 채운다. 나머지 칸은 `null` 그대로라
 * -522 가 노린 "로컬에서도 `null` 분기를 밟는다" 는 여덟 칸으로 유지된다.
 */
function emptyTeamBrief(team: string): PregameTeamBrief {
  return {
    team,
    rank: null,
    wins: null,
    losses: null,
    draws: null,
    winRate: null,
    gamesBehind: null,
    newsSummary: NO_NEWS,
    recentForm: '최근 5경기 3승 2패',
    headToHead: '4승 0무 2패',
    // S15P21A503-597 의 네 칸. `null` 이다 — AI 도 오늘 경기를 못 찾으면 여기를 비워
    // 보낸다. 지어낼 값이 없다.
    recentLineup: null,
    keyPlayers: null,
    teamRecord: null,
    starterAnalysis: null,
  };
}

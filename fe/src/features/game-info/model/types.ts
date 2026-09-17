// 경기 사전 정보. 계약 정본은 `docs/ai_api_contract.md` §2-1 이다 (S15P21A503-515 · -522).
//
// 🔴 **값을 숫자로 바꾸지 않는다.** 순위·승패·승률·게임차가 전부 문자열로 온다. BE 도
// 파싱하지 않고 흘리며, 표기를 바꾸면 AI 쪽 변경과 어긋난다고 계약서가 못박았다.

/** 한 팀의 사전 정보. `away`·`home` 이 **같은 모양**이라 화면이 대칭으로 그릴 수 있다. */
export type PregameTeamBrief = {
  /** 축약 팀명(`"두산"`). AI 가 정규화한 값이다. */
  team: string
  rank: string | null
  wins: string | null
  losses: string | null
  draws: string | null
  /**
   * **승률**이다 (`"0.533"`).
   *
   * 🔴 중계 응답(`GET .../relay`)에도 `winRate` 가 있는데 **그건 승리 확률(0~100 숫자)** 이다.
   * 뜻이 완전히 다르므로 두 값을 같은 자리에서 다루지 않는다.
   */
  winRate: string | null
  gamesBehind: string | null
  /**
   * 뉴스 기반 3~5문장 요약.
   *
   * 🔴 **이 칸만 `null` 이 오지 않는다.** 없으면 `"관련 뉴스 없음"` 문자열이다 — `null`
   * 체크로 거르면 화면에 그대로 뜬다.
   *
   * ⚠️ 함정 하나 더: **LLM 생성이 실패하면 뉴스 기사 제목이 그대로 온다.** 요약이 와야 할
   * 자리에 헤드라인이 오는 것이고 **받는 쪽에서 구분할 방법이 없다**(계약서 §2-1).
   * 구분하려 시도하지 않는다.
   */
  newsSummary: string
  /** `"최근 5경기 3승 2패"` — 경기 수가 앞에 붙는다. 없으면 `null`. */
  recentForm: string | null
  /** `"8승 0무 4패"` — **승-무-패 순서다.** 흔히 쓰는 승-패-무가 아니다. 없으면 `null`. */
  headToHead: string | null
}

export type PregameBrief = {
  gameId: string
  /** 이 정보를 만든 시각(ISO UTC). 화면이 "N시간 전 기준" 으로 쓴다. */
  generatedAt: string
  away: PregameTeamBrief
  home: PregameTeamBrief
}

/**
 * 사전 정보 조회 실패 중 **영역만 접으면 되는** 경우 (404 `PREGAME_BRIEF_NOT_READY`).
 *
 * 이벤트 자체가 없는 404(`NOT_FOUND`)와 구분한다 — 그쪽은 상세 화면 전체의 문제라
 * 이 영역이 처리할 일이 아니다 (계약서 §3).
 */
export const PREGAME_BRIEF_NOT_READY = 'PREGAME_BRIEF_NOT_READY'

/* ─────────────────────────────────────────────────────────────────────────────
   경기 종료 후 요약 (S15P21A503-582). 사전 정보와 같은 AI 도메인이라 한 파일에 둔다.
   ───────────────────────────────────────────────────────────────────────────── */

/**
 * 경기가 끝난 뒤의 요약. **이벤트마다 하나**다.
 *
 * ⚠️ 🔴 **식별자가 `eventId` 다.** 사전 정보({@link PregameBrief})는 `gameId` 를 싣는데,
 * 사전 정보는 **경기마다 하나**이고 이 요약은 **이벤트마다 하나**라 키가 다르다. 두 응답을
 * 같은 모양으로 보고 `gameId` 를 찾으면 없다.
 */
export type ResultSummary = {
  eventId: string
  /**
   * 요약을 **만든** 시각(ISO UTC). 요청 시각이 아니다.
   *
   * 생성이 경기 다음 날 자정 워커(S15P21A503-494)라서 경기 종료와 이 값 사이에 몇 시간이
   * 벌어진다 — 화면이 "N시간 전 기준" 으로 쓸 때 그 간격이 정상이다.
   */
  generatedAt: string
  /**
   * 🔴 **3~5문장 한 문단이고 구조가 없다.** 화면은 이 문자열을 **그대로** 문단으로 쓴다.
   *
   * 자르거나 요약하거나 일부만 강조하지 않는다 — AI 가 양 팀에 균형을 맞춰 쓴 문장이라
   * 프론트가 손대면 그 균형이 깨진다 (`ai/CLAUDE.md`).
   */
  summary: string
}

/**
 * 요약 조회 실패 중 **영역만 접으면 되는** 경우 (404 `RESULT_SUMMARY_NOT_READY`).
 *
 * 이벤트 자체가 없는 404(`NOT_FOUND`)와 구분한다 — 그쪽은 상세 화면 전체의 문제다.
 * 사전 정보의 {@link PREGAME_BRIEF_NOT_READY} 와 같은 모양이다.
 *
 * 🔴 **이 코드가 "기다리면 생긴다" 를 보장하지 않는다.** 서버는 *아직 생성 전*과 *생성에
 * 실패해 영원히 없음*을 **의도적으로 구분하지 않는다** — 실패한 요약은 저장되지 않고
 * 재시도도 하지 않기 때문이다(S15P21A503-494). 프론트도 구분할 근거가 없다.
 */
export const RESULT_SUMMARY_NOT_READY = 'RESULT_SUMMARY_NOT_READY'

/* ─────────────────────────────────────────────────────────────────────────────
   질의응답 (계약 §2-2). 사전 정보와 같은 AI 도메인이라 한 파일에 둔다.
   ───────────────────────────────────────────────────────────────────────────── */

/** 질의 인자. */
export type AskQuestionParams = {
  /** 1~1000자. 빈 문자열은 부를 이유가 없어 화면에서 막는다. */
  question: string
  /**
   * 어느 경기 화면에서 물었는가. **경기 상세에서만 채워진다.**
   *
   * 🔴 **답변 내용에는 영향을 주지 않는다.** AI 의 `/qna` 는 `game_id` 를 선언만 해 두고
   * 읽지 않고, BE 도 보내지 않는다(`http-ai.adapter.ts`). 이 값이 가르는 것은 **어느 경로로
   * 부를 것인가** 하나다 — 지금 BE 에 이벤트에 묶이지 않은 경로가 없기 때문이다.
   * 요청은 `fe/docs/api/ai-questions-global-endpoint.md` 로 넣어 두었다.
   */
  eventId?: string
}

/** 질의 결과. **서버에 아무것도 저장되지 않는다.** */
export type AiAnswer = {
  /** **항상 채워져 있다** — 빈 문자열이 오지 않는다. */
  answer: string
  /**
   * 가드레일이 걸려 정형 응답이 나갔는가.
   *
   * 유도성 질문(`"누가 이길 것 같아?"`) · 입력 검증 거부(욕설·과도한 길이) · 생성 답변의
   * 금지 표현 감지 셋 중 하나다. **오류가 아니다** — 화면은 이 값으로 "답을 못 한 것" 과
   * "답하지 않기로 한 것" 을 구분한다.
   */
  isGuardrailTriggered: boolean
}

/** 질문 길이 상한. BE `AiQuestionRequestDto` 의 `@Length(1, 1000)` 과 같은 값이다. */
export const QUESTION_MAX_LENGTH = 1000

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
  /**
   * 최근 라인업(타순 순). **9개 고정이 아니다** — 크롤링된 만큼 오고 **양 팀 개수가 달라도
   * 정상**이다. 그래서 위 비교표처럼 3열 대칭으로 못 그린다.
   */
  recentLineup: PregameLineupEntry[] | null
  /**
   * 타자 승리기여·타율·OPS 상위 3명씩 (팀당 9명).
   *
   * 🔴 **한쪽만 있는 상태가 오지 않는다.** 양 팀 개수가 어긋나면 BE 가 양쪽 다 `null` 로
   * 만든다 — 한쪽만 보여 주면 비교가 그 팀 쪽으로 기울기 때문이다. 아래 세 칸과 다르다.
   */
  keyPlayers: PregameKeyPlayer[] | null
  /** 팀 전력비교. 넷 다 **숫자**다. */
  teamRecord: PregameTeamRecord | null
  /**
   * 오늘 선발투수 기록과 구종.
   *
   * ⚠️ **`newsSummary` 문장 안의 선발투수 언급과 출처가 다르다.** 둘이 어긋날 수 있고 BE 가
   * 맞추지 않는다 — 화면도 맞추려 들지 않는다.
   */
  starterAnalysis: PregameStarterAnalysis | null
}

/**
 * 🔴 **위 네 칸 중 `keyPlayers` 를 뺀 셋은 서로 독립으로 `null` 이다.**
 *
 * AI 가 게임센터 탭을 순서대로 눌러 모으는데 탭마다 성공 여부가 갈려서, 셋 중 하나만 비고
 * 나머지는 차 있는 응답이 **정상 경로로** 나온다. "하나가 비면 나머지도 빈다" 고 가정하고
 * 묶어서 처리하면 안 된다.
 */

/** 라인업 한 줄. */
export type PregameLineupEntry = {
  order: number
  position: string
  player: string
  /** 시즌 WAR. **숫자다** — 순위 칸들과 달리 AI 가 JSON number 로 준다. */
  war: number | null
}

/** 키플레이어 한 명. */
export type PregameKeyPlayer = {
  /**
   * `win_contribution` · `avg` · `ops` 셋 중 하나. **영문 그대로 온다** —
   * 한국어 라벨은 화면이 정한다 (BE 가 표시 문구를 지어내지 않는다).
   *
   * ⚠️ **모르는 값이 올 수 있다.** AI 가 범주를 늘리면 그대로 흘러온다.
   */
  category: string
  /** ⚠️ **`"1위"` 다 — `"1"` 이 아니다.** 팀 순위(`rank`, `"3"`)와 표기가 다르다. */
  rank: string
  player: string
  /**
   * 범주별 수치. **범주마다 모양이 다르다** — `win_contribution` 은 날짜가 붙고
   * (`"+41.0% (07월19일)"`), `avg`·`ops` 는 숫자 문자열만(`"0.308"`)이다.
   *
   * 🔴 **파싱하지 않는다.** 두 모양을 한 규칙으로 읽으려 들면 표기 변경에 조용히 깨진다.
   */
  value: string | null
  /** `win_contribution` **1위에만** 붙는 그날 기록. 그 외에는 항상 `null`. */
  detail: string | null
}

/** 팀 전력비교. */
export type PregameTeamRecord = {
  era: number | null
  avg: number | null
  avgRunsScored: number | null
  avgRunsAllowed: number | null
}

/** 선발투수 시즌 기록. */
export type PregamePitcherRecord = {
  player: string | null
  /** 투타 유형(`"우투우타"`). */
  style: string | null
  /**
   * 시즌 성적과 상대팀 통산이 **한 문자열**이다 (`"시즌 3승 9패 VS 삼성 1패"`).
   *
   * 🔴 **쪼개지 않는다.** BE 가 안 쪼갠 것을 화면이 파싱하면 표기 변경에 조용히 깨진다.
   */
  record: string | null
  era: number | null
  war: number | null
  games: number | null
  avgInnings: number | null
  qs: number | null
  whip: number | null
}

/** 구종 하나. `usageRate`·`avgSpeed` 는 **단위가 붙은 문자열**이다 (`"35.2%"` · `"145.3km/h"`). */
export type PregamePitchKind = {
  type: string
  usageRate: string
  avgSpeed: string
}

/** 오늘 선발투수 전력분석. */
export type PregameStarterAnalysis = {
  pitcher: PregamePitcherRecord
  /**
   * 구종 목록. 개수는 투수마다 다르다.
   *
   * 🔴 **빈 배열과 바깥 `null` 은 다른 뜻이다.** 여기가 `[]` 면 *"구종 정보만 없음"* 이고
   * (투수 기록은 `pitcher` 에 있다), `starterAnalysis` 자체가 `null` 이면 *"선발투수 정보가
   * 아예 없음"* 이다. 같이 처리하면 투수 기록까지 사라진다.
   */
  pitches: PregamePitchKind[]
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
  /** 1~50자. 빈 문자열은 부를 이유가 없어 화면에서 막는다. */
  question: string
  /**
   * 어느 경기에 대해 묻는가.
   *
   * 🔴 **필수다. 타입이 "경기 상세에서만 부른다" 를 강제한다.** 이벤트에 묶이지 않은 전역
   * 경로는 열지 않기로 정리됐고(`fe/docs/chatbot-screen-modes.md` §2), 다른 화면의 챗봇은
   * BE 가 서빙하는 고정 질문을 쓴다.
   *
   * 🔴 **답변 내용을 가른다.** BE 가 이 값으로 `kbo_games.id` 를 찾아 AI 에 넘기고, 그 경기의
   * 사전요약이 근거 맨 앞에 꽂힌다(S15P21A503-719). 세션 키도 `userId`+`eventId` 다(`-674`).
   * *"경로만 가르고 답변에는 영향이 없다"* 는 `-719` 이전의 이야기다.
   */
  eventId: string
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

/**
 * 질문 길이 상한.
 *
 * **BE·AI 와 같은 값이어야 한다** (S15P21A503-859). BE `AiQuestionRequestDto` 의
 * `@Length(1, 50)` · AI `guardrails/input_filter.py` 의 `MAX_QUESTION_LENGTH` 와 셋이
 * 같이 움직인다 — 여기가 더 크면 **다 쓰고 보낸 뒤에** 거부당하고, 더 작으면 AI 가 답할 수
 * 있는 질문을 화면이 막는다.
 */
export const QUESTION_MAX_LENGTH = 50

/* ─────────────────────────────────────────────────────────────────────────────
   경기 연결 여부 (S15P21A503-814). 칸 하나짜리지만 같은 AI 도메인이라 여기 둔다.
   ───────────────────────────────────────────────────────────────────────────── */

/**
 * 이 이벤트에 KBO 경기가 붙어 있는가.
 *
 * `GET /betting-events/{id}` 응답의 `game !== null` 과 **같은 값**이다. 같은 사실을 주는
 * 경로가 따로 있는 이유는 비용이다 — 상세 조회는 풀 집계에 선택지마다의 `eth_call` 까지
 * 태우는 **가장 무거운 읽기**인데, 챗봇 도크는 불리언 하나만 필요하다 (S15P21A503-799).
 *
 * ⚠️ **`false` 는 오류가 아니라 답이다.** 관리자가 손으로 만든 이벤트라는 뜻이고 200 으로
 * 온다 — 같은 경우를 404 로 합치는 사전 정보·사후 요약과 **다르다.**
 */
export type AiAvailability = {
  hasGame: boolean
}

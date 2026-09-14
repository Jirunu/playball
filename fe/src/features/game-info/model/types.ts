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

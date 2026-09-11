/**
 * @file AiPort
 * @description AI 서버 연동 포트 인터페이스. 경기 사전 정보 조회 계약과 실패 예외를 정의한다.
 */

/** 한 팀의 사전 정보. 값은 AI 가 준 문자열 그대로다 — BE 는 숫자로 파싱하지 않는다. */
export interface PregameTeamBrief {
  /** AI 가 정규화한 축약 팀명 ("두산") */
  team: string;
  rank: string | null;
  wins: string | null;
  losses: string | null;
  draws: string | null;
  /** 승률 */
  winRate: string | null;
  /** 게임차 */
  gamesBehind: string | null;
  /**
   * 뉴스 기반 요약.
   *
   * **이 칸만 값이 없어도 `null` 이 아니다** — AI 가 `"관련 뉴스 없음"` 문자열을 준다.
   * LLM 생성이 실패하면 요약 대신 **뉴스 기사 제목이 그대로** 오기도 해서, 값 없음이
   * `null` 하나로 표현되지 않는다 (S15P21A503-518 이 범위에서 뺀 이유).
   */
  newsSummary: string;
  /** 최근 5경기 전적 ("최근 5경기 3승 2패"). 스크래퍼에 기록이 없으면 `null` */
  recentForm: string | null;
  /** 상대 팀과의 맞대결 전적 ("4승 0무 2패"). 맞대결 기록이 없으면 `null` */
  headToHead: string | null;
}

/**
 * 한 경기의 사전 정보.
 *
 * AI 는 `a`/`b` 로 주지만 여기서는 **원정/홈**이다. 어댑터가 보낼 때 `awayTeam → team_a`,
 * `homeTeam → team_b` 로 맞추고 받을 때 되돌린다. 호출자가 a/b 가 누구였는지 다시 따지지
 * 않게 하려는 것이다 (`clients/README.md` — 정규화는 어댑터 안에서 끝낸다).
 */
export interface PregameBrief {
  away: PregameTeamBrief;
  home: PregameTeamBrief;
}

/** 사전 정보 조회 인자. 팀명은 `kbo_games` 에 저장된 값을 그대로 넘긴다. */
export interface FetchPregameBriefParams {
  awayTeam: string;
  homeTeam: string;
}

export interface AiPort {
  /**
   * 한 경기의 사전 정보를 받아온다.
   *
   * @throws {AiError} 연결 실패 · 타임아웃 · AI 오류 응답 · 응답 형식 불일치
   */
  fetchPregameBrief(params: FetchPregameBriefParams): Promise<PregameBrief>;
}

/**
 * AI 연동 실패.
 *
 * **`chain` 포트들과 달리 `failure` 분류가 없다** (S15P21A503-504 §7-3). 지금 이 포트를
 * 부르는 곳은 사전 정보 수집 잡 하나뿐이고, 연결 실패든 404(모르는 팀명)든 5xx 든
 * **대응이 전부 같다** — 저장하지 않고 다음 실행에 다시 시도한다. 분기하지 않는 값으로
 * 분류를 만들지 않는다.
 *
 * 진단은 `message` 로 갚는다 — 상태 코드와 응답 본문 앞부분이 담겨 로그만 보고 구분된다.
 * 실패를 HTTP 응답 코드로 바꿔야 하는 S15P21A503-182(챗봇)가 분류를 더할 자리다.
 */
export class AiError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'AiError';
  }
}

/** AiPort DI 토큰 */
export const AI_PORT = Symbol('AI_PORT');

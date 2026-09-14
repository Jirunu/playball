/**
 * @file AiPort
 * @description AI 서버 연동 포트 인터페이스. 경기 사전 정보 조회·질의응답 계약과 실패 예외를 정의한다.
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

/** 일정 한 경기 (S15P21A503-490). */
export interface ScheduleGame {
  awayTeam: string;
  homeTeam: string;
  /**
   * 시작 시각. **취소·시각 미정이면 `null` 이다** — AI 가 스크래퍼의 `time` 이 비었거나
   * `HH:MM` 이 아니면 비워서 준다 (`routers/schedule.py` 의 `_to_starts_at`).
   */
  startsAt: Date | null;
  /**
   * 경기 상태. **`KboGameStatus` 로 좁히지 않는다.**
   *
   * AI 의 변환표는 `예정`·`완료`·`취소` 3종뿐이고 모르는 값은 한글 원본을 그대로
   * 통과시킨다(`_STATUS_KO_TO_EN.get(s, s)`). 여기서 타입을 좁히면 그 한글이 타입 시스템
   * 안에서 `KboGameStatus` 행세를 하며 `kbo_games.status`(`VARCHAR(20)`, DB 제약 없음)까지
   * 흘러간다. **검증은 값을 저장하는 쪽이 한다** — `ScheduleCollectWorker`.
   */
  status: string;
  /**
   * 원정 팀 최종 점수. **경기가 끝나지 않았으면 `null` 이다** (S15P21A503-494).
   *
   * 스크래퍼에서 상태 `완료` 는 별도 값이 아니라 **이 칸의 유무에서 파생된다**
   * (`schedule_server.py` 의 `elif game["awayScore"] is not None: status = "완료"`).
   * 즉 `status === 'FINISHED'` 와 "점수 두 칸이 차 있다" 는 같은 사실이고, 복기 생성 잡은
   * 그래도 **둘 다 확인한다** — 한쪽이 어긋나면 0:0 짜리 틀린 복기가 영구 저장된다.
   *
   * 일정 수집 잡(S15P21A503-490)은 이 칸을 보지 않는다. `kbo_games` 에 저장할 자리가 없다.
   */
  awayScore: number | null;
  /** 홈 팀 최종 점수. `awayScore` 와 같은 규칙이다. */
  homeScore: number | null;
  /**
   * 경기가 열리는 구장 (S15P21A503-555). **AI 가 정식명으로 바꿔서 준다**
   * (`routers/schedule.py` 의 `_STADIUM_ABBR_TO_FULL`) — 팀명과 달리 축약명이 아니다.
   * 표에 없는 구장(제2구장 등)은 축약명이 그대로 흘러오므로 **BE 는 받은 문자열을 그대로
   * 쓴다.**
   *
   * **`null` 은 "AI 가 값을 주지 못했다" 하나만 뜻한다.** 어댑터가 세 경우를 여기로 눕힌다 —
   * 키 누락(550 이전 이미지) · `null` · 빈 문자열(스크래퍼가 빈 셀을 `""` 로 준다).
   */
  stadium: string | null;
}

/** 하루치 경기 일정. 휴식일은 `games: []` 로 온다 — 실패가 아니다. */
export interface DailySchedule {
  /** 조회한 KST 달력 날짜 (`YYYY-MM-DD`) */
  date: string;
  games: ScheduleGame[];
}

/** 일정 조회 인자. */
export interface FetchScheduleParams {
  /** KST 달력 날짜 (`YYYY-MM-DD`) */
  date: string;
}

/** 경기 복기 생성 인자 (S15P21A503-494). */
export interface CreateRecapParams {
  /** KST 달력 날짜 (`YYYY-MM-DD`) */
  gameDate: string;
  /** 팀명은 `kbo_games` 에 저장된 값을 그대로 넘긴다 — 스크래퍼 원본이다 */
  awayTeam: string;
  homeTeam: string;
  /**
   * 최종 점수. **옵셔널이 아니다.**
   *
   * AI 의 `RecapRequest` 가 `int` 로 받아 그대로 스크래퍼의 `/boxscore` 에 넘긴다. 점수를
   * 모르는 경기는 **부르지 않는 것**이 맞다 — 0 으로 메우면 0:0 짜리 복기가 만들어지고,
   * 그 줄은 이벤트당 한 번만 쓰여 고칠 기회가 없다.
   */
  awayScore: number;
  homeScore: number;
}

/** 한 경기의 복기 (S15P21A503-494). */
export interface GameRecap {
  /** 3~5문장 한 문단. 구조가 없다 — 화면은 문단 그대로 쓴다 */
  summary: string;
}

/** 질의응답 인자. */
export interface AskQuestionParams {
  /** 사용자가 입력한 질문 원문. */
  question: string;
  /**
   * AI 세션 키.
   *
   * **호출자가 사용자 번호를 붙여서 넘긴다** (`"42:abc123"`). AI 의 세션 저장소는 이 문자열만
   * 보고 맥락을 꺼내 주며 **누구 것인지 따지지 않아서**, 프론트가 준 값을 그대로 넘기면 남의
   * 키를 찍어 그 사람의 대화 맥락을 볼 수 있다. AI 입장에서는 여전히 불투명한 키 하나다.
   */
  sessionId: string;
}

/** 질의응답 결과. */
export interface AiAnswer {
  /** 사용자에게 보여줄 답변. **항상 채워져 있다** — 빈 문자열이 오지 않는다. */
  answer: string;
  /**
   * 가드레일이 걸려 정형 응답이 나갔는가.
   *
   * 유도성 질문 · 입력 검증 거부(욕설·과도한 길이) · 생성 답변의 금지 표현 감지 셋 중
   * 하나다. 화면은 이 값으로 **"답을 못 한 것"과 "답하지 않기로 한 것"을 구분**한다.
   */
  isGuardrailTriggered: boolean;
}

export interface AiPort {
  /**
   * 한 경기의 사전 정보를 받아온다.
   *
   * @throws {AiError} 연결 실패 · 타임아웃 · AI 오류 응답 · 응답 형식 불일치
   */
  fetchPregameBrief(params: FetchPregameBriefParams): Promise<PregameBrief>;

  /**
   * 하루치 경기 일정을 받아온다 (S15P21A503-490).
   *
   * BE 는 kbo-scraper 에 직접 닿지 못한다 — S15P21A503-485 가 `backend-scraper` 망을
   * 없앴고 `ai` 가 유일한 다리다.
   *
   * @throws {AiError} 연결 실패 · 타임아웃 · AI 오류 응답 · 응답 형식 불일치
   */
  fetchSchedule(params: FetchScheduleParams): Promise<DailySchedule>;

  /**
   * 끝난 경기 하나의 복기를 받아온다 (S15P21A503-494).
   *
   * AI 가 박스스코어 조회와 복기 생성 두 단계를 한 호출로 묶어 준다. **응답이 수 초 걸리고
   * 캐시가 없다** — 부르는 쪽이 순차로 불러야 한다.
   *
   * **실패 문구를 BE 가 판별하지 않는다.** 스크래퍼는 복기 생성이 실패해도 안내 문구를 200
   * 으로 흘리는데, AI 가 그 문구 3종을 알아보고 502 로 바꿔 준다(S15P21A503-499). 그래서
   * 여기서 받는 `summary` 는 **저장해도 되는 값**이다.
   *
   * @throws {AiError} 연결 실패 · 타임아웃 · AI 오류 응답(502 포함) · 응답 형식 불일치
   */
  createRecap(params: CreateRecapParams): Promise<GameRecap>;

  /**
   * 질문 하나에 답을 받아온다. **단발이고 아무것도 저장하지 않는다.**
   *
   * 승패 예측·확률 단정·추천 차단은 전부 AI 안에서 끝난다 — 여기서 문자열을 검사하지 않는다.
   *
   * @throws {AiError} 연결 실패 · 타임아웃 · AI 오류 응답 · 응답 형식 불일치
   */
  askQuestion(params: AskQuestionParams): Promise<AiAnswer>;
}

/**
 * AI 연동 실패.
 *
 * **`chain` 포트들과 달리 `failure` 분류가 없다** (S15P21A503-504 §7-3). 연결 실패든
 * 404(모르는 팀명)든 5xx 든 **대응이 전부 같다** — 수집 잡은 저장하지 않고 다음 실행에 다시
 * 시도하고, 챗봇은 502 `AI_UNAVAILABLE` 로 바꿔 재시도 가능함을 알린다. 분기하지 않는 값으로
 * 분류를 만들지 않는다.
 *
 * > S15P21A503-504 는 *"실패를 HTTP 응답 코드로 바꿔야 하는 -182(챗봇)가 분류를 더할 자리다"*
 * > 로 예고해 두었으나, **-182 가 와서 보니 더할 것이 없었다** — 계약(`docs/ai_api_contract.md`
 * > §2-2)이 챗봇의 실패를 502 하나로 확정했기 때문이다.
 *
 * 진단은 `message` 로 갚는다 — 상태 코드와 응답 본문 앞부분이 담겨 로그만 보고 구분된다.
 */
export class AiError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'AiError';
  }
}

/** AiPort DI 토큰 */
export const AI_PORT = Symbol('AI_PORT');

import type { GameRelay } from '@/features/game-info/model/relayTypes'
import type {
  AiAnswer,
  AiAvailability,
  AskQuestionParams,
  PregameBrief,
  ResultSummary,
} from '@/features/game-info/model/types'

/**
 * 화면이 호출하는 AI 경기 정보 경계.
 *
 * **사전 정보 · 실시간 중계 · 사후 요약 · 질의응답 · 경기 연결 여부 다섯이다.** 사후 요약은
 * 부르는 화면이 없어 비워 뒀다가 S15P21A503-582 가, 연결 여부는 S15P21A503-799 가 더했다.
 *
 * **다섯이 한 포트를 쓴다.** 같은 AI 도메인이고, 어댑터를 나누면 `VITE_GAME_INFO_ADAPTER`
 * 같은 키를 하나 더 만들어 세 곳에 등록해야 한다 (S15P21A503-508 이 겪은 부담).
 * 질의응답을 쓰는 챗봇이 경기 상세 화면 밖에 있지만, 그것은 **화면의 위치**이지
 * 도메인이 갈린다는 뜻이 아니다.
 *
 * ⚠️ **연결 여부만 "AI 산출물" 이 아니다.** 그래도 여기 두는 것은 ① 경로가 같은 컨트롤러이고
 * ② **인가 범위가 같고**(로그인 필요) ③ 부르는 쪽이 AI 창을 열지 말지 정하려고 묻기
 * 때문이다. 공개 도메인(`betting-events`)에 두면 그 어댑터에만 401 을 밟는 메서드가 섞인다.
 */
export interface GameInfoAdapter {
  /**
   * 경기 사전 정보. **조회라서 `AbortSignal` 을 받는다.**
   *
   * ⚠️ 아직 채워지지 않았으면 404 `PREGAME_BRIEF_NOT_READY` 로 던진다. 화면은 그것을
   * 오류가 아니라 **"아직 없음"** 으로 다룬다 (계약서 §3).
   */
  getPregameBrief(eventId: string, signal?: AbortSignal): Promise<PregameBrief>

  /**
   * 실시간 중계. **조회라서 `AbortSignal` 을 받는다** — 폴링이 화면 이탈 시 이것으로 멈춘다.
   *
   * 🔴 **로그인한 방문자에게만 부른다.** 사전 정보와 달리 이 경로는 인증이 필요하고,
   * 비로그인으로 부르면 401 이 세션을 내린다. 자세한 이유는 `api/relayApi.ts`.
   *
   * ⚠️ 중계를 줄 수 없으면 404 `RELAY_NOT_AVAILABLE` 로 던진다. 502
   * `RELAY_UPSTREAM_FAILED` 는 **재시도 가능**이라 다음 폴에서 저절로 회복된다.
   */
  getRelay(eventId: string, signal?: AbortSignal): Promise<GameRelay>

  /**
   * 경기 종료 후 요약. **조회라서 `AbortSignal` 을 받는다.**
   *
   * 🔴 **로그인한 방문자에게만 부른다.** 중계와 같은 이유다 — 비로그인으로 부르면 401 이
   * 세션을 내린다. 화면은 `AuthGate` 로 막는다 (S15P21A503-602 의 원칙).
   *
   * ⚠️ 아직 없으면 404 `RESULT_SUMMARY_NOT_READY` 로 던진다. 화면은 그것을 오류가 아니라
   * **"아직 없음"** 으로 다룬다.
   *
   * 🔴 **그 코드가 "기다리면 생긴다" 를 뜻하지는 않는다** — 생성 실패와 생성 전을 서버가
   * 구분하지 않는다 (`model/types.ts` 의 `RESULT_SUMMARY_NOT_READY` 주석).
   */
  getResultSummary(eventId: string, signal?: AbortSignal): Promise<ResultSummary>

  /**
   * 이 이벤트에 KBO 경기가 붙어 있는가 (S15P21A503-814). **조회라서 `AbortSignal` 을 받는다.**
   *
   * 🔴 **로그인한 방문자에게만 부른다.** 위 셋과 같은 이유다 — 비로그인으로 부르면 401 이
   * 세션을 내린다. 호출 조건은 `ChatbotDock` 이 지킨다 (S15P21A503-799).
   *
   * ⚠️ **경기가 없는 것은 404 가 아니다.** `{ hasGame: false }` 로 200 이 온다 — 사전 정보·
   * 사후 요약이 같은 경우를 404 로 합치는 것과 **다르다.** 그것이 이 조회가 답하려는 질문
   * 자체이기 때문이다.
   */
  getAiAvailability(eventId: string, signal?: AbortSignal): Promise<AiAvailability>

  /**
   * 질문 하나에 답을 받는다.
   *
   * 🔴 **로그인한 방문자에게만 부른다.** 중계와 같은 이유다 — 비로그인으로 부르면 401 이
   * 세션을 내린다. 화면은 비로그인이면 대화창 대신 로그인 유도를 보여준다
   * (S15P21A503-602 의 원칙).
   *
   * 🔴 **생성이라서 `AbortSignal` 을 받지 않는다** (`coding.md` 규칙 9). 끊어도 LLM 호출은
   * 이미 나갔다. 화면이 요청 중 전송을 잠그는 것으로 대신한다.
   *
   * ⚠️ **느리다** — 보통 5초 안팎, 서버 타임아웃 15초. 로딩을 반드시 보여준다.
   *
   * ⚠️ 502 `AI_UNAVAILABLE` 는 **재시도 가능**이다. `isRetryableError` 가 500번대를 이미
   * 참으로 판정하므로 따로 코드를 보지 않아도 된다.
   */
  askQuestion(params: AskQuestionParams): Promise<AiAnswer>
}

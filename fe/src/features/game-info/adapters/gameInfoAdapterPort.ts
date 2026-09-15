import type { GameRelay } from '@/features/game-info/model/relayTypes'
import type { PregameBrief } from '@/features/game-info/model/types'

/**
 * 화면이 호출하는 AI 경기 정보 경계.
 *
 * **지금은 사전 정보와 실시간 중계 둘이다.** 계약(`docs/ai_api_contract.md`)에는 질의응답·사후
 * 요약도 있지만 각각 별도 티켓이다 — 쓸 사람이 그때 메서드를 더한다. 미리 만들지 않는다.
 *
 * **두 조회가 한 포트를 쓴다.** 같은 AI 도메인이고, 어댑터를 나누면 `VITE_GAME_INFO_ADAPTER`
 * 같은 키를 하나 더 만들어 세 곳에 등록해야 한다 (S15P21A503-508 이 겪은 부담).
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
}

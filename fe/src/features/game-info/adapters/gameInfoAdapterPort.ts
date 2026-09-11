import type { PregameBrief } from '@/features/game-info/model/types'

/**
 * 화면이 호출하는 AI 경기 정보 경계.
 *
 * **지금은 사전 정보 하나다.** 계약(`docs/ai_api_contract.md`)에는 질의응답·중계·사후 요약도
 * 있지만 각각 별도 티켓이다 — 쓸 사람이 그때 메서드를 더한다. 미리 만들지 않는다.
 */
export interface GameInfoAdapter {
  /**
   * 경기 사전 정보. **조회라서 `AbortSignal` 을 받는다.**
   *
   * ⚠️ 아직 채워지지 않았으면 404 `PREGAME_BRIEF_NOT_READY` 로 던진다. 화면은 그것을
   * 오류가 아니라 **"아직 없음"** 으로 다룬다 (계약서 §3).
   */
  getPregameBrief(eventId: string, signal?: AbortSignal): Promise<PregameBrief>
}

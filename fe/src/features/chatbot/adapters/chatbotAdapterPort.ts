import type { ChatbotAnswer, FixedQuestion } from '@/features/chatbot/model/types'

/**
 * 경기 상세 **밖** 챗봇이 호출하는 경계 (S15P21A503-681).
 *
 * **자유 질의응답은 여기에 없다.** 그건 경기 상세에서만 되고 `GameInfoAdapter` 가 맡는다
 * (`fe/docs/chatbot-screen-modes.md` §2 — 겹치는 영역을 두지 않았다).
 *
 * 🔴 **둘 다 로그인이 필요하다.** 비로그인 화면은 `LoginInvitePanel` 이라 여기까지 오지
 * 않는다 — 401 을 받으면 `client.ts` 가 세션 만료로 해석해 로그아웃시킨다(S15P21A503-602).
 */
export interface ChatbotAdapter {
  /**
   * 고정 질문 목록. **순서가 곧 표시 순서**다.
   *
   * ⚠️ 빈 배열이 올 수 있다. 화면은 그때 빈 상자가 아니라 안내를 보여준다.
   */
  listQuestions(): Promise<FixedQuestion[]>

  /**
   * 질문 하나의 답변. **문장이 완성된 채로** 온다.
   *
   * ⚠️ 목록 밖의 id 는 400 이다 — 목록에서 받은 값만 넘긴다.
   */
  getAnswer(questionId: string): Promise<ChatbotAnswer>
}

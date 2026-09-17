import type { ChatbotAdapter } from '@/features/chatbot/adapters/chatbotAdapterPort'
import { fetchChatbotAnswer, fetchFixedQuestions } from '@/features/chatbot/api/chatbotApi'
import type { ChatbotAnswer, FixedQuestion } from '@/features/chatbot/model/types'

/** 백엔드 `chatbot` 모듈을 그대로 부른다. 여기서 더하는 규칙은 없다. */
export class HttpChatbotAdapter implements ChatbotAdapter {
  listQuestions(): Promise<FixedQuestion[]> {
    return fetchFixedQuestions()
  }

  getAnswer(questionId: string): Promise<ChatbotAnswer> {
    return fetchChatbotAnswer(questionId)
  }
}

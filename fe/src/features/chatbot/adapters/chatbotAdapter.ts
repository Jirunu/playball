import type { ChatbotAdapter } from '@/features/chatbot/adapters/chatbotAdapterPort'
import { HttpChatbotAdapter } from '@/features/chatbot/adapters/httpChatbotAdapter'
import { MockChatbotAdapter } from '@/features/chatbot/adapters/mockChatbotAdapter'

/*
  🔴 **키를 새로 만들지 않고 `VITE_GAME_INFO_ADAPTER` 를 그대로 읽는다** (S15P21A503-681).

  고정 질문은 BE `chatbot` 모듈이 서빙하고 **LLM 이 관여하지 않지만**, 그건 서버 안에서
  무엇을 부르는가이고 이 키가 가르는 것은 **화면이 진짜 서버를 보는가**다. 사용자에게
  마이볼은 창 하나이고, 상세 안팎은 화면의 위치일 뿐 도메인이 갈린다는 뜻이 아니다
  (`gameInfoAdapterPort` 주석 · `fe/.env.example` 의 "챗봇(마이볼)도 이 키를 쓴다").

  키를 새로 만들면 `fe/.env` 가 gitignore 라 **그 브랜치를 받은 팀원 전원이 백지**를 본다
  (S15P21A503-528 §8-1 이 실제로 겪은 사고다). 한 키를 어댑터 둘이 나눠 쓰는 것도 전례가
  있다 — `VITE_BETTING_EVENTS_ADAPTER` · `VITE_RAFFLE_EVENTS_ADAPTER` 의 admin/public.

  ⚠️ **대가**: `mock` 으로 내리면 경기 상세의 AI 질의응답도 함께 목업이 된다. 검증은 순서로
  푼다 — `mock` 에서 고정 질문을 보고, `http` 로 되돌려 상세를 본다.
*/
const adapterName: unknown = import.meta.env.VITE_GAME_INFO_ADAPTER

// 기본값을 두지 않는다. 오타가 조용히 목업으로 떨어지면 "백엔드를 붙였는데 가짜 데이터가
// 나오는" 상황을 한나절 헤맨다. 던지면 첫 실행에서 알아채고 한 줄 고치면 끝난다.
if (adapterName !== 'mock' && adapterName !== 'http') {
  throw new Error(
    `VITE_GAME_INFO_ADAPTER 값이 올바르지 않습니다: "${String(adapterName)}". ` +
      'mock 또는 http 여야 합니다. (fe/.env.example 을 참고해 fe/.env 에 키를 추가해 주세요.)',
  )
}

export const chatbotAdapter: ChatbotAdapter =
  adapterName === 'http' ? new HttpChatbotAdapter() : new MockChatbotAdapter()

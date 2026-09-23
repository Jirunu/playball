// 챗봇 답변 버튼이 갈 주소를 만든다 (S15P21A503-772). 순수 함수다.

import { eventDetailPath, raffleDetailPath, ROUTE_PATHS } from '@/app/routePaths'
import type { ChatbotLink } from '@/features/chatbot/model/types'

/**
 * 이동 버튼의 대상을 실제 라우트 경로로 바꾼다.
 *
 * ## 🔴 `default` 를 두지 않는다
 *
 * 반환 타입이 `string` 이라, 갈래가 하나라도 빠지면 반환이 `string | undefined` 가 되어
 * **컴파일이 깨진다.** `default: return ROUTE_PATHS.home` 같은 것을 두면 서버가 종류를
 * 늘렸을 때 조용히 엉뚱한 화면으로 보내고, 그것을 알아차릴 방법이 없다.
 *
 * **모르는 종류는 여기까지 오지 않는다** — `chatbotApi.ts` 의 파서가 API 경계에서 걸러
 * 낸다. 방어를 두 곳에 두면 어느 쪽이 참인지 알 수 없어진다.
 *
 * @param link 파서를 통과한 이동 버튼
 * @returns `navigate` 에 그대로 넘길 라우트 경로
 */
export function chatbotLinkPath(link: ChatbotLink): string {
  switch (link.kind) {
    case 'events':
      return ROUTE_PATHS.events
    case 'raffles':
      return ROUTE_PATHS.raffles
    case 'myRaffles':
      return ROUTE_PATHS.myRaffles
    case 'myBets':
      return ROUTE_PATHS.myBets
    case 'eventDetail':
      return eventDetailPath(link.id)
    case 'raffleDetail':
      return raffleDetailPath(link.id)
  }
}

/**
 * 목록 `key` 용 식별자.
 *
 * 전에는 `to` 가 그 역할을 했다. 같은 화면을 가리키는 버튼이 한 답변에 둘 있을 수 있어
 * (*"경기 보러 가기"* 와 *"경기 전체 보기"* 는 둘 다 `events` 다) **`label` 을 함께 쓴다.**
 *
 * @param link 이동 버튼
 * @returns 한 답변 안에서 겹치지 않는 문자열
 */
export function chatbotLinkKey(link: ChatbotLink): string {
  const target = 'id' in link ? `${link.kind}:${link.id}` : link.kind

  return `${target}|${link.label}`
}

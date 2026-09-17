import type { EventCommentsAdapter } from '@/features/event-comments/adapters/eventCommentsAdapterPort'
import { HttpEventCommentsAdapter } from '@/features/event-comments/adapters/httpEventCommentsAdapter'
import { MockEventCommentsAdapter } from '@/features/event-comments/adapters/mockEventCommentsAdapter'

// 기본값을 두지 않는다. 오타가 조용히 목업으로 떨어지면 "백엔드를 붙였는데 가짜 데이터가
// 나오는" 상황을 한나절 헤맨다. 던지면 첫 실행에서 알아채고 한 줄 고치면 끝난다.
//
// 🔴 `fe/.env` 는 gitignore 라 이 티켓을 pull 한 팀원은 **댓글 화면이 아니라 앱 전체가
//    안 뜬다.** `.env.example` 을 고쳐도 자기 `.env` 에 키를 넣어야 한다.
const adapterName: unknown = import.meta.env.VITE_EVENT_COMMENTS_ADAPTER

if (adapterName !== 'mock' && adapterName !== 'http') {
  throw new Error(
    `VITE_EVENT_COMMENTS_ADAPTER 값이 올바르지 않습니다: "${String(adapterName)}". ` +
      'mock 또는 http 여야 합니다. (fe/.env.example 을 참고해 fe/.env 에 키를 추가해 주세요.)',
  )
}

export const eventCommentsAdapter: EventCommentsAdapter =
  adapterName === 'http' ? new HttpEventCommentsAdapter() : new MockEventCommentsAdapter()

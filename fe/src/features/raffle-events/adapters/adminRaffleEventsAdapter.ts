import type { AdminRaffleEventsAdapter } from '@/features/raffle-events/adapters/adminRaffleEventsAdapterPort'
import { HttpAdminRaffleEventsAdapter } from '@/features/raffle-events/adapters/httpAdminRaffleEventsAdapter'
import { MockAdminRaffleEventsAdapter } from '@/features/raffle-events/adapters/mockAdminRaffleEventsAdapter'

// 공개 계층과 **같은 env 키**를 읽는다. 관리자용 키를 따로 두지 않는다 — 응모라는
// feature 단위로 목업/실서버가 통째로 갈려야 한다. 관리자만 실서버에 붙은 상태는
// "등록은 됐는데 목록에 안 보인다" 로 나타나고, 원인을 찾는 데 한나절이 든다.
//
// 기본값은 두지 않는다. 오타가 조용히 목업으로 떨어지면 백엔드를 붙였는데 가짜 데이터가
// 나오는 상황을 헤맨다.
const adapterName: unknown = import.meta.env.VITE_RAFFLE_EVENTS_ADAPTER

if (adapterName !== 'mock' && adapterName !== 'http') {
  throw new Error(
    `VITE_RAFFLE_EVENTS_ADAPTER 값이 올바르지 않습니다: "${String(adapterName)}". ` +
      'mock 또는 http 여야 합니다. (fe/.env.example 을 참고해 fe/.env 에 키를 추가해 주세요.)',
  )
}

export const adminRaffleEventsAdapter: AdminRaffleEventsAdapter =
  adapterName === 'http' ? new HttpAdminRaffleEventsAdapter() : new MockAdminRaffleEventsAdapter()

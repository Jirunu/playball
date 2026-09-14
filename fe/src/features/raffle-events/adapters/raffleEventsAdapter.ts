import { HttpRaffleEventsAdapter } from '@/features/raffle-events/adapters/httpRaffleEventsAdapter'
import { MockRaffleEventsAdapter } from '@/features/raffle-events/adapters/mockRaffleEventsAdapter'
import type { RaffleEventsAdapter } from '@/features/raffle-events/adapters/raffleEventsAdapterPort'

// 기본값을 두지 않는다. 오타가 조용히 목업으로 떨어지면 "백엔드를 붙였는데 가짜 데이터가
// 나오는" 상황을 한나절 헤맨다. 던지면 첫 실행에서 알아채고 한 줄 고치면 끝난다.
const adapterName: unknown = import.meta.env.VITE_RAFFLE_EVENTS_ADAPTER

if (adapterName !== 'mock' && adapterName !== 'http') {
  throw new Error(
    `VITE_RAFFLE_EVENTS_ADAPTER 값이 올바르지 않습니다: "${String(adapterName)}". ` +
      'mock 또는 http 여야 합니다. (fe/.env.example 을 참고해 fe/.env 에 키를 추가해 주세요.)',
  )
}

// 조회와 투입을 메서드별로 쪼개지 않는다 — feature 단위 all-or-nothing 이다.
// 백엔드가 일부만 먼저 내는 상황이 실제로 오면 그때 늘린다. 미리 쪼개지 않는다.
export const raffleEventsAdapter: RaffleEventsAdapter =
  adapterName === 'http' ? new HttpRaffleEventsAdapter() : new MockRaffleEventsAdapter()

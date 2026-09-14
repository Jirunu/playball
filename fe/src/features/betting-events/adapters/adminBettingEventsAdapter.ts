import { HttpBettingEventsAdapter } from '@/features/betting-events/adapters/httpBettingEventsAdapter'
import { MockBettingEventsAdapter } from '@/features/betting-events/adapters/mockBettingEventsAdapter'
import type { BettingEventsAdapter } from '@/features/betting-events/adapters/bettingEventsAdapter'

// 기본값을 두지 않는다. S15P21A503-234 에서 VITE_PREDICTION_EVENTS_ADAPTER 를 이 이름으로
// 바꿨으므로, 기존 .env 에는 이 키가 아예 없다. 기본값이 있으면 그 .env 가 조용히 목업으로
// 떨어져서 "백엔드를 붙였는데 가짜 데이터가 나오는" 상황을 만든다. 던지면 첫 실행에서
// 알아채고 한 줄 고치면 끝난다. VITE_CHAIN_ID 도 같은 방식이다.
const adapterName: unknown = import.meta.env.VITE_BETTING_EVENTS_ADAPTER

if (adapterName !== 'mock' && adapterName !== 'http') {
  throw new Error(
    `VITE_BETTING_EVENTS_ADAPTER 값이 올바르지 않습니다: "${String(adapterName)}". ` +
      'mock 또는 http 여야 합니다. (예전 이름 VITE_PREDICTION_EVENTS_ADAPTER 를 쓰던 .env 라면 ' +
      'fe/.env.example 을 보고 키 이름을 바꿔 주세요.)',
  )
}

export const adminBettingEventsAdapter: BettingEventsAdapter =
  adapterName === 'http' ? new HttpBettingEventsAdapter() : new MockBettingEventsAdapter()

import { HttpBettingEventsAdapter } from '@/features/betting-events/adapters/httpBettingEventsAdapter'
import { MockBettingEventsAdapter } from '@/features/betting-events/adapters/mockBettingEventsAdapter'
import type { BettingEventsAdapter } from '@/features/betting-events/adapters/bettingEventsAdapter'

// 환경변수 이름은 아직 옛 이름이다. 지금 바꾸면 팀원의 기존 .env 가 조용히 목업으로
// 떨어진다 -- S15P21A503-234 가 오타에 throw 를 넣을 때 함께 바꾼다.
const adapterName: string = import.meta.env.VITE_PREDICTION_EVENTS_ADAPTER ?? 'mock'

export const adminBettingEventsAdapter: BettingEventsAdapter =
  adapterName === 'http' ? new HttpBettingEventsAdapter() : new MockBettingEventsAdapter()

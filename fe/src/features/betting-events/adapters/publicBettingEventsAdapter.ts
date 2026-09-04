import { getPublicBettingEvents } from '@/features/betting-events/api/publicBettingEventsApi'
import { MockBettingEventsAdapter } from '@/features/betting-events/adapters/mockBettingEventsAdapter'
import type { BettingEventPage } from '@/features/betting-events/model/types'

const adapterName: unknown = import.meta.env.VITE_BETTING_EVENTS_ADAPTER

if (adapterName !== 'mock' && adapterName !== 'http') {
  throw new Error(
    `VITE_BETTING_EVENTS_ADAPTER 값이 올바르지 않습니다: "${String(adapterName)}". ` +
      'mock 또는 http 여야 합니다.',
  )
}

export interface PublicBettingEventsAdapter {
  getFirstPage(signal?: AbortSignal): Promise<BettingEventPage>
}

class HttpPublicBettingEventsAdapter implements PublicBettingEventsAdapter {
  getFirstPage(signal?: AbortSignal): Promise<BettingEventPage> {
    return getPublicBettingEvents(signal)
  }
}

class MockPublicBettingEventsAdapter implements PublicBettingEventsAdapter {
  private readonly adapter = new MockBettingEventsAdapter()

  getFirstPage(signal?: AbortSignal): Promise<BettingEventPage> {
    return this.adapter.getAll({ page: 1, size: 20 }, signal)
  }
}

export const publicBettingEventsAdapter: PublicBettingEventsAdapter =
  adapterName === 'http'
    ? new HttpPublicBettingEventsAdapter()
    : new MockPublicBettingEventsAdapter()

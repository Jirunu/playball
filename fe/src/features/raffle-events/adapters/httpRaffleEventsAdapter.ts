import type { RaffleEventsAdapter } from '@/features/raffle-events/adapters/raffleEventsAdapterPort'
import {
  createRaffleEntry,
  getRaffleEvent,
  getRaffleEventResult,
  getRaffleEvents,
} from '@/features/raffle-events/api/raffleEventsApi'
import type {
  CreateRaffleEntryRequest,
  ListRafflesQuery,
  RaffleEntryReceipt,
  RaffleEvent,
  RaffleEventsPage,
  RaffleResult,
} from '@/features/raffle-events/model/types'

export class HttpRaffleEventsAdapter implements RaffleEventsAdapter {
  getAll(query: ListRafflesQuery, signal?: AbortSignal): Promise<RaffleEventsPage> {
    return getRaffleEvents(query, signal)
  }

  getOne(id: string, signal?: AbortSignal): Promise<RaffleEvent> {
    return getRaffleEvent(id, signal)
  }

  getResult(id: string, signal?: AbortSignal): Promise<RaffleResult> {
    return getRaffleEventResult(id, signal)
  }

  createEntry(request: CreateRaffleEntryRequest): Promise<RaffleEntryReceipt> {
    return createRaffleEntry(request)
  }
}

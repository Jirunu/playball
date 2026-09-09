import type { AdminRaffleEventsAdapter } from '@/features/raffle-events/adapters/adminRaffleEventsAdapterPort'
import {
  createRaffleEvent,
  drawRaffleEvent,
} from '@/features/raffle-events/api/adminRaffleEventsApi'
import type {
  CreateRaffleEventRequest,
  CreateRaffleEventResult,
  RaffleDrawResult,
} from '@/features/raffle-events/model/types'

export class HttpAdminRaffleEventsAdapter implements AdminRaffleEventsAdapter {
  createEvent(request: CreateRaffleEventRequest): Promise<CreateRaffleEventResult> {
    return createRaffleEvent(request)
  }

  drawEvent(id: string): Promise<RaffleDrawResult> {
    return drawRaffleEvent(id)
  }
}

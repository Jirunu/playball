import type { RaffleEntriesAdapter } from '@/features/raffle-entries/adapters/raffleEntriesAdapterPort'
import { fetchMyRaffleEntries } from '@/features/raffle-entries/api/raffleEntriesApi'
import type {
  MyRaffleEntriesPage,
  MyRaffleEntriesQuery,
} from '@/features/raffle-entries/model/types'

export class HttpRaffleEntriesAdapter implements RaffleEntriesAdapter {
  getMyEntries(
    userId: string,
    query: MyRaffleEntriesQuery,
    signal?: AbortSignal,
  ): Promise<MyRaffleEntriesPage> {
    return fetchMyRaffleEntries(userId, query, signal)
  }
}

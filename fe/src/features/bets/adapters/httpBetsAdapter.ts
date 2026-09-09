import type { BetsAdapter } from '@/features/bets/adapters/betsAdapterPort'
import {
  fetchMyBets,
  fetchPayoutQuote,
  requestBetIntent,
  submitBet,
} from '@/features/bets/api/betsApi'
import type {
  BetIntentRequest,
  BetReceipt,
  BetSigningDocument,
  BetSubmitRequest,
  MyBetsPage,
  MyBetsQuery,
  PayoutQuote,
  PayoutQuoteQuery,
} from '@/features/bets/model/types'

export class HttpBetsAdapter implements BetsAdapter {
  getPayoutQuote(query: PayoutQuoteQuery, signal?: AbortSignal): Promise<PayoutQuote> {
    return fetchPayoutQuote(query, signal)
  }

  createIntent(request: BetIntentRequest): Promise<BetSigningDocument> {
    return requestBetIntent(request)
  }

  placeBet(request: BetSubmitRequest): Promise<BetReceipt> {
    return submitBet(request)
  }

  getMyBets(userId: string, query: MyBetsQuery, signal?: AbortSignal): Promise<MyBetsPage> {
    return fetchMyBets(userId, query, signal)
  }
}

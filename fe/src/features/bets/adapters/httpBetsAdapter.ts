import type { BetsAdapter } from '@/features/bets/adapters/betsAdapterPort'
import { requestBetIntent, submitBet } from '@/features/bets/api/betsApi'
import type {
  BetIntentRequest,
  BetReceipt,
  BetSigningDocument,
  BetSubmitRequest,
} from '@/features/bets/model/types'

export class HttpBetsAdapter implements BetsAdapter {
  createIntent(request: BetIntentRequest): Promise<BetSigningDocument> {
    return requestBetIntent(request)
  }

  placeBet(request: BetSubmitRequest): Promise<BetReceipt> {
    return submitBet(request)
  }
}

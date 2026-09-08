import type { WithdrawalAdapter } from '@/features/point-withdrawal/adapters/withdrawalAdapterPort'
import {
  fetchWithdrawal,
  requestWithdrawIntent,
  submitWithdrawal,
} from '@/features/point-withdrawal/api/withdrawalApi'
import type {
  WithdrawalReceipt,
  WithdrawIntentRequest,
  WithdrawSigningDocument,
  WithdrawSubmitRequest,
} from '@/features/point-withdrawal/model/types'

export class HttpWithdrawalAdapter implements WithdrawalAdapter {
  createIntent(request: WithdrawIntentRequest): Promise<WithdrawSigningDocument> {
    return requestWithdrawIntent(request)
  }

  requestWithdrawal(request: WithdrawSubmitRequest): Promise<WithdrawalReceipt> {
    return submitWithdrawal(request)
  }

  getWithdrawal(id: string, signal?: AbortSignal): Promise<WithdrawalReceipt> {
    return fetchWithdrawal(id, signal)
  }
}

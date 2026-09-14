import type { WithdrawalAdapter } from '@/features/point-withdrawal/adapters/withdrawalAdapterPort'
import {
  fetchMyWithdrawals,
  fetchWithdrawal,
  requestWithdrawIntent,
  submitWithdrawal,
} from '@/features/point-withdrawal/api/withdrawalApi'
import type {
  MyWithdrawalsPage,
  MyWithdrawalsQuery,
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

  getWithdrawal(userId: string, id: string, signal?: AbortSignal): Promise<WithdrawalReceipt> {
    return fetchWithdrawal(userId, id, signal)
  }

  getWithdrawals(
    userId: string,
    query: MyWithdrawalsQuery,
    signal?: AbortSignal,
  ): Promise<MyWithdrawalsPage> {
    return fetchMyWithdrawals(userId, query, signal)
  }
}

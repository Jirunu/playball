import type { ChargeAdapter } from '@/features/point-charge/adapters/chargeAdapterPort'
import {
  fetchCharge,
  fetchPointTransactions,
  requestCharge,
} from '@/features/point-charge/api/chargeApi'
import type {
  PointTransactionsPage,
  PointTransactionsQuery,
  ChargeRequest,
  ChargeResult,
} from '@/features/point-charge/model/types'

export class HttpChargeAdapter implements ChargeAdapter {
  charge(request: ChargeRequest): Promise<ChargeResult> {
    return requestCharge(request)
  }

  getCharge(id: string, signal?: AbortSignal): Promise<ChargeResult> {
    return fetchCharge(id, signal)
  }

  getPointTransactions(
    userId: string,
    query: PointTransactionsQuery,
    signal?: AbortSignal,
  ): Promise<PointTransactionsPage> {
    return fetchPointTransactions(userId, query, signal)
  }
}

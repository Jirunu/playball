import type { ChargeAdapter } from '@/features/point-charge/adapters/chargeAdapterPort'
import { fetchCharge, fetchCharges, requestCharge } from '@/features/point-charge/api/chargeApi'
import type {
  ChargeHistoryPage,
  ChargeHistoryQuery,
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

  getCharges(query: ChargeHistoryQuery, signal?: AbortSignal): Promise<ChargeHistoryPage> {
    return fetchCharges(query, signal)
  }
}

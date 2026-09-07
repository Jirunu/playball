import type { ChargeAdapter } from '@/features/point-charge/adapters/chargeAdapterPort'
import { fetchCharge, requestCharge } from '@/features/point-charge/api/chargeApi'
import type { ChargeRequest, ChargeResult } from '@/features/point-charge/model/types'

export class HttpChargeAdapter implements ChargeAdapter {
  charge(request: ChargeRequest): Promise<ChargeResult> {
    return requestCharge(request)
  }

  getCharge(id: string, signal?: AbortSignal): Promise<ChargeResult> {
    return fetchCharge(id, signal)
  }
}

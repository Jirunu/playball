import type { MileageAdapter } from '@/features/mileage/adapters/mileageAdapterPort'
import { fetchMileageGrants } from '@/features/mileage/api/mileageApi'
import type { MileageGrantsPage, MileageGrantsQuery } from '@/features/mileage/model/types'

export class HttpMileageAdapter implements MileageAdapter {
  getGrants(query: MileageGrantsQuery, signal?: AbortSignal): Promise<MileageGrantsPage> {
    return fetchMileageGrants(query, signal)
  }
}

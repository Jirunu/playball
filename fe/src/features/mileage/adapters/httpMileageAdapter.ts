import type { MileageAdapter } from '@/features/mileage/adapters/mileageAdapterPort'
import { fetchMileageGrants } from '@/features/mileage/api/mileageApi'
import type { MileageGrantsPage, MileageGrantsQuery } from '@/features/mileage/model/types'

export class HttpMileageAdapter implements MileageAdapter {
  getGrants(
    userId: string,
    query: MileageGrantsQuery,
    signal?: AbortSignal,
  ): Promise<MileageGrantsPage> {
    return fetchMileageGrants(userId, query, signal)
  }
}

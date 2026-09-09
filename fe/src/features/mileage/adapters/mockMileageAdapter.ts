import { readMockMileageGrants } from '@/features/bets'
import type { MileageAdapter } from '@/features/mileage/adapters/mileageAdapterPort'
import { parseMileageGrantsPage } from '@/features/mileage/api/mileageApi'
import type { MileageGrantsPage, MileageGrantsQuery } from '@/features/mileage/model/types'

const LATENCY_MS = 200

/**
 * 마일리지 적립 목업.
 *
 * **줄을 직접 만들지 않는다.** 참가 내역 목업이 이미 적립 규칙을 흉내 내고 있어서, 여기서
 * 따로 세우면 같은 세계에 금액이 두 벌 생긴다 (S15P21A503-384 의 교훈).
 *
 * **같은 매퍼를 거친다** (코드 규칙 3). 목업이 파서를 우회하면 연동 시점에 검증되지 않은
 * 모양으로 붙는다.
 *
 * **`userId` 를 받지만 쓰지 않는다.** 포트가 요구해서 받을 뿐, 목업 데이터에는 계정 구분이
 * 없어 거를 대상이 없다 (S15P21A503-415).
 */
export class MockMileageAdapter implements MileageAdapter {
  async getGrants(_userId: string, query: MileageGrantsQuery): Promise<MileageGrantsPage> {
    await new Promise((resolve) => setTimeout(resolve, LATENCY_MS))

    const all = readMockMileageGrants()
    const start = (query.page - 1) * query.size

    return parseMileageGrantsPage({
      items: all.slice(start, start + query.size),
      page: query.page,
      size: query.size,
      totalElements: all.length,
      // 0건이면 0 이다. 1 로 두면 "1쪽 중 1쪽" 이라면서 목록은 비어 있게 된다.
      totalPages: Math.ceil(all.length / query.size),
    })
  }
}

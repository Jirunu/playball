import { ApiError } from '@/app/api/client'
import { readMileageBalance } from '@/features/auth'
import { readMockRaffleEntries } from '@/features/raffle-events'
import type { RaffleEntriesAdapter } from '@/features/raffle-entries/adapters/raffleEntriesAdapterPort'
import { parseMyRaffleEntriesPage } from '@/features/raffle-entries/api/raffleEntriesApi'
import type {
  MyRaffleEntriesPage,
  MyRaffleEntriesQuery,
} from '@/features/raffle-entries/model/types'

const LATENCY_MS = 200

/**
 * 내 응모 내역 목업 (S15P21A503-857).
 *
 * **줄을 직접 만들지 않는다.** 응모 목업(`mockRaffleEventsAdapter`)이 응모 세계의 유일한
 * 저장소이고, 투입할 때마다 그쪽에 줄이 붙는다. 여기서 따로 세우면 **"방금 응모했는데
 * 내역에 없다"** 가 된다 (마일리지 목업이 참가 내역 목업을 읽는 것과 같은 방법).
 *
 * **같은 매퍼를 거친다** (코드 규칙 3). 목업이 파서를 우회하면 연동 시점에 검증되지 않은
 * 모양으로 붙는다.
 *
 * **`userId` 를 받지만 쓰지 않는다.** 포트가 요구해서 받을 뿐, 목업 세계에는 사용자가
 * 하나뿐이라 거를 대상이 없다 (`MockMileageAdapter` 와 같다).
 */
export class MockRaffleEntriesAdapter implements RaffleEntriesAdapter {
  async getMyEntries(_userId: string, query: MyRaffleEntriesQuery): Promise<MyRaffleEntriesPage> {
    await new Promise((resolve) => setTimeout(resolve, LATENCY_MS))

    // 실서버는 토큰이 없으면 컨트롤러 단계에서 막는다. 목업에는 그 관문이 없어 여기서 본다.
    if (readMileageBalance() === null) {
      throw new ApiError('UNAUTHORIZED', 401, '로그인이 필요합니다.')
    }

    const all = readMockRaffleEntries()
    const start = (query.page - 1) * query.size

    return parseMyRaffleEntriesPage({
      items: all.slice(start, start + query.size),
      page: query.page,
      size: query.size,
      totalElements: all.length,
      // 0건이면 0 이다. 1 로 두면 "1쪽 중 1쪽" 이라면서 목록은 비어 있게 된다.
      totalPages: Math.ceil(all.length / query.size),
    })
  }
}

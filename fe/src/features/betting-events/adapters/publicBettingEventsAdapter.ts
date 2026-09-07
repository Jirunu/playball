import { ApiError } from '@/app/api/client'
import {
  getPublicBettingEvent,
  getPublicBettingEvents,
  parseBettingEventDetail,
} from '@/features/betting-events/api/publicBettingEventsApi'
import { MockBettingEventsAdapter } from '@/features/betting-events/adapters/mockBettingEventsAdapter'
import type {
  BettingEvent,
  BettingEventDetail,
  BettingEventPage,
} from '@/features/betting-events/model/types'

const adapterName: unknown = import.meta.env.VITE_BETTING_EVENTS_ADAPTER

if (adapterName !== 'mock' && adapterName !== 'http') {
  throw new Error(
    `VITE_BETTING_EVENTS_ADAPTER 값이 올바르지 않습니다: "${String(adapterName)}". ` +
      'mock 또는 http 여야 합니다.',
  )
}

export interface PublicBettingEventsAdapter {
  getFirstPage(signal?: AbortSignal): Promise<BettingEventPage>
  /** 이벤트 한 건. 베팅 화면(S15P21A503-332)이 선택지·금액 범위·마감을 여기서 읽는다. */
  getOne(id: string, signal?: AbortSignal): Promise<BettingEventDetail>
}

class HttpPublicBettingEventsAdapter implements PublicBettingEventsAdapter {
  getFirstPage(signal?: AbortSignal): Promise<BettingEventPage> {
    return getPublicBettingEvents(signal)
  }

  getOne(id: string, signal?: AbortSignal): Promise<BettingEventDetail> {
    return getPublicBettingEvent(id, signal)
  }
}

/** 수수료 5%. 배당률은 수수료를 뺀 풀을 나눈다. */
const NET_POOL_BP = 9_500n
const BASIS_POINT_SCALE = 10_000n

/**
 * 목업 풀. **선택지 순서대로** 쓴다.
 *
 * 이벤트마다 다르게 두는 이유는 화면 분기가 둘이기 때문이다 — 베팅이 있는 경우와,
 * 아무도 걸지 않아 배당률이 센티널(`'0'`)로 오는 경우. 후자를 재현할 이벤트가 없으면
 * 그 분기는 연동 전까지 한 번도 눌러보지 못한다.
 */
const MOCK_POOLS: Record<string, [bigint, bigint]> = {
  '57': [20_000n, 10_000n],
  '56': [0n, 0n],
}

const DEFAULT_MOCK_POOL: [bigint, bigint] = [5_000n, 5_000n]

class MockPublicBettingEventsAdapter implements PublicBettingEventsAdapter {
  private readonly adapter = new MockBettingEventsAdapter()

  getFirstPage(signal?: AbortSignal): Promise<BettingEventPage> {
    return this.adapter.getAll({ page: 1, size: 20 }, signal)
  }

  async getOne(id: string, signal?: AbortSignal): Promise<BettingEventDetail> {
    // 목록 목업을 원본으로 삼는다. 상세용 목록을 따로 두면 두 화면이 다른 이벤트를 보여준다.
    const page = await this.adapter.getAll({ page: 1, size: 100 }, signal)
    const event = page.items.find((item) => item.id === id)

    if (event === undefined) {
      throw new ApiError('NOT_FOUND', 404, '경기를 찾을 수 없습니다.')
    }

    // 목업도 같은 파서를 거친다. 우회하면 연동 시점에 검증 안 된 채로 붙는다.
    return parseBettingEventDetail(toDetailShape(event))
  }
}

/** 목록 항목에 풀을 얹어 서버 상세 응답의 모양으로 되돌린다. */
function toDetailShape(event: BettingEvent): unknown {
  const pools = MOCK_POOLS[event.id] ?? DEFAULT_MOCK_POOL
  const totalPool = pools[0] + pools[1]
  const netPool = (totalPool * NET_POOL_BP) / BASIS_POINT_SCALE

  return {
    ...event,
    totalPool: totalPool.toString(),
    options: event.options.map((option, index) => {
      const pool = pools[index] ?? 0n

      return {
        ...option,
        pool: pool.toString(),
        poolShareBp: totalPool === 0n ? 0 : Number((pool * BASIS_POINT_SCALE) / totalPool),
        // 분모가 0 이면 계산할 수 없다. 백엔드가 정한 센티널('0')을 그대로 쓴다.
        oddsBp: pool === 0n ? '0' : ((netPool * BASIS_POINT_SCALE) / pool).toString(),
      }
    }),
  }
}

export const publicBettingEventsAdapter: PublicBettingEventsAdapter =
  adapterName === 'http'
    ? new HttpPublicBettingEventsAdapter()
    : new MockPublicBettingEventsAdapter()

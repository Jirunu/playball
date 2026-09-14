import { ApiError } from '@/app/api/client'
import {
  getPublicBettingEvent,
  getPublicBettingEvents,
  parseBettingEventDetail,
  validateBettingEventId,
} from '@/features/betting-events/api/publicBettingEventsApi'
import { MockBettingEventsAdapter } from '@/features/betting-events/adapters/mockBettingEventsAdapter'
import {
  mockTotalPool,
  readMockEventPools,
} from '@/features/betting-events/adapters/mockEventSeeds'
import type {
  BettingEvent,
  BettingEventDetail,
  BettingEventListQuery,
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
  /**
   * 이벤트 목록 한 쪽 (S15P21A503-571).
   *
   * 전에는 `getFirstPage(signal)` 이었다. 첫 쪽 말고는 요청할 수단이 없어서 21번째 이벤트에
   * 화면으로 도달할 수 없었다. 쿼리를 받게 바꾸면서 이름도 사실에 맞췄다.
   */
  getPage(query: BettingEventListQuery, signal?: AbortSignal): Promise<BettingEventPage>
  /**
   * 이벤트 한 건. 상세 화면(S15P21A503-320)과 베팅 화면(S15P21A503-332)이 함께 쓴다.
   * 베팅 쪽은 여기서 선택지·금액 범위·마감을 읽는다.
   */
  getById(id: string, signal?: AbortSignal): Promise<BettingEventDetail>
}

class HttpPublicBettingEventsAdapter implements PublicBettingEventsAdapter {
  getPage(query: BettingEventListQuery, signal?: AbortSignal): Promise<BettingEventPage> {
    return getPublicBettingEvents(query, signal)
  }

  getById(id: string, signal?: AbortSignal): Promise<BettingEventDetail> {
    return getPublicBettingEvent(id, signal)
  }
}

class MockPublicBettingEventsAdapter implements PublicBettingEventsAdapter {
  private readonly adapter = new MockBettingEventsAdapter()

  getPage(query: BettingEventListQuery, signal?: AbortSignal): Promise<BettingEventPage> {
    // 목업도 같은 쿼리를 그대로 받는다. 여기서 page 를 1 로 굳히면 목업에서만 쪽 이동이
    // 죽어, 연동 전까지 이 티켓을 검증할 수 없다.
    return this.adapter.getAll(query, signal)
  }

  async getById(id: string, signal?: AbortSignal): Promise<BettingEventDetail> {
    // http 경로는 getPublicBettingEvent 가 형식을 먼저 본다. 목업만 통과시키면
    // 주소창에 잘못된 id 를 넣었을 때 두 모드가 다르게 굴러간다.
    validateBettingEventId(id)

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

/**
 * 목록 항목에 상세에만 있는 칸(`pool` · `totalPool`)을 얹는다.
 *
 * 배당률과 지분은 **목록 어댑터가 이미 실어 준다**(`mockOptionOdds`). 여기서 다시 계산하면
 * 같은 경기가 목록과 상세에서 다른 배당으로 보인다 — 식을 한 곳에만 둔다.
 *
 * 풀은 씨앗 파일이 정본이다 — 예상 수령액 목업(`mockBetsAdapter`)이 같은 값을 본다.
 */
function toDetailShape(event: BettingEvent): unknown {
  const pools = readMockEventPools(event.id)

  return {
    ...event,
    totalPool: mockTotalPool(event.id),
    options: event.options.map((option, index) => ({
      ...option,
      pool: (pools[index] ?? 0n).toString(),
    })),
  }
}

export const publicBettingEventsAdapter: PublicBettingEventsAdapter =
  adapterName === 'http'
    ? new HttpPublicBettingEventsAdapter()
    : new MockPublicBettingEventsAdapter()

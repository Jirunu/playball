import { ApiError } from '@/app/api/client'
import { parseCreateResult } from '@/features/prediction-events/api/adminPredictionEventsApi'
import type { PredictionEventsAdapter } from '@/features/prediction-events/adapters/predictionEventsAdapter'
import type {
  CreatePredictionEventRequest,
  CreatePredictionEventResponse,
  PredictionEvent,
  PredictionEventListQuery,
  PredictionEventPage,
} from '@/features/prediction-events/model/types'

const MOCK_EVENTS: PredictionEvent[] = [
  {
    id: 57,
    title: '한국시리즈 우승팀은 KIA 타이거즈일까요?',
    options: [
      { id: 1, label: '예' },
      { id: 2, label: '아니오' },
    ],
    status: 'OPEN',
    openTime: '2026-08-25T09:00:00+09:00',
    closeTime: '2026-09-30T18:00:00+09:00',
    createdAt: '2026-08-25T08:30:00+09:00',
  },
  {
    id: 56,
    title: '서울의 9월 평균 기온이 25도를 넘을까요?',
    options: [
      { id: 3, label: '넘는다' },
      { id: 4, label: '넘지 않는다' },
    ],
    status: 'SCHEDULED',
    openTime: '2026-09-01T00:00:00+09:00',
    closeTime: '2026-09-30T23:59:00+09:00',
    createdAt: '2026-08-24T14:00:00+09:00',
  },
  {
    id: 55,
    title: '비트코인이 8월 안에 신고가를 경신할까요?',
    options: [
      { id: 5, label: '경신한다' },
      { id: 6, label: '경신하지 않는다' },
    ],
    status: 'CLOSED',
    openTime: '2026-08-01T00:00:00+09:00',
    closeTime: '2026-08-20T18:00:00+09:00',
    createdAt: '2026-07-30T10:00:00+09:00',
  },
  {
    id: 54,
    title: '이번 주말 서울에 비가 올까요?',
    options: [
      { id: 7, label: '온다' },
      { id: 8, label: '오지 않는다' },
    ],
    status: 'SETTLED',
    openTime: '2026-08-10T09:00:00+09:00',
    closeTime: '2026-08-14T18:00:00+09:00',
    createdAt: '2026-08-09T11:00:00+09:00',
  },
  {
    id: 53,
    title: '취소된 이벤트 목업',
    options: [
      { id: 9, label: '선택 A' },
      { id: 10, label: '선택 B' },
    ],
    status: 'CANCELED',
    openTime: null,
    closeTime: '2026-08-31T18:00:00+09:00',
    createdAt: '2026-08-08T13:00:00+09:00',
  },
]

export class MockPredictionEventsAdapter implements PredictionEventsAdapter {
  private createdCount = 0

  async getAll(
    query: PredictionEventListQuery,
    signal?: AbortSignal,
  ): Promise<PredictionEventPage> {
    await Promise.resolve()
    if (signal?.aborted) throw new DOMException('요청이 취소되었습니다.', 'AbortError')

    const filtered = query.status
      ? MOCK_EVENTS.filter((event) => event.status === query.status)
      : MOCK_EVENTS
    const start = (query.page - 1) * query.size

    return {
      items: filtered.slice(start, start + query.size),
      page: query.page,
      size: query.size,
      totalElements: filtered.length,
      totalPages: Math.ceil(filtered.length / query.size),
    }
  }

  async create(request: CreatePredictionEventRequest): Promise<CreatePredictionEventResponse> {
    await Promise.resolve()

    // ⚠️ 연동 시점에 지울 임시 코드. 실패 경로를 눈으로 확인하려고 둔다.
    if (request.title.startsWith('ERROR')) {
      throw new ApiError('INVALID_REQUEST', 400, '이벤트를 생성하지 못했습니다.')
    }

    this.createdCount += 1
    const sequence = String(this.createdCount).padStart(4, '0')

    // 실제 서버도 목록 번호가 아니라 트랜잭션 정보를 준다. 같은 파서를 거친다.
    return parseCreateResult({
      chainId: 31337,
      txHash: `0x${sequence.repeat(16)}`,
      nonce: String(1000 + this.createdCount),
    })
  }
}

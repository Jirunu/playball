import { apiRequest } from '@/app/api/client'
import type {
  MileageGrant,
  MileageGrantResponse,
  MileageGrantsPage,
  MileageGrantsPageResponse,
  MileageGrantsQuery,
} from '@/features/mileage/model/types'

/** 본인 조회 경로의 뿌리. `userId` 는 경로 조각이라 인코딩한다 (S15P21A503-415). */
const usersBase = (userId: string) => `/api/v1/users/${encodeURIComponent(userId)}`

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

/**
 * 적립 한 줄. **모든 칸이 필수다.**
 *
 * 참가 내역 파서처럼 관대한 칸을 두지 않았다 — 그쪽은 서버가 아직 안 주는 필드를 미리 읽고
 * 있어서 필요했던 완화이고, 이 응답은 BE 가 이미 다섯 칸을 전부 내려준다. 없으면 계약이
 * 어긋난 것이므로 조용히 넘기지 않는다.
 */
export function parseMileageGrantResponse(value: unknown): MileageGrantResponse {
  if (
    !isRecord(value) ||
    typeof value.id !== 'string' ||
    typeof value.amount !== 'string' ||
    typeof value.betId !== 'string' ||
    typeof value.eventTitle !== 'string' ||
    typeof value.createdAt !== 'string'
  ) {
    throw new TypeError('마일리지 적립 내역 응답 형식이 올바르지 않습니다.')
  }

  return {
    id: value.id,
    amount: value.amount,
    betId: value.betId,
    eventTitle: value.eventTitle,
    createdAt: value.createdAt,
  }
}

/** 외부 응답을 화면 모델로 옮기는 유일한 매퍼. 지금은 모양이 같아 옮기기만 한다. */
export function mapMileageGrant(value: MileageGrantResponse): MileageGrant {
  return {
    id: value.id,
    amount: value.amount,
    betId: value.betId,
    eventTitle: value.eventTitle,
    createdAt: value.createdAt,
  }
}

function parseMileageGrantsPageResponse(value: unknown): MileageGrantsPageResponse {
  if (
    !isRecord(value) ||
    !Array.isArray(value.items) ||
    typeof value.page !== 'number' ||
    typeof value.size !== 'number' ||
    typeof value.totalElements !== 'number' ||
    typeof value.totalPages !== 'number'
  ) {
    throw new TypeError('마일리지 적립 내역 응답 형식이 올바르지 않습니다.')
  }

  return {
    items: value.items.map(parseMileageGrantResponse),
    page: value.page,
    size: value.size,
    totalElements: value.totalElements,
    totalPages: value.totalPages,
  }
}

export function parseMileageGrantsPage(value: unknown): MileageGrantsPage {
  const response = parseMileageGrantsPageResponse(value)
  return { ...response, items: response.items.map(mapMileageGrant) }
}

/** 조회라서 `AbortSignal` 을 받는다 (코드 규칙 9). */
export async function fetchMileageGrants(
  userId: string,
  query: MileageGrantsQuery,
  signal?: AbortSignal,
): Promise<MileageGrantsPage> {
  const params = new URLSearchParams({ page: String(query.page), size: String(query.size) })
  const data = await apiRequest<unknown>(
    `${usersBase(userId)}/mileage-grants?${params.toString()}`,
    { signal },
  )
  return parseMileageGrantsPage(data)
}

import { RAFFLE_EVENT_STATUSES, type RaffleEventStatus } from '@app/shared'

import { apiRequest } from '@/app/api/client'
import type {
  MyRaffleEntriesPage,
  MyRaffleEntriesQuery,
  MyRaffleEntry,
} from '@/features/raffle-entries/model/types'

/** 본인 조회 경로의 뿌리. `userId` 는 경로 조각이라 인코딩한다 (`features/mileage` 와 같다). */
const usersBase = (userId: string) => `/api/v1/users/${encodeURIComponent(userId)}`

/**
 * 파서를 `export` 하는 이유는 **목업 어댑터가 같은 파서를 거쳐야 하기 때문**이다 (코드 규칙 3).
 * 우회하면 연동 시점에 검증 안 된 모양으로 붙는다.
 */

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function isStatus(value: unknown): value is RaffleEventStatus {
  return typeof value === 'string' && RAFFLE_EVENT_STATUSES.some((status) => status === value)
}

/** 문자열 또는 `null`. `prizeName` 처럼 "없음" 이 값인 칸에 쓴다. */
function isNullableString(value: unknown): value is string | null {
  return typeof value === 'string' || value === null
}

/**
 * `true` · `false` · `null` 셋을 통과시키되 **`undefined` 는 막는다.**
 *
 * 추첨 전이면 서버가 명시적으로 `null` 을 실어 준다. 칸이 아예 없으면 계약이 어긋난 것이다.
 */
function isNullableBoolean(value: unknown): value is boolean | null {
  return typeof value === 'boolean' || value === null
}

export function parseMyRaffleEntry(value: unknown): MyRaffleEntry {
  if (
    !isRecord(value) ||
    typeof value.id !== 'string' ||
    typeof value.raffleEventId !== 'string' ||
    typeof value.raffleEventTitle !== 'string' ||
    typeof value.quantity !== 'number' ||
    typeof value.mileageSpent !== 'string' ||
    !isStatus(value.raffleStatus) ||
    !isNullableBoolean(value.isWinner) ||
    !isNullableString(value.prizeName) ||
    typeof value.createdAt !== 'string'
  ) {
    throw new TypeError('내 응모 내역 응답 형식이 올바르지 않습니다.')
  }

  return {
    id: value.id,
    raffleEventId: value.raffleEventId,
    raffleEventTitle: value.raffleEventTitle,
    quantity: value.quantity,
    mileageSpent: value.mileageSpent,
    raffleStatus: value.raffleStatus,
    isWinner: value.isWinner,
    prizeName: value.prizeName,
    createdAt: value.createdAt,
  }
}

export function parseMyRaffleEntriesPage(value: unknown): MyRaffleEntriesPage {
  if (!isRecord(value) || !Array.isArray(value.items)) {
    throw new TypeError('내 응모 내역 응답 형식이 올바르지 않습니다.')
  }

  const items = value.items.map(parseMyRaffleEntry)

  if (
    typeof value.page !== 'number' ||
    typeof value.size !== 'number' ||
    typeof value.totalElements !== 'number' ||
    typeof value.totalPages !== 'number'
  ) {
    throw new TypeError('내 응모 내역 응답 형식이 올바르지 않습니다.')
  }

  return {
    items,
    page: value.page,
    size: value.size,
    totalElements: value.totalElements,
    totalPages: value.totalPages,
  }
}

/**
 * 내 응모 내역 한 쪽. 조회라서 `AbortSignal` 을 받는다 (코드 규칙 9).
 *
 * ⚠️ **`userId` 는 인가에만 쓰인다.** 서버는 조회 자체를 세션 값으로 하고, 경로의 ID 가
 * 본인이 아니면 **403** 이다 (없는 ID 도 같은 403 — 계정 존재 여부를 흘리지 않는다).
 */
export async function fetchMyRaffleEntries(
  userId: string,
  query: MyRaffleEntriesQuery,
  signal?: AbortSignal,
): Promise<MyRaffleEntriesPage> {
  const params = new URLSearchParams({ page: String(query.page), size: String(query.size) })
  const data = await apiRequest<unknown>(`${usersBase(userId)}/entries?${params.toString()}`, {
    signal,
  })
  return parseMyRaffleEntriesPage(data)
}

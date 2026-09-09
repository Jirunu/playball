import {
  CHARGE_STATUSES,
  POINT_TRANSACTION_STATUSES,
  type ChargeStatus,
  type PointTransactionStatus,
} from '@app/shared'

import { apiRequest } from '@/app/api/client'
import {
  HISTORY_ASSETS,
  HISTORY_DIRECTIONS,
  type ChargeRequest,
  type ChargeResult,
  type HistoryAsset,
  type HistoryDirection,
  type PointTransactionsPage,
  type PointTransactionsQuery,
  type WalletHistoryRow,
} from '@/features/point-charge/model/types'

const CHARGES = '/api/v1/point-transactions/charges'

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function isChargeStatus(value: unknown): value is ChargeStatus {
  return typeof value === 'string' && (CHARGE_STATUSES as readonly string[]).includes(value)
}

/** 원장 전체 집합. 충전 4종에 인출의 `BURNED` 가 더해진 5종이다. */
function isPointTransactionStatus(value: unknown): value is PointTransactionStatus {
  return (
    typeof value === 'string' && (POINT_TRANSACTION_STATUSES as readonly string[]).includes(value)
  )
}

/** `null` 이거나 문자열인 칸. 서버가 안 준 경우도 `null` 로 맞춘다. */
function optionalString(value: unknown): string | null {
  if (value === null || value === undefined) return null
  return typeof value === 'string' ? value : null
}

/**
 * 원장 줄의 공통 칸. **상태는 여기서 보지 않는다.**
 *
 * 단건(충전)과 목록(원장)이 허용하는 상태 집합이 다르기 때문이다 — 단건은 4종, 목록은
 * `BURNED` 를 포함한 5종이다 (S15P21A503-401). 나머지 칸은 완전히 같아서 한 곳에 둔다.
 *
 * `id` 를 `String()` 으로 정규화한다 — BIGINT 라 서버는 문자열로 주지만, 목업이 실수로
 * number 를 넣어도 화면까지 흘러가지 않게 여기서 막는다.
 */
function parseLedgerFields(value: unknown, message: string): Omit<ChargeResult, 'status'> {
  if (
    !isRecord(value) ||
    (typeof value.id !== 'string' && typeof value.id !== 'number') ||
    typeof value.amount !== 'string'
  ) {
    throw new TypeError(message)
  }

  return {
    id: String(value.id),
    amount: value.amount,
    createdAt: typeof value.createdAt === 'string' ? value.createdAt : undefined,
    chainId: typeof value.chainId === 'number' ? value.chainId : null,
    txHash: optionalString(value.txHash),
    failReason: optionalString(value.failReason),
  }
}

/** 목업 어댑터도 이 파서를 거친다. 우회하면 연동 시점에 검증 안 된 채로 붙는다. */
export function parseChargeResult(value: unknown): ChargeResult {
  const message = '충전 응답 형식이 올바르지 않습니다.'
  const base = parseLedgerFields(value, message)
  const status: unknown = isRecord(value) ? value.status : undefined

  if (!isChargeStatus(status)) throw new TypeError(message)

  return { ...base, status }
}

/**
 * 충전을 신청한다. **`AbortSignal` 을 받지 않는다** — 끊어도 서버 처리가 취소되지 않아,
 * 실제로 만들어진 원장 줄을 사용자에게 못 알려주는 상태가 된다.
 */
export async function requestCharge(request: ChargeRequest): Promise<ChargeResult> {
  const data = await apiRequest<unknown>(CHARGES, { method: 'POST', body: request })
  return parseChargeResult(data)
}

/**
 * 충전 한 건의 현재 상태.
 *
 * **조회라서 `AbortSignal` 을 받는다** — 화면을 떠나면 폴링이 멈춰야 한다. 신청(POST)이
 * 받지 않는 것과 반대다.
 *
 * 응답이 신청 응답과 같은 모양이라 파서를 공유한다 (`createdAt` 만 더 온다).
 */
export async function fetchCharge(id: string, signal?: AbortSignal): Promise<ChargeResult> {
  const data = await apiRequest<unknown>(`${CHARGES}/${id}`, { signal })
  return parseChargeResult(data)
}

/**
 * 내 포인트 원장 — **충전과 인출이 한 목록으로 온다** (S15P21A503-205).
 *
 * 전에는 프론트가 제안만 해 둔 경로였고, 두 API 를 각각 300건까지 받아 로컬에서 합쳤다
 * (`lib/historySource.ts`, S15P21A503-350). 그 파일은 S15P21A503-401 에서 사라졌다.
 */
/** 본인 조회 경로의 뿌리. `userId` 는 경로 조각이라 인코딩한다 (S15P21A503-415). */
const usersBase = (userId: string) => `/api/v1/users/${encodeURIComponent(userId)}`

function isDirection(value: unknown): value is HistoryDirection {
  return typeof value === 'string' && (HISTORY_DIRECTIONS as readonly string[]).includes(value)
}

function isAsset(value: unknown): value is HistoryAsset {
  return typeof value === 'string' && (HISTORY_ASSETS as readonly string[]).includes(value)
}

/**
 * 원장 한 줄.
 *
 * **상태를 5종으로 본다** — 목록은 원장을 그대로 보므로 인출의 `BURNED` 가 올 수 있다.
 * 4종으로 검사하면 그 한 줄 때문에 목록이 통째로 안 뜬다 (S15P21A503-401).
 *
 * 축(`direction`·`asset`)이 없으면 **충전·포인트로 본다.** 원장에 `asset` 컬럼이 없어
 * 서버가 그 칸을 주지 않는다 — 이 표의 줄은 전부 포인트다(마일리지는 ADR-0008 로 원장이
 * 없고 `features/mileage` 가 별도 API 로 그린다).
 */
export function parseWalletHistoryRow(value: unknown): WalletHistoryRow {
  const message = '내 포인트 원장 응답 형식이 올바르지 않습니다.'
  const base = parseLedgerFields(value, message)
  const record = isRecord(value) ? value : {}

  if (!isPointTransactionStatus(record.status)) throw new TypeError(message)

  return {
    ...base,
    status: record.status,
    direction: isDirection(record.direction) ? record.direction : 'CHARGE',
    asset: isAsset(record.asset) ? record.asset : 'POINT',
  }
}

export function parsePointTransactionsPage(value: unknown): PointTransactionsPage {
  if (
    !isRecord(value) ||
    !Array.isArray(value.items) ||
    typeof value.page !== 'number' ||
    typeof value.size !== 'number' ||
    typeof value.totalElements !== 'number' ||
    typeof value.totalPages !== 'number'
  ) {
    throw new TypeError('내 포인트 원장 응답 형식이 올바르지 않습니다.')
  }

  return {
    // 요소도 같은 파서를 거친다. 목록만 검증을 건너뛰면 거기서만 형식이 어긋난 채로 들어온다.
    items: value.items.map(parseWalletHistoryRow),
    page: value.page,
    size: value.size,
    totalElements: value.totalElements,
    totalPages: value.totalPages,
  }
}

export async function fetchPointTransactions(
  userId: string,
  query: PointTransactionsQuery,
  signal?: AbortSignal,
): Promise<PointTransactionsPage> {
  // 조건이 없는 축은 아예 보내지 않는다. "전체" 를 값으로 만드는 것보다 계약이 단순하다.
  const params = new URLSearchParams({ page: String(query.page), size: String(query.size) })
  if (query.direction !== undefined) params.set('direction', query.direction)
  if (query.asset !== undefined) params.set('asset', query.asset)
  if (query.status !== undefined) params.set('status', query.status)
  if (query.keyword !== undefined && query.keyword !== '') params.set('q', query.keyword)

  const data = await apiRequest<unknown>(
    `${usersBase(userId)}/point-transactions?${params.toString()}`,
    { signal },
  )
  return parsePointTransactionsPage(data)
}

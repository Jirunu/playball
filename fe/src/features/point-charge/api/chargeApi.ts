import { CHARGE_STATUSES, type ChargeStatus } from '@app/shared'

import { apiRequest } from '@/app/api/client'
import {
  HISTORY_ASSETS,
  HISTORY_DIRECTIONS,
  type ChargeHistoryPage,
  type ChargeHistoryQuery,
  type ChargeRequest,
  type ChargeResult,
  type HistoryAsset,
  type HistoryDirection,
  type WalletHistoryRow,
} from '@/features/point-charge/model/types'

const CHARGES = '/api/v1/point-transactions/charges'

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function isChargeStatus(value: unknown): value is ChargeStatus {
  return typeof value === 'string' && (CHARGE_STATUSES as readonly string[]).includes(value)
}

/** `null` 이거나 문자열인 칸. 서버가 안 준 경우도 `null` 로 맞춘다. */
function optionalString(value: unknown): string | null {
  if (value === null || value === undefined) return null
  return typeof value === 'string' ? value : null
}

/**
 * 목업 어댑터도 이 파서를 거친다. 우회하면 연동 시점에 검증 안 된 채로 붙는다.
 *
 * `id` 를 `String()` 으로 정규화한다 — BIGINT 라 서버는 문자열로 주지만, 목업이 실수로
 * number 를 넣어도 화면까지 흘러가지 않게 여기서 막는다.
 */
export function parseChargeResult(value: unknown): ChargeResult {
  if (
    !isRecord(value) ||
    (typeof value.id !== 'string' && typeof value.id !== 'number') ||
    !isChargeStatus(value.status) ||
    typeof value.amount !== 'string'
  ) {
    throw new TypeError('충전 응답 형식이 올바르지 않습니다.')
  }

  return {
    id: String(value.id),
    status: value.status,
    amount: value.amount,
    createdAt: typeof value.createdAt === 'string' ? value.createdAt : undefined,
    chainId: typeof value.chainId === 'number' ? value.chainId : null,
    txHash: optionalString(value.txHash),
    failReason: optionalString(value.failReason),
  }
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
 * 내 충전 내역.
 *
 * ⚠️ **백엔드에 아직 이 엔드포인트가 없다.** `api_convention` 의 이름 규칙(`/me/…`,
 * 복수형 리소스)에 맞춰 FE 가 제안하는 경로이고, `-205` 담당자와 맞춰야 한다. 그때까지는
 * 목업 어댑터만 이 계약을 만족한다.
 */
const MY_POINT_TRANSACTIONS = '/api/v1/me/point-transactions'

function isDirection(value: unknown): value is HistoryDirection {
  return typeof value === 'string' && (HISTORY_DIRECTIONS as readonly string[]).includes(value)
}

function isAsset(value: unknown): value is HistoryAsset {
  return typeof value === 'string' && (HISTORY_ASSETS as readonly string[]).includes(value)
}

/**
 * 내역 한 줄.
 *
 * 축(`direction`·`asset`)이 없으면 **충전·포인트로 본다.** 지금 백엔드가 줄 수 있는 것이 그
 * 조합뿐이라, 목록 계약이 확정되기 전에도 화면이 돈다. 서버가 축을 보내기 시작하면 그대로
 * 쓰인다.
 */
export function parseWalletHistoryRow(value: unknown): WalletHistoryRow {
  const base = parseChargeResult(value)
  const record = isRecord(value) ? value : {}

  return {
    ...base,
    direction: isDirection(record.direction) ? record.direction : 'CHARGE',
    asset: isAsset(record.asset) ? record.asset : 'POINT',
  }
}

export function parseChargeHistoryPage(value: unknown): ChargeHistoryPage {
  if (
    !isRecord(value) ||
    !Array.isArray(value.items) ||
    typeof value.page !== 'number' ||
    typeof value.size !== 'number' ||
    typeof value.totalElements !== 'number' ||
    typeof value.totalPages !== 'number'
  ) {
    throw new TypeError('충전 내역 응답 형식이 올바르지 않습니다.')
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

export async function fetchCharges(
  query: ChargeHistoryQuery,
  signal?: AbortSignal,
): Promise<ChargeHistoryPage> {
  // 조건이 없는 축은 아예 보내지 않는다. "전체" 를 값으로 만드는 것보다 계약이 단순하다.
  const params = new URLSearchParams({ page: String(query.page), size: String(query.size) })
  if (query.direction !== undefined) params.set('direction', query.direction)
  if (query.asset !== undefined) params.set('asset', query.asset)
  if (query.status !== undefined) params.set('status', query.status)
  if (query.keyword !== undefined && query.keyword !== '') params.set('q', query.keyword)

  const data = await apiRequest<unknown>(`${MY_POINT_TRANSACTIONS}?${params.toString()}`, {
    signal,
  })
  return parseChargeHistoryPage(data)
}

import { WITHDRAW_STATUSES, type WithdrawStatus } from '@app/shared'

import { apiRequest } from '@/app/api/client'
import type {
  Eip712Field,
  MyWithdrawalsPage,
  MyWithdrawalsQuery,
  WithdrawalReceipt,
  WithdrawIntentRequest,
  WithdrawSigningDocument,
  WithdrawSubmitRequest,
} from '@/features/point-withdrawal/model/types'

const WITHDRAWALS = '/api/v1/point-transactions/withdrawals'
const WITHDRAWAL_INTENTS = `${WITHDRAWALS}/intents`
/** 본인 조회 경로의 뿌리. `userId` 는 경로 조각이라 인코딩한다 (S15P21A503-415). */
const usersBase = (userId: string) => `/api/v1/users/${encodeURIComponent(userId)}`

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function isWithdrawStatus(value: unknown): value is WithdrawStatus {
  return typeof value === 'string' && (WITHDRAW_STATUSES as readonly string[]).includes(value)
}

/** `null` 이거나 문자열인 칸. 서버가 안 주면 `null` 로 맞춘다. */
function optionalString(value: unknown): string | null {
  if (typeof value === 'string' && value !== '') return value
  return null
}

/** EIP-712 타입 정의 한 묶음. 항목을 고르거나 버리지 않는다 — 지갑에 그대로 넘길 것이다. */
function parseTypes(value: unknown): Record<string, Eip712Field[]> {
  if (!isRecord(value)) throw new TypeError('서명 문서 형식이 올바르지 않습니다.')

  const types: Record<string, Eip712Field[]> = {}
  for (const [typeName, fields] of Object.entries(value)) {
    if (!Array.isArray(fields)) throw new TypeError('서명 문서 형식이 올바르지 않습니다.')

    types[typeName] = fields.map((field) => {
      if (!isRecord(field) || typeof field.name !== 'string' || typeof field.type !== 'string') {
        throw new TypeError('서명 문서 형식이 올바르지 않습니다.')
      }
      return { name: field.name, type: field.type }
    })
  }

  // 주 타입이 없으면 지갑이 서명할 대상이 없다. EIP712Domain 은 반대로 있어야 하지만,
  // 없다고 여기서 막지는 않는다 — 그 판단은 서명 함수의 몫이다 (베팅과 같은 규칙).
  if (types.Withdraw === undefined) throw new TypeError('서명 문서에 Withdraw 타입이 없습니다.')

  return types
}

/**
 * 서명 문서 파서.
 *
 * **값을 다듬지 않는다.** `nonce` 를 정규화하거나 `deadline` 을 Date 로 바꾸는 순간 서명이
 * 깨진다. 여기서 하는 일은 "받은 그대로 써도 되는 모양인가" 확인뿐이다.
 *
 * 목업 어댑터도 이 파서를 거친다. 우회하면 연동 시점에 검증 안 된 채로 붙는다 (코드 규칙 3).
 */
export function parseWithdrawSigningDocument(value: unknown): WithdrawSigningDocument {
  if (!isRecord(value) || value.primaryType !== 'Withdraw' || !isRecord(value.domain)) {
    throw new TypeError('서명 문서 형식이 올바르지 않습니다.')
  }

  const { domain, message } = value
  if (
    typeof domain.name !== 'string' ||
    typeof domain.version !== 'string' ||
    typeof domain.chainId !== 'number' ||
    typeof domain.verifyingContract !== 'string'
  ) {
    throw new TypeError('서명 도메인 형식이 올바르지 않습니다.')
  }

  if (
    !isRecord(message) ||
    typeof message.account !== 'string' ||
    typeof message.amount !== 'string' ||
    typeof message.nonce !== 'string' ||
    // 유닉스 초 정수다. 문자열로 오면 서명 인코딩이 달라지므로 여기서 막는다.
    typeof message.deadline !== 'number'
  ) {
    throw new TypeError('서명 대상 형식이 올바르지 않습니다.')
  }

  return {
    primaryType: 'Withdraw',
    domain: {
      name: domain.name,
      version: domain.version,
      chainId: domain.chainId,
      verifyingContract: domain.verifyingContract,
    },
    types: parseTypes(value.types),
    message: {
      account: message.account,
      amount: message.amount,
      nonce: message.nonce,
      deadline: message.deadline,
    },
  }
}

/**
 * 인출 한 건 파서.
 *
 * `id` 를 `String()` 으로 정규화한다 — BIGINT 라 서버는 문자열로 주지만, 목업이 실수로
 * number 를 넣어도 화면까지 흘러가지 않게 여기서 막는다.
 *
 * `chainId`·`txHash` 는 `null` 이 정상값이다. 접수 응답에는 `createdAt`·`failReason` 이
 * 없어서 두 칸은 없으면 넣지 않는다.
 */
export function parseWithdrawalReceipt(value: unknown): WithdrawalReceipt {
  if (
    !isRecord(value) ||
    (typeof value.id !== 'string' && typeof value.id !== 'number') ||
    !isWithdrawStatus(value.status) ||
    typeof value.amount !== 'string' ||
    (value.chainId !== null && typeof value.chainId !== 'number')
  ) {
    throw new TypeError('인출 응답 형식이 올바르지 않습니다.')
  }

  const receipt: WithdrawalReceipt = {
    id: String(value.id),
    status: value.status,
    amount: value.amount,
    chainId: value.chainId ?? null,
    txHash: optionalString(value.txHash),
    // 접수 응답에는 이 칸이 없다. 없으면 `null` — "자동 회수 대상이 아니다" 와 같은 결론이라
    // 화면은 어느 쪽이든 안내를 그리지 않는다.
    recoverBy: optionalString(value.recoverBy),
  }

  if (typeof value.createdAt === 'string') receipt.createdAt = value.createdAt
  if (value.failReason !== undefined) receipt.failReason = optionalString(value.failReason)

  return receipt
}

/**
 * 서명할 문서를 발급받는다. **서버에 아무것도 저장되지 않는다** — 받아 두고 서명하지 않아도
 * 남는 것이 없고, 논스는 접수 시점에 처음 기록된다. 이 시점에 잔액은 그대로다.
 *
 * `AbortSignal` 을 받지 않는다 — 발급과 접수를 한 동작으로 다루는 화면에는 중간을 끊을
 * 자리가 없다 (베팅과 같은 규칙).
 */
export async function requestWithdrawIntent(
  request: WithdrawIntentRequest,
): Promise<WithdrawSigningDocument> {
  const data = await apiRequest<unknown>(WITHDRAWAL_INTENTS, { method: 'POST', body: request })
  return parseWithdrawSigningDocument(data)
}

/**
 * 서명을 실어 접수한다. **금액이 곧바로 묶인다** — 차감이 아니라 예약이고, 잔액이 실제로
 * 주는 것은 소각 확정 하나뿐이다 (S15P21A503-355).
 *
 * `AbortSignal` 을 받지 않는다 — 끊어도 서버 접수가 취소되지 않아, 실제로 만들어진 인출을
 * 사용자에게 못 알려주는 상태가 된다 (코드 규칙 9).
 */
export async function submitWithdrawal(request: WithdrawSubmitRequest): Promise<WithdrawalReceipt> {
  const data = await apiRequest<unknown>(WITHDRAWALS, { method: 'POST', body: request })
  return parseWithdrawalReceipt(data)
}

/**
 * 인출 한 건의 현재 상태를 다시 읽는다. **접수와 소각 확정 사이를 화면이 알아내는 수단이다.**
 *
 * 조회라서 `AbortSignal` 을 받는다. 남의 건·없는 건은 서버가 똑같이 404 를 준다.
 */
export async function fetchWithdrawal(
  userId: string,
  id: string,
  signal?: AbortSignal,
): Promise<WithdrawalReceipt> {
  const data = await apiRequest<unknown>(
    `${usersBase(userId)}/withdrawals/${encodeURIComponent(id)}`,
    { signal },
  )
  return parseWithdrawalReceipt(data)
}

/**
 * 내역 페이지 파서.
 *
 * 요소도 **같은 파서를 거친다**(`parseWithdrawalReceipt`). 목록만 검증을 건너뛰면 거기서만
 * 형식이 어긋난 채로 들어온다.
 */
export function parseMyWithdrawalsPage(value: unknown): MyWithdrawalsPage {
  if (
    !isRecord(value) ||
    !Array.isArray(value.items) ||
    typeof value.page !== 'number' ||
    typeof value.size !== 'number' ||
    typeof value.totalElements !== 'number' ||
    typeof value.totalPages !== 'number'
  ) {
    throw new TypeError('인출 내역 응답 형식이 올바르지 않습니다.')
  }

  return {
    items: value.items.map(parseWithdrawalReceipt),
    page: value.page,
    size: value.size,
    totalElements: value.totalElements,
    totalPages: value.totalPages,
  }
}

/** 내 인출 내역. 신청 최신순이다. 조회라서 `AbortSignal` 을 받는다. */
export async function fetchMyWithdrawals(
  userId: string,
  query: MyWithdrawalsQuery,
  signal?: AbortSignal,
): Promise<MyWithdrawalsPage> {
  const params = new URLSearchParams({ page: String(query.page), size: String(query.size) })
  const data = await apiRequest<unknown>(`${usersBase(userId)}/withdrawals?${params.toString()}`, {
    signal,
  })
  return parseMyWithdrawalsPage(data)
}

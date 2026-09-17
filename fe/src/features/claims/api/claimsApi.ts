import { BETTING_EVENT_STATUSES, type BettingEventStatus } from '@app/shared'

import { apiRequest } from '@/app/api/client'
import {
  CLAIM_STATUSES,
  type ClaimIntentRequest,
  type ClaimSigningDocument,
  type ClaimStatus,
  type ClaimSubmitRequest,
  type ClaimTxReceipt,
  type Eip712Field,
  type MyClaim,
} from '@/features/claims/model/types'

const CLAIMS = '/api/v1/claims'
const CLAIM_INTENTS = `${CLAIMS}/intents`
/** 본인 조회 경로의 뿌리. `userId` 는 경로 조각이라 인코딩한다 (S15P21A503-415). */
const usersBase = (userId: string) => `/api/v1/users/${encodeURIComponent(userId)}`

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

export function isClaimStatus(value: unknown): value is ClaimStatus {
  return typeof value === 'string' && (CLAIM_STATUSES as readonly string[]).includes(value)
}

function isEventStatus(value: unknown): value is BettingEventStatus {
  return typeof value === 'string' && (BETTING_EVENT_STATUSES as readonly string[]).includes(value)
}

/** `null` 이거나 문자열인 칸. 서버가 안 주면 `null` 로 맞춘다. */
function optionalString(value: unknown): string | null {
  if (typeof value === 'string' && value !== '') return value
  return null
}

/** `null` 이거나 숫자인 칸. */
function optionalNumber(value: unknown): number | null {
  return typeof value === 'number' ? value : null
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
  // 없다고 여기서 막지는 않는다 — 그 판단은 서명 함수의 몫이다 (베팅·인출과 같은 규칙).
  if (types.Claim === undefined) throw new TypeError('서명 문서에 Claim 타입이 없습니다.')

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
export function parseClaimSigningDocument(value: unknown): ClaimSigningDocument {
  if (!isRecord(value) || value.primaryType !== 'Claim' || !isRecord(value.domain)) {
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
    typeof message.eventId !== 'string' ||
    typeof message.bettor !== 'string' ||
    typeof message.nonce !== 'string' ||
    // 유닉스 초 정수다. 문자열로 오면 서명 인코딩이 달라지므로 여기서 막는다.
    typeof message.deadline !== 'number'
  ) {
    throw new TypeError('서명 대상 형식이 올바르지 않습니다.')
  }

  return {
    primaryType: 'Claim',
    domain: {
      name: domain.name,
      version: domain.version,
      chainId: domain.chainId,
      verifyingContract: domain.verifyingContract,
    },
    types: parseTypes(value.types),
    message: {
      eventId: message.eventId,
      bettor: message.bettor,
      nonce: message.nonce,
      deadline: message.deadline,
    },
  }
}

/**
 * 접수증 파서.
 *
 * 🔴 **`chainId`·`txHash` 가 `null` 일 수 있다** (S15P21A503-693). 백엔드가 수령을 큐로
 * 바꾸면서 전송이 워커로 옮겨갔다 — 접수 응답이 돌아오는 시점에는 아직 트랜잭션이 없다.
 *
 * 화면은 이 값을 쓰지 않고 곧바로 수령 현황을 다시 읽는다. 진행은 그 조회의
 * `claimStatus` 로 본다 — `ACCEPTED`(대기) → `CLAIMING`(전송됨) → `CLAIMED`(확정).
 */
export function parseClaimTxReceipt(value: unknown): ClaimTxReceipt {
  if (
    !isRecord(value) ||
    (typeof value.chainId !== 'number' && value.chainId !== null) ||
    (typeof value.txHash !== 'string' && value.txHash !== null) ||
    // 계정 논스도 문자열이다 — BIGINT 라 number 로 다루면 정밀도를 잃는다.
    (typeof value.nonce !== 'string' && typeof value.nonce !== 'number')
  ) {
    throw new TypeError('수령 접수 응답 형식이 올바르지 않습니다.')
  }

  return {
    chainId: value.chainId,
    txHash: value.txHash,
    nonce: String(value.nonce),
  }
}

/**
 * 수령 건 파서.
 *
 * `payoutAmount` 는 **`null` 을 살려서** 나른다. `?? '0'` 로 뭉개면 정산 전 이벤트가
 * "받을 것 없음" 으로 보인다.
 */
export function parseMyClaim(value: unknown): MyClaim {
  if (
    !isRecord(value) ||
    (typeof value.eventId !== 'string' && typeof value.eventId !== 'number') ||
    typeof value.eventTitle !== 'string' ||
    !isEventStatus(value.eventStatus) ||
    typeof value.optionIndex !== 'number' ||
    typeof value.optionLabel !== 'string' ||
    typeof value.amount !== 'string' ||
    !isClaimStatus(value.claimStatus) ||
    (value.payoutAmount !== null && typeof value.payoutAmount !== 'string')
  ) {
    throw new TypeError('수령 정보 응답 형식이 올바르지 않습니다.')
  }

  return {
    eventId: String(value.eventId),
    eventTitle: value.eventTitle,
    eventStatus: value.eventStatus,
    optionIndex: value.optionIndex,
    optionLabel: value.optionLabel,
    amount: value.amount,
    winningOptionIndex: optionalNumber(value.winningOptionIndex),
    settledAt: optionalString(value.settledAt),
    payoutAmount: value.payoutAmount,
    claimStatus: value.claimStatus,
    claimedAt: optionalString(value.claimedAt),
    claimTxHash: optionalString(value.claimTxHash),
  }
}

/**
 * 서명할 문서를 발급받는다. **서버에 아무것도 저장되지 않는다** — 논스도 남지 않아,
 * 재시도는 문서를 다시 받으면 된다.
 *
 * `AbortSignal` 을 받지 않는다 — 발급과 접수를 한 동작으로 다루는 화면에는 중간을 끊을
 * 자리가 없다 (베팅·인출과 같은 규칙).
 */
export async function requestClaimIntent(
  request: ClaimIntentRequest,
): Promise<ClaimSigningDocument> {
  const data = await apiRequest<unknown>(CLAIM_INTENTS, { method: 'POST', body: request })
  return parseClaimSigningDocument(data)
}

/**
 * 서명을 실어 접수한다. **202 다 — 수령 완료가 아니다.**
 *
 * `AbortSignal` 을 받지 않는다 — 끊어도 체인 전송이 취소되지 않아, 실제로 나간 트랜잭션을
 * 사용자에게 못 알려주는 상태가 된다 (코드 규칙 9).
 */
export async function submitClaim(request: ClaimSubmitRequest): Promise<ClaimTxReceipt> {
  const data = await apiRequest<unknown>(CLAIMS, { method: 'POST', body: request })
  return parseClaimTxReceipt(data)
}

/**
 * 수령 건 하나의 현재 상태를 읽는다. **접수와 지급 확정 사이를 화면이 알아내는 수단이다.**
 *
 * 조회라서 `AbortSignal` 을 받는다. 남의 건·없는 건·확정되지 않은 베팅은 서버가 똑같이
 * 404 를 준다.
 */
export async function fetchClaim(
  userId: string,
  eventId: string,
  signal?: AbortSignal,
): Promise<MyClaim> {
  const data = await apiRequest<unknown>(
    `${usersBase(userId)}/claims/${encodeURIComponent(eventId)}`,
    { signal },
  )
  return parseMyClaim(data)
}

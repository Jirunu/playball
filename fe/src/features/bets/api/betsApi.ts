import { BET_STATUSES, type BetStatus } from '@app/shared'

import { apiRequest } from '@/app/api/client'
import type {
  BetIntentRequest,
  BetReceipt,
  BetSigningDocument,
  BetSubmitRequest,
  Eip712Field,
} from '@/features/bets/model/types'

const BETS = '/api/v1/bets'
const BET_INTENTS = `${BETS}/intents`

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function isBetStatus(value: unknown): value is BetStatus {
  return typeof value === 'string' && (BET_STATUSES as readonly string[]).includes(value)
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
  // 없다고 여기서 막지는 않는다 — 그 판단은 서명 함수(S15P21A503-331)의 몫이다.
  if (types.Bet === undefined) throw new TypeError('서명 문서에 Bet 타입이 없습니다.')

  return types
}

/**
 * 서명 문서 파서.
 *
 * **값을 다듬지 않는다.** `nonce` 를 정규화하거나 `deadline` 을 Date 로 바꾸는 순간 서명이
 * 깨진다. 여기서 하는 일은 "받은 그대로 써도 되는 모양인가" 를 확인하는 것뿐이다.
 *
 * 목업 어댑터도 이 파서를 거친다. 우회하면 연동 시점에 검증 안 된 채로 붙는다.
 */
export function parseBetSigningDocument(value: unknown): BetSigningDocument {
  if (!isRecord(value) || value.primaryType !== 'Bet' || !isRecord(value.domain)) {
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
    typeof message.optionIndex !== 'number' ||
    typeof message.amount !== 'string' ||
    typeof message.nonce !== 'string' ||
    // 유닉스 초 정수다. 문자열로 오면 서명 인코딩이 달라지므로 여기서 막는다.
    typeof message.deadline !== 'number'
  ) {
    throw new TypeError('서명 대상 형식이 올바르지 않습니다.')
  }

  return {
    primaryType: 'Bet',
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
      optionIndex: message.optionIndex,
      amount: message.amount,
      nonce: message.nonce,
      deadline: message.deadline,
    },
  }
}

/**
 * 접수 결과 파서.
 *
 * `id` 를 `String()` 으로 정규화한다 — BIGINT 라 서버는 문자열로 주지만, 목업이 실수로
 * number 를 넣어도 화면까지 흘러가지 않게 여기서 막는다.
 */
export function parseBetReceipt(value: unknown): BetReceipt {
  if (
    !isRecord(value) ||
    (typeof value.id !== 'string' && typeof value.id !== 'number') ||
    !isBetStatus(value.status) ||
    (typeof value.eventId !== 'string' && typeof value.eventId !== 'number') ||
    typeof value.optionIndex !== 'number' ||
    typeof value.amount !== 'string' ||
    typeof value.nonce !== 'string' ||
    typeof value.deadlineAt !== 'string' ||
    typeof value.pointBalance !== 'string'
  ) {
    throw new TypeError('베팅 접수 응답 형식이 올바르지 않습니다.')
  }

  return {
    id: String(value.id),
    status: value.status,
    eventId: String(value.eventId),
    optionIndex: value.optionIndex,
    amount: value.amount,
    nonce: value.nonce,
    deadlineAt: value.deadlineAt,
    pointBalance: value.pointBalance,
  }
}

/**
 * 서명할 문서를 발급받는다. **서버에 아무것도 저장되지 않는다** — 받아 두고 서명하지 않아도
 * 남는 것이 없고, 논스는 접수 시점에 처음 기록된다.
 *
 * **`AbortSignal` 을 받지 않는다.** POST 라서가 아니다(이 호출은 저장하지 않으므로 규칙상
 * 조회에 가깝다). 발급과 접수를 한 동작으로 다루는 화면에는 중간을 끊을 자리가 없고,
 * 지금 이 인자를 쓸 소비자도 없다.
 */
export async function requestBetIntent(request: BetIntentRequest): Promise<BetSigningDocument> {
  const data = await apiRequest<unknown>(BET_INTENTS, { method: 'POST', body: request })
  return parseBetSigningDocument(data)
}

/**
 * 서명을 실어 접수한다. **포인트가 즉시 차감된다.**
 *
 * `AbortSignal` 을 받지 않는다 — 끊어도 서버 접수가 취소되지 않아, 실제로 만들어진 베팅을
 * 사용자에게 못 알려주는 상태가 된다.
 */
export async function submitBet(request: BetSubmitRequest): Promise<BetReceipt> {
  const data = await apiRequest<unknown>(BETS, { method: 'POST', body: request })
  return parseBetReceipt(data)
}

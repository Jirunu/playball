import {
  BET_STATUSES,
  BETTING_EVENT_STATUSES,
  NO_WINNER_OPTION_INDEX,
  type BetStatus,
  type BettingEventStatus,
} from '@app/shared'

import { apiRequest } from '@/app/api/client'
import { CLAIM_STATUSES } from '@/features/bets/model/types'
import type {
  BetIntentRequest,
  BetReceipt,
  BetSigningDocument,
  BetSubmitRequest,
  ClaimStatus,
  Eip712Field,
  MyBet,
  MyBetResponse,
  MyBetsPage,
  MyBetsPageResponse,
  MyBetsQuery,
  PayoutQuote,
  PayoutQuoteQuery,
} from '@/features/bets/model/types'

const BETS = '/api/v1/bets'
const BET_INTENTS = `${BETS}/intents`
const BET_QUOTES = `${BETS}/quotes`

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function isBetStatus(value: unknown): value is BetStatus {
  return typeof value === 'string' && (BET_STATUSES as readonly string[]).includes(value)
}

function isBettingEventStatus(value: unknown): value is BettingEventStatus {
  return typeof value === 'string' && (BETTING_EVENT_STATUSES as readonly string[]).includes(value)
}

function isClaimStatus(value: unknown): value is ClaimStatus {
  return typeof value === 'string' && (CLAIM_STATUSES as readonly string[]).includes(value)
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
 * 견적 응답을 읽는다.
 *
 * **`available` 과 나머지 세 칸의 관계를 여기서 강제하지 않는다.** 백엔드는
 * *"`available=false` 면 금액 필드가 모두 `null`"* 이라고 하지만, 그 조합이 깨져 왔을 때
 * 던지면 화면이 통째로 실패한다. 표시 쪽(`PayoutQuoteLine`)이 `available` 을 먼저 보고
 * 갈라서, 어긋난 응답에서도 **숫자를 지어내지 않고** 산정 불가로 떨어진다.
 */
export function parsePayoutQuote(value: unknown): PayoutQuote {
  const nullableString = (v: unknown): v is string | null => typeof v === 'string' || v === null

  if (
    !isRecord(value) ||
    (typeof value.eventId !== 'string' && typeof value.eventId !== 'number') ||
    typeof value.optionIndex !== 'number' ||
    typeof value.amount !== 'string' ||
    typeof value.available !== 'boolean' ||
    !nullableString(value.expectedPayout) ||
    !nullableString(value.oddsBp) ||
    !nullableString(value.oddsBlockNumber)
  ) {
    throw new TypeError('예상 수령액 응답 형식이 올바르지 않습니다.')
  }

  return {
    eventId: String(value.eventId),
    optionIndex: value.optionIndex,
    amount: value.amount,
    available: value.available,
    expectedPayout: value.expectedPayout,
    oddsBp: value.oddsBp,
    oddsBlockNumber: value.oddsBlockNumber,
  }
}

/**
 * 이 금액을 걸었을 때의 예상 수령액을 묻는다.
 *
 * **조회라서 `AbortSignal` 을 받는다** — 금액을 고칠 때마다 불리므로 이전 요청을 끊을 자리가
 * 실제로 있다. 접수·발급과 반대편이다.
 *
 * ⚠️ 끊는 것만으로는 **이미 날아오고 있는 응답을 되돌리지 못한다.** 응답이 어느 입력에 대한
 * 답인지는 되울림 칸(`eventId`·`optionIndex`·`amount`)으로 부르는 쪽이 대조한다.
 */
export async function fetchPayoutQuote(
  query: PayoutQuoteQuery,
  signal?: AbortSignal,
): Promise<PayoutQuote> {
  const params = new URLSearchParams({
    eventId: query.eventId,
    optionIndex: String(query.optionIndex),
    amount: query.amount,
  })

  const data = await apiRequest<unknown>(`${BET_QUOTES}?${params.toString()}`, { signal })
  return parsePayoutQuote(data)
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
 * 서명을 실어 접수한다. **금액이 곧바로 묶인다** — 차감이 아니라 예약이다(S15P21A503-355).
 *
 * `AbortSignal` 을 받지 않는다 — 끊어도 서버 접수가 취소되지 않아, 실제로 만들어진 베팅을
 * 사용자에게 못 알려주는 상태가 된다.
 */
export async function submitBet(request: BetSubmitRequest): Promise<BetReceipt> {
  const data = await apiRequest<unknown>(BETS, { method: 'POST', body: request })
  return parseBetReceipt(data)
}

/* ── 내 참가 내역 (Slice 1.4.7) ── */

/**
 * ⚠️ **아직 없는 엔드포인트다.** `users/{userId}/claims` 가 `CONFIRMED` 만 조회해서
 * (BE `claims.service`) 대기·거절 베팅을 볼 수 없고, 필터를 열어 달라고 요청해 둔 상태다
 * (`fe/docs/api/my-bets.md`). 경로·필드 이름이 확정되면 이 파일만 고친다.
 */
/** 본인 조회 경로의 뿌리. `userId` 는 경로 조각이라 인코딩한다 (S15P21A503-415). */
const usersBase = (userId: string) => `/api/v1/users/${encodeURIComponent(userId)}`

/** `null` 이거나 문자열인 칸. 서버가 안 주면 `null` 로 맞춘다. */
function optionalString(value: unknown): string | null {
  if (typeof value === 'string' && value !== '') return value
  return null
}

function nullableString(value: unknown, message: string): string | null {
  if (value === null) return null
  if (typeof value === 'string') return value
  throw new TypeError(message)
}

/** 아직 정산 근거를 내려주지 않는 응답과도 호환한다. 값이 오면 문자열만 보존한다. */
function optionalNullableString(value: unknown, message: string): string | null {
  if (value === undefined || value === null) return null
  if (typeof value === 'string') return value
  throw new TypeError(message)
}

function nullableNumber(value: unknown, message: string): number | null {
  if (value === null) return null
  if (typeof value === 'number') return value
  throw new TypeError(message)
}

/**
 * `optionalNullableString` 의 숫자·불리언 판. 값이 오면 검사하고, 없으면 `null` 로 둔다.
 *
 * 없을 때 던지지 않는 이유는 두 필드가 **화면을 보조하는 값**이기 때문이다 — 탐색기 링크와
 * 정산 종류는 없으면 이전 방식으로 떨어지면 되는데, 여기서 던지면 목록이 통째로 안 뜬다.
 * 모양이 틀린 것은 계약 위반이므로 그대로 던진다.
 */
function optionalNullableNumber(value: unknown, message: string): number | null {
  if (value === undefined || value === null) return null
  if (typeof value === 'number') return value
  throw new TypeError(message)
}

function optionalNullableBoolean(value: unknown, message: string): boolean | null {
  if (value === undefined || value === null) return null
  if (typeof value === 'boolean') return value
  throw new TypeError(message)
}

function nullableClaimStatus(value: unknown): ClaimStatus | null {
  if (value === null) return null
  if (isClaimStatus(value)) return value
  throw new TypeError('내 참가 내역의 수령 상태 형식이 올바르지 않습니다.')
}

/**
 * 내 베팅 한 줄 API 응답.
 *
 * 외부 응답은 여기서만 검증한다. 화면이 사용할 정산 종류는 `mapMyBet`에서 파생한다.
 */
export function parseMyBetResponse(value: unknown): MyBetResponse {
  if (
    !isRecord(value) ||
    (typeof value.eventId !== 'string' && typeof value.eventId !== 'number') ||
    typeof value.eventTitle !== 'string' ||
    typeof value.optionIndex !== 'number' ||
    typeof value.optionLabel !== 'string' ||
    typeof value.amount !== 'string' ||
    !isBetStatus(value.betStatus) ||
    typeof value.createdAt !== 'string' ||
    !isBettingEventStatus(value.eventStatus) ||
    (typeof value.winningOptionIndex !== 'number' && value.winningOptionIndex !== null) ||
    (typeof value.payoutAmount !== 'string' && value.payoutAmount !== null) ||
    (typeof value.claimStatus !== 'string' && value.claimStatus !== null) ||
    (typeof value.settledAt !== 'string' && value.settledAt !== null) ||
    (typeof value.claimedAt !== 'string' && value.claimedAt !== null) ||
    (typeof value.claimTxHash !== 'string' && value.claimTxHash !== null)
  ) {
    throw new TypeError('내 참가 내역 응답 형식이 올바르지 않습니다.')
  }

  return {
    eventId: value.eventId,
    eventTitle: value.eventTitle,
    optionIndex: value.optionIndex,
    optionLabel: value.optionLabel,
    amount: value.amount,
    betStatus: value.betStatus,
    createdAt: value.createdAt,
    betTxHash: optionalString(value.betTxHash),
    chainId: optionalNullableNumber(
      value.chainId,
      '내 참가 내역의 체인 ID 형식이 올바르지 않습니다.',
    ),
    rejectReason: optionalString(value.rejectReason),
    eventStatus: value.eventStatus,
    winningOptionIndex: nullableNumber(
      value.winningOptionIndex,
      '내 참가 내역의 승리 선택지 형식이 올바르지 않습니다.',
    ),
    isHit: optionalNullableBoolean(
      value.isHit,
      '내 참가 내역의 적중 여부 형식이 올바르지 않습니다.',
    ),
    settledAt: nullableString(
      value.settledAt,
      '내 참가 내역의 정산 시각 형식이 올바르지 않습니다.',
    ),
    payoutAmount: nullableString(
      value.payoutAmount,
      '내 참가 내역의 수령 가능 포인트 형식이 올바르지 않습니다.',
    ),
    totalPool: optionalNullableString(
      value.totalPool,
      '내 참가 내역의 총 풀 형식이 올바르지 않습니다.',
    ),
    winnerPool: optionalNullableString(
      value.winnerPool,
      '내 참가 내역의 승자 측 풀 형식이 올바르지 않습니다.',
    ),
    rake: optionalNullableString(value.rake, '내 참가 내역의 수수료 형식이 올바르지 않습니다.'),
    claimStatus: nullableClaimStatus(value.claimStatus),
    claimedAt: nullableString(
      value.claimedAt,
      '내 참가 내역의 수령 시각 형식이 올바르지 않습니다.',
    ),
    claimTxHash: nullableString(
      value.claimTxHash,
      '내 참가 내역의 수령 트랜잭션 형식이 올바르지 않습니다.',
    ),
    /*
      🔴 **여기만 던지지 않는다.** 서버가 아직 주지 않는 필드라(S15P21A503-338 요청 중)
      다른 칸처럼 엄격하게 보면 목록이 통째로 안 뜬다. 값이 없거나 모양이 다르면 `null` 로
      떨어뜨려 그 칸만 사라지게 한다. 필드가 나오면 다른 칸과 같은 검사로 올린다.
    */
    mileageAmount: typeof value.mileageAmount === 'string' ? value.mileageAmount : null,
  }
}

/**
 * 정산 결과를 화면이 쓰는 종류로 옮긴다.
 *
 * **적중 여부는 서버 판정(`isHit`)을 먼저 본다** (S15P21A503-399). 예전에는 `payoutAmount`
 * 가 `'0'` 인지로 유추했는데, 같은 규칙이 서버와 프론트 두 곳에 생기는 모양이었다.
 * 값이 없는 응답(목업·구버전)에서는 그 유추가 그대로 남아 화면이 깨지지 않는다.
 *
 * 🔴 **적중자 0명을 `isHit` 보다 먼저 거르는 것이 이 함수의 전부다** (S15P21A503-659).
 * 무승부 응답은 `winningOptionIndex` 가 예약 번호(`NO_WINNER_OPTION_INDEX`)이고
 * **`isHit` 은 `false`** 다 — 서버가 `optionIndex === 255` 로 비교해 전원 불일치가 되기
 * 때문이다(`be` 의 `claims.service.ts` `resolveIsHit`). 그래서 이 줄을 아래로 내리면
 * 무승부가 그대로 `NO_PAYOUT`("미적중")으로 떨어진다. 취소 환불도 같은 이유로 위에 있다.
 *
 * ⚠️ **`null` 을 보지 않는다.** 예전에는 그랬는데 서버는 무승부에 `null` 을 주지 않는다 —
 * 인덱서가 온체인 로그의 예약 번호를 번역 없이 저장하고 응답도 그 값을 그대로 싣는다.
 * `null` 이 나오는 자리는 **취소와 정산 전**뿐이고 둘 다 이 줄에 오기 전에 걸러진다.
 */
function settlementTypeOf(value: MyBetResponse): MyBet['settlementType'] {
  if (value.payoutAmount === null || value.claimStatus === 'PENDING_SETTLEMENT') {
    return 'UNSETTLED'
  }
  if (value.eventStatus === 'CANCELLED') return 'CANCELLED_REFUND'
  if (value.eventStatus === 'SETTLED' && value.winningOptionIndex === NO_WINNER_OPTION_INDEX) {
    return 'NO_WINNER'
  }
  if (value.isHit !== null) return value.isHit ? 'PAYOUT' : 'NO_PAYOUT'
  if (value.payoutAmount === '0') return 'NO_PAYOUT'
  return 'PAYOUT'
}

/** 외부 응답을 화면 모델로 옮기는 유일한 매퍼. */
export function mapMyBet(value: MyBetResponse): MyBet {
  return {
    eventId: String(value.eventId),
    eventTitle: value.eventTitle,
    optionIndex: value.optionIndex,
    optionLabel: value.optionLabel,
    amount: value.amount,
    betStatus: value.betStatus,
    createdAt: value.createdAt,
    betTxHash: value.betTxHash,
    chainId: value.chainId,
    rejectReason: value.rejectReason,
    isHit: value.isHit,
    settlementType: settlementTypeOf(value),
    payoutAmount: value.payoutAmount,
    totalPool: value.totalPool,
    winnerPool: value.winnerPool,
    rake: value.rake,
    claimStatus: value.claimStatus,
    claimedAt: value.claimedAt,
    claimTxHash: value.claimTxHash,
    mileageAmount: value.mileageAmount,
  }
}

export function parseMyBet(value: unknown): MyBet {
  return mapMyBet(parseMyBetResponse(value))
}

function parseMyBetsPageResponse(value: unknown): MyBetsPageResponse {
  if (
    !isRecord(value) ||
    !Array.isArray(value.items) ||
    typeof value.page !== 'number' ||
    typeof value.size !== 'number' ||
    typeof value.totalElements !== 'number' ||
    typeof value.totalPages !== 'number' ||
    // 적중 집계는 봉투에 함께 온다 (S15P21A503-511). 폴백을 두지 않는다 — 없는 값을
    // 만들어 내면 "아직 판정 없음"과 "다 틀렸다"가 같은 화면이 된다.
    typeof value.settledBets !== 'number' ||
    typeof value.hitBets !== 'number' ||
    !(value.hitRate === null || typeof value.hitRate === 'number')
  ) {
    throw new TypeError('내 참가 내역 응답 형식이 올바르지 않습니다.')
  }

  return {
    items: value.items.map(parseMyBetResponse),
    page: value.page,
    size: value.size,
    totalElements: value.totalElements,
    totalPages: value.totalPages,
    hitRate: value.hitRate,
    settledBets: value.settledBets,
    hitBets: value.hitBets,
  }
}

export function parseMyBetsPage(value: unknown): MyBetsPage {
  const response = parseMyBetsPageResponse(value)
  return { ...response, items: response.items.map(mapMyBet) }
}

/** 조회라서 `AbortSignal` 을 받는다 — 쪽을 빠르게 넘기면 이전 요청을 끊어야 한다. */
export async function fetchMyBets(
  userId: string,
  query: MyBetsQuery,
  signal?: AbortSignal,
): Promise<MyBetsPage> {
  const params = new URLSearchParams({ page: String(query.page), size: String(query.size) })
  // 조건이 없으면 아예 보내지 않는다. "전체" 를 값으로 만드는 것보다 계약이 단순하다.
  if (query.status !== undefined) params.set('status', query.status)

  const data = await apiRequest<unknown>(`${usersBase(userId)}/claims?${params.toString()}`, {
    signal,
  })
  return parseMyBetsPage(data)
}

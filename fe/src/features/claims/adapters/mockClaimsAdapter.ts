import {
  EIP712_DOMAIN_NAME,
  EIP712_DOMAIN_VERSION,
  CLAIM_EIP712_TYPES,
  issueNonce,
} from '@app/shared'

import { ApiError } from '@/app/api/client'
import type { ClaimsAdapter } from '@/features/claims/adapters/claimsAdapterPort'
import {
  parseClaimSigningDocument,
  parseClaimTxReceipt,
  parseMyClaim,
} from '@/features/claims/api/claimsApi'
import type {
  ClaimIntentRequest,
  ClaimSigningDocument,
  ClaimStatus,
  ClaimSubmitRequest,
  ClaimTxReceipt,
  MyClaim,
} from '@/features/claims/model/types'
import { getWalletStatus, targetChain } from '@/features/wallet'

/**
 * 백엔드가 mock 모드에서 쓰는 것과 **같은 자리표시자 주소**다
 * (`be/src/modules/claims/claim-signature.ts` 의 `MOCK_VERIFYING_CONTRACT`).
 *
 * mock 에는 대조할 체인이 없어서, 프론트와 백엔드가 같은 문자열만 쓰면 검증이 성립한다.
 * 끝 세 자리가 티켓 번호(196)라 서명 창에서도 가짜임이 드러난다.
 */
const MOCK_VERIFYING_CONTRACT = '0x0000000000000000000000000000000000000196'

/** 지갑이 연결돼 있지 않을 때 문서에 넣는 주소. 목업은 서명자를 대조하지 않는다. */
const MOCK_BETTOR = '0x0000000000000000000000000000000000000000'

/**
 * `eth_signTypedData_v4` 가 요구하는 도메인 타입 정의.
 * 백엔드 `EIP712_DOMAIN_FIELDS` 와 이름·타입·순서가 같아야 한다.
 */
const EIP712_DOMAIN_FIELDS = [
  { name: 'name', type: 'string' },
  { name: 'version', type: 'string' },
  { name: 'chainId', type: 'uint256' },
  { name: 'verifyingContract', type: 'address' },
]

/** 발급하는 서명의 유효 기간(초). 백엔드 `SIGNATURE_TTL_SECONDS` 와 같다. */
const SIGNATURE_TTL_SECONDS = 600

const MOCK_TX_HASH = `0x${'c'.repeat(64)}`

/**
 * 🔧 **분기를 재현하는 수단** — 어느 경기에서 수령하느냐로 고른다.
 *
 * 실서버로는 이 경로들을 볼 수 없다. `CLAIM_CHAIN_REJECTED` 를 만들려면 정산 로그와 프로젝션
 * 사이의 시차를 노려야 하고, 폴링 상한을 보려면 인덱서를 멈춰야 한다. 그런데 수령은 **돈이
 * 오지 않았는데 왔다고 말하면 안 되는** 흐름이라, 그 분기들이 한 번도 확인되지 않은 채
 * 배포되는 것이 더 위험하다 (인출 목업이 금액 끝자리로 같은 일을 한다).
 *
 * 아래 `eventId` 는 `mockBetsAdapter` 의 내 참가 내역 씨앗과 짝을 이룬다 — 목록에서 눌러
 * 들어올 수 있어야 재현이 의미가 있다.
 *
 * | eventId | 무엇이 일어나나 |
 * |---|---|
 * | `56` | 정상. 수령 → 두 번째 조회에서 `CLAIMED` |
 * | `40` | 이미 `CLAIMED` (버튼 없음) |
 * | `39` | `NOTHING_TO_CLAIM` — 미적중 |
 * | `38` | 이미 `CLAIMING` — 들어가자마자 폴링 |
 * | `37` | 접수 409 `CLAIM_ALREADY_CLAIMED` |
 * | `36` | 접수 409 `CLAIM_CHAIN_REJECTED` (되돌아갔다 — 재시도 가능) |
 * | `35` | 접수 502 `CHAIN_SEND_FAILED` — **결과를 알 수 없는 경로** |
 * | `34` | 접수 성공 후 `CLAIMING` 에서 안 변함 → 폴링 상한(60초) 확인 |
 * | `33` | 발급 409 `CLAIM_NOT_SETTLED` — 목록은 수령 가능이라 했는데 서버가 아니라는 경우 |
 * | `32` | 발급 422 `CLAIM_NOTHING_TO_CLAIM` |
 * | 그 밖 | `PENDING_SETTLEMENT` (정산 전) |
 */
const CLAIMABLE_EVENT_IDS = ['56', '37', '36', '35', '34', '33', '32'] as const
const CLAIMED_EVENT_ID = '40'
const NOTHING_EVENT_ID = '39'
const CLAIMING_EVENT_ID = '38'
const STUCK_EVENT_ID = '34'

/** 확정된 베팅이 없어 수령 자체가 성립하지 않는 경기. 서버도 404 를 준다. */
const NOT_CLAIMABLE_EVENT_IDS = ['57', '55', '54']

type MockRow = {
  eventTitle: string
  optionIndex: number
  optionLabel: string
  amount: string
  payoutAmount: string | null
  status: ClaimStatus
  claimedAt: string | null
  claimTxHash: string | null
  /** 남은 조회 횟수. 0 이 되면 `CLAIMED` 로 넘어간다. `STUCK` 은 줄지 않는다. */
  pollsLeft: number
}

function titleOf(eventId: string): string {
  if (eventId === '56') return '삼성 라이온즈 vs KIA 타이거즈'
  return `지난 경기 #${eventId}`
}

function seedRow(eventId: string): MockRow {
  const base = {
    eventTitle: titleOf(eventId),
    optionIndex: 1,
    optionLabel: eventId === '56' ? 'KIA 타이거즈 승' : '홈 팀 승',
    amount: '1000',
    pollsLeft: 0,
  }

  if (eventId === CLAIMED_EVENT_ID) {
    return {
      ...base,
      payoutAmount: '2375',
      status: 'CLAIMED',
      claimedAt: new Date(Date.now() - 30 * 60_000).toISOString(),
      claimTxHash: MOCK_TX_HASH,
    }
  }

  if (eventId === NOTHING_EVENT_ID) {
    // 🔴 "0" 이다. null 이 아니다 — 정산은 끝났고 받을 것이 없다는 뜻이다.
    return { ...base, payoutAmount: '0', status: 'NOTHING_TO_CLAIM', claimedAt: null, claimTxHash: null }
  }

  if (eventId === CLAIMING_EVENT_ID) {
    return {
      ...base,
      payoutAmount: '1800',
      status: 'CLAIMING',
      claimedAt: null,
      claimTxHash: MOCK_TX_HASH,
      pollsLeft: 2,
    }
  }

  if ((CLAIMABLE_EVENT_IDS as readonly string[]).includes(eventId)) {
    return { ...base, payoutAmount: '2375', status: 'CLAIMABLE', claimedAt: null, claimTxHash: null }
  }

  // 정산 전. payoutAmount 가 null 인 것이 "받을 것 없음"(="0")과 다르다는 점이 요점이다.
  return { ...base, payoutAmount: null, status: 'PENDING_SETTLEMENT', claimedAt: null, claimTxHash: null }
}

export class MockClaimsAdapter implements ClaimsAdapter {
  private readonly rows = new Map<string, MockRow>()

  private rowOf(eventId: string): MockRow {
    if (NOT_CLAIMABLE_EVENT_IDS.includes(eventId)) {
      // 확정(CONFIRMED)되지 않은 베팅은 체인에 예치된 금액이 없다. 서버와 같은 답을 준다.
      throw new ApiError('NOT_FOUND', 404, '수령할 수 있는 베팅이 없습니다.')
    }

    const existing = this.rows.get(eventId)
    if (existing !== undefined) return existing

    const row = seedRow(eventId)
    this.rows.set(eventId, row)
    return row
  }

  async createIntent(request: ClaimIntentRequest): Promise<ClaimSigningDocument> {
    const row = this.rowOf(request.eventId)

    // 발급 단계의 검사는 실서버에도 있다 — 헛서명을 막는 빠른 실패다.
    if (request.eventId === '33' || row.status === 'PENDING_SETTLEMENT') {
      throw new ApiError('CLAIM_NOT_SETTLED', 409, '아직 결과가 확정되지 않았습니다.')
    }
    if (request.eventId === '32' || row.status === 'NOTHING_TO_CLAIM') {
      throw new ApiError('CLAIM_NOTHING_TO_CLAIM', 422, '수령할 금액이 없습니다.')
    }
    if (row.status === 'CLAIMED') {
      throw new ApiError('CLAIM_ALREADY_CLAIMED', 409, '이미 수령한 건입니다.')
    }

    const wallet = await getWalletStatus()
    const nowSeconds = Math.floor(Date.now() / 1000)

    // 목업도 같은 파서를 거친다. 우회하면 연동 시점에 검증 안 된 채로 붙는다.
    return parseClaimSigningDocument({
      primaryType: 'Claim',
      domain: {
        name: EIP712_DOMAIN_NAME,
        version: EIP712_DOMAIN_VERSION,
        chainId: targetChain.chainId,
        verifyingContract: MOCK_VERIFYING_CONTRACT,
      },
      // 지갑에 넘길 문서라 EIP712Domain 을 넣는다. 빼면 지갑이 도메인을 해석하지 못한다.
      types: {
        EIP712Domain: EIP712_DOMAIN_FIELDS,
        Claim: [...CLAIM_EIP712_TYPES.Claim],
      },
      message: {
        // ⚠️ 요청의 eventId(DB 기본키)가 아니라 온체인 번호가 들어가는 자리다.
        //    서버가 채우는 값이라 프론트는 이 차이를 눈으로 볼 일이 없다 — 목업이 그것을 흉내 낸다.
        eventId: String(BigInt(request.eventId) + 1000n),
        bettor: wallet.kind === 'CONNECTED' ? wallet.address : MOCK_BETTOR,
        // 백엔드와 같은 함수로 만든다 — 자릿수·표기가 실제와 같아야 파서가 의미를 갖는다.
        nonce: issueNonce(),
        deadline: nowSeconds + SIGNATURE_TTL_SECONDS,
      },
    })
  }

  async submitClaim(request: ClaimSubmitRequest): Promise<ClaimTxReceipt> {
    await Promise.resolve()

    const nowSeconds = Math.floor(Date.now() / 1000)
    if (request.deadline <= nowSeconds) {
      throw new ApiError('INVALID_REQUEST', 400, '서명이 만료되었습니다. 다시 시도해 주세요.')
    }

    const row = this.rowOf(request.eventId)

    switch (request.eventId) {
      case '37':
        throw new ApiError('CLAIM_ALREADY_CLAIMED', 409, '이미 수령한 건입니다.')
      case '36':
        throw new ApiError('CLAIM_CHAIN_REJECTED', 409, '체인이 수령 요청을 되돌렸습니다.')
      case '35':
        throw new ApiError('CHAIN_SEND_FAILED', 502, '체인에 요청을 보내지 못했습니다.')
      default:
        break
    }

    // 접수 성공 = 체인으로 보냈다. 여기서 CLAIMING 으로 넘어가고 확정은 폴링이 확인한다.
    row.status = 'CLAIMING'
    row.claimTxHash = MOCK_TX_HASH
    row.pollsLeft = request.eventId === STUCK_EVENT_ID ? Number.POSITIVE_INFINITY : 2

    return parseClaimTxReceipt({
      chainId: targetChain.chainId,
      txHash: MOCK_TX_HASH,
      nonce: '7',
    })
  }

  async getClaim(eventId: string): Promise<MyClaim> {
    await Promise.resolve()

    const row = this.rowOf(eventId)

    if (row.status === 'CLAIMING' && row.pollsLeft > 0) {
      row.pollsLeft -= 1
      if (row.pollsLeft === 0) {
        row.status = 'CLAIMED'
        row.claimedAt = new Date().toISOString()
      }
    }

    return parseMyClaim({
      eventId,
      eventTitle: row.eventTitle,
      // 수령은 정산·취소된 경기에서만 성립한다. 목업도 그 상태로 둔다.
      eventStatus: row.status === 'PENDING_SETTLEMENT' ? 'CLOSED' : 'SETTLED',
      optionIndex: row.optionIndex,
      optionLabel: row.optionLabel,
      amount: row.amount,
      winningOptionIndex: row.payoutAmount === null || row.payoutAmount === '0' ? null : row.optionIndex,
      settledAt: row.payoutAmount === null ? null : new Date(Date.now() - 60 * 60_000).toISOString(),
      payoutAmount: row.payoutAmount,
      claimStatus: row.status,
      claimedAt: row.claimedAt,
      claimTxHash: row.claimTxHash,
    })
  }
}

import {
  EIP712_DOMAIN_NAME,
  EIP712_DOMAIN_VERSION,
  CLAIM_EIP712_TYPES,
  issueNonce,
} from '@app/shared'

import { ApiError } from '@/app/api/client'
import { earnPoints } from '@/features/auth'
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
 * 아래 `eventId` 는 `mockBetsAdapter` 의 내 참가 내역 씨앗(S15P21A503-343 이 확장했다)과 짝을
 * 이룬다 — 목록의 배지와 들어간 화면이 어긋나면 목업으로 확인하는 의미가 없다.
 *
 * | eventId | 목록 배지 | 무엇이 일어나나 |
 * |---|---|---|
 * | `56` | 수령 가능 | 정상. 수령 → 두 번째 조회에서 `CLAIMED` |
 * | `52` | 수령 가능 | **취소 환불** — 원금이 그대로 돌아온다 |
 * | `53` | 수령할 금액 없음 | `NOTHING_TO_CLAIM` — 적중자 0명 |
 * | `40` | 수령 완료 | 이미 `CLAIMED`. 버튼이 없다 |
 * | `39` | 수령 처리 중 | 이미 `CLAIMING`. 들어가자마자 폴링 |
 * | `38` | 수령 가능 | 접수 409 `CLAIM_ALREADY_CLAIMED` |
 * | `37` | 수령 가능 | 접수 409 `CLAIM_CHAIN_REJECTED` (되돌아갔다 — 재시도 가능) |
 * | `36` | 수령 가능 | 접수 502 `CHAIN_SEND_FAILED` — **결과를 알 수 없는 경로** |
 * | `35` | 수령 가능 | 접수 성공 후 `CLAIMING` 에서 안 변함 → 폴링 상한(60초) 확인 |
 * | `34` | 수령 가능 | 발급 409 `CLAIM_NOT_SETTLED` — 목록과 서버 판단이 어긋난 경우 |
 * | `33` | 수령 가능 | 발급 422 `CLAIM_NOTHING_TO_CLAIM` |
 * | `32`~`26` | 수령 가능 | 정상 |
 * | 그 밖 | — | `PENDING_SETTLEMENT` (정산 전). URL 로 직접 들어가야 볼 수 있다 |
 *
 * `40`·`39` 는 목록 씨앗이 정한 상태를 그대로 따른다 (S15P21A503-347 이 넣었다).
 */
const REFUND_EVENT_ID = '52'
const NOTHING_EVENT_ID = '53'
/** 미적중(적중자는 있는데 내가 틀림). 목록 목업이 경기 32 를 그렇게 둔다 — 상태를 맞춘다. */
const NO_PAYOUT_EVENT_ID = '32'
const CLAIMED_EVENT_ID = '40'
const CLAIMING_EVENT_ID = '39'
const STUCK_EVENT_ID = '35'

/** 목록이 `수령 가능` 으로 표시하는 번호. 그 밖은 정산 전으로 둔다. */
function isClaimableId(eventId: string): boolean {
  const asNumber = Number(eventId)
  return eventId === '56' || (Number.isInteger(asNumber) && asNumber >= 26 && asNumber <= 38)
}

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

/** 목록 목업(`mockBetsAdapter`)이 쓰는 제목·선택지와 맞춘다. */
function describeEvent(eventId: string): { eventTitle: string; optionLabel: string } {
  if (eventId === '56') {
    return { eventTitle: '삼성 라이온즈 vs KIA 타이거즈', optionLabel: 'KIA 타이거즈 승' }
  }
  if (eventId === NOTHING_EVENT_ID) {
    return { eventTitle: '키움 히어로즈 vs SSG 랜더스', optionLabel: '키움 히어로즈 승' }
  }
  if (eventId === REFUND_EVENT_ID) {
    return { eventTitle: '한화 이글스 vs 두산 베어스', optionLabel: '두산 베어스 승' }
  }
  return { eventTitle: `지난 경기 #${eventId}`, optionLabel: '홈 팀 승' }
}

/**
 * 건 금액. 목록 목업이 `지난 경기 #N` 에 쓰는 식(`100 * (index + 1)`, `eventId = 40 - index`)을
 * 그대로 되돌린다 — 목록과 수령 화면이 다른 금액을 말하면 어느 쪽을 믿어야 할지 알 수 없다.
 */
function seedAmount(eventId: string): string {
  const asNumber = Number(eventId)
  if (Number.isInteger(asNumber) && asNumber >= 26 && asNumber <= 40) {
    return String(100 * (41 - asNumber))
  }
  return '1000'
}

function seedRow(eventId: string): MockRow {
  const base = {
    ...describeEvent(eventId),
    optionIndex: 1,
    amount: seedAmount(eventId),
    pollsLeft: 0,
  }

  if (eventId === NOTHING_EVENT_ID || eventId === NO_PAYOUT_EVENT_ID) {
    // 🔴 "0" 이다. null 이 아니다 — 정산은 끝났고 받을 것이 없다는 뜻이다.
    return { ...base, payoutAmount: '0', status: 'NOTHING_TO_CLAIM', claimedAt: null, claimTxHash: null }
  }

  if (eventId === REFUND_EVENT_ID) {
    // 취소 환불. **건 금액과 환불액이 같아야 한다** — 원금이 그대로 돌아오는 것이라
    // 두 줄이 다르면 화면이 스스로 모순된 말을 한다. 값은 목록 목업(2,000 P)에 맞춘다.
    return {
      ...base,
      amount: '2000',
      payoutAmount: '2000',
      status: 'CLAIMABLE',
      claimedAt: null,
      claimTxHash: null,
    }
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

  if (eventId === CLAIMING_EVENT_ID) {
    return {
      ...base,
      payoutAmount: '2375',
      status: 'CLAIMING',
      claimedAt: null,
      claimTxHash: MOCK_TX_HASH,
      pollsLeft: 2,
    }
  }

  if (isClaimableId(eventId)) {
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
    if (request.eventId === '34' || row.status === 'PENDING_SETTLEMENT') {
      throw new ApiError('CLAIM_NOT_SETTLED', 409, '아직 결과가 확정되지 않았습니다.')
    }
    if (request.eventId === '33' || row.status === 'NOTHING_TO_CLAIM') {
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
      case '38':
        throw new ApiError('CLAIM_ALREADY_CLAIMED', 409, '이미 수령한 건입니다.')
      case '37':
        throw new ApiError('CLAIM_CHAIN_REJECTED', 409, '체인이 수령 요청을 되돌렸습니다.')
      case '36':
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
        /*
          지급 확정 = 잔액이 느는 순간이다 (S15P21A503-384). 실서버에서는 인덱서가 온체인
          `Claimed`/`Refunded` 로그를 받고 하는 일이고, 목업은 여기서 흉내 낸다 — 전에는
          수령해도 내 정보의 포인트가 그대로여서 "받았는데 안 늘었다" 로 보였다.
        */
        if (row.payoutAmount !== null) earnPoints(BigInt(row.payoutAmount))
      }
    }

    return parseMyClaim({
      eventId,
      eventTitle: row.eventTitle,
      // 수령은 정산·취소된 경기에서만 성립한다. 목업도 그 상태로 둔다.
      // 환불 건만 CANCELLED 다 — 화면이 "배당" 과 "환불 원금" 을 이 값으로 가른다.
      eventStatus:
        eventId === REFUND_EVENT_ID
          ? 'CANCELLED'
          : row.status === 'PENDING_SETTLEMENT'
            ? 'CLOSED'
            : 'SETTLED',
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

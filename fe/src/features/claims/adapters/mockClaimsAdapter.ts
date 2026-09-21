import {
  EIP712_DOMAIN_NAME,
  EIP712_DOMAIN_VERSION,
  CLAIM_EIP712_TYPES,
  issueNonce,
  NO_WINNER_OPTION_INDEX,
} from '@app/shared'

import { ApiError } from '@/app/api/client'
import { earnPoints } from '@/features/auth'
// 목업들이 공유하는 지난 경기 씨앗 (S15P21A503-384).
import { mockEventTitle, mockOptionLabel } from '@/features/betting-events'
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
 * | `53` | 수령할 금액 없음 | **무승부** — 적중자 0명. 판돈 전액 회수, 마일리지는 적립된다 |
 * | `52` | 수령 가능 | **취소 환불** — 원금이 그대로 돌아온다 |
 * | `51` | 수령할 금액 없음 | **미적중** — 0 P 인데 마일리지는 적립된다 |
 * | `50` | 수령 완료 | 이미 `CLAIMED`. 버튼이 없다 |
 * | `49` | 수령 처리 중 | 이미 `CLAIMING`. 들어가자마자 폴링 |
 * | `48` | 수령 가능 | 접수 409 `CLAIM_ALREADY_CLAIMED` |
 * | `47` | 수령 가능 | 접수 409 `CLAIM_CHAIN_REJECTED` (되돌아갔다 — 재시도 가능) |
 * | `46` | 수령 가능 | 접수 502 `CHAIN_SEND_FAILED` — **결과를 알 수 없는 경로** |
 * | `45` | 수령 가능 | 접수 성공 후 `CLAIMING` 에서 안 변함 → 폴링 상한(60초) |
 * | `44` | 수령 가능 | 발급 409 `CLAIM_NOT_SETTLED` — 목록과 서버 판단이 어긋난 경우 |
 * | `43` | 수령 가능 | 발급 422 `CLAIM_NOTHING_TO_CLAIM` |
 * | `42` | 결과 대기 중 | 정산 전. 폴링하지 않는다 |
 * | `57`·`55`·`54` | 링크 없음 | 404 — 확정된 베팅이 없다 |
 * | 그 밖 | — | `PENDING_SETTLEMENT`. URL 로 직접 들어가야 볼 수 있다 |
 *
 * 번호는 `mockBetsAdapter` 의 참가 내역 씨앗과 1:1 이다 (S15P21A503-384).
 */
const REFUND_EVENT_ID = '52'
/** 무승부(적중자 0명). 승리 선택지 자리에 예약 번호가 실린다 — `seedWinningOptionIndex`. */
const NOTHING_EVENT_ID = '53'
/** 미적중(적중자는 있는데 내가 틀림). 목록 목업이 경기 32 를 그렇게 둔다 — 상태를 맞춘다. */
const NO_PAYOUT_EVENT_ID = '51'
const CLAIMED_EVENT_ID = '50'
const CLAIMING_EVENT_ID = '49'
const STUCK_EVENT_ID = '45'

/** 목록이 `수령 가능` 으로 표시하는 번호. 그 밖은 정산 전으로 둔다. */
function isClaimableId(eventId: string): boolean {
  const asNumber = Number(eventId)
  return eventId === '56' || (Number.isInteger(asNumber) && asNumber >= 42 && asNumber <= 51)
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

/**
 * 제목·선택지는 **이벤트 목업과 같은 씨앗**에서 온다 (S15P21A503-384).
 * 여기에 따로 적어 두면 한쪽만 고쳐지는 날 같은 경기가 화면마다 다른 이름으로 나온다.
 */
function describeEvent(eventId: string): { eventTitle: string; optionLabel: string } {
  if (eventId === '56') {
    // 진행 중 이벤트라 `MOCK_PAST_EVENTS` 에 없다. 목록 씨앗의 제목·라벨을 그대로 적는다
    // (제목은 BE 형식 `M/D {원정} vs {홈}`, S15P21A503-590).
    return { eventTitle: '9/28 삼성 vs KIA', optionLabel: 'KIA' }
  }
  return {
    eventTitle: mockEventTitle(eventId) ?? `지난 경기 #${eventId}`,
    // `1` 은 홈이다 (S15P21A503-590). 씨앗이 없는 번호에만 폴백 문구가 쓰인다.
    optionLabel: mockOptionLabel(eventId, 1) ?? '홈 팀',
  }
}

/**
 * 건 금액. 참가 내역 목업이 지난 경기에 쓰는 식(`1000 + index * 100`, `eventId = 51 - index`)과
 * 같은 값을 낸다 — 목록과 수령 화면이 다른 금액을 말하면 어느 쪽을 믿어야 할지 알 수 없다.
 */
function seedAmount(eventId: string): string {
  const asNumber = Number(eventId)
  // 51 부터 18 까지가 그 자리다 (S15P21A503-511 에서 42 아래로 늘렸다).
  if (Number.isInteger(asNumber) && asNumber >= 18 && asNumber <= 51) {
    return String(1000 + (51 - asNumber) * 100)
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

/**
 * 씨앗별 승리 선택지.
 *
 * 🔴 **`payoutAmount` 에서 역산하지 않는다** (S15P21A503-659). 전에는 `'0'` 이면 전부
 * `null` 이었는데, 그러면 **무승부(`53`)와 미적중(`51`)이 같은 값**이 되어 화면이 두 경우를
 * 가를 수 없었다. 서버는 가른다 — 무승부에는 예약 번호(`NO_WINNER_OPTION_INDEX`)를 싣고
 * 미적중에는 실제로 이긴 선택지를 싣는다. **목업이 서버보다 좁으면 그 분기가 로컬에서
 * 한 번도 돌지 않는다.**
 *
 * `null` 이 나오는 자리는 서버와 같이 **정산 전과 취소** 둘뿐이다
 * (`be` 의 `betting-events.service.ts` 가 취소 요청에만 `winningOptionIndex: null` 을 쓴다).
 */
function seedWinningOptionIndex(eventId: string, row: MockRow): number | null {
  if (row.payoutAmount === null || eventId === REFUND_EVENT_ID) return null
  if (eventId === NOTHING_EVENT_ID) return NO_WINNER_OPTION_INDEX
  // 미적중 — 적중자는 있고 내가 틀렸다. 내가 고르지 않은 쪽이 이겼다.
  if (eventId === NO_PAYOUT_EVENT_ID) return row.optionIndex === 0 ? 1 : 0
  return row.optionIndex
}

/**
 * 수령 상태 저장소 — **모듈 수준**이다 (S15P21A503-384).
 *
 * 어댑터 인스턴스 안에 두었더니 참가 내역 목록이 이 상태를 볼 수 없었다. 그래서 수령을
 * 끝낸 뒤 목록으로 돌아가면 **여전히 `수령 가능` 과 `배당 수령하기` 가 떠 있었다** —
 * 들어가 보면 완료라고 하는데 목록만 옛말을 하는, 목업이 만든 거짓말이었다.
 *
 * 실서버에서는 이런 일이 없다. 목록도 수령도 같은 `GET /users/{userId}/claims` 를
 * 보기 때문이다.
 */
const claimRows = new Map<string, MockRow>()

/**
 * 목록 목업이 읽는 현재 수령 상태. **아직 건드린 적 없는 경기면 `null`** 이고,
 * 그때는 참가 내역 씨앗의 값이 그대로 쓰인다.
 */
export function readMockClaimState(
  eventId: string,
): Pick<MockRow, 'status' | 'claimedAt' | 'claimTxHash' | 'payoutAmount'> | null {
  const row = claimRows.get(eventId)
  if (row === undefined) return null

  return {
    status: row.status,
    claimedAt: row.claimedAt,
    claimTxHash: row.claimTxHash,
    payoutAmount: row.payoutAmount,
  }
}

export class MockClaimsAdapter implements ClaimsAdapter {
  private rowOf(eventId: string): MockRow {
    if (NOT_CLAIMABLE_EVENT_IDS.includes(eventId)) {
      // 확정(CONFIRMED)되지 않은 베팅은 체인에 예치된 금액이 없다. 서버와 같은 답을 준다.
      throw new ApiError('NOT_FOUND', 404, '수령할 수 있는 베팅이 없습니다.')
    }

    const existing = claimRows.get(eventId)
    if (existing !== undefined) return existing

    const row = seedRow(eventId)
    claimRows.set(eventId, row)
    return row
  }

  async createIntent(request: ClaimIntentRequest): Promise<ClaimSigningDocument> {
    const row = this.rowOf(request.eventId)

    // 발급 단계의 검사는 실서버에도 있다 — 헛서명을 막는 빠른 실패다.
    if (request.eventId === '44' || row.status === 'PENDING_SETTLEMENT') {
      throw new ApiError('CLAIM_NOT_SETTLED', 409, '아직 결과가 확정되지 않았습니다.')
    }
    if (request.eventId === '43' || row.status === 'NOTHING_TO_CLAIM') {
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
      case '48':
        throw new ApiError('CLAIM_ALREADY_CLAIMED', 409, '이미 수령한 건입니다.')
      case '47':
        throw new ApiError('CLAIM_CHAIN_REJECTED', 409, '체인이 수령 요청을 되돌렸습니다.')
      case '46':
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

  // `userId` 는 포트가 요구해서 받을 뿐 쓰지 않는다. 목업에는 계정 구분이 없다 (S15P21A503-415).
  async getClaim(_userId: string, eventId: string): Promise<MyClaim> {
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
      winningOptionIndex: seedWinningOptionIndex(eventId, row),
      settledAt: row.payoutAmount === null ? null : new Date(Date.now() - 60 * 60_000).toISOString(),
      payoutAmount: row.payoutAmount,
      claimStatus: row.status,
      claimedAt: row.claimedAt,
      claimTxHash: row.claimTxHash,
    })
  }
}

import { BET_EIP712_TYPES, EIP712_DOMAIN_NAME, EIP712_DOMAIN_VERSION, issueNonce } from '@app/shared'

import { ApiError } from '@/app/api/client'
import type { BetsAdapter } from '@/features/bets/adapters/betsAdapterPort'
import {
  parseBetReceipt,
  parseBetSigningDocument,
  parseMyBetsPage,
} from '@/features/bets/api/betsApi'
import type {
  BetIntentRequest,
  BetReceipt,
  BetSigningDocument,
  BetSubmitRequest,
  MyBetsPage,
  MyBetsQuery,
} from '@/features/bets/model/types'
import { getWalletStatus, targetChain } from '@/features/wallet'

/**
 * 백엔드가 mock 모드에서 쓰는 것과 **같은 자리표시자 주소**다
 * (`be/src/modules/bets/bet-signature.ts` 의 `MOCK_VERIFYING_CONTRACT`).
 *
 * mock 에는 대조할 체인이 없어서, 프론트와 백엔드가 같은 문자열만 쓰면 검증이 성립한다.
 * 끝 세 자리가 티켓 번호(185)라 서명 창에서도 가짜임이 드러난다.
 */
const MOCK_VERIFYING_CONTRACT = '0x0000000000000000000000000000000000000185'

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

/** 목업 잔액. ⚠️ 인증 목업(`mockAuthAdapter`)의 잔액과 이어져 있지 않다. */
const MOCK_POINT_BALANCE = 50_000n

/**
 * 내 참가 내역 목업.
 *
 * **세 참가 상태를 모두 둔다.** 하나라도 빠지면 그 배지·문구는 연동 전까지 한 번도 눌러보지
 * 못한다. 첫 줄을 이벤트 57(목록 목업의 첫 경기)의 `QUEUED` 로 둔 것은 의도다 — 시연에서
 * 그 경기에 걸고 이 화면에 오면 대기 중인 자기 베팅이 보인다.
 *
 * 정산 결과 네 가지(일반 배당·적중자 0명·취소 환불·미정산)도 각각 둔다. 21건이라
 * 20건씩 두 쪽이 된다(페이징 확인용). 시각은 호출 시점 기준 상대값이다 —
 * 고정 문자열로 두면 며칠 뒤에는 전부 옛날 기록으로 굳는다.
 */
function mockMyBetRows(): unknown[] {
  const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString()
  const hash = (seed: string) => `0x${seed.repeat(16)}`
  const settlementFields = (
    kind:
      | 'unsettled'
      | 'payout'
      | 'no-payout'
      | 'no-winner'
      | 'cancelled-refund'
      | 'claiming'
      | 'claimed',
    settledAt: string,
    winningOptionIndex = 1,
  ) => {
    if (kind === 'unsettled') {
      return {
        eventStatus: 'OPEN',
        winningOptionIndex: null,
        settledAt: null,
        payoutAmount: null,
        totalPool: null,
        winnerPool: null,
        rake: null,
        claimStatus: 'PENDING_SETTLEMENT',
        claimedAt: null,
        claimTxHash: null,
      } as const
    }
    if (kind === 'payout') {
      return {
        eventStatus: 'SETTLED',
        winningOptionIndex,
        settledAt,
        payoutAmount: '2375',
        totalPool: '10000',
        winnerPool: '4000',
        rake: '500',
        claimStatus: 'CLAIMABLE',
        claimedAt: null,
        claimTxHash: null,
      } as const
    }
    if (kind === 'no-payout') {
      /*
        미적중 — 적중자는 있는데 내가 틀린 경우다. `no-winner`(적중자 0명)와 payoutAmount 는
        똑같이 '0' 이고, `winningOptionIndex` 가 있느냐로 갈린다(`settlementTypeOf`).

        **마일리지가 붙는 유일한 0원 경우다** (S15P21A503-338). 적중자 0명·취소는 원금이
        환불되어 적립이 없지만, 미적중은 실제로 돈을 잃었으므로 10% 가 적립된다.
      */
      return {
        eventStatus: 'SETTLED',
        // 내가 고른 것과 다른 선택지가 이겼다.
        winningOptionIndex: winningOptionIndex === 0 ? 1 : 0,
        settledAt,
        payoutAmount: '0',
        totalPool: '10000',
        winnerPool: '6000',
        rake: '500',
        claimStatus: 'NOTHING_TO_CLAIM',
        claimedAt: null,
        claimTxHash: null,
      } as const
    }
    if (kind === 'no-winner') {
      return {
        eventStatus: 'SETTLED',
        winningOptionIndex: null,
        settledAt,
        payoutAmount: '0',
        totalPool: '5000',
        winnerPool: '0',
        rake: '5000',
        claimStatus: 'NOTHING_TO_CLAIM',
        claimedAt: null,
        claimTxHash: null,
      } as const
    }
    if (kind === 'claiming') {
      return {
        eventStatus: 'SETTLED',
        winningOptionIndex,
        settledAt,
        payoutAmount: '2375',
        claimStatus: 'CLAIMING',
        claimedAt: null,
        claimTxHash: hash('c1a2'),
      } as const
    }
    if (kind === 'claimed') {
      return {
        eventStatus: 'SETTLED',
        winningOptionIndex,
        settledAt,
        payoutAmount: '2375',
        claimStatus: 'CLAIMED',
        claimedAt: settledAt,
        claimTxHash: hash('e78f'),
      } as const
    }
    return {
      eventStatus: 'CANCELLED',
      winningOptionIndex: null,
      settledAt: null,
      payoutAmount: '2000',
      totalPool: '8000',
      winnerPool: '0',
      rake: '0',
      claimStatus: 'CLAIMABLE',
      claimedAt: null,
      claimTxHash: null,
    } as const
  }

  const rows: unknown[] = [
    {
      eventId: '57',
      eventTitle: '두산 베어스 vs LG 트윈스',
      optionIndex: 0,
      optionLabel: '두산 베어스 승',
      amount: '3000',
      betStatus: 'QUEUED',
      createdAt: minutesAgo(1),
      betTxHash: null,
      rejectReason: null,
      ...settlementFields('unsettled', minutesAgo(1)),
    },
    {
      eventId: '56',
      eventTitle: '삼성 라이온즈 vs KIA 타이거즈',
      optionIndex: 1,
      optionLabel: 'KIA 타이거즈 승',
      amount: '1000',
      betStatus: 'CONFIRMED',
      createdAt: minutesAgo(45),
      betTxHash: hash('a12b'),
      rejectReason: null,
      ...settlementFields('payout', minutesAgo(50)),
    },
    {
      eventId: '55',
      eventTitle: '롯데 자이언츠 vs 한화 이글스',
      optionIndex: 1,
      optionLabel: '한화 이글스 승',
      amount: '500',
      betStatus: 'REJECTED',
      createdAt: minutesAgo(120),
      betTxHash: null,
      // @app/shared 의 REJECT_REASONS 코드다. 화면이 그 문구 맵으로 옮긴다.
      rejectReason: 'EVENT_NOT_OPEN',
      ...settlementFields('unsettled', minutesAgo(120)),
    },
    {
      eventId: '54',
      eventTitle: 'NC 다이노스 vs KT 위즈',
      optionIndex: 0,
      optionLabel: 'NC 다이노스 승',
      amount: '2000',
      betStatus: 'REJECTED',
      createdAt: minutesAgo(200),
      betTxHash: null,
      // 서버가 모르는 코드를 줄 수도 있다. 화면이 일반 문구로 떨어지는지 확인하려고 둔다.
      rejectReason: 'SOMETHING_NEW',
      ...settlementFields('unsettled', minutesAgo(200)),
    },
    {
      eventId: '53',
      eventTitle: '키움 히어로즈 vs SSG 랜더스',
      optionIndex: 0,
      optionLabel: '키움 히어로즈 승',
      amount: '1500',
      betStatus: 'CONFIRMED',
      createdAt: minutesAgo(240),
      betTxHash: hash('b34c'),
      rejectReason: null,
      ...settlementFields('no-winner', minutesAgo(180)),
    },
    {
      eventId: '52',
      eventTitle: '한화 이글스 vs 두산 베어스',
      optionIndex: 1,
      optionLabel: '두산 베어스 승',
      amount: '2000',
      betStatus: 'CONFIRMED',
      createdAt: minutesAgo(300),
      betTxHash: hash('d56e'),
      rejectReason: null,
      ...settlementFields('cancelled-refund', minutesAgo(260)),
    },
  ]

  for (let index = 0; index < 15; index += 1) {
    rows.push({
      eventId: String(40 - index),
      eventTitle: `지난 경기 #${40 - index}`,
      optionIndex: index % 2,
      optionLabel: index % 2 === 0 ? '홈 팀 승' : '원정 팀 승',
      amount: String(100 * (index + 1)),
      betStatus: 'CONFIRMED',
      createdAt: minutesAgo(300 + index * 60),
      betTxHash: hash(String(1000 + index)),
      rejectReason: null,
      ...settlementFields(
        // 경기 32 하나를 미적중으로 둔다 — 그 라벨과 마일리지 칸을 볼 유일한 자리다.
        index === 0 ? 'claimed' : index === 1 ? 'claiming' : index === 8 ? 'no-payout' : 'payout',
        minutesAgo(330 + index * 60),
        index % 2,
      ),
    })
  }

  // 적립 규칙은 한 곳에서만 흉내 낸다 (S15P21A503-338).
  return rows.map(withMileage)
}

/**
 * 적립 마일리지를 붙인다. **BE 규칙을 그대로 옮긴 것이다** (S15P21A503-197·-291 결과 문서).
 *
 *   정산 확정(`EventSettled`) 시 그 경기의 CONFIRMED 베팅 전원에게 `floor(amount × 10 / 100)`
 *   단, **적중자 0명과 경기 취소는 적립하지 않는다** — 원금이 전액 환불되어 실제 지출이 0이고,
 *   주면 무위험 마일리지 채굴이 된다
 *
 * ⚠️ **화면은 이 계산을 하지 않는다.** 실서버에서는 서버가 준 값을 그대로 쓴다. 여기서
 * 계산하는 것은 목업이 서버 대신 값을 만들어야 해서다.
 */
function withMileage(row: unknown): unknown {
  const bet = row as {
    amount: string
    betStatus: string
    eventStatus: string
    payoutAmount: string | null
    winningOptionIndex: number | null
  }

  const settled = bet.payoutAmount !== null
  const noWinner = bet.eventStatus === 'SETTLED' && bet.winningOptionIndex === null
  const cancelled = bet.eventStatus === 'CANCELLED'
  const granted = bet.betStatus === 'CONFIRMED' && settled && !noWinner && !cancelled

  return {
    ...(row as Record<string, unknown>),
    mileageAmount: granted ? ((BigInt(bet.amount) * 10n) / 100n).toString() : null,
  }
}

/**
 * 베팅 목업.
 *
 * **서명은 진짜로 받는다.** 자리표시자 주소로나마 지갑 창이 뜨므로, 서명 거절 경로를
 * S15P21A503-333 에서 목업으로도 눌러볼 수 있다.
 *
 * 재현하는 오류는 **로컬에서 알 수 있는 것만**이다.
 *
 *   BET_ALREADY_PLACED      같은 이벤트에 두 번 (발급 단계에서 막는다 — 백엔드와 같은 자리)
 *   BET_NONCE_DUPLICATED    같은 문서로 접수를 두 번
 *   BET_INSUFFICIENT_BALANCE  목업 잔액을 넘는 금액
 *
 * `BET_EVENT_CLOSED`·`BET_AMOUNT_OUT_OF_RANGE` 는 재현하지 않는다 — 목업이 이벤트를 모르고,
 * 그 둘은 폼 검증(S15P21A503-332)이 먼저 막는 값이다.
 */
export class MockBetsAdapter implements BetsAdapter {
  private balance = MOCK_POINT_BALANCE
  private nextId = 31
  private readonly placedEventIds = new Set<string>()
  private readonly usedNonces = new Set<string>()

  async createIntent(request: BetIntentRequest): Promise<BetSigningDocument> {
    if (this.placedEventIds.has(request.eventId)) {
      throw new ApiError('BET_ALREADY_PLACED', 409, '이미 참여한 경기입니다.')
    }
    if (BigInt(request.amount) > this.balance) {
      throw new ApiError('BET_INSUFFICIENT_BALANCE', 422, '포인트가 부족합니다.')
    }

    const status = await getWalletStatus()
    const nowSeconds = Math.floor(Date.now() / 1000)

    // 목업도 같은 파서를 거친다. 우회하면 연동 시점에 검증 안 된 채로 붙는다.
    return parseBetSigningDocument({
      primaryType: 'Bet',
      domain: {
        name: EIP712_DOMAIN_NAME,
        version: EIP712_DOMAIN_VERSION,
        chainId: targetChain.chainId,
        verifyingContract: MOCK_VERIFYING_CONTRACT,
      },
      // 지갑에 넘길 문서라 EIP712Domain 을 넣는다. 빼면 지갑이 도메인을 해석하지 못한다.
      types: { EIP712Domain: EIP712_DOMAIN_FIELDS, Bet: [...BET_EIP712_TYPES.Bet] },
      message: {
        // ⚠️ 요청의 eventId(DB 기본키)가 아니라 온체인 번호가 들어가는 자리다.
        // 목업에는 체인이 없어 대응표도 없으므로, 값이 다르다는 사실만 흉내 낸다.
        eventId: String(BigInt(request.eventId) + 1000n),
        bettor: status.kind === 'CONNECTED' ? status.address : MOCK_BETTOR,
        optionIndex: request.optionIndex,
        amount: request.amount,
        // 백엔드와 같은 함수로 만든다 — 자릿수·표기가 실제와 같아야 파서가 의미를 갖는다.
        nonce: issueNonce(),
        deadline: nowSeconds + SIGNATURE_TTL_SECONDS,
      },
    })
  }

  async placeBet(request: BetSubmitRequest): Promise<BetReceipt> {
    await Promise.resolve()

    if (this.usedNonces.has(request.nonce)) {
      throw new ApiError(
        'BET_NONCE_DUPLICATED',
        409,
        '이미 사용된 서명입니다. 서명 재료를 다시 받아 주세요.',
      )
    }
    if (this.placedEventIds.has(request.eventId)) {
      throw new ApiError('BET_ALREADY_PLACED', 409, '이미 참여한 경기입니다.')
    }

    const amount = BigInt(request.amount)
    if (amount > this.balance) {
      throw new ApiError('BET_INSUFFICIENT_BALANCE', 422, '포인트가 부족합니다.')
    }

    // 실제 서버도 차감과 접수를 한 트랜잭션으로 확정한다. 목업도 순서를 같게 둔다 —
    // 거절 경로에서 잔액이 깎이지 않아야 한다.
    this.balance -= amount
    this.usedNonces.add(request.nonce)
    this.placedEventIds.add(request.eventId)
    this.nextId += 1

    return parseBetReceipt({
      id: String(this.nextId),
      status: 'QUEUED',
      eventId: request.eventId,
      optionIndex: request.optionIndex,
      amount: request.amount,
      nonce: request.nonce,
      deadlineAt: new Date(request.deadline * 1000).toISOString(),
      pointBalance: this.balance.toString(),
    })
  }

  async getMyBets(query: MyBetsQuery, signal?: AbortSignal): Promise<MyBetsPage> {
    await Promise.resolve()
    if (signal?.aborted) throw new DOMException('요청이 취소되었습니다.', 'AbortError')

    const all = mockMyBetRows()
    // 상태 필터는 서버가 할 일이지만, 목업도 같은 계약을 만족해야 화면이 그대로 돈다.
    const filtered =
      query.status === undefined
        ? all
        : all.filter((row) => (row as { betStatus: string }).betStatus === query.status)
    const start = (query.page - 1) * query.size

    // 목업도 같은 파서를 거친다. 우회하면 연동 시점에 검증 안 된 채로 붙는다.
    return parseMyBetsPage({
      items: filtered.slice(start, start + query.size),
      page: query.page,
      size: query.size,
      totalElements: filtered.length,
      totalPages: Math.ceil(filtered.length / query.size),
    })
  }
}

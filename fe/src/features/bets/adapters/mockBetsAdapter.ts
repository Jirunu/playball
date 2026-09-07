import { BET_EIP712_TYPES, EIP712_DOMAIN_NAME, EIP712_DOMAIN_VERSION, issueNonce } from '@app/shared'

import { ApiError } from '@/app/api/client'
import type { BetsAdapter } from '@/features/bets/adapters/betsAdapterPort'
import { parseBetReceipt, parseBetSigningDocument } from '@/features/bets/api/betsApi'
import type {
  BetIntentRequest,
  BetReceipt,
  BetSigningDocument,
  BetSubmitRequest,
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
}

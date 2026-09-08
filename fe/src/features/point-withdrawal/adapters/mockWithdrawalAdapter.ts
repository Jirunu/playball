import {
  EIP712_DOMAIN_NAME,
  EIP712_DOMAIN_VERSION,
  issueNonce,
  WITHDRAW_EIP712_TYPES,
} from '@app/shared'

import { ApiError } from '@/app/api/client'
import type { WithdrawalAdapter } from '@/features/point-withdrawal/adapters/withdrawalAdapterPort'
import {
  parseWithdrawalReceipt,
  parseWithdrawSigningDocument,
} from '@/features/point-withdrawal/api/withdrawalApi'
import type {
  WithdrawalReceipt,
  WithdrawIntentRequest,
  WithdrawSigningDocument,
  WithdrawSubmitRequest,
} from '@/features/point-withdrawal/model/types'
import { getWalletStatus, targetChain } from '@/features/wallet'

/**
 * 백엔드가 mock 모드에서 쓰는 것과 **같은 자리표시자 주소**다
 * (`be/src/modules/point-transactions/withdraw-signature.ts` 의 `MOCK_VERIFYING_CONTRACT`).
 *
 * mock 에는 대조할 체인이 없어서, 프론트와 백엔드가 같은 문자열만 쓰면 검증이 성립한다.
 * 끝 세 자리가 티켓 번호(199)라 서명 창에서도 가짜임이 드러난다.
 */
const MOCK_VERIFYING_CONTRACT = '0x0000000000000000000000000000000000000199'

/** 지갑이 연결돼 있지 않을 때 문서에 넣는 주소. 목업은 서명자를 대조하지 않는다. */
const MOCK_ACCOUNT = '0x0000000000000000000000000000000000000000'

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

/**
 * 🔧 **실패 분기를 재현하는 수단** — 금액의 끝 세 자리로 고른다.
 *
 * 실서버로는 이 경로들을 볼 수 없다. 502 를 만들려면 릴레이어 지갑의 가스를 비워야 하고,
 * 폴링 상한을 보려면 인덱서를 멈춰야 한다. 그런데 인출은 **실패 문구를 잘못 쓰면 사용자가
 * 없는 사실을 믿는**(차감됐는데 "차감 안 됐다") 흐름이라, 그 분기들이 한 번도 확인되지 않은
 * 채 배포되는 것이 더 위험하다. 그래서 목업에 재현 수단을 둔다.
 *
 * | 금액 | 무엇이 일어나나 |
 * |---|---|
 * | `…111` (예 10,111) | 발급 단계에서 422 잔액 부족 — 서명 창이 뜨지 않는다 |
 * | `…222` | 접수 400 `SIGNATURE_INVALID` |
 * | `…333` | 접수 409 `WITHDRAW_CHAIN_REJECTED` (차감은 되돌아간 상태) |
 * | `…444` | 접수 502 `CHAIN_SEND_FAILED` — **차감 여부를 알 수 없는 경로** |
 * | `…555` | 접수 성공 후 `REQUESTED` 에서 안 변함 → 폴링 상한(60초) 확인 |
 * | `…666` | 접수 성공 후 두 번째 조회에서 `FAILED` |
 * | 그 외 | 접수 성공 후 두 번째 조회에서 `COMPLETED` |
 *
 * 최소 인출액이 10,000 P 라 세 자리 트리거는 `10,111` 처럼 만 단위와 함께 쓴다.
 */
const TRIGGERS = {
  INSUFFICIENT: '111',
  SIGNATURE_INVALID: '222',
  CHAIN_REJECTED: '333',
  SEND_FAILED: '444',
  STUCK: '555',
  FAILED: '666',
} as const

function triggerOf(amount: string): string {
  return amount.slice(-3)
}

const MOCK_TX_HASH = `0x${'d'.repeat(64)}`

type MockRow = {
  amount: string
  /** 남은 조회 횟수. 0 이 되면 최종 상태로 바뀐다. */
  pollsLeft: number
  /** 최종 상태. `REQUESTED` 면 영원히 처리 중이다(폴링 상한 확인용). */
  settled: WithdrawalReceipt['status']
}

export class MockWithdrawalAdapter implements WithdrawalAdapter {
  private nextId = 41
  private readonly rows = new Map<string, MockRow>()

  async createIntent(request: WithdrawIntentRequest): Promise<WithdrawSigningDocument> {
    // 발급 단계의 잔액 검사는 실서버에도 있다 — 헛서명을 막는 빠른 실패다.
    // 진짜 판정은 접수의 조건부 차감이라, 목업도 같은 자리에서만 흉내 낸다.
    if (triggerOf(request.amount) === TRIGGERS.INSUFFICIENT) {
      throw new ApiError('WITHDRAW_INSUFFICIENT_BALANCE', 422, '포인트가 부족합니다.')
    }

    const status = await getWalletStatus()
    const nowSeconds = Math.floor(Date.now() / 1000)

    // 목업도 같은 파서를 거친다. 우회하면 연동 시점에 검증 안 된 채로 붙는다.
    return parseWithdrawSigningDocument({
      primaryType: 'Withdraw',
      domain: {
        name: EIP712_DOMAIN_NAME,
        version: EIP712_DOMAIN_VERSION,
        chainId: targetChain.chainId,
        verifyingContract: MOCK_VERIFYING_CONTRACT,
      },
      // 지갑에 넘길 문서라 EIP712Domain 을 넣는다. 빼면 지갑이 도메인을 해석하지 못한다.
      types: {
        EIP712Domain: EIP712_DOMAIN_FIELDS,
        Withdraw: [...WITHDRAW_EIP712_TYPES.Withdraw],
      },
      message: {
        account: status.kind === 'CONNECTED' ? status.address : MOCK_ACCOUNT,
        amount: request.amount,
        // 백엔드와 같은 함수로 만든다 — 자릿수·표기가 실제와 같아야 파서가 의미를 갖는다.
        // **인출마다 새 값이다.** 재사용하면 컨트랙트가 NonceAlreadyUsed 로 되돌린다.
        nonce: issueNonce(),
        deadline: nowSeconds + SIGNATURE_TTL_SECONDS,
      },
    })
  }

  async requestWithdrawal(request: WithdrawSubmitRequest): Promise<WithdrawalReceipt> {
    await Promise.resolve()

    const nowSeconds = Math.floor(Date.now() / 1000)
    if (request.deadline <= nowSeconds) {
      throw new ApiError('INVALID_REQUEST', 400, '서명이 만료되었습니다. 다시 시도해 주세요.')
    }

    switch (triggerOf(request.amount)) {
      case TRIGGERS.SIGNATURE_INVALID:
        throw new ApiError('SIGNATURE_INVALID', 400, '서명이 올바르지 않습니다.')
      case TRIGGERS.CHAIN_REJECTED:
        throw new ApiError('WITHDRAW_CHAIN_REJECTED', 409, '체인이 인출 요청을 거절했습니다.')
      case TRIGGERS.SEND_FAILED:
        throw new ApiError('CHAIN_SEND_FAILED', 502, '체인에 요청을 보내지 못했습니다.')
      default:
        break
    }

    const id = String(this.nextId)
    this.nextId += 1

    const trigger = triggerOf(request.amount)
    this.rows.set(id, {
      amount: request.amount,
      pollsLeft: 2,
      settled:
        trigger === TRIGGERS.STUCK
          ? 'REQUESTED'
          : trigger === TRIGGERS.FAILED
            ? 'FAILED'
            : 'COMPLETED',
    })

    // 접수 성공 = 차감 완료 + 소각 전송. 실서버와 같은 모양으로 돌려준다.
    return parseWithdrawalReceipt({
      id,
      status: 'REQUESTED',
      amount: request.amount,
      chainId: targetChain.chainId,
      txHash: MOCK_TX_HASH,
    })
  }

  async getWithdrawal(id: string): Promise<WithdrawalReceipt> {
    await Promise.resolve()

    const row = this.rows.get(id)
    if (row === undefined) throw new ApiError('NOT_FOUND', 404, '인출 건을 찾을 수 없습니다.')

    if (row.pollsLeft > 0) row.pollsLeft -= 1
    const isSettled = row.pollsLeft === 0
    const status = isSettled ? row.settled : 'REQUESTED'

    return parseWithdrawalReceipt({
      id,
      status,
      amount: row.amount,
      createdAt: new Date().toISOString(),
      chainId: targetChain.chainId,
      txHash: status === 'FAILED' ? null : MOCK_TX_HASH,
      failReason: status === 'FAILED' ? '체인이 인출 요청을 거절했습니다.' : null,
    })
  }
}

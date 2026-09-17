import {
  EIP712_DOMAIN_NAME,
  EIP712_DOMAIN_VERSION,
  issueNonce,
  WITHDRAW_EIP712_TYPES,
} from '@app/shared'

import { ApiError } from '@/app/api/client'
import { earnPoints, spendPoints } from '@/features/auth'
import type { WithdrawalAdapter } from '@/features/point-withdrawal/adapters/withdrawalAdapterPort'
import {
  parseMyWithdrawalsPage,
  parseWithdrawalReceipt,
  parseWithdrawSigningDocument,
} from '@/features/point-withdrawal/api/withdrawalApi'
import type {
  MyWithdrawalsPage,
  MyWithdrawalsQuery,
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
 * | `…777` | 접수 409 `WITHDRAW_NONCE_DUPLICATED` — **앞 건이 이미 접수된 경로** |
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
  NONCE_DUPLICATED: '777',
} as const

function triggerOf(amount: string): string {
  return amount.slice(-3)
}

const MOCK_TX_HASH = `0x${'d'.repeat(64)}`

type MockRow = {
  amount: string
  /**
   * 배출기가 집어가기까지 남은 조회 횟수 (S15P21A503-709).
   *
   * 🔴 **접수와 전송은 다른 시점이다.** 실서버는 접수에서 보내지 않고
   * (`withdrawals.service.ts:296`) `withdrawal-send.scheduler.ts` 가 뒤늦게 배출한다 —
   * 그 사이가 `REQUESTED` + `txHash` 가 `null` 이고, **회수 예정 안내가 나오는 유일한
   * 구간**이다. 전에는 목업이 접수하자마자 해시를 채워서 이 구간이 아예 없었다.
   */
  sendsLeft: number
  /** 남은 조회 횟수. 0 이 되면 최종 상태로 바뀐다. 전송이 나간 뒤부터 센다. */
  pollsLeft: number
  /** 최종 상태. `REQUESTED` 면 영원히 처리 중이다(폴링 상한 확인용). */
  settled: WithdrawalReceipt['status']
  /** 실패로 확정돼 묶어 둔 금액을 이미 되돌렸는가. 두 번 돌려주지 않으려고 둔다. */
  released?: boolean
  /** 접수 시각(ISO). 내역이 최신순으로 세우는 기준이다. */
  createdAt: string
  /** 서명 마감 시각(ISO) = 회수 예정 시각. 아직 안 보낸 동안만 화면에 나간다. */
  recoverBy: string
}

/**
 * 내역 씨앗 (S15P21A503-350).
 *
 * **세 상태를 모두 둔다.** 하나라도 빠지면 그 배지·문구는 연동 전까지 한 번도 눈에 띄지
 * 않는다(`mockBetsAdapter` 가 같은 이유로 세 상태를 둔다). 13건이라 10건씩 두 쪽이 되어
 * 쪽 이동도 확인할 수 있다.
 *
 * 시각은 **호출 시점 기준 상대값**이다. 고정 문자열로 두면 며칠 뒤엔 전부 옛 기록으로 굳는다.
 */
function seededRows(): unknown[] {
  const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString()
  const hash = (seed: string) => `0x${seed.repeat(16)}`

  const rows: unknown[] = [
    {
      /*
        **아직 배출기가 집지 않은 건** (S15P21A503-709). `REQUESTED` 인데 `txHash` 가 없고,
        그래서 `recoverBy` 가 채워진다 — 회수 예정 안내가 나오는 유일한 조합이다.

        씨앗에 두는 이유는 접수 흐름으로는 이 구간이 몇 초뿐이라, 화면을 열어 놓고 확인할
        줄이 늘 하나는 있어야 하기 때문이다. 시각은 **늘 미래**라 문구가 굳지 않는다.
      */
      id: '27',
      status: 'REQUESTED',
      amount: '12000',
      createdAt: minutesAgo(1),
      chainId: null,
      txHash: null,
      failReason: null,
      recoverBy: new Date(Date.now() + 9 * 60_000).toISOString(),
    },
    {
      id: '39',
      status: 'REQUESTED',
      amount: '10000',
      createdAt: minutesAgo(2),
      chainId: targetChain.chainId,
      txHash: hash('1a2b'),
      failReason: null,
    },
    {
      id: '38',
      status: 'COMPLETED',
      amount: '25000',
      createdAt: minutesAgo(90),
      chainId: targetChain.chainId,
      txHash: hash('c3d4'),
      failReason: null,
    },
    {
      /*
        `BURNED` 한 줄 (S15P21A503-401).

        **지금 흐름에서는 나오지 않는 값이다** — 모킹 지급에는 기다릴 외부 시스템이 없어
        소각 확정과 지급 완료가 같은 시점이다(BE S15P21A503-199 결정 3). 그래도 계약에는
        있고, 지갑 내역이 원장을 그대로 읽기 시작하면 **모르는 상태 한 줄이 목록을 통째로
        죽인다.** 그 경로를 목업에서 늘 밟아 두려고 남긴다.
      */
      id: '40',
      status: 'BURNED',
      amount: '20000',
      createdAt: minutesAgo(150),
      chainId: targetChain.chainId,
      txHash: hash('b04e'),
      failReason: null,
    },
    {
      id: '37',
      status: 'FAILED',
      amount: '15000',
      createdAt: minutesAgo(240),
      chainId: null,
      // 실패 사유는 서버가 문구로 준다. 화면은 그대로 보여준다.
      txHash: null,
      failReason: '체인이 인출 요청을 거절했습니다.',
    },
  ]

  // 쪽 이동을 확인할 만큼 채운다. 완료 건이라 상태 색이 섞이지 않는다.
  for (let index = 0; index < 9; index += 1) {
    rows.push({
      id: String(36 - index),
      status: 'COMPLETED',
      amount: String(10000 + index * 1000),
      createdAt: minutesAgo(360 + index * 60),
      chainId: targetChain.chainId,
      txHash: hash(String(index).repeat(4)),
      failReason: null,
    })
  }

  return rows
}

/*
  ── 접수한 인출 (모듈 수준) ──

  전에는 어댑터 인스턴스 필드였다. 모듈로 올린 것은 **지갑 내역 목업이 같은 줄을 읽어야 하기
  때문**이다 (S15P21A503-401).

  실서버는 원장 표가 하나(`point_transactions`)라 인출을 신청하면 지갑 내역에도 바로 나온다.
  목업이 두 곳으로 나뉘어 있으면 **"인출했는데 내역에 없다"** 가 되는데, 수령 상태에서 똑같이
  겪었다(S15P21A503-384). `readMockClaimState`·`readMockMileageGrants` 와 같은 방법이다.
*/
let nextId = 41
const acceptedRows = new Map<string, MockRow>()

/**
 * 확정을 한 칸 진행시킨다. **조회하는 쪽이 어디든 같은 판정을 쓴다.**
 *
 * 실서버에서 상태를 바꾸는 것은 인덱서와 복구 스케줄러이지 조회가 아니다. 목업에는 그
 * 배경 작업이 없어서 **조회 횟수로 시간을 흉내낸다** — 확인 화면과 내역 표가 같은 간격
 * (3초)으로 물어보므로 조회가 곧 시간 경과다.
 *
 * 실패 확정에서 묶인 금액을 되돌리는 것도 여기서 한다 (S15P21A503-391). `released` 로 한
 * 번만 돌려준다 — 확정된 뒤에도 조회가 더 들어오고, 그때마다 돌려주면 없던 포인트가 생긴다.
 */
function advance(row: MockRow): {
  sent: boolean
  settled: boolean
  status: WithdrawalReceipt['status']
} {
  /*
    **전송이 먼저다** (S15P21A503-709). 배출기가 집어가기 전에는 체인에 올라간 것이 없어
    확정도 있을 수 없다 — 실서버도 전송이 나가야 인덱서가 볼 것이 생긴다. 이 구간에서만
    `txHash` 가 비고 회수 예정이 나간다.
  */
  if (row.sendsLeft > 0) {
    row.sendsLeft -= 1
    return { sent: false, settled: false, status: 'REQUESTED' }
  }

  if (row.pollsLeft > 0) row.pollsLeft -= 1
  const settled = row.pollsLeft === 0
  const status = settled ? row.settled : 'REQUESTED'

  if (settled && status === 'FAILED' && row.released !== true) {
    row.released = true
    earnPoints(BigInt(row.amount))
  }

  return { sent: true, settled, status }
}

/**
 * 지갑 내역 목업이 읽어 가는 인출 줄 — 이번 세션에 접수한 것과 씨앗을 합친 최신순이다.
 *
 * **이 목록도 확정을 진행시킨다** (S15P21A503-391). 전에는 *"목록이 폴링을 까면 화면을
 * 열어보기만 해도 처리 중인 건이 완료로 바뀐다"* 는 이유로 읽기만 했는데, 내역 표가
 * 스스로 3초마다 다시 읽기 시작하면서 그 판단이 뒤집혔다 — **가만히 두면 확정이 영원히
 * 오지 않아** 실서버(인덱서가 몇 초 뒤 확정하는 것)와 오히려 더 멀어진다.
 */
export function readMockWithdrawalRows(): unknown[] {
  const accepted = [...acceptedRows.entries()]
    .map(([id, row]) => {
      const { sent, settled, status } = advance(row)
      const failed = settled && status === 'FAILED'

      return {
        id,
        status,
        amount: row.amount,
        createdAt: row.createdAt,
        // 아직 안 보냈으면 체인도 해시도 없다. 실서버 접수 응답도 둘 다 `null` 이다.
        chainId: sent ? targetChain.chainId : null,
        txHash: sent && !failed ? MOCK_TX_HASH : null,
        failReason: failed ? '체인이 인출 요청을 거절했습니다.' : null,
        recoverBy: sent ? null : row.recoverBy,
      }
    })
    // 접수 순서대로 들어 있으므로 뒤집으면 최신순이다. 서버도 신청 최신순으로 준다.
    .reverse()

  return [...accepted, ...seededRows()]
}

export class MockWithdrawalAdapter implements WithdrawalAdapter {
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
      /*
        실서버에서는 같은 논스가 두 번 접수될 때만 나온다(BE `-446` 의 (userId, nonce) UNIQUE).
        화면이 연타를 막고 재시도마다 논스를 새로 받으므로 **정상 흐름으로는 닿지 않는다** —
        그래서 재현 수단이 없으면 이 경로의 문구를 한 번도 확인하지 못한다.

        상태를 두지 않는다. 화면이 이 코드에서 재시도를 막으므로 "첫 호출만 던지고 다음은
        통과" 시킬 이유가 없다 (S15P21A503-526).
      */
      case TRIGGERS.NONCE_DUPLICATED:
        throw new ApiError(
          'WITHDRAW_NONCE_DUPLICATED',
          409,
          '이미 사용된 서명입니다. 서명 재료를 다시 받아 주세요.',
        )
      default:
        break
    }

    // 접수 성공 = 차감 확정 (S15P21A503-384). 위 오류 분기를 통과한 뒤에만 깎는다.
    if (!spendPoints(BigInt(request.amount))) {
      throw new ApiError('WITHDRAW_INSUFFICIENT_BALANCE', 422, '포인트가 부족합니다.')
    }

    const id = String(nextId)
    nextId += 1

    const trigger = triggerOf(request.amount)
    /*
      회수 예정 시각은 **서명 마감 시각 그대로**다 (S15P21A503-613). 백엔드도 같은 값을 쓴다 —
      마감을 지나면 그 접수는 더 보낼 수 없어 배출기가 `FAILED` 로 확정하고 예약을 푼다.
    */
    const recoverBy = new Date(request.deadline * 1000).toISOString()

    acceptedRows.set(id, {
      amount: request.amount,
      // 두 번은 안 보낸 채로 둔다. 회수 예정 안내를 눈으로 확인할 만큼은 남아 있어야 한다.
      sendsLeft: 2,
      pollsLeft: 2,
      settled:
        trigger === TRIGGERS.STUCK
          ? 'REQUESTED'
          : trigger === TRIGGERS.FAILED
            ? 'FAILED'
            : 'COMPLETED',
      createdAt: new Date().toISOString(),
      recoverBy,
    })

    /*
      접수 성공 = 차감 완료. **전송은 아직이다** — 실서버도 여기서 보내지 않고
      (`withdrawals.service.ts:296`, S15P21A503-609) `chainId`·`txHash` 를 `null` 로 준다.
    */
    return parseWithdrawalReceipt({
      id,
      status: 'REQUESTED',
      amount: request.amount,
      chainId: null,
      txHash: null,
      recoverBy,
    })
  }

  // `userId` 는 포트가 요구해서 받을 뿐 쓰지 않는다. 목업에는 계정 구분이 없다 (S15P21A503-415).
  async getWithdrawal(_userId: string, id: string): Promise<WithdrawalReceipt> {
    await Promise.resolve()

    const row = acceptedRows.get(id)
    if (row === undefined) {
      /*
        씨앗 줄도 단건으로 읽을 수 있어야 한다 (S15P21A503-709). 실서버는 내 인출이면 어느
        줄이든 돌려주는데, 목업이 이번 세션에 접수한 것만 알면 **지갑 내역이 씨앗 줄의
        회수 예정을 물었을 때 404** 가 되어 안내가 영영 안 뜬다.
      */
      const seeded = seededRows()
        .map(parseWithdrawalReceipt)
        .find((receipt) => receipt.id === id)
      if (seeded !== undefined) return seeded

      throw new ApiError('NOT_FOUND', 404, '인출 건을 찾을 수 없습니다.')
    }

    /*
      확정 판정과 **실패 시 묶인 금액 되돌리기**는 `advance()` 안에 있다
      (S15P21A503-391). 내역 표도 같은 함수를 쓴다 — 두 화면이 각자 판정하면 한쪽이
      실패라고 하는 건을 다른 쪽이 처리 중으로 보여준다.
    */
    const { sent, status } = advance(row)

    return parseWithdrawalReceipt({
      id,
      status,
      amount: row.amount,
      createdAt: row.createdAt,
      chainId: sent ? targetChain.chainId : null,
      txHash: sent && status !== 'FAILED' ? MOCK_TX_HASH : null,
      failReason: status === 'FAILED' ? '체인이 인출 요청을 거절했습니다.' : null,
      recoverBy: sent ? null : row.recoverBy,
    })
  }

  // 위와 같은 이유로 `userId` 를 쓰지 않는다.
  async getWithdrawals(_userId: string, query: MyWithdrawalsQuery): Promise<MyWithdrawalsPage> {
    await Promise.resolve()

    // 지갑 내역 목업과 **같은 줄**을 본다. 두 곳이 각자 만들면 한쪽만 갱신되는 순간이 생긴다.
    const all = readMockWithdrawalRows().map(parseWithdrawalReceipt)
    const start = (query.page - 1) * query.size

    return parseMyWithdrawalsPage({
      items: all.slice(start, start + query.size),
      page: query.page,
      size: query.size,
      totalElements: all.length,
      // 0건이면 0 이다 — 서버도 그렇게 준다.
      totalPages: Math.ceil(all.length / query.size),
    })
  }
}

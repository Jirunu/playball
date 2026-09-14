import { CHARGE_STATUSES, MOCK_PAYMENT_RESULTS } from '@app/shared'

import { ApiError } from '@/app/api/client'
import { earnPoints } from '@/features/auth'
import { readMockWithdrawalRows } from '@/features/point-withdrawal'
import type { ChargeAdapter } from '@/features/point-charge/adapters/chargeAdapterPort'
import {
  parsePointTransactionsPage,
  parseChargeResult,
  parseWalletHistoryRow,
} from '@/features/point-charge/api/chargeApi'
import type {
  PointTransactionsPage,
  PointTransactionsQuery,
  ChargeRequest,
  ChargeResult,
  WalletHistoryRow,
} from '@/features/point-charge/model/types'

const REJECTED = MOCK_PAYMENT_RESULTS[1]
const PAID = CHARGE_STATUSES[1]
const COMPLETED = CHARGE_STATUSES[2]
const FAILED = CHARGE_STATUSES[3]

/** 백엔드 기본 문구와 같게 둔다. 화면이 목업에서만 다른 문구를 보면 검증이 헛돈다. */
const DEFAULT_REJECT_REASON = '모킹 결제가 거절되었습니다.'

/** 서버 왕복처럼 보이게 하는 지연. 제출 중 버튼 잠금을 눈으로 확인하려면 필요하다. */
const LATENCY_MS = 400

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/**
 * 목업 충전 어댑터.
 *
 * **`paymentId` 중복을 실제로 막는다.** 백엔드가 UNIQUE 제약으로 409 를 내는 것이 중복 지급을
 * 막는 유일한 장치인데, 목업이 그걸 흉내내지 않으면 화면의 409 경로를 한 번도 안 태워 본 채로
 * 연동하게 된다.
 *
 * 모듈 수준 Set 이라 **새로고침하면 비워진다.** 목업의 한계이고, 그래서 결과 문서에
 * "새로고침 후에는 같은 paymentId 도 통과한다" 를 적는다.
 */
const usedPaymentIds = new Set<string>()

let sequence = 0

/**
 * 금액으로 고르는 실패 시나리오.
 *
 * **화면의 오류 갈래를 목업만으로 태우려면 이것이 필요하다.** 결과가 나오면 폼이 결과 화면으로
 * 바뀌므로, 같은 `paymentId` 로 다시 보내는 상황은 **오류가 먼저 나야** 생긴다. 즉 409 경로는
 * "실패 후 재시도" 를 만들어내지 않으면 한 번도 못 밟아 본 채로 연동하게 된다.
 *
 * | 금액 | 첫 호출 | 재시도(같은 paymentId) |
 * |---|---|---|
 * | 5,000 | **줄을 만든 뒤** 네트워크 오류 | 409 — "이미 처리된 요청" |
 * | 50,000 | 502 `CHAIN_SEND_FAILED` | (재시도 버튼을 주지 않는다) |
 * | 그 밖 | 정상 | — |
 *
 * 5,000 이 "줄을 만든 뒤" 실패하는 것이 핵심이다. 서버는 처리했는데 응답만 못 받은 상황을
 * 흉내낸다 — 실제 백엔드에서 가장 조심해야 하는 경우와 같다.
 */
const NETWORK_FAIL_AFTER_INSERT = '5000'
const CHAIN_SEND_FAIL = '50000'

/**
 * 폴링 시나리오 (S15P21A503-288).
 *
 * 목업이 첫 조회에 바로 `COMPLETED` 를 주면 **"처리 중" 화면을 눈으로 볼 수 없다.** 실제로는
 * 인덱서가 로그를 읽어 갈 때까지 걸린다.
 *
 * | 금액 | 조회 결과 |
 * |---|---|
 * | `1000` | 계속 `PAID` — **상한 도달("처리 지연") 경로** |
 * | 그 밖 | 3회째에 `COMPLETED` |
 *
 * 잔액은 흉내내지 않는다 — 잔액을 올리는 것은 인덱서의 일이고, 목업 프로필은 고정값을 준다.
 */
const NEVER_CONFIRMS = '1000'
const CONFIRM_AFTER = 3

/** 원장 줄을 흉내낸 저장소. 조회가 신청 결과를 되돌려주려면 필요하다. */
type MockRow = { result: ChargeResult; polls: number }

/**
 * ⚠️ **새로고침을 견뎌야 한다** (S15P21A503-436).
 *
 * 충전 결과가 자기 경로(`/charge/result?id=…`)를 갖게 되면서, 그 화면을 새로고침하는 것이
 * 검증해야 할 동작이 됐다 — 재결제 폼이 다시 뜨지 않는다는 것이 `PT-06` 수정의 요지다.
 * 그런데 모듈 변수는 새로고침에 사라져서, **목업으로 보면 결과 대신 404 가 뜬다.**
 * 고쳐 놓고 눈으로는 고장난 것처럼 보이는 상태가 된다.
 *
 * 그래서 목업만 `sessionStorage` 에 실어 둔다. 탭을 닫으면 사라지므로 시나리오가 누적되지
 * 않고, 실어 두는 값도 목업이 스스로 만든 것뿐이다. **실 어댑터는 이것을 쓰지 않는다.**
 */
const STORE_KEY = 'playball:mock:charges'

function loadRows(): Map<string, MockRow> {
  try {
    const raw = sessionStorage.getItem(STORE_KEY)
    if (raw === null) return new Map()
    return new Map(Object.entries(JSON.parse(raw) as Record<string, MockRow>))
  } catch {
    // 스토리지가 막혀 있거나(시크릿·차단) 값이 깨졌으면 빈 채로 간다. 목업이 못 뜨는 것보다 낫다.
    return new Map()
  }
}

const rows = loadRows()

function saveRows(): void {
  try {
    sessionStorage.setItem(STORE_KEY, JSON.stringify(Object.fromEntries(rows)))
  } catch {
    // 저장에 실패해도 이번 세션의 메모리 상태는 멀쩡하다. 조용히 넘어간다.
  }
}

/**
 * 확정을 한 칸 진행시킨다. **조회하는 쪽이 어디든 같은 판정을 쓴다** (S15P21A503-391).
 *
 * 실서버에서 `PAID` 를 `COMPLETED` 로 넘기는 것은 인덱서다. 목업에는 그 배경 작업이 없어서
 * **조회 횟수로 시간을 흉내 낸다** — 충전 결과 화면과 내역 표가 같은 간격(3초)으로 물어보므로
 * 조회가 곧 시간 경과다. 두 화면이 각자 판정하면 한쪽이 완료라고 하는 건을 다른 쪽이 처리
 * 중으로 보여준다.
 */
function advance(id: string, row: MockRow): ChargeResult {
  // 확정된 뒤에는 더 세지 않는다. 되돌아가는 상태 전이는 없다.
  if (row.result.status !== PAID) return row.result

  row.polls += 1
  saveRows()
  if (row.result.amount === NEVER_CONFIRMS || row.polls < CONFIRM_AFTER) {
    return row.result
  }

  /*
    확정된 그 순간에 잔액이 는다 (S15P21A503-384). 실서버에서는 인덱서가 하는 일이고,
    목업은 여기서 흉내 낸다 — 전에는 잔액을 아예 건드리지 않아서 충전해도 내 정보 숫자가
    그대로였다.
  */
  earnPoints(BigInt(row.result.amount))

  const confirmed = parseChargeResult({ ...row.result, status: COMPLETED })
  rows.set(id, { ...row, result: confirmed })
  saveRows()
  return confirmed
}

/**
 * 내역 화면 검증용 고정 데이터. 상태 세 가지가 한 화면에 보이게 둔다.
 *
 * 목업 저장소는 새로고침하면 비어서, 이것이 없으면 내 정보에 처음 들어온 사람에게 빈 목록만
 * 보인다. 그러면 상태별 표시를 확인할 수 없다.
 */
const SEEDED_HISTORY: WalletHistoryRow[] = [
  {
    id: '9003',
    direction: 'CHARGE',
    asset: 'POINT',
    status: COMPLETED,
    amount: '50000',
    createdAt: '2026-09-06T05:12:44.000Z',
    chainId: 31337,
    txHash: `0x${'c'.repeat(64)}`,
    failReason: null,
  },
  {
    id: '9002',
    direction: 'CHARGE',
    asset: 'POINT',
    status: PAID,
    amount: '10000',
    createdAt: '2026-09-05T23:40:10.000Z',
    chainId: 31337,
    // 전송했는지 모르는 줄. 화면이 이것을 실패로 읽으면 안 된다.
    txHash: null,
    failReason: null,
  },
  {
    id: '9001',
    direction: 'CHARGE',
    asset: 'POINT',
    status: FAILED,
    amount: '5000',
    createdAt: '2026-09-05T11:02:03.000Z',
    chainId: null,
    txHash: null,
    failReason: '모킹 결제가 거절되었습니다.',
  },
]

const FILLER_BASE = Date.parse('2026-09-04T09:00:00.000Z')
const DAY_MS = 24 * 60 * 60 * 1000

/**
 * 쪽 넘김을 눈으로 볼 수 있을 만큼의 평범한 줄.
 *
 * 위 세 줄은 각각 확인해야 할 경우(전송 여부 모름 · 거절)를 담고 있어 손으로 적었다. 이쪽은
 * **개수만** 필요하다 — 세 줄뿐이면 한 쪽에 다 들어가서 5·10·20 개씩 보기가 서로 구분되지
 * 않는다.
 */
const FILLER_HISTORY: WalletHistoryRow[] = Array.from({ length: 9 }, (_, index) => ({
  id: String(8999 - index),
  direction: 'CHARGE',
  asset: 'POINT',
  status: COMPLETED,
  amount: String((index + 1) * 1000),
  createdAt: new Date(FILLER_BASE - index * DAY_MS).toISOString(),
  chainId: 31337,
  txHash: `0x${String(index).repeat(64)}`,
  failReason: null,
}))

/**
 * 인출 줄을 원장 모양으로 옮긴다 (S15P21A503-401).
 *
 * **상태를 바꾸지 않는다.** 전에는 인출의 `REQUESTED` 를 충전 어휘의 `PAID` 로 옮겨 담았는데,
 * 실서버는 원장 값을 그대로 준다. 그 뜻(*차감이 끝나고 소각 확정 대기*)은 이제 화면의 상태
 * 문구가 방향을 보고 말한다 — 목업이 값을 손대면 실서버와 다른 것을 검증하게 된다.
 *
 * 인출은 포인트뿐이다. 마일리지는 원장이 따로 없다(ADR-0008).
 */
function withdrawalHistory(): WalletHistoryRow[] {
  return readMockWithdrawalRows().map((row) =>
    parseWalletHistoryRow({
      ...(row as Record<string, unknown>),
      direction: 'WITHDRAW',
      asset: 'POINT',
    }),
  )
}

/** 최신순. `createdAt` 이 없는 줄(접수 응답만 받은 것)은 뒤로 보낸다. */
function byNewest(left: WalletHistoryRow, right: WalletHistoryRow): number {
  const a = left.createdAt === undefined ? 0 : Date.parse(left.createdAt)
  const b = right.createdAt === undefined ? 0 : Date.parse(right.createdAt)
  return b - a
}

/**
 * 목업이 필터를 실제로 적용한다.
 *
 * 화면에서 조건을 골랐는데 목록이 그대로면 필터가 도는지 확인할 수 없다. 서버가 할 일을
 * 흉내내되, **조건에 맞는 데이터가 없으면 빈 목록**이 되는 것도 그대로 재현한다.
 *
 * ⚠️ **검색 규칙을 서버와 맞춘다** (S15P21A503-401). 해시는 부분 일치, **금액은 완전 일치**다.
 * 전에는 둘 다 부분 일치였는데, 그러면 `100` 으로 `10000` 이 걸리는 목업과 안 걸리는 서버가
 * 갈린다 — 붙이는 날 "검색이 안 된다" 로 보인다. 서버가 그렇게 하는 이유는 `amount` 가
 * BIGINT 라 문자열 부분 일치에 캐스팅이 필요해서다(BE 쿼리 DTO).
 */
function matches(row: WalletHistoryRow, query: PointTransactionsQuery): boolean {
  if (query.direction !== undefined && row.direction !== query.direction) return false
  if (query.asset !== undefined && row.asset !== query.asset) return false
  if (query.status !== undefined && row.status !== query.status) return false

  if (query.keyword !== undefined && query.keyword !== '') {
    const keyword = query.keyword.toLowerCase()
    const byHash = (row.txHash ?? '').toLowerCase().includes(keyword)
    const byAmount = row.amount === query.keyword
    if (!byHash && !byAmount) return false
  }

  return true
}

export class MockChargeAdapter implements ChargeAdapter {
  async charge(request: ChargeRequest): Promise<ChargeResult> {
    await delay(LATENCY_MS)

    if (usedPaymentIds.has(request.paymentId)) {
      throw new ApiError('CONFLICT', 409, '이미 처리된 결제 요청입니다.')
    }

    usedPaymentIds.add(request.paymentId)

    /*
      🔴 **원장 줄은 민팅보다 먼저 만든다** — 백엔드 순서 ①(`point-transactions.service.ts`).
      그래서 응답을 못 받은 경우에도 **내역에는 그 줄이 남아 있다.**

      전에는 실패 두 경로에서 `usedPaymentIds` 에만 넣고 줄을 만들지 않아, 화면이
      *"내 정보에서 확인해 주세요"* 라고 안내하는데 **내역에 아무것도 없었다**
      (S15P21A503-391, 담당자가 발견). 목업 주석은 *"줄을 만든 뒤 네트워크 오류"* 라고
      적혀 있었으니 동작이 주석을 배신한 셈이다.
    */
    const insert = (overrides: { chainId: number | null; txHash: string | null }): ChargeResult => {
      sequence += 1
      const rejected = request.paymentResult === REJECTED

      // 목업도 파서를 거친다. 우회하면 형식이 어긋난 채로 화면에 들어간다.
      const result = parseChargeResult({
        id: String(sequence),
        // 거절은 민팅을 보내지 않는다 — 체인 값이 전부 null 이다.
        status: rejected ? 'FAILED' : 'PAID',
        amount: request.amount,
        createdAt: new Date().toISOString(),
        chainId: rejected ? null : overrides.chainId,
        txHash: rejected ? null : overrides.txHash,
        failReason: rejected ? DEFAULT_REJECT_REASON : null,
      })

      rows.set(result.id, { result, polls: 0 })
      saveRows()
      return result
    }

    if (request.amount === CHAIN_SEND_FAIL) {
      // 민팅 전송 자체가 실패했다 — 체인 값이 비어 있는 `PAID` 줄이 남는다. 실서버는
      // `recoverUnsentCharges` 가 `CHARGE_REMINT_AFTER_MINUTES` 뒤에 재민팅한다.
      insert({ chainId: null, txHash: null })
      throw new ApiError('CHAIN_SEND_FAILED', 502, '체인에 민팅 요청을 보내지 못했습니다.')
    }

    if (request.amount === NETWORK_FAIL_AFTER_INSERT) {
      // 민팅까지 나갔고 응답만 못 돌아왔다. 그래서 체인 값이 채워진 `PAID` 줄이다 —
      // 인덱서가 로그를 보면 그대로 `COMPLETED` 가 된다.
      insert({ chainId: 31337, txHash: `0x${(sequence + 1).toString(16).padStart(64, '0')}` })
      throw new ApiError('NETWORK_ERROR', 0, '서버에 연결할 수 없습니다.')
    }

    return insert({ chainId: 31337, txHash: `0x${(sequence + 1).toString(16).padStart(64, '0')}` })
  }

  /**
   * 내 포인트 원장 — **이 목업이 서버 역할을 한다** (S15P21A503-401).
   *
   * 전에는 화면 쪽 `historySource.ts` 가 충전 API 와 인출 API 를 각각 300건까지 받아 합쳤다.
   * 실서버는 원장 표가 하나라 한 번에 주므로, **목업도 한 번에 준다** — 충전 줄과 인출 줄을
   * 여기서 모아 최신순으로 세우고 필터·쪽 나누기까지 마친 뒤 돌려준다.
   *
   * **이 세션에서 만든 줄에 미리 심은 예시를 붙인다.** 목업 저장소는 새로고침하면 비므로,
   * 그것만 보여주면 처음 들어온 사람에게는 빈 목록이 되어 상태별 표시를 확인할 수 없다.
   */
  // `userId` 는 포트가 요구해서 받을 뿐 쓰지 않는다. 목업에는 계정 구분이 없다 (S15P21A503-415).
  async getPointTransactions(
    _userId: string,
    query: PointTransactionsQuery,
    signal?: AbortSignal,
  ): Promise<PointTransactionsPage> {
    await delay(LATENCY_MS)
    signal?.throwIfAborted()

    /*
      **목록도 확정을 진행시킨다** (S15P21A503-391). 전에는 `getCharge` 만 폴링을 세서, 확인
      화면을 떠나면 내역 표의 그 줄이 영원히 `처리 중` 이었다 — 실서버에서는 인덱서가 몇 초
      뒤 확정하므로 표를 다시 읽으면 완료로 바뀐다.
    */
    const created = [...rows.entries()]
      .map(([id, row]) => parseWalletHistoryRow(advance(id, row)))
      .reverse()
    const all = [...created, ...SEEDED_HISTORY, ...FILLER_HISTORY, ...withdrawalHistory()]
      .filter((row) => matches(row, query))
      .sort(byNewest)

    const start = (query.page - 1) * query.size
    const items = all.slice(start, start + query.size)

    return parsePointTransactionsPage({
      items,
      page: query.page,
      size: query.size,
      totalElements: all.length,
      totalPages: Math.max(1, Math.ceil(all.length / query.size)),
    })
  }

  async getCharge(id: string, signal?: AbortSignal): Promise<ChargeResult> {
    await delay(LATENCY_MS)
    signal?.throwIfAborted()

    const row = rows.get(id)
    if (row === undefined) {
      // 남의 건도 404 다 — 남의 결제가 존재한다는 사실이 새지 않게 백엔드가 그렇게 정했다.
      throw new ApiError('NOT_FOUND', 404, '충전 건을 찾을 수 없습니다.')
    }

    return advance(id, row)
  }
}

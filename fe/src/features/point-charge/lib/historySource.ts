import { chargeAdapter } from '@/features/point-charge/adapters/chargeAdapter'
import type {
  ChargeHistoryPage,
  ChargeHistoryQuery,
  WalletHistoryRow,
} from '@/features/point-charge/model/types'
import { withdrawalAdapter, type WithdrawalReceipt } from '@/features/point-withdrawal'

/**
 * 내역 표 하나에 **두 소스**를 모은다 (S15P21A503-350).
 *
 * ## 왜 두 소스인가
 *
 * 원장 테이블은 하나(`point_transactions`, `direction` 이 `CHARGE`/`WITHDRAW`)인데 **그것을
 * 통째로 주는 API 가 백엔드에 없다.** `GET /me/point-transactions` 는 프론트가 가정만 해 둔
 * 경로이고(`chargeApi.ts`), 실제로 있는 것은 인출 전용 `GET /me/withdrawals` 뿐이다.
 *
 * ## 그래서 전부 받아 로컬에서 자른다
 *
 * 서버 페이지네이션을 그대로 쓸 수 없다 — 두 소스의 `page` 를 섞으면 "3쪽" 이 무엇인지
 * 정의되지 않고, 인출 API 에는 상태·검색 필터가 아예 없어서 조건을 걸면 건수가 어긋난다.
 * 그래서 **양쪽을 상한까지 받아 합치고, 필터·정렬·쪽 나누기를 여기서 한다.**
 *
 * 대가는 첫 조회의 요청 수다(각 소스 최대 `MAX_FETCH_PAGES` 번). 시연 규모에서는 문제가
 * 없지만 **실서비스 규모에서는 못 쓴다.**
 *
 * 🔴 **백엔드가 원장 목록을 내주면 이 파일은 사라진다** — `chargeAdapter.getCharges` 한 번으로
 * 끝나고, 필터·페이지가 다시 서버 몫이 된다. 그 요청은 `fe/docs/api/` 에 적어 둔다.
 */

/** 한 소스에서 받아올 최대 쪽 수. 100건 × 3쪽 = 300건까지 본다. */
const MAX_FETCH_PAGES = 3

/** 상한까지 받을 때 쓰는 쪽 크기. 화면의 쪽 크기와 무관하다. */
const FETCH_SIZE = 100

/**
 * 인출 한 건을 내역 표의 줄로 옮긴다.
 *
 * ⚠️ **상태 어휘가 다르다.** 표는 충전 상태값(`ChargeStatus`)으로 그리므로 인출 상태를 그쪽에
 * 맞춘다. 특히 인출의 `REQUESTED` 는 *접수만 된 상태가 아니라* **차감까지 끝나고 소각 확정을
 * 기다리는** 상태여서, 충전의 `REQUESTED`(접수됨)가 아니라 **`PAID`(처리 중)** 에 대응한다.
 * 여기서 `REQUESTED` 로 옮기면 돈이 이미 빠졌다는 사실이 화면에서 사라진다.
 *
 * `BURNED` 도 처리 중이다 — 체인은 태웠고 지급이 남은 상태이며, 지금 백엔드는 저장하지 않는다.
 */
function toHistoryRow(receipt: WithdrawalReceipt): WalletHistoryRow {
  const status =
    receipt.status === 'COMPLETED' ? 'COMPLETED' : receipt.status === 'FAILED' ? 'FAILED' : 'PAID'

  return {
    id: receipt.id,
    status,
    amount: receipt.amount,
    chainId: receipt.chainId,
    txHash: receipt.txHash,
    failReason: receipt.failReason ?? null,
    direction: 'WITHDRAW',
    // 인출은 포인트뿐이다. 마일리지는 원장이 따로 없다(ADR-0008).
    asset: 'POINT',
    ...(receipt.createdAt === undefined ? {} : { createdAt: receipt.createdAt }),
  }
}

/**
 * 충전 줄만 상한까지 받는다. 나머지 필터는 합친 뒤에 건다.
 *
 * ⚠️ **`direction` 을 반드시 실어 보낸다** (S15P21A503-205). 원장 목록 API 는 방향을 안 주면
 * **충전과 인출을 다 준다.** 그런데 `fetchHistoryPage` 가 "전체" 일 때 이 함수와
 * `fetchAllWithdrawals` 를 둘 다 부르고 중복을 제거하지 않아서, 조건을 빼면 **인출 한 건이
 * 두 줄로 보인다** — `id` 까지 같아 React key 도 겹친다.
 *
 * 🔴 이 파일이 사라지면 이 조건도 함께 사라진다. 그때는 서버 목록 하나만 부르므로
 * "미지정 = 전체" 가 맞는 동작이다.
 */
async function fetchAllCharges(signal?: AbortSignal): Promise<WalletHistoryRow[]> {
  const rows: WalletHistoryRow[] = []

  for (let page = 1; page <= MAX_FETCH_PAGES; page += 1) {
    const result = await chargeAdapter.getCharges(
      { page, size: FETCH_SIZE, direction: 'CHARGE' },
      signal,
    )
    rows.push(...result.items)
    if (page >= result.totalPages) break
  }

  return rows
}

async function fetchAllWithdrawals(signal?: AbortSignal): Promise<WalletHistoryRow[]> {
  const rows: WalletHistoryRow[] = []

  for (let page = 1; page <= MAX_FETCH_PAGES; page += 1) {
    const result = await withdrawalAdapter.getWithdrawals({ page, size: FETCH_SIZE }, signal)
    rows.push(...result.items.map(toHistoryRow))
    if (page >= result.totalPages) break
  }

  return rows
}

/** 검색은 금액과 트랜잭션만 본다 (충전 목업이 정한 규칙과 같다). */
function matches(row: WalletHistoryRow, query: ChargeHistoryQuery): boolean {
  if (query.direction !== undefined && row.direction !== query.direction) return false
  if (query.asset !== undefined && row.asset !== query.asset) return false
  if (query.status !== undefined && row.status !== query.status) return false

  if (query.keyword !== undefined && query.keyword !== '') {
    const haystack = `${row.amount} ${row.txHash ?? ''}`.toLowerCase()
    if (!haystack.includes(query.keyword.toLowerCase())) return false
  }

  return true
}

/** 최신순. `createdAt` 이 없는 줄(접수 응답만 받은 것)은 뒤로 보낸다. */
function byNewest(left: WalletHistoryRow, right: WalletHistoryRow): number {
  const a = left.createdAt === undefined ? 0 : Date.parse(left.createdAt)
  const b = right.createdAt === undefined ? 0 : Date.parse(right.createdAt)
  return b - a
}

/**
 * 내역 한 쪽.
 *
 * **필요한 소스만 부른다** — 구분이 `CHARGE` 면 인출 API 를 부르지 않고, `WITHDRAW` 면 충전
 * API 를 부르지 않는다. `전체` 일 때만 둘 다 받는다.
 */
export async function fetchHistoryPage(
  query: ChargeHistoryQuery,
  signal?: AbortSignal,
): Promise<ChargeHistoryPage> {
  const sources: Promise<WalletHistoryRow[]>[] = []
  if (query.direction !== 'WITHDRAW') sources.push(fetchAllCharges(signal))
  if (query.direction !== 'CHARGE') sources.push(fetchAllWithdrawals(signal))

  const loaded = await Promise.all(sources)
  const all = loaded
    .flat()
    .filter((row) => matches(row, query))
    .sort(byNewest)

  const start = (query.page - 1) * query.size

  return {
    items: all.slice(start, start + query.size),
    page: query.page,
    size: query.size,
    totalElements: all.length,
    // 0건이면 0 이다. 1 로 두면 "1쪽 중 1쪽" 이라면서 목록은 빈다.
    totalPages: Math.ceil(all.length / query.size),
  }
}

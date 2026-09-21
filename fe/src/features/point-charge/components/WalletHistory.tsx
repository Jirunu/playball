import { Fragment, useEffect, useRef, useState } from 'react'
import { POINT_TRANSACTION_STATUSES, type PointTransactionStatus } from '@app/shared'

import { toErrorView, type ErrorView } from '@/app/api/errorView'
import { formatDateTime } from '@/app/datetime'
import { useCurrentUserId } from '@/features/auth'
import { MileageHistory } from '@/features/mileage'
import { chargeAdapter } from '@/features/point-charge/adapters/chargeAdapter'
import { formatAmount } from '@/features/point-charge/lib/chargeAmount'
import { recoverNotice, withdrawalAdapter } from '@/features/point-withdrawal'
import { TxHashLink, txHashNotice } from '@/features/wallet'
import type {
  HistoryAsset,
  HistoryDirection,
  PointTransactionsQuery,
  WalletHistoryRow,
} from '@/features/point-charge/model/types'

const FAILED = 'FAILED'

/**
 * 상태 필터에 내보낼 값.
 *
 * `BURNED` 를 뺀다. **원장에는 있지만 지금 흐름에 나타나지 않아서**다 — 모킹 지급에는 기다릴
 * 외부 시스템이 없어 소각 확정과 지급 완료가 같은 시점이다(BE S15P21A503-199 결정 3).
 * 고르면 늘 빈 목록이 되는 필터를 두면 사용자가 자기 내역이 사라졌다고 읽는다.
 *
 * **줄을 그리는 쪽은 5종을 전부 안다**(`STATUS_LABELS`) — 오지 않는 것과 못 읽는 것은 다르다.
 */
const FILTERABLE_STATUSES = POINT_TRANSACTION_STATUSES.filter((value) => value !== 'BURNED')

/**
 * 아직 결말이 안 난 상태. 이런 줄이 하나라도 있으면 표를 스스로 다시 읽는다.
 *
 * 확정은 `COMPLETED`·`FAILED` 둘뿐이고, 그 판정을 하는 것은 **인덱서와 복구 스케줄러**다
 * (`be/src/indexer/handlers/withdraw.ts` · `withdrawal-recovery.scheduler.ts`). 사용자가
 * 아무것도 누르지 않아도 몇 초 뒤 값이 바뀌는데, 전에는 이 표가 진입 시 한 번만 읽어서
 * **새로고침하지 않으면 영원히 `처리 중`** 이었다 (S15P21A503-391).
 */
const PENDING_STATUSES: readonly PointTransactionStatus[] = ['REQUESTED', 'PAID', 'BURNED']

/**
 * 간격은 인덱서 주기(`INDEXER_POLL_MS`, 기본 3000ms)에 맞춘다 — 더 자주 물어도 일찍 알 수
 * 없다. 상한을 두는 것은 화면을 열어 둔 채 자리를 비운 사람에게 요청을 무한히 보내지 않기
 * 위해서다. 충전·인출 확인 화면이 쓰는 값과 같다.
 */
const POLL_INTERVAL_MS = 3000
const POLL_TIMEOUT_MS = 60_000

/**
 * 회수 예정 문구를 다시 세는 간격 (S15P21A503-709).
 *
 * 문구가 분 단위라 1초마다 다시 그릴 이유가 없다 — 이벤트 카드의 카운트다운(1초)과 값이 다른
 * 것은 그래서다. 이 타이머는 화면만 다시 그리고 **조회를 부르지 않는다.**
 */
const RECOVER_TICK_MS = 30_000

/** 한 쪽에 보여줄 줄 수. 첫 값이 기본이다. */
const PAGE_SIZES = [5, 10, 20] as const

/** 쪽 번호 버튼은 현재 쪽 둘레로 이만큼만 그린다. 쪽이 늘어도 줄이 넘치지 않는다. */
const MAX_PAGE_BUTTONS = 5

/** 화면 전용 "전체". 요청에서는 조건을 아예 빼고 보낸다. */
const ALL = 'ALL'
type Or<T extends string> = T | typeof ALL

const DIRECTION_LABELS: Record<HistoryDirection, string> = {
  CHARGE: '충전',
  WITHDRAW: '인출',
}

const ASSET_LABELS: Record<HistoryAsset, string> = {
  POINT: '포인트',
  MILEAGE: '마일리지',
}

const ASSET_UNITS: Record<HistoryAsset, string> = {
  POINT: 'P',
  MILEAGE: 'M',
}

/**
 * 상태 표시.
 *
 * **`PAID` 는 "처리 중" 이다.** 결제는 끝났고 민팅 확정을 기다리는 상태이며 잔액은 아직 늘지
 * 않았다. 여기서 "완료" 라고 쓰면 사용자가 지갑에 없는 포인트를 있다고 읽는다.
 *
 * `BURNED` 도 처리 중이다 — 체인은 태웠고 지급이 남았다. 사용자에게는 `PAID` 와 구분할 실익이
 * 없다. 필터에는 내보내지 않지만(`FILTERABLE_STATUSES`) 값이 오면 읽을 수 있어야 한다.
 */
const STATUS_LABELS: Record<PointTransactionStatus, string> = {
  REQUESTED: '접수됨',
  PAID: '처리 중',
  BURNED: '처리 중',
  COMPLETED: '완료',
  FAILED: '실패',
}

const STATUS_TONES: Record<PointTransactionStatus, string> = {
  REQUESTED: 'text-n-400',
  PAID: 'text-pending',
  BURNED: 'text-pending',
  COMPLETED: 'text-success',
  FAILED: 'text-failed',
}

/**
 * 🔴 **인출의 `REQUESTED` 는 "접수됨" 이 아니다.**
 *
 * 충전의 `REQUESTED` 는 아직 아무 일도 안 일어난 상태지만, 인출은 **차감까지 끝나고 소각
 * 확정을 기다리는** 상태다 — 돈이 이미 나갔다(BE DTO 가 같은 경고를 적어 두었다).
 * `접수됨` 으로 보여주면 사용자가 아직 취소할 수 있는 단계로 읽는다.
 *
 * 전에는 `historySource.ts` 가 인출 상태를 충전 어휘로 **옮겨 담아** 이 문제를 피했다
 * (`REQUESTED` → `PAID`). 원장 API 하나로 바뀌면서 그 변환이 사라졌으므로(S15P21A503-401),
 * **값이 아니라 문구가 방향을 본다.** 값을 손대면 필터·검색이 서버와 어긋난다.
 */
function statusLabel(row: WalletHistoryRow): string {
  if (row.direction === 'WITHDRAW' && row.status === 'REQUESTED') return '처리 중'
  return STATUS_LABELS[row.status]
}

function statusTone(row: WalletHistoryRow): string {
  if (row.direction === 'WITHDRAW' && row.status === 'REQUESTED') return 'text-pending'
  return STATUS_TONES[row.status]
}

/**
 * 아직 체인에 나가지 않은 인출 줄 (S15P21A503-709).
 *
 * 배출기(`withdrawal-send.scheduler.ts`)가 집어가기 전이라 **묶인 금액이 자동 회수 대상**인
 * 상태다. 백엔드가 `recoverBy` 를 채우는 조건과 같은 조건을 여기서도 쓴다 — 조건이 갈리면
 * 물어볼 필요가 없는 줄까지 묻거나, 물어야 할 줄을 빠뜨린다.
 */
function isUnsentWithdrawal(row: WalletHistoryRow): boolean {
  return row.direction === 'WITHDRAW' && row.status === 'REQUESTED' && row.txHash === null
}

/**
 * 회수 예정 시각을 줄 단위로 받아 온다 (S15P21A503-709).
 *
 * 🔴 **원장 응답에는 `recoverBy` 가 없다.** 그 칸은 인출 전용 API 에만 있어서
 * (`GET /users/{id}/withdrawals/{id}`, S15P21A503-613) 대상 줄만 골라 한 번 더 묻는다. 두
 * API 의 `id` 는 **같은 원장 줄 ID** 라 그대로 이어 붙일 수 있다 — 백엔드 DTO 가
 * *"같은 줄을 두 경로에서 볼 수 있다. 의도된 중복이다"* 라고 적어 두었다.
 *
 * **id 당 한 번만 묻는다.** `recoverBy` 는 접수 때 정해져 변하지 않는데 이 표는 3초마다 다시
 * 읽으므로, 그때마다 물으면 요청이 대상 줄 수만큼 계속 늘어난다.
 *
 * 실패는 삼킨다 — 안내가 없는 것이 내역 표가 죽는 것보다 낫다. 다만 **끊긴 요청은 물어본
 * 것으로 치지 않는다**. 표가 3초마다 다시 조회하면서 직전 요청을 끊는데, 그것까지 물어본
 * 것으로 세면 안내가 영영 안 뜬다.
 */
function loadRecoverBys(
  userId: string,
  rows: WalletHistoryRow[],
  asked: Set<string>,
  signal: AbortSignal,
  onLoaded: (id: string, recoverBy: string) => void,
): void {
  for (const row of rows) {
    if (!isUnsentWithdrawal(row) || asked.has(row.id)) continue
    asked.add(row.id)

    void withdrawalAdapter
      .getWithdrawal(userId, row.id, signal)
      .then((receipt) => {
        if (signal.aborted || receipt.recoverBy === null) return
        onLoaded(row.id, receipt.recoverBy)
      })
      .catch((cause: unknown) => {
        if (cause instanceof DOMException && cause.name === 'AbortError') asked.delete(row.id)
      })
  }
}

const SELECT =
  'rounded-md border border-n-400 bg-n-0 px-3 py-2 text-body-sm outline-none focus-visible:ring-3 focus-visible:ring-navy focus-visible:ring-offset-2'

/** 마일리지 축에서 쓸 수 없는 조건들. 잠겼다는 것이 보여야 눌러 보고 헤매지 않는다. */
const DISABLED =
  'disabled:cursor-not-allowed disabled:border-n-100 disabled:bg-n-50 disabled:text-n-300'

/**
 * 표 한 행 — **높이를 값으로 고정한다.**
 *
 * 여백(`py-*`)으로 띄우면 내용에 따라 키가 흔들린다. 더보기 버튼이 있는 행은 버튼 여백만큼
 * 커지고 트랜잭션이 없는 행은 그대로라, 실제로 79px 과 71px 이 섞여 나왔다. 눈이 세로로
 * 훑는 표에서 이 8px 이 줄을 어긋나 보이게 한다.
 */
const ROW = 'h-20 border-b border-n-100 last:border-b-0'

/** 펼친 줄. 아래 해시 줄이 경계를 이어받으므로 여기서는 긋지 않는다. */
const ROW_OPEN = 'h-20'

/**
 * 표 한 칸.
 *
 * **모든 칸이 한 줄이다.** 줄바꿈이 생기면 고정 높이를 넘겨 행이 다시 늘어난다. 열 너비를
 * 넘기는 글자는 말줄임으로 자른다 (`truncate`).
 */
const CELL = 'truncate'

/** 트랜잭션 해시를 접었을 때 남길 길이. `0x` + 앞 네 자리. */
const TX_HEAD = 6

/**
 * 검색어 상한 (S15P21A503-805). **BE 의 `MAX_KEYWORD_LENGTH = 66` 과 같은 수**다
 * (`list-my-point-transactions.query.dto.ts`). `txHash` 가 66자라 그보다 길면 어차피 0건이다.
 *
 * 🔴 **이벤트 목록 검색의 200 과 다른 수다.** 다른 엔드포인트이고 상한도 다르다 — 200 을
 * 걸면 67~200 자 입력이 그대로 400 이 되어 목록이 통째로 오류 화면이 된다.
 */
const KEYWORD_MAX_LENGTH = 66

/** 쪽 이동 버튼. 현재 쪽만 primary(navy 면)로 뒤집는다. */
const PAGE_BUTTON =
  'min-w-8 rounded-md border px-3 py-2 text-body-sm font-medium outline-none focus-visible:ring-3 focus-visible:ring-navy focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:border-n-100 disabled:bg-n-50 disabled:text-n-300'

const PAGE_BUTTON_IDLE = 'border-n-400 bg-n-0 text-navy hover:bg-n-50'

const PAGE_BUTTON_CURRENT = 'border-navy bg-navy text-n-0'

/**
 * 서버가 준 ISO 문자열을 표시용으로 바꾼다.
 *
 * 타임존은 `app/datetime` 이 정한다 — 거래 시각도 경기 시각과 같은 KST 다. 한 화면 안에서
 * 두 기준이 섞이면 숫자를 나란히 놓고 비교할 수 없다(S15P21A503-439).
 *
 * 값이 이상하면 원본을 보여준다. 시각을 못 읽었다고 내역 전체를 죽이는 것보다 낫다.
 * 아직 없는 칸(`undefined`)은 오류가 아니라 빈칸이라 `-` 로 구분한다.
 */
function formatMoment(value: string | undefined): string {
  if (value === undefined) return '-'

  return formatDateTime(value, value)
}

/**
 * 현재 쪽 둘레의 쪽 번호.
 *
 * 끝쪽에서도 버튼 수가 줄지 않게 시작점을 당긴다 — 마지막 쪽에 가면 번호가 하나만 남는
 * 모양이 되지 않는다.
 */
function visiblePages(current: number, total: number): number[] {
  const start = Math.max(1, Math.min(current - 2, total - MAX_PAGE_BUTTONS + 1))
  const end = Math.min(total, start + MAX_PAGE_BUTTONS - 1)

  return Array.from({ length: end - start + 1 }, (_, index) => start + index)
}

/**
 * 지갑 내역 표.
 *
 * @param onSettled 확정 전 줄이 하나라도 결말이 났을 때. 부모가 잔액을 다시 읽는 자리다
 *   (S15P21A503-391). 없으면 표만 갱신한다.
 */
export default function WalletHistory({ onSettled }: { onSettled?: () => void }) {
  const userId = useCurrentUserId()
  const [direction, setDirection] = useState<Or<HistoryDirection>>(ALL)
  const [asset, setAsset] = useState<Or<HistoryAsset>>(ALL)
  const [status, setStatus] = useState<Or<PointTransactionStatus>>(ALL)
  const [keyword, setKeyword] = useState('')
  /** 입력할 때마다 조회하지 않는다. 검색 버튼(또는 Enter)이 이 값을 올린다. */
  const [appliedKeyword, setAppliedKeyword] = useState('')

  const [rows, setRows] = useState<WalletHistoryRow[] | null>(null)
  const [totalPages, setTotalPages] = useState(1)
  const [pageNumber, setPageNumber] = useState(1)
  const [pageSize, setPageSize] = useState<number>(PAGE_SIZES[0])
  const [error, setError] = useState<ErrorView | null>(null)
  /** 아직 안 나간 인출 줄의 회수 예정 시각. 원장에 없는 값이라 줄 단위로 채운다 (`-709`). */
  const [recoverBys, setRecoverBys] = useState<Record<string, string>>({})
  /** 이미 물어본 줄. 값이 `null` 이었거나 실패한 줄도 여기 남아 다시 묻지 않는다. */
  const askedRecoverRef = useRef(new Set<string>())
  // 재시도 트리거. 같은 값으로 setState 하면 effect 가 다시 돌지 않는다.
  const [retryCount, setRetryCount] = useState(0)
  // 자동 갱신 트리거. 확정 전 줄이 남아 있는 동안만 올라간다.
  const [refreshCount, setRefreshCount] = useState(0)
  /** 자동 갱신을 멈출 시각. 조건이 바뀌면 비우고 첫 조회에서 다시 잡는다. */
  const pollUntilRef = useRef<number | null>(null)
  /**
   * 이번 조회가 자동 갱신으로 시작됐는가.
   *
   * **줄 수를 비교하지 않는 이유가 있다.** 처음에는 "확정 전 줄이 줄면 확정된 것" 으로
   * 봤는데, 영원히 `REQUESTED` 인 줄(목업 씨앗, 실서버의 멈춘 건)이 하나 있으면 개수가
   * 그대로여서 걸리지 않았다. 첫 조회 중에 확정된 경우도 비교할 이전 값이 없다.
   * 그래서 **자동 갱신이 돌 때마다** 부모에게 알린다 — 확정을 놓치는 쪽이 더 나쁘다.
   */
  const autoRefreshRef = useRef(false)
  /*
    콜백을 ref 로 들고 본다. effect 의존성에 함수를 그대로 넣으면 **부모가 인라인 함수를
    넘기는 순간 무한 조회**가 된다 — 조회가 setRows 로 부모를 다시 그리고, 새 함수 identity
    가 effect 를 또 돌린다. 콜백은 조회 조건이 아니므로 의존성에서 뺀다.
  */
  const onSettledRef = useRef(onSettled)
  useEffect(() => {
    onSettledRef.current = onSettled
  }, [onSettled])

  /*
    마일리지는 원장이 다르다 (S15P21A503-400). 적립은 `point_transactions` 가 아니라
    `mileage_grants` 에 있고 전용 API 가 따로 있어서, 이 축을 고르면 아래 표 대신
    `MileageHistory` 가 그린다. 여기 있는 조건들(구분·상태·검색)은 그쪽에 걸리지 않는다.
  */
  const isMileage = asset === 'MILEAGE'

  /*
    조건이 바뀌면 갱신 시계를 처음부터 잡는다. 이 effect 를 조회보다 위에 두어야 아래 조회가
    비워진 값을 보고 새로 잡는다. `refreshCount` 는 여기 넣지 않는다 — 자동 갱신이 자기 상한을
    계속 미루면 상한이 없는 것과 같다.
  */
  useEffect(() => {
    pollUntilRef.current = null
    autoRefreshRef.current = false
  }, [pageNumber, pageSize, direction, asset, status, appliedKeyword, retryCount])

  useEffect(() => {
    // 마일리지 축에서는 포인트 원장을 부르지 않는다. 두 소스를 상한까지 받는 조회라
    // 결과를 쓰지도 않으면서 요청만 여러 번 나간다.
    if (isMileage) return

    const controller = new AbortController()
    void retryCount

    const query: PointTransactionsQuery = {
      page: pageNumber,
      size: pageSize,
      ...(direction === ALL ? {} : { direction }),
      ...(asset === ALL ? {} : { asset }),
      ...(status === ALL ? {} : { status }),
      ...(appliedKeyword === '' ? {} : { keyword: appliedKeyword }),
    }

    /*
      원장 하나를 한 번 부른다 (S15P21A503-401). 충전과 인출이 같은 목록으로 오고, 필터·정렬·
      쪽 나누기를 전부 서버가 한다.

      전에는 `lib/historySource.ts` 가 충전 API 와 인출 API 를 각각 300건까지 받아 로컬에서
      합쳤다 — 그보다 오래된 내역은 화면에 아예 없었고, 첫 조회에 요청이 최대 6번 나갔다.
    */
    let timer: ReturnType<typeof setTimeout> | undefined

    void chargeAdapter
      .getPointTransactions(userId, query, controller.signal)
      .then((value) => {
        if (controller.signal.aborted) return
        setRows(value.items)
        setTotalPages(value.totalPages)
        setError(null)

        // 원장에 없는 칸 하나를 인출 API 에서 마저 받아 온다 (S15P21A503-709).
        loadRecoverBys(
          userId,
          value.items,
          askedRecoverRef.current,
          controller.signal,
          (id, recoverBy) => {
            setRecoverBys((previous) => ({ ...previous, [id]: recoverBy }))
          },
        )

        /*
          진행 중인 줄이 있는 흐름에서는 **잔액도 함께 움직인다** — 충전 확정은 잔액을 올리고,
          인출 실패는 묶인 금액을 풀어 준다. 잔액 카드는 진입 시 한 번만 읽으므로 여기서
          알려 주지 않으면 *내역은 완료, 잔액은 옛 숫자* 인 화면이 된다.
        */
        const pending = value.items.filter((row) => PENDING_STATUSES.includes(row.status)).length
        if (autoRefreshRef.current) {
          autoRefreshRef.current = false
          onSettledRef.current?.()
        }

        // 결말이 안 난 줄이 없으면 멈춘다. 확정된 표를 계속 다시 읽을 이유가 없다.
        if (pending === 0) {
          pollUntilRef.current = null
          return
        }

        pollUntilRef.current ??= Date.now() + POLL_TIMEOUT_MS
        if (Date.now() >= pollUntilRef.current) return

        timer = setTimeout(() => {
          autoRefreshRef.current = true
          setRefreshCount((count) => count + 1)
        }, POLL_INTERVAL_MS)
      })
      .catch((cause: unknown) => {
        if (cause instanceof DOMException && cause.name === 'AbortError') return
        // 오류에서는 자동 갱신을 멈춘다. 실패하는 요청을 3초마다 반복하지 않는다 —
        // 다시 보려면 아래 `다시 시도` 를 누른다.
        pollUntilRef.current = null
        setError(toErrorView(cause, '내역을 불러오지 못했어요.'))
      })

    return () => {
      controller.abort()
      if (timer !== undefined) clearTimeout(timer)
    }
  }, [
    userId,
    pageNumber,
    pageSize,
    direction,
    isMileage,
    asset,
    status,
    appliedKeyword,
    retryCount,
    refreshCount,
  ])

  // 조건이 바뀌면 1쪽부터 다시 본다. 3쪽을 보다 조건을 좁히면 빈 쪽에 남는다.
  // 개수 변경도 같다 — 5개씩 3쪽을 보다 20개씩으로 바꾸면 3쪽이 비어 있다.
  const changeFilter = (apply: () => void) => {
    apply()
    setPageNumber(1)
  }

  return (
    <div>
      <div className="flex flex-wrap items-end gap-2">
        <label className="text-body-sm">
          <span className="block text-n-400">구분</span>
          <select
            className={`${SELECT} ${DISABLED} mt-1`}
            disabled={isMileage}
            onChange={(event) => {
              changeFilter(() => {
                setDirection(event.target.value as Or<HistoryDirection>)
              })
            }}
            value={direction}
          >
            <option value={ALL}>전체</option>
            <option value="CHARGE">충전</option>
            <option value="WITHDRAW">인출</option>
          </select>
        </label>

        <label className="text-body-sm">
          <span className="block text-n-400">P/M</span>
          <select
            className={`${SELECT} mt-1`}
            onChange={(event) => {
              changeFilter(() => {
                setAsset(event.target.value as Or<HistoryAsset>)
              })
            }}
            value={asset}
          >
            <option value={ALL}>전체</option>
            <option value="POINT">포인트</option>
            <option value="MILEAGE">마일리지</option>
          </select>
        </label>

        <label className="text-body-sm">
          <span className="block text-n-400">상태</span>
          <select
            className={`${SELECT} ${DISABLED} mt-1`}
            disabled={isMileage}
            onChange={(event) => {
              changeFilter(() => {
                setStatus(event.target.value as Or<PointTransactionStatus>)
              })
            }}
            value={status}
          >
            <option value={ALL}>전체</option>
            {FILTERABLE_STATUSES.map((value) => (
              <option key={value} value={value}>
                {STATUS_LABELS[value]}
              </option>
            ))}
          </select>
        </label>

        <label className="text-body-sm">
          {/*
            금액은 **완전 일치**다 — `100` 으로 `10000` 을 찾을 수 없다(서버가 `amount` 를
            BIGINT 로 두고 캐스팅을 피했다). 라벨에 그 사실을 적어 두지 않으면 사용자는
            검색이 고장난 것으로 읽는다 (S15P21A503-401).

            🔴 **라벨이 검색 대상을 다 적지 않는다** (S15P21A503-815). 서버는 트랜잭션 해시도
            찾지만 라벨에서는 뺐다 — 해시로 내역을 찾는 사용자가 없어서 개념만 자리를 쓰고
            있었다. **기능은 그대로다.** 라벨이 불완전하다고 되돌리지 않는다.
          */}
          <span className="block text-n-400">검색 (금액 전체)</span>
          <input
            className={`${SELECT} ${DISABLED} mt-1`}
            disabled={isMileage}
            maxLength={KEYWORD_MAX_LENGTH}
            onChange={(event) => {
              setKeyword(event.target.value)
            }}
            onKeyDown={(event) => {
              if (event.key !== 'Enter') return
              changeFilter(() => {
                setAppliedKeyword(keyword.trim())
              })
            }}
            placeholder="10000 또는 0xabc"
            type="search"
            value={keyword}
          />
        </label>

        <button
          className={`rounded-md border border-n-400 bg-n-0 px-3 py-2 text-body-sm font-medium hover:bg-n-50 ${DISABLED}`}
          disabled={isMileage}
          onClick={() => {
            changeFilter(() => {
              setAppliedKeyword(keyword.trim())
            })
          }}
          type="button"
        >
          검색
        </button>
      </div>

      {/*
        조건이 왜 잠겼는지 말한다. 눌리지 않는 이유를 적지 않으면 고장으로 읽힌다.
      */}
      {isMileage && (
        <p className="mt-2 text-body-sm text-n-400">
          마일리지 적립에는 구분·상태·트랜잭션이 없어 해당 조건을 쓰지 않아요.
        </p>
      )}

      {/*
        마일리지는 자기 API·자기 열·자기 쪽 나누기를 갖는다 (S15P21A503-400). 아래 표에
        끼워 넣지 않는 이유는 `MileageHistory` 주석에 있다 — 상태·트랜잭션 열이 전부 빈다.
      */}
      {isMileage ? (
        <div className="mt-4">
          <MileageHistory />
        </div>
      ) : (
        <>
          <div className="mt-4">
            <HistoryBody
              /*
            쪽이 하나뿐이면 비교 대상이 없다. 세 줄짜리 결과를 다섯 줄로 부풀리면 없는
            데이터가 있는 것처럼 보이기만 한다.
          */
              blankRows={totalPages > 1 && rows !== null ? pageSize - rows.length : 0}
              error={error}
              onRetry={() => {
                setError(null)
                setRetryCount((value) => value + 1)
              }}
              recoverBys={recoverBys}
              rows={rows}
            />
          </div>

          {/*
        쪽이 하나뿐이어도 이 줄은 남긴다. 개수 선택이 여기 있어서, 5개만 보이는 화면에서
        20개씩으로 넓힐 방법이 사라지면 안 된다.
      */}
          {/*
        375px 에서 쪽 번호와 개수 선택이 한 줄을 넘어 **페이지 전체가 가로로 59px 밀렸다**
        (S15P21A503-394). 표는 자기 `overflow-x-auto` 안에서 스크롤되므로 문제가 아니었다.
      */}
          <div className="mt-4 flex flex-wrap items-center gap-3">
            {/* 양옆을 같은 비율로 늘려 가운데 쪽 번호를 표 한가운데에 둔다. */}
            <div className="flex-1" />

            <nav aria-label="쪽 이동" className="flex items-center gap-1">
              <button
                aria-label="이전 쪽"
                className={`${PAGE_BUTTON} ${PAGE_BUTTON_IDLE}`}
                disabled={pageNumber <= 1}
                onClick={() => {
                  setPageNumber((value) => value - 1)
                }}
                type="button"
              >
                ‹
              </button>

              {visiblePages(pageNumber, totalPages).map((page) => (
                <button
                  // 스크린리더는 색을 못 읽는다. 현재 쪽을 aria 로도 말한다.
                  aria-current={page === pageNumber ? 'page' : undefined}
                  className={`${PAGE_BUTTON} tabular-nums ${
                    page === pageNumber ? PAGE_BUTTON_CURRENT : PAGE_BUTTON_IDLE
                  }`}
                  key={page}
                  onClick={() => {
                    setPageNumber(page)
                  }}
                  type="button"
                >
                  {page}
                </button>
              ))}

              <button
                aria-label="다음 쪽"
                className={`${PAGE_BUTTON} ${PAGE_BUTTON_IDLE}`}
                disabled={pageNumber >= totalPages}
                onClick={() => {
                  setPageNumber((value) => value + 1)
                }}
                type="button"
              >
                ›
              </button>
            </nav>

            <div className="flex-1 text-right">
              <label>
                <span className="sr-only">한 쪽에 보여줄 개수</span>
                <select
                  className="rounded-md border border-n-400 bg-n-0 px-2 py-1 text-body-sm text-n-400 outline-none focus-visible:ring-3 focus-visible:ring-navy focus-visible:ring-offset-2"
                  onChange={(event) => {
                    changeFilter(() => {
                      setPageSize(Number(event.target.value))
                    })
                  }}
                  value={pageSize}
                >
                  {PAGE_SIZES.map((size) => (
                    <option key={size} value={size}>
                      {size}개씩 보기
                    </option>
                  ))}
                </select>
              </label>
            </div>
          </div>
        </>
      )}
    </div>
  )
}

type HistoryBodyProps = {
  rows: WalletHistoryRow[] | null
  error: ErrorView | null
  onRetry: () => void
  /** 마지막 쪽을 앞쪽과 같은 키로 맞추기 위해 덧댈 빈 줄 수. */
  blankRows: number
  /** 아직 안 나간 인출 줄의 회수 예정 시각 (id → ISO). 없는 줄은 안내를 그리지 않는다. */
  recoverBys: Record<string, string>
}

function HistoryBody({ rows, error, onRetry, blankRows, recoverBys }: HistoryBodyProps) {
  /*
    펼친 줄은 하나만 둔다. 여럿이 동시에 열리면 표가 얼마나 길어질지 예측이 안 된다.
    쪽을 넘기면 이 id 를 가진 줄이 사라지므로 따로 닫지 않아도 닫힌다.
  */
  const [openId, setOpenId] = useState<string | null>(null)
  /*
    회수 예정 문구가 세는 기준 시각.

    **렌더 중에 `Date.now()` 를 부르지 않는다** — 줄마다 부르면 한 표 안에서 기준이 어긋나고
    렌더가 순수하지 않아진다 (`PublicEventList` 도 같은 이유로 `now` 를 상태로 둔다).

    이 타이머는 **다시 조회하지 않는다.** 표의 자동 갱신(3초)은 60초에서 멈추는데, 그 뒤에도
    남은 시간은 계속 줄어야 한다.
  */
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = setInterval(() => {
      setNow(Date.now())
    }, RECOVER_TICK_MS)

    return () => clearInterval(timer)
  }, [])

  if (error !== null) {
    return (
      <div className="rounded-md border border-failed bg-failed-bg p-4" role="alert">
        <p className="text-body-sm break-words text-failed">{error.message}</p>
        <button
          className="mt-3 rounded-md border border-failed bg-n-0 px-3 py-2 text-body-sm font-medium text-failed hover:bg-n-50"
          onClick={onRetry}
          type="button"
        >
          다시 시도
        </button>
      </div>
    )
  }

  if (rows === null) {
    return <p className="py-8 text-center text-body-sm text-n-400">불러오는 중…</p>
  }

  if (rows.length === 0) {
    /*
      전에는 여기서 마일리지를 갈라 `준비 중` 이라고 알렸다. 이제 그 축은 이 표에 오지 않고
      `MileageHistory` 가 자기 빈 상태를 그린다 (S15P21A503-400).

      포인트 사용(베팅) 내역은 이 표의 축이 아니다. 원장이 아니라 `bets` 테이블이고,
      헤더의 **내 베팅**(`/account/bets`)에서 본다.
    */
    return <p className="py-8 text-center text-body-sm text-n-400">조건에 맞는 내역이 없어요.</p>
  }

  return (
    // 표가 좁은 화면에서 잘리지 않게 가로 스크롤을 이 안에 가둔다.
    <div className="overflow-x-auto">
      {/*
        table-fixed 다. 기본값(auto)은 **그 쪽에 실린 내용으로** 열 너비를 다시 잰다 — 실패
        사유가 있는 쪽에서 상태 열이 215px 이었다가 없는 쪽에서 70px 이 되는 식으로, 쪽을
        넘길 때마다 표가 통째로 흔들렸다. 너비를 아래 colgroup 이 정하면 어느 쪽이든 같다.
      */}
      <table className="w-full table-fixed text-body-sm">
        <colgroup>
          <col className="w-1/12" />
          <col className="w-3/12" />
          <col className="w-1/12" />
          <col className="w-2/12" />
          <col className="w-3/12" />
          <col className="w-2/12" />
        </colgroup>
        <thead>
          <tr className="border-b border-n-100 text-left text-n-400">
            <th className="py-3 font-medium whitespace-nowrap">구분</th>
            <th className="py-3 font-medium whitespace-nowrap">일시</th>
            <th className="py-3 font-medium whitespace-nowrap">P/M</th>
            <th className="py-3 font-medium whitespace-nowrap">금액</th>
            <th className="py-3 font-medium whitespace-nowrap">상태</th>
            <th className="py-3 font-medium whitespace-nowrap">트랜잭션</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => {
            /*
              축을 열쇠에 넣는다. 충전과 인출이 **같은 `id` 를 가질 수 있어서**다 — 실서버는
              원장 테이블 하나라 겹치지 않지만, 목업은 두 어댑터가 각자 번호를 매긴다.
              겹치면 React 가 두 줄을 같은 것으로 보고 더보기가 엉뚱한 줄에서 열린다.
            */
            const rowKey = `${row.direction}-${row.id}`
            const isOpen = openId === rowKey
            /*
              회수 예정은 **아직 안 나간 인출 줄에만** 그린다. 전송이 나가면 `recoverBy` 는
              `null` 이 되는데, 받아 둔 값을 계속 쓰면 이미 뜻이 없어진 약속을 보여주게 된다.
            */
            const notice = isUnsentWithdrawal(row) ? recoverNotice(recoverBys[row.id], now) : null

            return (
              <Fragment key={rowKey}>
                <tr className={isOpen ? ROW_OPEN : ROW}>
                  <td className={CELL}>{DIRECTION_LABELS[row.direction]}</td>
                  <td className={CELL}>{formatMoment(row.createdAt)}</td>
                  <td className={CELL}>{ASSET_LABELS[row.asset]}</td>
                  <td className={`${CELL} tabular-nums`}>
                    {formatAmount(row.amount)} {ASSET_UNITS[row.asset]}
                  </td>
                  <td className={`${CELL} ${statusTone(row)}`}>
                    {/* 색만으로 상태를 전달하지 않는다 — 문구가 상태를 말한다. */}
                    {statusLabel(row)}
                    {/*
                      사유를 아랫줄에 깔면 실패한 줄만 키가 커진다. 같은 줄에 이어 붙이고,
                      열 너비를 넘기면 말줄임으로 잘라 행 높이를 지킨다.
                    */}
                    {row.status === FAILED && row.failReason !== null ? (
                      <span className="text-n-400"> · {row.failReason}</span>
                    ) : null}
                    {/*
                      회수 예정도 같은 자리에 이어 붙인다. 아랫줄로 내리면 이 줄만 키가 커지고,
                      그 8px 이 세로로 훑는 표에서 줄이 어긋나 보이게 한다.
                    */}
                    {notice === null ? null : <span className="text-n-400"> · {notice}</span>}
                  </td>
                  <td className={CELL}>
                    {/*
                      txHash 가 없다고 실패로 읽지 않는다 — "안 보냈다" 가 아니라 "보냈는지
                      모른다" 다(백엔드 DTO). 그래서 빈 칸으로만 둔다.
                    */}
                    {row.txHash === null ? (
                      <span className="text-n-400">-</span>
                    ) : (
                      <button
                        aria-expanded={isOpen}
                        // 한 쪽에 여러 개다. "더보기" 만으로는 무엇을 펴는지 읽히지 않는다.
                        aria-label={isOpen ? '트랜잭션 해시 접기' : '트랜잭션 해시 전체 보기'}
                        className="inline-flex items-center gap-2 rounded-md px-2 py-1 text-body-sm outline-none hover:bg-n-50 focus-visible:ring-3 focus-visible:ring-navy focus-visible:ring-offset-2"
                        onClick={() => {
                          setOpenId(isOpen ? null : rowKey)
                        }}
                        type="button"
                      >
                        <span className="font-mono">{row.txHash.slice(0, TX_HEAD)}…</span>
                        <span className="font-medium text-navy underline">
                          {isOpen ? '접기' : '더보기'}
                        </span>
                      </button>
                    )}
                  </td>
                </tr>

                {/*
                  펼친 내용은 **아래 줄**에 담는다. 같은 칸에서 늘리면 그 줄만 키가 커져
                  고정 높이가 깨지고, 66자가 좁은 열에 들어가 우겨넣어진다.
                */}
                {isOpen && row.txHash !== null ? (
                  <tr className="border-b border-n-100">
                    <td className="pb-6 text-n-400" colSpan={2}>
                      트랜잭션 해시
                    </td>
                    {/*
                      글꼴을 `<td>` 가 아니라 해시 쪽에만 건다 (S15P21A503-846). 칸 전체가
                      `font-mono break-all` 이면 아래 안내 문장까지 고정폭으로 글자 단위로
                      끊긴다. 줄바꿈은 `TxHashLink` 가 자기 값에 대해 이미 갖고 있다.
                    */}
                    <td className="pb-6" colSpan={4}>
                      <span className="font-mono">
                        <TxHashLink chainId={row.chainId} txHash={row.txHash} />
                      </span>
                      {/*
                        🔴 **안내는 펼친 줄에만 둔다.** 표 아래 각주로 빼면 해시가 한 줄도 없는
                        쪽(마일리지만 있는 화면·빈 목록)에서도 떠 있고, 행마다 붙이면 같은
                        문장이 열 번 반복된다. **펼친 사람이 그 값을 궁금해한 사람**이라 여기가
                        맞는 자리다 (내 참가 내역과 같은 판단).
                      */}
                      <span className="mt-2 block break-words text-n-400">
                        {txHashNotice(row.chainId)}
                      </span>
                    </td>
                  </tr>
                ) : null}
              </Fragment>
            )
          })}

          {/*
            마지막 쪽은 줄이 모자라 표가 짧아진다 — 447px 이던 카드가 207px 이 되면서 아래
            쪽 버튼이 위로 튀어 올랐다. 빈 줄로 자리를 채워 어느 쪽이든 키가 같게 한다.
          */}
          {Array.from({ length: blankRows }, (_, index) => (
            <tr aria-hidden="true" className={ROW} key={`blank-${String(index)}`}>
              <td colSpan={6} />
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

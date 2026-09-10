import { useEffect, useState } from 'react'

import { toErrorView, type ErrorView } from '@/app/api/errorView'
import { formatDateTime } from '@/app/datetime'
import { useCurrentUserId } from '@/features/auth'
import { mileageAdapter } from '@/features/mileage/adapters/mileageAdapter'
import { formatMileage } from '@/features/mileage/lib/formatMileage'
import type { MileageGrantsPage } from '@/features/mileage/model/types'

/**
 * 한 쪽에 보여줄 줄 수.
 *
 * 포인트 내역 표의 기본값과 같게 둔다. 같은 카드 안에서 축을 바꿨을 뿐인데 줄 수가 달라지면
 * 목록이 늘거나 준 것처럼 보인다. (그쪽은 개수를 고를 수 있고 이쪽은 고정이다 — 조건이
 * 없는 목록이라 고를 이유가 아직 없다.)
 */
const PAGE_SIZE = 5

const ROW = 'h-14 border-b border-n-100 last:border-b-0'

/** 표 한 칸. 줄바꿈이 생기면 고정 높이를 넘겨 행이 늘어난다. 넘치는 글자는 말줄임으로 자른다. */
const CELL = 'truncate'

const PAGE_BUTTON =
  'rounded-md border border-n-400 bg-n-0 px-3 py-2 text-body-sm font-medium outline-none hover:bg-n-50 focus-visible:ring-3 focus-visible:ring-navy focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:border-n-100 disabled:bg-n-50 disabled:text-n-300'

/**
 * 적립 시각. 타임존은 `app/datetime` 이 정한다 — 경기 시각과 같은 KST 다(S15P21A503-439).
 *
 * **읽을 수 없으면 원본을 그대로 보여준다.** 시각을 못 읽었다고 내역 전체를 죽이는 것보다 낫다.
 */
function formatMoment(value: string): string {
  return formatDateTime(value, value)
}

/**
 * 내 마일리지 적립 내역 (S15P21A503-400).
 *
 * ## 포인트 내역 표를 같이 쓰지 않는다
 *
 * 그 표의 열은 **구분 · 일시 · P/M · 금액 · 상태 · 트랜잭션**인데, 적립에는 **상태도
 * 트랜잭션도 없다** — 인덱서가 `MileageGranted` 로그를 읽어 한 줄 쓰면 끝이고 되돌리는 경로가
 * 없다. 같은 표에 넣으면 두 열이 전부 `—` 로 남는다. 대신 적립에 맞는 세 열로 그린다.
 *
 * ## 반쪽 목록이다
 *
 * ADR-0008 이 마일리지 **차감** 원장을 두지 않기로 확정해서 **쓴 내역이 없다.** 그래서 이
 * 목록의 합계는 `GET /users/{userId}` 의 `mileageBalance` 와 맞지 않는다. 사용자가
 * *"이만큼 쌓았는데 왜 잔액이 적지"* 로 읽지 않도록 표 아래에 그 사실을 적는다.
 */
export default function MileageHistory() {
  const userId = useCurrentUserId()
  const [page, setPage] = useState(1)
  const [result, setResult] = useState<MileageGrantsPage | null>(null)
  const [error, setError] = useState<ErrorView | null>(null)
  const [retryCount, setRetryCount] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    void retryCount
    void mileageAdapter
      .getGrants(userId, { page, size: PAGE_SIZE }, controller.signal)
      .then(setResult)
      .catch((cause: unknown) => {
        if (cause instanceof DOMException && cause.name === 'AbortError') return
        setError(toErrorView(cause, '마일리지 적립 내역을 불러오지 못했습니다.'))
      })
    return () => controller.abort()
  }, [userId, page, retryCount])

  if (error !== null) {
    return (
      <div className="py-8 text-center">
        <p className="text-body-sm text-failed">{error.message}</p>
        {/* 서버가 낸 오류에만 붙는다. UUID 36글자라 좁은 화면에서 넘치지 않게 break-all. */}
        {error.requestId === undefined ? null : (
          <p className="mt-1 text-body-sm break-all text-failed">오류 번호: {error.requestId}</p>
        )}
        <button
          type="button"
          onClick={() => {
            setResult(null)
            setError(null)
            setRetryCount((count) => count + 1)
          }}
          className="mt-3 rounded-md border border-failed bg-n-0 px-3 py-2 text-body-sm font-medium text-failed outline-none hover:bg-n-50 focus-visible:ring-3 focus-visible:ring-navy focus-visible:ring-offset-2"
        >
          다시 시도
        </button>
      </div>
    )
  }

  if (result === null) {
    return <p className="py-8 text-center text-body-sm text-n-400">불러오는 중…</p>
  }

  if (result.items.length === 0) {
    /*
      `준비 중` 이 아니다 (S15P21A503-400). 전에는 API 가 없어 기다려도 채워지지 않는 자리였고
      그래서 그렇게 알렸다. 이제는 **정말로 적립이 없는 것**이라 그대로 말한다.
    */
    return (
      <div className="py-8 text-center">
        <p className="text-body-sm text-n-400">아직 적립된 마일리지가 없습니다.</p>
        <p className="mt-1 text-body-sm text-n-400">
          경기 결과가 확정되면 참여한 베팅에 마일리지가 쌓입니다.
        </p>
      </div>
    )
  }

  return (
    <div aria-live="polite">
      <p className="mb-3 text-body-sm text-n-400">
        총 <span className="text-metric-sm tabular-nums text-navy">{result.totalElements}</span>건
      </p>

      {/* 표가 좁은 화면에서 잘리지 않게 가로 스크롤을 이 안에 가둔다. */}
      <div className="overflow-x-auto">
        <table className="w-full table-fixed text-body-sm">
          <colgroup>
            <col className="w-4/12" />
            <col className="w-5/12" />
            <col className="w-3/12" />
          </colgroup>
          <thead>
            <tr className="border-b border-n-100 text-left text-n-400">
              <th className="py-3 font-medium whitespace-nowrap">일시</th>
              <th className="py-3 font-medium whitespace-nowrap">경기</th>
              <th className="py-3 font-medium whitespace-nowrap">적립액</th>
            </tr>
          </thead>
          <tbody>
            {result.items.map((grant) => (
              <tr key={grant.id} className={ROW}>
                <td className={CELL}>{formatMoment(grant.createdAt)}</td>
                <td className={CELL}>{grant.eventTitle}</td>
                {/* 자릿수가 세로로 맞도록 tabular-nums (design-system.md §7-15). */}
                <td className={`${CELL} tabular-nums`}>{formatMileage(grant.amount)} M</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/*
        쌓인 것만 보이는 목록이라는 사실을 적는다. 합계가 잔액과 다른 이유가 여기 있다.
        응모 화면은 2.x 가 만든다 — 아직 갈 곳이 없어 링크는 걸지 않는다.
      */}
      <p className="mt-4 text-body-sm text-n-400">
        쌓인 내역만 보여줍니다. 사용한 마일리지는 응모 이력에서 확인할 수 있습니다.
      </p>

      {result.totalPages > 1 && (
        <nav
          aria-label="마일리지 적립 내역 페이지"
          className="mt-4 flex items-center justify-center gap-4"
        >
          <button
            type="button"
            disabled={page <= 1}
            onClick={() => {
              setResult(null)
              setPage((value) => Math.max(1, value - 1))
            }}
            className={PAGE_BUTTON}
          >
            이전
          </button>
          <span className="text-metric-sm tabular-nums text-navy">
            {result.page} / {result.totalPages}
          </span>
          <button
            type="button"
            disabled={page >= result.totalPages}
            onClick={() => {
              setResult(null)
              setPage((value) => value + 1)
            }}
            className={PAGE_BUTTON}
          >
            다음
          </button>
        </nav>
      )}
    </div>
  )
}

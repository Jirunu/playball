import { useEffect, useState } from 'react'
import { Link } from 'react-router'

import { toErrorView, type ErrorView } from '@/app/api/errorView'
import { ROUTE_PATHS } from '@/app/routePaths'

import { adminBettingEventsAdapter } from '@/features/betting-events/adapters/adminBettingEventsAdapter'
import AdminBettingEventCard from '@/features/betting-events/components/AdminBettingEventCard'
import { STATUS_LABELS } from '@/features/betting-events/lib/eventStatus'
import {
  BETTING_EVENT_STATUSES,
  type BettingEventPage,
  type BettingEventStatus,
} from '@/features/betting-events/model/types'

const PAGE_SIZE = 20

/*
  필터 문구는 카드 뱃지와 같아야 한다 (S15P21A503-528). 다르면 한 화면에서 필터는
  '진행 중', 카드는 '베팅 가능' 이 되어 같은 상태가 두 이름으로 나온다.
*/
const FILTER_STATUS_LABELS = STATUS_LABELS

export default function AdminEventList() {
  const [status, setStatus] = useState<BettingEventStatus | ''>('')
  const [page, setPage] = useState(1)
  const [result, setResult] = useState<BettingEventPage | null>(null)
  const [error, setError] = useState<ErrorView | null>(null)
  const [retryCount, setRetryCount] = useState(0)

  /*
    남은 시간 뱃지가 쓰는 시각 (S15P21A503-528).

    이 화면은 공개 목록과 같은 `BettingEventCard` 를 재사용하므로 뱃지도 함께 들어온다.
    타이머는 목록에 하나만 둔다 — 카드마다 걸면 한 화면에 20개가 생긴다.
  */
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    void retryCount
    void adminBettingEventsAdapter
      .getAll({ page, size: PAGE_SIZE, ...(status ? { status } : {}) }, controller.signal)
      .then(setResult)
      .catch((cause: unknown) => {
        if (cause instanceof DOMException && cause.name === 'AbortError') return
        setError(toErrorView(cause, '이벤트 목록을 불러오지 못했습니다.'))
      })
    return () => controller.abort()
  }, [page, retryCount, status])

  return (
    <section aria-labelledby="admin-events-title">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-body-sm font-medium text-n-400">관리자</p>
          <h1 id="admin-events-title" className="mt-1 text-h1">
            {/* 응모 이벤트가 붙으면 "이벤트" 만으로는 어느 쪽인지 알 수 없다 (S15P21A503-396). */}
            예측 이벤트 관리
          </h1>
          <p className="mt-2 text-body-sm text-n-400">
            생성한 예측 이벤트의 상태를 확인합니다.
          </p>
        </div>
        <div className="flex items-center gap-3">
          {/*
            보조 스타일로 둔다. 주 동작은 이벤트 생성이고, 저쪽은 평상시 비어 있는 화면이라
            시선을 끌 이유가 없다. 생성한 건이 목록에 안 보일 때 찾아가는 자리다.
          */}
          <Link
            to={ROUTE_PATHS.adminEventsPending}
            className="rounded-md border border-n-400 bg-n-0 px-4 py-3 text-body-sm font-medium outline-none hover:bg-n-50 focus-visible:ring-3 focus-visible:ring-navy focus-visible:ring-offset-2"
          >
            반영 대기 확인
          </Link>
          <Link
            to={ROUTE_PATHS.adminEventCreate}
            className="rounded-md bg-lime px-4 py-3 text-body-sm font-medium text-navy outline-none hover:bg-lime-d1 focus-visible:ring-3 focus-visible:ring-navy focus-visible:ring-offset-2"
          >
            이벤트 생성
          </Link>
        </div>
      </div>

      <div className="mt-6 flex items-center gap-3 rounded-lg border border-n-100 bg-n-0 p-4">
        <label htmlFor="event-status" className="text-body-sm font-medium">
          상태
        </label>
        <select
          id="event-status"
          value={status}
          onChange={(event) => {
            setResult(null)
            setError(null)
            setStatus(event.target.value as BettingEventStatus | '')
            setPage(1)
          }}
          className="rounded-md border border-n-400 bg-n-0 px-3 py-2 text-body-sm outline-none focus-visible:ring-3 focus-visible:ring-navy focus-visible:ring-offset-2"
        >
          <option value="">전체</option>
          {BETTING_EVENT_STATUSES.map((value) => (
            <option key={value} value={value}>
              {FILTER_STATUS_LABELS[value]}
            </option>
          ))}
        </select>
      </div>

      <div className="mt-4" aria-live="polite">
        {!result && !error && (
          <p className="py-12 text-center text-body-sm text-n-400">불러오는 중…</p>
        )}
        {error && (
          <div className="rounded-lg border border-failed bg-failed-bg p-6 text-center">
            <p className="text-body-sm text-failed">{error.message}</p>
            {/* 서버가 낸 오류에만 붙는다. UUID 36글자라 좁은 화면에서 넘치지 않게 break-all. */}
            {error.requestId === undefined ? null : (
              <p className="mt-1 text-body-sm break-all text-failed">
                오류 번호: {error.requestId}
              </p>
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
        )}
        {result?.items.length === 0 && (
          <div className="rounded-lg border border-dashed border-n-400 bg-n-0 py-12 text-center">
            <p className="text-body-sm font-medium text-n-500">
              조건에 맞는 이벤트가 없습니다.
            </p>
            <p className="mt-1 text-body-sm text-n-400">다른 상태를 선택해 보세요.</p>
          </div>
        )}
        {result && result.items.length > 0 && (
          <>
            <p className="mb-3 text-body-sm text-n-400">
              총{' '}
              <span className="text-metric-sm tabular-nums text-navy">
                {result.totalElements}
              </span>
              개
            </p>
            <ul className="space-y-3">
              {result.items.map((event) => (
                <li key={event.id}>
                  <AdminBettingEventCard event={event} now={now} />
                </li>
              ))}
            </ul>
            <nav
              aria-label="이벤트 목록 페이지"
              className="mt-6 flex items-center justify-center gap-4"
            >
              <button
                type="button"
                disabled={page <= 1}
                onClick={() => {
                  setResult(null)
                  setPage((value) => Math.max(1, value - 1))
                }}
                className="rounded-md border border-n-400 bg-n-0 px-3 py-2 text-body-sm font-medium outline-none hover:bg-n-50 focus-visible:ring-3 focus-visible:ring-navy focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-40"
              >
                이전
              </button>
              <span className="text-metric-sm tabular-nums text-navy">
                {result.page} / {Math.max(result.totalPages, 1)}
              </span>
              <button
                type="button"
                disabled={page >= result.totalPages}
                onClick={() => {
                  setResult(null)
                  setPage((value) => value + 1)
                }}
                className="rounded-md border border-n-400 bg-n-0 px-3 py-2 text-body-sm font-medium outline-none hover:bg-n-50 focus-visible:ring-3 focus-visible:ring-navy focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-40"
              >
                다음
              </button>
            </nav>
          </>
        )}
      </div>
    </section>
  )
}

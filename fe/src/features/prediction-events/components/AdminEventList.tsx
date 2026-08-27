import { useEffect, useState } from 'react'
import { Link } from 'react-router'

import { adminPredictionEventsAdapter } from '@/features/prediction-events/adapters/adminPredictionEventsAdapter'
import {
  PREDICTION_EVENT_STATUSES,
  type PredictionEventPage,
  type PredictionEventStatus,
} from '@/features/prediction-events/model/types'

const PAGE_SIZE = 20

const STATUS_LABELS: Record<PredictionEventStatus, string> = {
  SCHEDULED: '예정',
  OPEN: '진행 중',
  CLOSED: '마감',
  SETTLED: '정산 완료',
  CANCELED: '취소',
}

const DATE_FORMATTER = new Intl.DateTimeFormat('ko-KR', {
  dateStyle: 'medium',
  timeStyle: 'short',
})

function formatDate(value: string): string {
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? '확인 필요' : DATE_FORMATTER.format(date)
}

export default function AdminEventList() {
  const [status, setStatus] = useState<PredictionEventStatus | ''>('')
  const [page, setPage] = useState(1)
  const [result, setResult] = useState<PredictionEventPage | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [retryCount, setRetryCount] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    void retryCount
    void adminPredictionEventsAdapter
      .getAll({ page, size: PAGE_SIZE, ...(status ? { status } : {}) }, controller.signal)
      .then(setResult)
      .catch((cause: unknown) => {
        if (cause instanceof DOMException && cause.name === 'AbortError') return
        setError(cause instanceof Error ? cause.message : '이벤트 목록을 불러오지 못했습니다.')
      })
    return () => controller.abort()
  }, [page, retryCount, status])

  return (
    <section aria-labelledby="admin-events-title">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-sm font-medium text-indigo-600">관리자</p>
          <h1 id="admin-events-title" className="mt-1 text-2xl font-bold">
            이벤트 관리
          </h1>
          <p className="mt-2 text-sm text-slate-600">생성한 예측 이벤트의 상태를 확인합니다.</p>
        </div>
        <Link
          to="/admin/events/new"
          className="rounded-md bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600"
        >
          이벤트 생성
        </Link>
      </div>

      <div className="mt-6 flex items-center gap-3 rounded-lg border border-slate-200 bg-white p-4">
        <label htmlFor="event-status" className="text-sm font-medium">
          상태
        </label>
        <select
          id="event-status"
          value={status}
          onChange={(event) => {
            setResult(null)
            setError(null)
            setStatus(event.target.value as PredictionEventStatus | '')
            setPage(1)
          }}
          className="rounded-md border border-slate-300 bg-white px-3 py-2 text-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600"
        >
          <option value="">전체</option>
          {PREDICTION_EVENT_STATUSES.map((value) => (
            <option key={value} value={value}>
              {STATUS_LABELS[value]}
            </option>
          ))}
        </select>
      </div>

      <div className="mt-4" aria-live="polite">
        {!result && !error && (
          <p className="py-12 text-center text-sm text-slate-500">불러오는 중…</p>
        )}
        {error && (
          <div className="rounded-lg border border-red-200 bg-red-50 p-6 text-center">
            <p className="text-sm text-red-700">{error}</p>
            <button
              type="button"
              onClick={() => {
                setResult(null)
                setError(null)
                setRetryCount((count) => count + 1)
              }}
              className="mt-3 rounded-md border border-red-300 bg-white px-3 py-2 text-sm font-semibold text-red-700 hover:bg-red-100"
            >
              다시 시도
            </button>
          </div>
        )}
        {result?.items.length === 0 && (
          <div className="rounded-lg border border-dashed border-slate-300 bg-white py-12 text-center">
            <p className="text-sm font-medium text-slate-700">조건에 맞는 이벤트가 없습니다.</p>
            <p className="mt-1 text-sm text-slate-500">다른 상태를 선택해 보세요.</p>
          </div>
        )}
        {result && result.items.length > 0 && (
          <>
            <p className="mb-3 text-sm text-slate-500">총 {result.totalElements}개</p>
            <ul className="space-y-3">
              {result.items.map((event) => (
                <li
                  key={event.id}
                  className="rounded-lg border border-slate-200 bg-white p-5 shadow-sm"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <p className="text-xs text-slate-500">이벤트 #{event.id}</p>
                      <h2 className="mt-1 font-semibold text-slate-900">{event.title}</h2>
                    </div>
                    <span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-semibold text-slate-700">
                      {STATUS_LABELS[event.status]}
                    </span>
                  </div>
                  <p className="mt-3 text-sm text-slate-600">
                    선택지: {event.options.map((option) => option.label).join(' · ')}
                  </p>
                  <dl className="mt-4 grid gap-2 text-sm sm:grid-cols-2">
                    <div>
                      <dt className="inline text-slate-500">마감 </dt>
                      <dd className="inline font-medium">{formatDate(event.closeTime)}</dd>
                    </div>
                    <div>
                      <dt className="inline text-slate-500">생성 </dt>
                      <dd className="inline font-medium">{formatDate(event.createdAt)}</dd>
                    </div>
                  </dl>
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
                className="rounded-md border border-slate-300 bg-white px-3 py-2 text-sm font-medium disabled:cursor-not-allowed disabled:opacity-40"
              >
                이전
              </button>
              <span className="text-sm text-slate-600">
                {result.page} / {Math.max(result.totalPages, 1)}
              </span>
              <button
                type="button"
                disabled={page >= result.totalPages}
                onClick={() => {
                  setResult(null)
                  setPage((value) => value + 1)
                }}
                className="rounded-md border border-slate-300 bg-white px-3 py-2 text-sm font-medium disabled:cursor-not-allowed disabled:opacity-40"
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

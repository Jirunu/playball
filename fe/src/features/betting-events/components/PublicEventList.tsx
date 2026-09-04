import { useEffect, useState } from 'react'

import { toErrorView, type ErrorView } from '@/app/api/errorView'
import { publicBettingEventsAdapter } from '@/features/betting-events/adapters/publicBettingEventsAdapter'
import BettingEventCard from '@/features/betting-events/components/BettingEventCard'
import type { BettingEventPage } from '@/features/betting-events/model/types'

export default function PublicEventList() {
  const [result, setResult] = useState<BettingEventPage | null>(null)
  const [error, setError] = useState<ErrorView | null>(null)
  const [retryCount, setRetryCount] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    void retryCount
    void publicBettingEventsAdapter
      .getFirstPage(controller.signal)
      .then(setResult)
      .catch((cause: unknown) => {
        if (cause instanceof DOMException && cause.name === 'AbortError') return
        setError(toErrorView(cause, '이벤트 목록을 불러오지 못했습니다.'))
      })
    return () => controller.abort()
  }, [retryCount])

  return (
    <section aria-labelledby="public-events-title">
      <div>
        <p className="text-body-sm font-medium text-n-400">예측 이벤트</p>
        <h1 id="public-events-title" className="mt-1 text-h1">
          이벤트 목록
        </h1>
        <p className="mt-2 text-body-sm text-n-400">
          로그인이나 지갑 연결 없이 공개된 예측 이벤트를 확인할 수 있습니다.
        </p>
      </div>

      <div className="mt-6" aria-live="polite">
        {!result && !error && (
          <p className="py-12 text-center text-body-sm text-n-400">불러오는 중…</p>
        )}
        {error && (
          <div className="rounded-lg border border-failed bg-failed-bg p-6 text-center">
            <p className="text-body-sm text-failed">{error.message}</p>
            {error.requestId === undefined ? null : (
              <p className="mt-1 break-all text-body-sm text-failed">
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
              현재 공개된 이벤트가 없습니다.
            </p>
            <p className="mt-1 text-body-sm text-n-400">
              새로운 이벤트가 열리면 이곳에 표시됩니다.
            </p>
          </div>
        )}
        {result && result.items.length > 0 && (
          <>
            <p className="mb-3 text-body-sm text-n-400">
              최신 이벤트{' '}
              <span className="text-metric-sm tabular-nums text-navy">
                {result.items.length}
              </span>
              개
            </p>
            <ul className="space-y-3">
              {result.items.map((event) => (
                <li key={event.id}>
                  <BettingEventCard event={event} />
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
    </section>
  )
}

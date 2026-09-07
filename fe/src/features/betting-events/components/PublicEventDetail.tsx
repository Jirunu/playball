import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router'

import { ApiError } from '@/app/api/client'
import { toErrorView, type ErrorView } from '@/app/api/errorView'
import { ROUTE_PATHS } from '@/app/routePaths'
import { publicBettingEventsAdapter } from '@/features/betting-events/adapters/publicBettingEventsAdapter'
import type { BettingEventDetail } from '@/features/betting-events/model/types'
import BettingEventStatusChip from './BettingEventStatusChip'
import EventOddsPanel from './EventOddsPanel'

type DetailState =
  | { kind: 'loading' }
  // 풀과 배당률은 조회 시점의 값이고 자동으로 갱신되지 않는다. 언제 기준 숫자인지
  // 보여주기 위해 응답을 받은 시각을 함께 담는다.
  | { kind: 'success'; event: BettingEventDetail; fetchedAt: Date }
  | { kind: 'error'; error: ErrorView; retryable: boolean }

const DATE_FORMATTER = new Intl.DateTimeFormat('ko-KR', {
  dateStyle: 'medium',
  timeStyle: 'short',
  timeZone: 'Asia/Seoul',
})

/** 목록 카드와 같은 폴백. 잘못된 시각 하나로 화면이 백지가 되지 않게 한다. */
function formatDate(value: string): string {
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? '확인 필요' : DATE_FORMATTER.format(date)
}

export default function PublicEventDetail() {
  const { id = '' } = useParams()
  // ID 변경 시 상태를 새로 만들고 이전 요청을 정리한다.
  return <EventDetailContent key={id} id={id} />
}

function EventDetailContent({ id }: { id: string }) {
  const [state, setState] = useState<DetailState>({ kind: 'loading' })
  const [retryCount, setRetryCount] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    void retryCount
    void publicBettingEventsAdapter.getById(id, controller.signal).then(
      (event) => {
        if (!controller.signal.aborted) setState({ kind: 'success', event, fetchedAt: new Date() })
      },
      (cause: unknown) => {
        if (controller.signal.aborted) return
        const status = cause instanceof ApiError ? cause.status : undefined
        const error = toErrorView(cause, '이벤트 상세를 불러오지 못했습니다.')
        if (status === 400) error.message = '이벤트 주소가 올바르지 않습니다.'
        if (status === 404) error.message = '이벤트를 찾을 수 없습니다.'
        setState({ kind: 'error', error, retryable: status !== 400 && status !== 404 })
      },
    )
    return () => controller.abort()
  }, [id, retryCount])

  return (
    <section aria-labelledby="event-detail-title">
      <Link
        to={ROUTE_PATHS.events}
        className="rounded-md text-body-sm text-navy-l1 underline outline-none focus-visible:ring-3 focus-visible:ring-navy"
      >
        이벤트 목록으로
      </Link>
      <h1 id="event-detail-title" className="mt-4 break-words text-h1">
        {state.kind === 'success' ? state.event.title : '이벤트 상세'}
      </h1>
      <div className="mt-6" aria-live="polite" aria-busy={state.kind === 'loading'}>
        {state.kind === 'loading' && <p className="py-12 text-body-sm text-n-400">불러오는 중…</p>}
        {state.kind === 'error' && (
          <div className="rounded-lg border border-failed bg-failed-bg p-6">
            <p className="text-body-sm text-failed">{state.error.message}</p>
            {state.error.requestId && (
              <p className="mt-2 break-all text-body-sm text-failed">
                오류 번호: {state.error.requestId}
              </p>
            )}
            {state.retryable && (
              <button
                type="button"
                onClick={() => {
                  setState({ kind: 'loading' })
                  setRetryCount((count) => count + 1)
                }}
                className="mt-3 rounded-md border border-failed bg-n-0 px-3 py-2 text-body-sm text-failed outline-none focus-visible:ring-3 focus-visible:ring-navy"
              >
                다시 시도
              </button>
            )}
          </div>
        )}
        {state.kind === 'success' && (
          <div className="rounded-lg border border-n-100 bg-n-0 p-6">
            <BettingEventStatusChip status={state.event.status} />
            {/*
              선택지 목록과 참여 현황을 한 칸으로 합쳐 둔다. 따로 두면 같은 팀 이름이 한
              화면에 두 번 나오고, 사용자가 두 목록을 눈으로 대조해야 한다.
            */}
            <EventOddsPanel options={state.event.options} totalPool={state.event.totalPool} />
            <dl className="mt-6 text-body-sm">
              <dt className="text-n-400">참가 마감 (한국 시간)</dt>
              <dd className="mt-1 font-medium">
                <time dateTime={state.event.displayClosesAt}>
                  {formatDate(state.event.displayClosesAt)}
                </time>
              </dd>
            </dl>
            <p className="mt-4 text-body-sm text-n-400">
              <time dateTime={state.fetchedAt.toISOString()}>
                {DATE_FORMATTER.format(state.fetchedAt)}
              </time>{' '}
              기준
            </p>
          </div>
        )}
      </div>
    </section>
  )
}

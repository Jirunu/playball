import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router'

import { eventBetPath, ROUTE_PATHS } from '@/app/routePaths'
/*
  베팅 화면과 같은 판정을 쓴다. `@/features/bets`(index)가 아니라 파일을 직접 가리키는 이유는
  index 를 거치면 순환이 생기기 때문이다 — `PlaceBetPage` 가 이 feature 의 index 를 부른다.
  `betAmount` 는 아무것도 import 하지 않는 순수 모듈이라 직접 가리켜도 순환이 없다.
*/
import { resolveBetGate } from '@/features/bets/lib/betAmount'
import { publicBettingEventsAdapter } from '@/features/betting-events/adapters/publicBettingEventsAdapter'
import { toDetailError, type DetailError } from '@/features/betting-events/lib/detailError'
import type { BettingEventDetail } from '@/features/betting-events/model/types'
import BettingEventStatusChip from './BettingEventStatusChip'
import EventOddsPanel from './EventOddsPanel'

type DetailState =
  | { kind: 'loading' }
  // 풀과 배당률은 조회 시점의 값이고 자동으로 갱신되지 않는다. 언제 기준 숫자인지
  // 보여주기 위해 응답을 받은 시각을 함께 담는다.
  | { kind: 'success'; event: BettingEventDetail; fetchedAt: Date }
  | { kind: 'error'; error: DetailError }

/** 이 화면의 유일한 accent 버튼. 값은 베팅·충전·수령 화면이 쓰는 것과 같다. */
const BET_CTA =
  'rounded-md bg-lime px-4 py-3 font-medium text-navy outline-none hover:bg-lime-d1 focus-visible:ring-3 focus-visible:ring-navy focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:bg-n-50 disabled:text-n-300'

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
        setState({ kind: 'error', error: toDetailError(cause) })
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
            {state.error.retryable && (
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
            <EventOddsPanel
              options={state.event.options}
              totalPool={state.event.totalPool}
              status={state.event.status}
            />
            {/*
              선택지·배당을 본 직후가 결정하는 순간이다. 마감 시각과 조회 기준 시각은 결정한
              다음에 확인하는 보조 정보라 아래에 둔다.
            */}
            <BetEntry event={state.event} fetchedAt={state.fetchedAt} />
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

/**
 * 베팅 화면으로 가는 진입점.
 *
 * **걸 수 있는지와 막힌 이유를 여기서 정하지 않는다** — 베팅 화면이 쓰는 `resolveBetGate` 를
 * 그대로 부른다. 문구를 따로 쓰면 버튼 옆에서 본 이유와 눌러서 들어간 뒤 보는 이유가 갈린다.
 *
 * 로그인 여부도 보지 않는다. `eventBet` 라우트의 `AuthRouteGuard` 가 보낸다 — 두 곳이
 * 판단하면 규칙이 어긋난다.
 *
 * 판정 시각은 조회 시각(`fetchedAt`)이다. 렌더 중에 `Date.now()` 를 부르면 매 렌더마다 값이
 * 달라져 판정이 스스로 뒤집힌다.
 */
function BetEntry({ event, fetchedAt }: { event: BettingEventDetail; fetchedAt: Date }) {
  const gate = resolveBetGate(event, fetchedAt.getTime())

  if (gate.kind === 'OPEN') {
    // 이동이므로 링크다. 새 탭·가운데 클릭·주소 복사가 그대로 동작해야 한다.
    // 글자는 목적지 화면의 제목과 같은 말로 둔다.
    return (
      <Link to={eventBetPath(event.id)} className={`mt-6 inline-block ${BET_CTA}`}>
        베팅하기
      </Link>
    )
  }

  return (
    <div className="mt-6">
      <button type="button" disabled className={BET_CTA}>
        베팅하기
      </button>
      {/* 바깥 컨테이너가 이미 aria-live 라 여기에 live region 을 겹치지 않는다. */}
      <p className="mt-2 text-body-sm text-n-400">{gate.reason}</p>
    </div>
  )
}

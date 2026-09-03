import { useEffect, useState } from 'react'
import { Link } from 'react-router'

import { toErrorView, type ErrorView } from '@/app/api/errorView'
import { ROUTE_PATHS } from '@/app/routePaths'

import { adminBettingEventsAdapter } from '@/features/betting-events/adapters/adminBettingEventsAdapter'
import {
  elapsedMinutes,
  formatElapsed,
  pendingSeverity,
  SUSPECT_MINUTES,
  type PendingSeverity,
} from '@/features/betting-events/lib/pendingElapsed'
import type { StalePendingEvent } from '@/features/betting-events/model/types'
import { describeChain } from '@/features/wallet'

const DATE_FORMATTER = new Intl.DateTimeFormat('ko-KR', {
  dateStyle: 'medium',
  timeStyle: 'short',
})

function formatDate(value: string): string {
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? '확인 필요' : DATE_FORMATTER.format(date)
}

const SEVERITY_LABELS: Record<PendingSeverity, string> = {
  waiting: '반영 대기',
  suspect: '실패 가능',
}

// 배지 색이 판정 결과다. 회색으로 뭉개면 이 화면의 목적(둘을 구분하는 것)이 사라진다.
const SEVERITY_BADGE: Record<PendingSeverity, string> = {
  waiting: 'bg-pending-bg text-pending',
  suspect: 'bg-failed-bg text-failed',
}

/** 앞 10글자 · 뒤 6글자. 66글자 해시를 375px 에서 줄바꿈 없이 보여준다. */
function shortenHash(hash: string): string {
  return hash.length <= 20 ? hash : `${hash.slice(0, 10)}…${hash.slice(-6)}`
}

/**
 * 트랜잭션 정보 한 줄.
 *
 * txHash 가 없는 것과 있는 것은 관리자가 할 일이 다르다. 있으면 체인에 물어 "아직 채굴
 * 중인지 · 체인에서 실패했는지 · 인덱서가 멈춘 것인지" 를 가를 수 있다. 없으면 물어볼
 * 대상 자체가 없다 — 전송 전에 서버가 멈췄거나 전송이 실패한 것이다. 그래서 배지가 아니라
 * 문장으로 사유를 적는다.
 */
function TransactionLine({ event }: { event: StalePendingEvent }) {
  if (event.txHash === null) {
    return (
      <p className="mt-3 text-body-sm text-failed">
        트랜잭션 해시가 기록되지 않았습니다 — 전송 전에 서버가 멈췄거나 전송 자체가
        실패했습니다.
      </p>
    )
  }

  const chain = event.chainId === null ? null : describeChain(event.chainId)
  // 이름과 URL 을 함께 담는다. 따로 두면 링크를 그리는 자리에서 이름이 있는지 다시 좁혀야 한다.
  const explorer =
    chain !== null && chain.explorerUrl !== null
      ? { name: chain.name, url: `${chain.explorerUrl}/tx/${event.txHash}` }
      : null

  return (
    <p className="mt-3 flex flex-wrap items-center gap-x-2 gap-y-1 text-body-sm text-n-400">
      <span className="tabular-nums" title={event.txHash}>
        {shortenHash(event.txHash)}
      </span>
      {explorer === null ? (
        <span>
          {/* 로컬 체인에는 익스플로러가 없다. 죽은 링크를 만들지 않고 어디였는지만 알린다. */}
          {chain === null
            ? `체인 ${event.chainId === null ? '미기록' : String(event.chainId)}`
            : `${chain.name} (익스플로러 없음)`}
        </span>
      ) : (
        <a
          href={explorer.url}
          target="_blank"
          rel="noreferrer"
          className="font-medium text-navy underline outline-none focus-visible:ring-3 focus-visible:ring-navy focus-visible:ring-offset-2"
        >
          {explorer.name} 에서 조회
        </a>
      )}
    </p>
  )
}

function PendingEventCard({ event, now }: { event: StalePendingEvent; now: Date }) {
  const minutes = elapsedMinutes(event.createdAt, now)
  const severity = pendingSeverity(minutes)

  return (
    <article className="rounded-lg border border-n-100 bg-n-0 p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <span
            className={`rounded-full px-3 py-1 text-body-sm font-medium ${SEVERITY_BADGE[severity]}`}
          >
            {SEVERITY_LABELS[severity]}
          </span>
          <h2 className="mt-2 text-h3">{event.title}</h2>
        </div>
        {/* ml-auto 가 있어야 좁은 화면에서 줄이 감겼을 때도 오른쪽에 붙는다.
            없으면 제목 길이에 따라 카드마다 이 블록의 좌우 위치가 달라진다. */}
        <div className="ml-auto text-right">
          <p className="text-body-sm text-n-400">대기</p>
          <p className="text-metric-sm tabular-nums text-navy">{formatElapsed(minutes)}</p>
        </div>
      </div>
      <dl className="mt-3 text-body-sm">
        <dt className="inline text-n-400">경기 시작 </dt>
        <dd className="inline font-medium">{formatDate(event.startsAt)}</dd>
      </dl>
      <TransactionLine event={event} />
    </article>
  )
}

/**
 * 반영 대기 중인 이벤트 확인 화면.
 *
 * 이벤트 생성은 체인 트랜잭션이라 목록 반영이 즉시가 아니다. 반영이 계속 안 되면 그것은
 * 실패 신호인데, 인덱서가 이상 상황에 예외를 던지지 않아서(던지면 이벤트 하나가 인덱서
 * 전체를 세운다) 실패가 서버 로그의 warn 한 줄로만 남는다. 이 화면이 그것을 드러낸다.
 *
 * **비어 있는 것이 정상이다.** 그래서 빈 상태를 경고가 아니라 안심 문구로 그린다.
 */
export default function AdminPendingEventList() {
  // 목록과 기준 시각을 한 상태로 묶는다. 경과 시간이 목록과 같은 조회에서 나온 값이어야
  // 해서 둘이 따로 갱신될 자리를 만들지 않는다.
  const [result, setResult] = useState<{ items: StalePendingEvent[]; fetchedAt: Date } | null>(
    null,
  )
  const [error, setError] = useState<ErrorView | null>(null)
  const [reloadCount, setReloadCount] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    void reloadCount
    void adminBettingEventsAdapter
      .getStalePending(controller.signal)
      // 기준 시각을 렌더가 아니라 조회 시점에 고정한다. 렌더마다 새로 재면 새로고침하지
      // 않았는데 숫자가 흐르고, 보이는 값이 어느 시점 기준인지 알 수 없게 된다.
      .then((items) => setResult({ items, fetchedAt: new Date() }))
      .catch((cause: unknown) => {
        if (cause instanceof DOMException && cause.name === 'AbortError') return
        setError(toErrorView(cause, '반영 대기 목록을 불러오지 못했습니다.'))
      })
    return () => controller.abort()
  }, [reloadCount])

  const reload = () => {
    setResult(null)
    setError(null)
    setReloadCount((count) => count + 1)
  }

  return (
    <section aria-labelledby="admin-pending-title">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-body-sm font-medium text-n-400">관리자</p>
          <h1 id="admin-pending-title" className="mt-1 text-h1">
            반영 대기 중인 이벤트
          </h1>
          <p className="mt-2 text-body-sm text-n-400">
            체인에 보냈지만 목록에 아직 올라오지 않은 건입니다. {SUSPECT_MINUTES}분이 넘으면
            트랜잭션 실패를 의심합니다.
          </p>
          {/* 서버가 1분 미만인 건을 주지 않는다. 안 보이는 이유를 화면에 남긴다. */}
          <p className="mt-1 text-body-sm text-n-400">
            생성 후 1분 이내인 건은 아직 나타나지 않습니다.
          </p>
        </div>
        <div className="flex items-center gap-3">
          <Link
            to={ROUTE_PATHS.adminEvents}
            className="rounded-md border border-n-400 bg-n-0 px-4 py-3 text-body-sm font-medium outline-none hover:bg-n-50 focus-visible:ring-3 focus-visible:ring-navy focus-visible:ring-offset-2"
          >
            이벤트 목록
          </Link>
          <button
            type="button"
            onClick={reload}
            className="rounded-md bg-lime px-4 py-3 text-body-sm font-medium text-navy outline-none hover:bg-lime-d1 focus-visible:ring-3 focus-visible:ring-navy focus-visible:ring-offset-2"
          >
            새로고침
          </button>
        </div>
      </div>

      <div className="mt-6" aria-live="polite">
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
              onClick={reload}
              className="mt-3 rounded-md border border-failed bg-n-0 px-3 py-2 text-body-sm font-medium text-failed outline-none hover:bg-n-50 focus-visible:ring-3 focus-visible:ring-navy focus-visible:ring-offset-2"
            >
              다시 시도
            </button>
          </div>
        )}
        {result?.items.length === 0 && (
          <div className="rounded-lg border border-n-100 bg-n-0 py-12 text-center">
            <p className="text-body-sm font-medium text-n-500">대기 중인 건이 없습니다.</p>
            <p className="mt-1 text-body-sm text-n-400">
              생성 요청이 모두 목록에 반영되었습니다.
            </p>
          </div>
        )}
        {result && result.items.length > 0 && (
          <>
            <p className="mb-3 text-body-sm text-n-400">
              총{' '}
              <span className="text-metric-sm tabular-nums text-navy">
                {result.items.length}
              </span>
              개 · {DATE_FORMATTER.format(result.fetchedAt)} 기준
            </p>
            <ul className="space-y-3">
              {result.items.map((event) => (
                <li key={event.metadataHash}>
                  <PendingEventCard event={event} now={result.fetchedAt} />
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
    </section>
  )
}

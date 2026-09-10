import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router'

import { ApiError } from '@/app/api/client'
import { toErrorView, type ErrorView } from '@/app/api/errorView'
import { raffleDetailPath, raffleResultPath, ROUTE_PATHS } from '@/app/routePaths'
import { adminRaffleEventsAdapter } from '@/features/raffle-events/adapters/adminRaffleEventsAdapter'
import { raffleEventsAdapter } from '@/features/raffle-events/adapters/raffleEventsAdapter'
import { formatMileage } from '@/features/raffle-events/lib/formatMileage'
import { BANNER, CARD, SECONDARY_ACTION } from '@/features/raffle-events/lib/styles'
import type { RaffleDrawResult, RaffleEvent } from '@/features/raffle-events/model/types'

import AdminRaffleDrawResult from './AdminRaffleDrawResult'
import RaffleStatusChip from './RaffleStatusChip'

const PAGE_SIZE = 50

/** 한 번에 보여줄 쪽 번호 개수. `WalletHistory` 와 같은 값이다. */
const MAX_PAGE_BUTTONS = 5

/**
 * 되돌릴 수 없는 관리자 액션.
 *
 * 🔴 **라임을 쓰지 않는다.** 라임은 사용자 화면의 주 CTA 용이고, 되돌릴 수 없는 관리자
 * 액션과 톤이 맞지 않는다 — navy 채움 + `n-0` 글자다(`buttonStyles.ts` 의 `PRIMARY_BUTTON`
 * 과 같은 값. feature 를 넘어 import 하지 않고 값만 맞춘다).
 */
const DANGER_BUTTON =
  'rounded-md bg-navy px-4 py-3 font-medium text-n-0 outline-none hover:bg-navy-d1 focus-visible:ring-3 focus-visible:ring-navy focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:bg-n-50 disabled:text-n-300'

const DATE_FORMATTER = new Intl.DateTimeFormat('ko-KR', {
  dateStyle: 'medium',
  timeStyle: 'short',
})

function formatDate(value: string): string {
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? '확인 필요' : DATE_FORMATTER.format(date)
}

/**
 * 쪽 이동 버튼. `point-charge/WalletHistory` 와 **같은 클래스 문자열**이다 —
 * feature 를 넘어 import 하지 않고 값만 맞춘다(`DANGER_BUTTON` 과 같은 판단).
 */
const PAGE_BUTTON =
  'min-w-8 rounded-md border px-3 py-2 text-body-sm font-medium outline-none focus-visible:ring-3 focus-visible:ring-navy focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:border-n-100 disabled:bg-n-50 disabled:text-n-300'

const PAGE_BUTTON_IDLE = 'border-n-400 bg-n-0 text-navy hover:bg-n-50'

const PAGE_BUTTON_CURRENT = 'border-navy bg-navy text-n-0'

/**
 * 현재 쪽 둘레의 쪽 번호.
 *
 * 끝쪽에서도 버튼 수가 줄지 않게 시작점을 당긴다 — 마지막 쪽에 가면 번호가 하나만 남는
 * 모양이 되지 않는다. (`WalletHistory` 의 같은 이름 함수와 같은 구현이다.)
 */
function visiblePages(current: number, total: number): number[] {
  const start = Math.max(1, Math.min(current - 2, total - MAX_PAGE_BUTTONS + 1))
  const end = Math.min(total, start + MAX_PAGE_BUTTONS - 1)

  return Array.from({ length: end - start + 1 }, (_, index) => start + index)
}

type ListState =
  | { kind: 'loading' }
  | { kind: 'error'; error: ErrorView }
  | { kind: 'ready'; events: RaffleEvent[] }

/** 실행 확인 → 실행 중 → 결과. 한 번에 하나의 이벤트만 대상이 된다. */
type DrawState =
  | { kind: 'idle' }
  | { kind: 'confirming'; event: RaffleEvent }
  | { kind: 'drawing'; event: RaffleEvent }
  | { kind: 'done'; result: RaffleDrawResult }
  | { kind: 'failed'; event: RaffleEvent; error: ErrorView }

/**
 * 관리자 응모 이벤트 관리 · 추첨 실행 (S15P21A503-383).
 *
 * ## 목록은 공개 API 를 재사용한다
 *
 * **관리자 전용 목록 API 가 없다** — 관리자 포트 주석이 *"별도 API 가 없고, 공개
 * 목록(`raffleEventsAdapter.getAll`)이 전 상태를 최신순으로 준다"* 고 적어 두었다.
 * 기본은 `status=CLOSED` 로 **추첨 대상만** 걸러 보여준다.
 *
 * ## 되돌릴 수 없다
 *
 * 🔴 추첨은 **한 번 돌리면 끝**이다. 실행 전 확인 단계를 반드시 거친다. 실행 중에는 버튼을
 * 잠근다 — 서버가 하나만 통과시키지만 화면이 두 요청을 만들지 않게 한다.
 *
 * ## 쪽 이동이 있어야 하는 이유
 *
 * 🔴 전에는 `page: 1` 고정이라 **51번째부터는 화면에 닿을 수 없었다.** 추첨 실행 진입점이
 * 이 목록뿐이라, 닿지 못하는 이벤트는 **추첨 자체를 못 한다** (S15P21A503-438).
 */
export default function AdminRaffleList() {
  const [showAll, setShowAll] = useState(false)
  const [list, setList] = useState<ListState>({ kind: 'loading' })
  const [draw, setDraw] = useState<DrawState>({ kind: 'idle' })
  const [reloadCount, setReloadCount] = useState(0)
  const [pageNumber, setPageNumber] = useState(1)
  const [totalPages, setTotalPages] = useState(1)

  /** 실행 래치. state 로는 같은 tick 의 두 번째 클릭을 못 막는다 (코드 규칙 8). */
  const inFlight = useRef(false)

  useEffect(() => {
    const controller = new AbortController()
    void reloadCount

    void raffleEventsAdapter
      .getAll(
        { page: pageNumber, size: PAGE_SIZE, ...(showAll ? {} : { status: 'CLOSED' }) },
        controller.signal,
      )
      .then((page) => {
        // 0건이면 서버가 totalPages 0 을 준다. 쪽 이동은 최소 1쪽으로 센다.
        setTotalPages(Math.max(1, page.totalPages))

        /*
          추첨을 돌리면 그 이벤트가 CLOSED 목록에서 빠진다. 마지막 쪽의 마지막 건을
          돌리면 **그 쪽이 통째로 사라져** 빈 화면에 갇힌다 — 남아 있는 쪽으로 당긴다.
          이 effect 가 다시 돌면서 그 쪽을 읽는다.
        */
        if (page.totalPages > 0 && pageNumber > page.totalPages) {
          setPageNumber(page.totalPages)
          return
        }

        setList({ kind: 'ready', events: page.items })
      })
      .catch((cause: unknown) => {
        if (cause instanceof DOMException && cause.name === 'AbortError') return
        setList({
          kind: 'error',
          error: toErrorView(cause, '응모 이벤트를 불러오지 못했습니다.'),
        })
      })

    return () => {
      controller.abort()
    }
  }, [showAll, reloadCount, pageNumber])

  const runDraw = (event: RaffleEvent) => {
    if (inFlight.current) return
    inFlight.current = true
    setDraw({ kind: 'drawing', event })

    void adminRaffleEventsAdapter
      .drawEvent(event.id)
      .then((result) => {
        setDraw({ kind: 'done', result })
        // 목록의 상태가 DRAWN 으로 바뀐다. 다시 읽어야 버튼이 잠긴다.
        setReloadCount((count) => count + 1)
      })
      .catch((cause: unknown) => {
        setDraw({
          kind: 'failed',
          event,
          error: toErrorView(cause, '추첨을 실행하지 못했습니다.'),
        })
        // 409 는 이미 추첨됐거나 아직 마감 전이라는 뜻이다. 어느 쪽이든 목록이 낡았다.
        if (cause instanceof ApiError && cause.status === 409) {
          setReloadCount((count) => count + 1)
        }
      })
      .finally(() => {
        inFlight.current = false
      })
  }

  if (draw.kind === 'done') {
    return (
      <AdminRaffleDrawResult
        onClose={() => {
          setDraw({ kind: 'idle' })
        }}
        result={draw.result}
      />
    )
  }

  return (
    <section aria-labelledby="admin-raffles-title">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <h1 className="text-h1" id="admin-raffles-title">
          응모 이벤트 관리
        </h1>
        <Link className={SECONDARY_ACTION} to={ROUTE_PATHS.adminRaffleCreate}>
          새 이벤트 등록
        </Link>
      </div>

      {/*
        기본은 추첨 대상(CLOSED)만 본다. 전체를 보는 것은 확인용이라 토글로 둔다 —
        진행 중·추첨 완료가 섞이면 "지금 할 일" 이 묻힌다.
      */}
      <div className="mt-4">
        <button
          className={SECONDARY_ACTION}
          onClick={() => {
            setList({ kind: 'loading' })
            setShowAll((prev) => !prev)
            // 거른 목록과 전체 목록은 쪽 수가 다르다. 3쪽에서 토글하면 없는 쪽이 될 수 있다.
            setPageNumber(1)
          }}
          type="button"
        >
          {showAll ? '추첨 대상만 보기' : '전체 보기'}
        </button>
      </div>

      <div className="mt-6" aria-live="polite">
        {list.kind === 'loading' && (
          <p className="py-12 text-center text-body-sm text-n-400">불러오는 중…</p>
        )}

        {list.kind === 'error' && (
          <div className={`${CARD} text-center`}>
            <p className="break-words text-body-sm text-failed">{list.error.message}</p>
            {list.error.requestId === undefined ? null : (
              <p className="mt-1 break-all text-body-sm text-failed">
                오류 번호: {list.error.requestId}
              </p>
            )}
          </div>
        )}

        {list.kind === 'ready' && list.events.length === 0 && (
          <div className={`${CARD} text-center`}>
            <p className="text-body-sm font-medium text-n-500">
              {showAll ? '응모 이벤트가 없습니다.' : '추첨할 이벤트가 없습니다.'}
            </p>
            {!showAll && (
              <p className="mt-1 text-body-sm text-n-400">
                마감된 이벤트가 생기면 이곳에 표시됩니다.
              </p>
            )}
          </div>
        )}

        {list.kind === 'ready' && list.events.length > 0 && (
          <ul className="space-y-3">
            {list.events.map((event) => (
              <li key={event.id}>
                <EventRow
                  draw={draw}
                  event={event}
                  onCancel={() => {
                    setDraw({ kind: 'idle' })
                  }}
                  onConfirm={() => {
                    runDraw(event)
                  }}
                  onRequest={() => {
                    setDraw({ kind: 'confirming', event })
                  }}
                />
              </li>
            ))}
          </ul>
        )}
      </div>

      {/* 쪽이 하나뿐이면 그리지 않는다. 이 줄에는 쪽 번호 말고 다른 조작이 없다. */}
      {list.kind === 'ready' && totalPages > 1 && (
        <nav aria-label="쪽 이동" className="mt-4 flex items-center justify-center gap-1">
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
      )}
    </section>
  )
}

function EventRow({
  draw,
  event,
  onCancel,
  onConfirm,
  onRequest,
}: {
  draw: DrawState
  event: RaffleEvent
  onCancel: () => void
  onConfirm: () => void
  onRequest: () => void
}) {
  /*
    🔴 실행 버튼은 **마감된(CLOSED) 이벤트에만** 활성화한다. 다만 최종 판정은 서버 409 다 —
    화면을 오래 열어 두면 그 사이 다른 관리자가 돌렸을 수 있다.
  */
  const canDraw = event.status === 'CLOSED'
  const isTarget = 'event' in draw && draw.event.id === event.id
  const isDrawing = isTarget && draw.kind === 'drawing'
  const isConfirming = isTarget && draw.kind === 'confirming'
  const failure = isTarget && draw.kind === 'failed' ? draw.error : null

  return (
    <article className={CARD}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="break-words text-h3 text-navy">{event.title}</h2>
          <p className="mt-1 text-body-sm text-n-400">
            상품 <span className="font-medium text-n-500">{event.prize.name}</span> · 당첨{' '}
            {event.prize.quantity}명 · 1엔트리 {formatMileage(event.entryPrice)} M
          </p>
          <p className="mt-1 text-body-sm text-n-400">
            마감 {formatDate(event.closesAt)} · 총 엔트리{' '}
            <span className="text-metric-sm tabular-nums text-navy">{event.totalEntries}</span>
          </p>
        </div>
        <RaffleStatusChip status={event.status} />
      </div>

      {failure !== null && (
        <div className={`${BANNER.failed} mt-4`} role="alert">
          <p className="break-words font-medium">{failure.message}</p>
          {failure.requestId === undefined ? null : (
            <p className="mt-1 break-all">오류 번호: {failure.requestId}</p>
          )}
        </div>
      )}

      <div className="mt-4 flex flex-wrap gap-2">
        <Link className={SECONDARY_ACTION} to={raffleDetailPath(event.id)}>
          공개 상세
        </Link>
        {event.status === 'DRAWN' && (
          <Link className={SECONDARY_ACTION} to={raffleResultPath(event.id)}>
            결과 보기
          </Link>
        )}
        {canDraw && (
          <button className={DANGER_BUTTON} disabled={isDrawing} onClick={onRequest} type="button">
            {isDrawing ? '추첨하는 중…' : '추첨 실행'}
          </button>
        )}
      </div>

      {isConfirming && <ConfirmDialog event={event} onCancel={onCancel} onConfirm={onConfirm} />}
    </article>
  )
}

/**
 * 실행 확인.
 *
 * 🔴 **추첨은 되돌릴 수 없다.** 확인 단계를 거치지 않으면 실행되지 않는다.
 *
 * `<dialog>` 대신 오버레이를 직접 그린다 — 저장소에 모달 선례가 없고, `<dialog>` 는
 * `showModal()` 을 명령형으로 불러야 해서 상태로 여닫는 이 화면과 맞지 않는다.
 * `z-index` 는 숫자로 쓰지 않고 토큰을 참조한다(`design-system.md` §7-22).
 */
function ConfirmDialog({
  event,
  onCancel,
  onConfirm,
}: {
  event: RaffleEvent
  onCancel: () => void
  onConfirm: () => void
}) {
  return (
    <div
      aria-labelledby={`draw-confirm-${event.id}`}
      aria-modal="true"
      className="fixed inset-0 z-(--z-modal) flex items-center justify-center bg-navy/40 p-4"
      role="dialog"
    >
      <div className="w-full max-w-read rounded-xl bg-n-0 p-6 shadow-overlay">
        <h3 className="text-h3 text-navy" id={`draw-confirm-${event.id}`}>
          추첨을 실행할까요?
        </h3>
        <p className="mt-3 break-words text-body-sm text-n-500">{event.title}</p>
        <p className={`${BANNER.pending} mt-4`}>
          추첨은 되돌릴 수 없습니다. 실행하면 당첨자가 확정되고 다시 돌릴 수 없습니다.
        </p>
        <p className="mt-3 text-body-sm text-n-400">
          총 엔트리{' '}
          <span className="text-metric-sm tabular-nums text-navy">{event.totalEntries}</span> · 당첨{' '}
          {event.prize.quantity}명
        </p>

        <div className="mt-6 flex flex-wrap justify-end gap-2">
          <button className={SECONDARY_ACTION} onClick={onCancel} type="button">
            취소
          </button>
          <button autoFocus className={DANGER_BUTTON} onClick={onConfirm} type="button">
            추첨 실행
          </button>
        </div>
      </div>
    </div>
  )
}

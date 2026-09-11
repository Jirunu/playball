import { useEffect, useState } from 'react'
import { Link } from 'react-router'

import { toErrorView, type ErrorView } from '@/app/api/errorView'
import { ROUTE_PATHS } from '@/app/routePaths'
import { authAdapter, useAuth } from '@/features/auth'
import { publicBettingEventsAdapter } from '@/features/betting-events/adapters/publicBettingEventsAdapter'
import BettingEventCard from '@/features/betting-events/components/BettingEventCard'
import type { BettingEvent, BettingEventPage } from '@/features/betting-events/model/types'

/**
 * 포인트 표시용. **`features/bets` 의 같은 이름 함수를 가져오지 않는다** — feature 배럴에
 * 없고, 배럴을 넓히면 이 화면 하나 때문에 두 feature 가 붙는다.
 *
 * ⚠️ 같은 함수가 이미 `bets`·`claims`·`point-withdrawal` 세 곳에 있다. 네 번째다.
 * 공용 자리로 모으는 것은 이 티켓 범위가 아니라 보고만 한다.
 */
function formatPoint(value: string): string {
  try {
    return BigInt(value).toLocaleString('ko-KR')
  } catch {
    // 읽을 수 없으면 원본을 그대로 보여준다. 금액 하나로 화면을 죽이지 않는다.
    return value
  }
}

/**
 * `HOT` 을 붙일 이벤트를 고른다.
 *
 * 🔴 **임시 기준이다.** "인기" 를 재려면 참여 금액이나 참여자 수가 필요한데 **목록 응답에
 * 그 칸이 없다.** 지금은 진행 중인 것 가운데 마감이 가장 가까운 한 건에 붙인다 — 태그가
 * 놓일 자리와 모양을 눈으로 확인하기 위한 것이고, **진짜 기준은 BE 응답이 생긴 뒤 정한다.**
 *
 * 판정을 목록에서 하는 이유는 카드 한 장만 보고는 "가장" 을 알 수 없기 때문이다.
 */
function hotEventId(items: BettingEvent[]): string | null {
  const open = items.filter((event) => event.status === 'OPEN')
  if (open.length === 0) return null

  const soonest = open.reduce((closest, event) => {
    const a = new Date(event.displayClosesAt).getTime()
    const b = new Date(closest.displayClosesAt).getTime()
    // 읽을 수 없는 시각은 후보에서 밀어낸다.
    if (Number.isNaN(a)) return closest
    return Number.isNaN(b) || a < b ? event : closest
  })

  return Number.isNaN(new Date(soonest.displayClosesAt).getTime()) ? null : soonest.id
}

export default function PublicEventList() {
  const { user } = useAuth()
  const [result, setResult] = useState<BettingEventPage | null>(null)
  /**
   * 베팅에 쓸 수 있는 포인트. **비로그인이면 `null` 이고 카드를 아예 내지 않는다** — 0 을
   * 그리면 "가진 게 없다" 로 읽힌다 (응모 목록과 같은 판단).
   *
   * 🔴 `availableForBet` 이다. 인출 가용액(`availableForWithdraw`)과 다를 수 있다 —
   * 충전이 아직 블록체인에 반영되지 않은 몫은 베팅에는 쓸 수 있고 인출에는 못 쓴다.
   *
   * ⚠️ 응모 목록은 이 값을 **목록 응답에 실어 받는다**(`myMileageBalance`). 베팅 목록
   * 응답에는 그 칸이 없어 따로 부른다. 나중에 모양을 맞추려면 BE 에 요청해야 한다.
   */
  const [availableForBet, setAvailableForBet] = useState<string | null>(null)
  const [error, setError] = useState<ErrorView | null>(null)
  const [retryCount, setRetryCount] = useState(0)

  /*
    남은 시간 뱃지가 쓰는 시각 (S15P21A503-528).

    **타이머는 이 화면에 하나뿐이다.** 카드마다 걸면 한 화면에 20개가 생기고, 값이 서로
    미세하게 어긋나 같은 순간에 다른 분을 가리킨다.

    1초 간격이다. 표기는 분까지라 60번 중 59번은 같은 글자를 다시 그리지만, 줄이는 대상이
    텍스트 노드 하나짜리 리렌더라서 "표시가 바뀔 때만" 을 계산하는 복잡도가 더 비싸다.
    1초로 두면 12시간 경계도 초 단위로 정확히 잡힌다.
  */
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [])

  // 잔액은 곁들이다. 못 읽어도 목록은 그대로 보여준다 — 오류 문구를 하나 더 띄울 자리가 아니다.
  useEffect(() => {
    if (user === null) return

    const controller = new AbortController()
    void authAdapter.getMyBalance(user.userId, controller.signal).then(
      (balance) => {
        if (!controller.signal.aborted) setAvailableForBet(balance.availableForBet)
      },
      () => {
        if (!controller.signal.aborted) setAvailableForBet(null)
      },
    )

    return () => controller.abort()
  }, [user])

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

  // 목록이 한 번 고르고 카드에 내려 준다. 카드마다 계산하면 "가장" 을 알 수 없다.
  const hotId = result === null ? null : hotEventId(result.items)

  return (
    <section aria-labelledby="public-events-title">
      <h1 id="public-events-title" className="text-h1">
        베팅 이벤트 목록
      </h1>

      {/* 응모 목록과 같은 자리·같은 모양이다. 두 목록이 다르게 생길 이유가 없다. */}
      {availableForBet !== null && (
        <div className="mt-6 flex items-center justify-between gap-4 rounded-lg bg-lime p-6">
          <div>
            <p className="text-body-sm font-medium text-navy">베팅 가능 포인트</p>
            <p className="mt-1 text-metric-md tabular-nums text-navy">
              {formatPoint(availableForBet)} P
            </p>
          </div>
          {/*
            라임 면 위라 버튼을 네이비로 채운다. 라임 위에 라임 버튼을 두면 경계가 안 보이고,
            이 화면의 accent 는 이미 이 카드 전체다.
          */}
          <Link
            className="shrink-0 rounded-md bg-navy px-5 py-3 font-medium text-n-0 outline-none hover:bg-navy-l1 focus-visible:ring-3 focus-visible:ring-navy focus-visible:ring-offset-2"
            to={ROUTE_PATHS.charge}
          >
            충전하러 가기 <span aria-hidden="true">›</span>
          </Link>
        </div>
      )}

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
                  <BettingEventCard event={event} hot={event.id === hotId} now={now} />
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
    </section>
  )
}

import { useEffect, useState } from 'react'
import { Link } from 'react-router'

import { toErrorView, type ErrorView } from '@/app/api/errorView'
import { ROUTE_PATHS } from '@/app/routePaths'
import { authAdapter, useAuth } from '@/features/auth'
import { publicBettingEventsAdapter } from '@/features/betting-events/adapters/publicBettingEventsAdapter'
import { PUBLIC_PAGE_SIZE } from '@/features/betting-events/api/publicBettingEventsApi'
import BettingEventCard from '@/features/betting-events/components/BettingEventCard'
import { STATUS_LABELS } from '@/features/betting-events/lib/eventStatus'
import {
  BETTING_EVENT_STATUSES,
  type BettingEvent,
  type BettingEventPage,
  type BettingEventStatus,
} from '@/features/betting-events/model/types'

/** 쪽 이동 버튼. `MyBetsPage`·`AdminEventList` 와 같은 모양이다 — 세 목록이 달라질 이유가 없다. */
const PAGE_BUTTON =
  'rounded-md border border-n-200 bg-n-0 px-4 py-2 text-body-sm font-medium text-n-500 outline-none hover:bg-n-50 focus-visible:ring-3 focus-visible:ring-navy focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:text-n-300 disabled:hover:bg-n-0'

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
   * 보고 있는 쪽. **1부터**다 (BE 가 0 을 400 으로 막는다).
   *
   * 주소창에 싣지 않는다 — 새로고침하면 1쪽으로 돌아간다. `MyBetsPage`·`AdminEventList` 도
   * 같은 방식이라, 여기만 URL 을 쓰면 세 목록이 서로 다르게 굴러간다. 셋을 함께 옮기는
   * 것은 별도 작업이다.
   */
  const [page, setPage] = useState(1)
  /**
   * 상태 필터. **`''` 가 "전체"** 다 — `undefined` 를 `<select value>` 에 주면 React 가
   * 비제어 컴포넌트로 취급한다.
   *
   * 기본값을 `OPEN` 으로 두지 않는다. 기본 진입에서 무엇을 보여줄지는 정렬 기본값과 묶인
   * 결정이라 S15P21A503-574 에서 BE 와 함께 정한다 — 여기서 먼저 바꾸면 어긋난다.
   */
  const [status, setStatus] = useState<BettingEventStatus | ''>('')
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
      // `status: ''` 를 그대로 넘기지 않는다. BE 의 `@IsIn` 이 빈 문자열에 400 을 낸다 —
      // 사용자가 필터를 "전체" 로 되돌린 것뿐이라 오류가 날 일이 아니다.
      .getPage({ page, size: PUBLIC_PAGE_SIZE, ...(status ? { status } : {}) }, controller.signal)
      .then(setResult)
      .catch((cause: unknown) => {
        if (cause instanceof DOMException && cause.name === 'AbortError') return
        setError(toErrorView(cause, '이벤트 목록을 불러오지 못했습니다.'))
      })
    return () => controller.abort()
  }, [page, retryCount, status])

  // 목록이 한 번 고르고 카드에 내려 준다. 카드마다 계산하면 "가장" 을 알 수 없다.
  const hotId = result === null ? null : hotEventId(result.items)

  /**
   * 쪽을 옮긴다. **인자는 옮겨 갈 쪽 번호이고, 렌더 시점의 `page` 로 계산한다.**
   *
   * `MyBetsPage` 는 `setPage((current) => current + 1)` 를 쓰는데 여기서는 일부러 쓰지 않는다.
   * 갱신 함수 형태는 연타를 전부 반영해서 **마지막 쪽을 넘어간다** — 버튼의 `disabled` 는
   * 직전 렌더의 값이라 2/3 쪽에서 빠르게 두 번 누르면 4쪽을 부르고 빈 목록이 뜬다.
   * 이 형태는 같은 상황에서 두 클릭이 같은 값(3)으로 합쳐져 **한 칸만 움직이고 끝을
   * 넘지 않는다.** 급한 사용자가 한 칸만 가는 쪽이, 없는 쪽으로 가는 것보다 낫다.
   *
   * 스크롤을 올리는 이유: 카드가 세로로 길어 `다음` 버튼이 화면 아래쪽에 있고, 누른 자리가
   * 그대로 **새 목록의 한가운데**가 된다. 올리지 않으면 쪽이 바뀐 것을 알아채기 어렵다.
   *
   * `behavior` 를 지정하지 않는다 — 브라우저 기본(`auto`)이라 사용자의 모션 설정을 따른다.
   */
  /**
   * 상태 조건을 바꾼다. **셀렉트와 칩의 × 가 같은 길을 쓴다** — 두 곳에 같은 처리를 적어
   * 두면 한쪽만 고쳐지는 날 조건 해제와 조건 선택이 다르게 굴러간다.
   *
   * 목록을 먼저 비우는 이유: 안 비우면 새 응답이 올 때까지 이전 조건의 카드가 남아 필터가
   * 안 먹은 것처럼 보인다.
   *
   * 1쪽으로 되돌리는 이유: 4쪽에서 `정산 완료` 를 고르면 그 조건은 2쪽까지밖에 없을 수
   * 있다. 안 되돌리면 **오류 없이 빈 목록**이 뜬다.
   */
  function applyStatus(next: BettingEventStatus | ''): void {
    setResult(null)
    setError(null)
    setStatus(next)
    setPage(1)
  }

  function goToPage(next: number): void {
    setPage(next)
    // 앞 쪽에서 난 오류를 여기서 지운다. 안 지우면 다음 쪽이 정상으로 떠도 오류 상자가
    // 남는다. 조회 effect 안에서 지우면 렌더가 한 번 더 도는 것을 린터가 잡는다 —
    // 지워야 할 계기는 "사용자가 쪽을 옮겼다" 는 이 사건이다.
    setError(null)
    window.scrollTo({ top: 0 })
  }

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

      {/*
        걸려 있는 조건을 칩으로 되비춘다. 조건이 하나뿐인 지금은 과해 보이지만,
        S15P21A503-574 가 키워드·날짜를 더하면 **바를 보지 않고도 무엇이 걸렸는지** 알아야
        한다. 지금 자리를 잡아 두면 그때 칩 종류만 늘면 된다.

        조건이 없으면 줄 자체를 내지 않는다 — 빈 줄이 조건 바를 포인트 카드에서 떼어 놓는다.
      */}
      {status !== '' && (
        <div className="mt-6 flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-lime px-3 py-1 text-body-sm font-medium text-navy">
            {STATUS_LABELS[status]}
            <button
              aria-label={`${STATUS_LABELS[status]} 조건 해제`}
              className="rounded-full leading-none outline-none hover:text-navy-l1 focus-visible:ring-3 focus-visible:ring-navy"
              onClick={() => applyStatus('')}
              type="button"
            >
              <span aria-hidden="true">×</span>
            </button>
          </span>
        </div>
      )}

      {/*
        조건 바. **S15P21A503-574 의 키워드 입력·날짜 드롭다운·검색 버튼이 이 상자 안에
        합류한다** — 지금은 상태 하나뿐이라 헐거워 보이지만 자리를 여기로 잡아 둔다.

        아직 서버가 못 받는 조건(키워드·날짜·정렬)은 **컨트롤 자체를 만들지 않는다.**
        비활성으로라도 세워 두면 눌러 보고 아무 일도 안 일어나는 경험이 되고, 그대로
        살려 두면 400 이 나 목록이 통째로 오류 화면이 된다.
      */}
      <div
        className={`${status === '' ? 'mt-6' : 'mt-3'} flex flex-wrap items-center gap-2 rounded-lg border border-n-100 bg-n-0 p-2`}
      >
        <label className="sr-only" htmlFor="public-event-status">
          이벤트 상태
        </label>
        <select
          className="rounded-md bg-n-25 px-3 py-2 text-body-sm text-n-500 outline-none hover:bg-n-50 focus-visible:ring-3 focus-visible:ring-navy focus-visible:ring-offset-2"
          id="public-event-status"
          onChange={(event) => applyStatus(event.target.value as BettingEventStatus | '')}
          value={status}
        >
          <option value="">상태 전체</option>
          {BETTING_EVENT_STATUSES.map((value) => (
            <option key={value} value={value}>
              {STATUS_LABELS[value]}
            </option>
          ))}
        </select>
      </div>

      {/*
        건수. **`totalElements` 다** — S15P21A503-571 이 지운 `최신 이벤트 N개` 는 현재 쪽의
        배열 길이라 서버에 42건이 있어도 8이라고 말하던 값이었다. 조건 바가 생긴 지금은
        "걸러진 결과가 몇 건인가" 가 판단에 쓰이므로 되살린다.
      */}
      {result !== null && (
        <p className="mt-3 text-body-sm text-n-400">
          <span className="text-metric-sm tabular-nums text-navy">{result.totalElements}</span>
          건의 이벤트가 있어요
        </p>
      )}

      <div className="mt-4" aria-live="polite">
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
          /*
            문구를 갈라 쓴다. 필터를 걸어 0건인데 "공개된 이벤트가 없습니다" 라고 하면
            사실과 다르다 — 이벤트는 있고 그 상태가 없을 뿐이다.
          */
          <div className="rounded-lg border border-dashed border-n-400 bg-n-0 py-12 text-center">
            <p className="text-body-sm font-medium text-n-500">
              {status === '' ? '현재 공개된 이벤트가 없습니다.' : '선택한 상태의 이벤트가 없습니다.'}
            </p>
            <p className="mt-1 text-body-sm text-n-400">
              {status === ''
                ? '새로운 이벤트가 열리면 이곳에 표시됩니다.'
                : '다른 상태를 골라 보세요.'}
            </p>
          </div>
        )}
        {result && result.items.length > 0 && (
          <>
            {/*
              `최신 이벤트 N개` 문구가 여기 있었다. 그 N 은 서버가 가진 전체 건수가 아니라
              받아 온 배열의 길이라, 50건이 있어도 20개라고 말하고 있었다. 지우는 쪽을
              택한 것은 **이 자리에 S15P21A503-574 의 검색바가 들어오기 때문**이다.
              전체 건수는 아래 쪽 표시가 대신 말한다.
            */}
            <ul className="space-y-3">
              {result.items.map((event) => (
                <li key={event.id}>
                  <BettingEventCard event={event} hot={event.id === hotId} now={now} />
                </li>
              ))}
            </ul>

            {/* 한 쪽뿐이면 내지 않는다. 늘 비활성인 버튼 두 개는 알려 주는 것이 없다. */}
            {result.totalPages > 1 && (
              <nav
                aria-label="이벤트 목록 쪽 이동"
                className="mt-6 flex items-center justify-center gap-3"
              >
                <button
                  className={PAGE_BUTTON}
                  disabled={page <= 1}
                  onClick={() => goToPage(page - 1)}
                  type="button"
                >
                  이전
                </button>
                <p aria-live="off" className="text-body-sm tabular-nums text-n-500">
                  {page} / {result.totalPages} 쪽
                </p>
                <button
                  className={PAGE_BUTTON}
                  disabled={page >= result.totalPages}
                  onClick={() => goToPage(page + 1)}
                  type="button"
                >
                  다음
                </button>
              </nav>
            )}
          </>
        )}
      </div>
    </section>
  )
}

import { useEffect, useId, useState } from 'react'
import { Link, useParams, useSearchParams } from 'react-router'

import { formatDateTime, remainingTime } from '@/app/datetime'
import { ROUTE_PATHS } from '@/app/routePaths'
import { authAdapter, ConnectedWalletCard, useAuth, useCurrentUserId } from '@/features/auth'
/*
  베팅 화면과 같은 판정·절차를 쓴다. `@/features/bets`(index)가 아니라 파일을 직접 가리키는
  이유는 index 를 거치면 순환이 생기기 때문이다 — `PlaceBetPage` 가 이 feature 의 index 를
  부른다. 아래 두 모듈은 그 index 를 거치지 않으므로 직접 가리켜도 고리가 없다.
*/
import PayoutQuoteLine from '@/features/bets/components/PayoutQuoteLine'
import { useBetSubmission } from '@/features/bets/hooks/useBetSubmission'
import { usePayoutQuote } from '@/features/bets/hooks/usePayoutQuote'
import { formatPoint, resolveBetGate } from '@/features/bets/lib/betAmount'
import { findMyBetStatus } from '@/features/bets/lib/findMyBetStatus'
import type { BetStatus } from '@/features/bets/model/types'
import { publicBettingEventsAdapter } from '@/features/betting-events/adapters/publicBettingEventsAdapter'
import { toDetailError, type DetailError } from '@/features/betting-events/lib/detailError'
import { formatPool } from '@/features/betting-events/lib/odds'
import type { BettingEventDetail } from '@/features/betting-events/model/types'
import {
  aiPanelVisibility,
  AiInfoLink,
  BackToBettingLink,
  BETTING_OPTIONS_ID,
  LiveRelayPanel,
  PregameBriefPanel,
  ResultSummaryPanel,
} from '@/features/game-info'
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

// 잠긴 입력칸은 눈으로도 잠겨 보여야 한다. 배경을 지정해 두면 브라우저 기본 회색 처리가
// 먹지 않아, disabled 만으로는 열려 있는 것과 구분되지 않는다. 값은 위 버튼과 같은 셋이다.
const AMOUNT_INPUT =
  'mt-1 w-full rounded-md border border-n-400 bg-n-0 px-3 py-2 tabular-nums outline-none focus-visible:ring-3 focus-visible:ring-navy focus-visible:ring-offset-2 aria-invalid:border-failed disabled:cursor-not-allowed disabled:bg-n-50 disabled:text-n-300'

const MY_BETS_LINK =
  'rounded-md text-body-sm text-navy-l1 underline outline-none focus-visible:ring-3 focus-visible:ring-navy'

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
        베팅 목록으로
      </Link>
      {/*
        제목과 시각을 한 줄에 둔다 (S15P21A503-653). 마감·시작 시각은 예전에 카드 맨 아래에
        있었는데, "아직 걸 수 있나" 를 알려면 카드 끝까지 내려가야 했다. 상태 뱃지는 카드
        머리에 있어서 둘을 이어 읽으려면 화면을 위아래로 오가야 했다.

        `flex-wrap` 이라 좁은 화면에서는 시각이 제목 아래로 떨어진다.
      */}
      <div className="mt-4 flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
        <h1 id="event-detail-title" className="min-w-0 break-words text-h1">
          {state.kind === 'success' ? state.event.title : '이벤트 상세'}
          {/*
            구장명은 제목 옆에 작은 회색으로 둔다 (S15P21A503-705). 전에는 카드 안 왼쪽 위에서
            기준 시각과 한 줄이었는데, **경기가 어디서 열리는지는 제목의 일부**이지 조회
            시점을 말하는 값이 아니다.

            기준 시각은 그 자리에 남긴다 — 풀과 배당이 **조회 시점의 값**임을 알리는 값이라
            그 숫자들 옆에 있어야 한다 (S15P21A503-653 판단).

            `stadium` 은 수집 잡이 채우기 전이면 `null` 이다. 그때는 아무것도 그리지 않는다.
          */}
          {state.kind === 'success' && state.event.game?.stadium != null && (
            <span className="ml-3 align-middle text-body-sm font-normal text-n-400">
              {state.event.game.stadium}
            </span>
          )}
        </h1>
        {state.kind === 'success' && (
          <EventTiming event={state.event} fetchedAt={state.fetchedAt} />
        )}
      </div>
      {/*
        live region 은 **불러오는 동안에만** 쓴다. 예전에는 성공 카드까지 이 안에 있었지만,
        이제 그 안에 베팅 폼이 들어간다 (S15P21A503-411) — 금액을 한 글자 칠 때마다 검증
        문구가 바뀌고, live region 안이면 보조기술이 그것을 매번 읽는다.
      */}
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
      </div>
      {state.kind === 'success' && (
        <div className="mt-6">
          {/*
            선택지 카드와 금액 카드를 `BettingSection` 이 함께 그린다. 선택은 선택지 카드에
            있고 금액은 금액 카드에 있어, 두 칸이 하나의 `form` 안에 들어가야 한다.

            배당을 보던 자리에서 그대로 고르고 걸 수 있어야 한다 (S15P21A503-411) — 카드 둘이
            세로로 붙어 있으므로 그 조건은 그대로다.
          */}
          <BettingSection event={state.event} fetchedAt={state.fetchedAt} />
          {/*
            AI 정보 영역 셋. 시간 순서(경기 전 → 경기 중 → 경기 후)대로 둔다.

            셋 다 **스스로 조회한다.** 여기서 함께 받아 내려주면 그 조회가 실패할 때 상세
            화면 전체가 실패한다 — 배당과 베팅은 이 정보 없이도 멀쩡해야 한다
            (S15P21A503-323).

            🔴 **무엇을 띄울지는 `aiPanelVisibility` 하나가 정한다** (S15P21A503-656).
            전에는 조건이 세 줄로 흩어져 있었고 상태를 제대로 보지 않아, 정산까지 끝난
            경기에도 순위·전적이 베팅 전과 똑같이 펼쳐져 있었다.

            🔴 **로그인 조건은 패널 안에 있다.** 이 영역만 인증이 필요하고, 비로그인으로
            부르면 401 이 멀쩡한 방문자의 세션을 내린다 (S15P21A503-602). 그래서 안 보이는
            패널은 **그리지 않는다** — 숨긴 것도, 접힌 것도 열기 전에는 요청이 안 나간다.
          */}
          <AiInfoPanels event={state.event} eventId={id} />
        </div>
      )}
    </section>
  )
}

/**
 * 경기 정보 · 실시간 중계 · 경기 결과 요약 (S15P21A503-656).
 *
 * 규칙표는 `features/game-info/lib/aiPanelVisibility.ts` 에 있다. 여기서는 **읽어서 그리기만**
 * 한다 — 조건을 이 파일에 다시 적으면 규칙이 두 곳으로 갈라진다.
 *
 * 🔴 **`game` 이 없으면 상태와 무관하게 셋 다 없다** (S15P21A503-580). `null` 은 관리자가 손으로
 * 만든 이벤트라는 뜻이고, 붙일 경기가 없으니 세 정보는 **영원히 생기지 않는다.** 그래도 그리면
 * 404 를 받아 "아직 준비되지 않았습니다" 로 접히는데, 그 문구는 *기다리면 생긴다*는 뜻이라
 * 사용자가 오지 않을 것을 기다리게 된다. 이 조건이 상태 규칙보다 먼저다.
 */
function AiInfoPanels({ event, eventId }: { event: BettingEventDetail; eventId: string }) {
  if (event.game === null) return null

  const visibility = aiPanelVisibility(event.status)

  return (
    <>
      {visibility.pregame !== 'hidden' && (
        <PregameBriefPanel eventId={eventId} startsCollapsed={visibility.pregame === 'collapsed'} />
      )}
      {visibility.relay !== 'hidden' && (
        <LiveRelayPanel eventId={eventId} startsCollapsed={visibility.relay === 'collapsed'} />
      )}
      {visibility.summary !== 'hidden' && (
        <ResultSummaryPanel
          eventId={eventId}
          startsCollapsed={visibility.summary === 'collapsed'}
        />
      )}
      {/*
        🔴 **취소된 이벤트에는 왜 없는지를 말한다.** 중계와 결과 요약이 통째로 사라지는데
        아무 말이 없으면 "안 뜬 것" 처럼 보인다. 여기서 `"아직 준비되지 않았습니다"` 를 쓰지
        않는 이유는 그것이 *기다리면 생긴다*는 뜻이기 때문이다 — 취소된 경기에는 영원히
        생기지 않는다.
      */}
      {event.status === 'CANCELLED' && (
        <p className="mt-4 rounded-lg border border-n-100 bg-n-0 px-6 py-4 text-body text-n-400">
          취소된 경기입니다. 중계와 결과 요약은 제공되지 않습니다.
        </p>
      )}
      {/*
        왕복을 닫는다 (S15P21A503-706). 위에서 내려보내는 링크만 있고 돌아오는 길이 없으면,
        그 링크가 **사용자를 아래로 버리는 장치**가 된다.
      */}
      <BackToBettingLink status={event.status} />
    </>
  )
}

/**
 * 주소창에서 미리 고른 선택지를 읽는다 (S15P21A503-528).
 *
 * 목록 카드에서 선택지 칸을 누르면 `/events/59?option=0` 로 들어온다. 목록에서 고른 것을
 * 상세에서 또 고르게 하면 같은 선택을 두 번 하는 셈이다.
 *
 * 🔴 **주소창은 사용자가 손댈 수 있는 값이다.** 이벤트에 없는 번호(`?option=9`)나 숫자가
 * 아닌 값을 그대로 믿으면, 없는 선택지가 골라진 것처럼 보이는 채로 제출 버튼이 열린다.
 * 이벤트의 선택지 목록과 대조해 걸러 낸다.
 */
function usePreselectedOption(event: BettingEventDetail): {
  preselected: number | null
  syncToUrl: (optionIndex: number) => void
} {
  const [params, setParams] = useSearchParams()

  const raw = params.get('option')
  const index = raw === null ? Number.NaN : Number(raw)
  const preselected =
    Number.isInteger(index) && event.options.some((option) => option.optionIndex === index)
      ? index
      : null

  /*
    선택이 바뀌면 주소도 따라간다. 안 맞추면 이런 일이 생긴다 —
    `?option=0` 으로 들어와 화면에서 1번으로 바꾸고 새로고침하면 **0번으로 되돌아간다.**
    주소와 화면이 다른 말을 하는 상태다.

    🔴 `replace: true` 다. `push` 면 선택을 누를 때마다 히스토리가 쌓여 **뒤로가기가
    "선택 되돌리기"** 가 된다. 사용자는 목록으로 나가려고 누르는데 선택만 바뀐다.
  */
  const syncToUrl = (optionIndex: number) => {
    const next = new URLSearchParams(params)
    next.set('option', String(optionIndex))
    setParams(next, { replace: true })
  }

  return { preselected, syncToUrl }
}

/** 배당 패널. 고를 수 있는 상황에서만 선택 props 를 넘긴다. */
/**
 * 선택지 카드 (S15P21A503-653). 상태 뱃지 · 경기장 · 기준 시각 · 전체 풀 · 참여 인원과
 * 배당 패널이 한 칸에 들어간다.
 *
 * **금액 입력은 이 카드에 없다.** 팀을 고르는 단계와 금액을 넣는 단계를 카드로 갈랐다 — 한
 * 칸에 다 있을 때는 어디까지가 한 단계인지 보이지 않았다. 걸 수 없는 상태(마감·비로그인·잔액
 * 조회 실패)에서는 **두 번째 카드를 만들지 않고 안내 문장만 남긴다.** 한 줄짜리 문장을 카드로
 * 감싸면 빈 상자만 커진다.
 */
function OptionsCard({
  event,
  fetchedAt,
  selected,
  onSelect,
}: {
  event: BettingEventDetail
  fetchedAt: Date
  selected?: number | null
  onSelect?: (optionIndex: number) => void
}) {
  return (
    // `scroll-mt-20` 은 sticky 헤더가 카드 머리를 덮지 않게 하는 여백이다 (S15P21A503-706).
    <div
      className="relative scroll-mt-20 overflow-hidden rounded-lg border border-n-100 bg-n-0 p-6"
      id={BETTING_OPTIONS_ID}
    >
      {/* 모서리 뱃지는 카드의 p-6 바깥, 오른쪽 위 모서리에 붙는다. 목록 카드와 같은 모양이다. */}
      <BettingEventStatusChip openAsAccent status={event.status} variant="corner" />
      {/* `pr-16` 은 모서리 뱃지의 아랫부분이 덮는 폭이다. 그만큼만 비워 뱃지에 붙인다. */}
      {/* 좁은 화면에서는 나란히 둘 폭이 없다. 쌓지 않으면 왼쪽 줄이 네 줄로 접힌다. */}
      <div className="flex flex-col gap-1 pr-16 sm:flex-row sm:items-start sm:justify-between sm:gap-3">
        <EventMeta fetchedAt={fetchedAt} />
        <EventTotals event={event} />
      </div>
      <EventOddsPanel
        options={event.options}
        totalPool={event.totalPool}
        status={event.status}
        selectedOptionIndex={selected}
        onSelect={onSelect}
      />
      {/*
        AI 정보로 가는 길잡이 (S15P21A503-706). 숫자를 설명하는 ※ 주석 **아래**에 둔다 —
        길잡이는 다음 행동이지 숫자 설명이 아니다.

        `game` 이 없으면 AI 영역 자체가 없다 (S15P21A503-580).
      */}
      {event.game !== null && <AiInfoLink status={event.status} />}
    </div>
  )
}

/**
 * 선택지·배당과 베팅을 함께 그리는 칸.
 *
 * **걸 수 있는지와 막힌 이유를 여기서 정하지 않는다** — 베팅 화면이 쓰는 `resolveBetGate` 를
 * 그대로 부른다. 문구를 따로 쓰면 여기서 본 이유와 `/events/:id/bet` 에서 보는 이유가 갈린다.
 *
 * 판정 시각은 조회 시각(`fetchedAt`)이다. 렌더 중에 `Date.now()` 를 부르면 매 렌더마다 값이
 * 달라져 판정이 스스로 뒤집힌다.
 *
 * **이 화면은 공개 화면이다.** 비로그인 방문자가 실제로 오므로 세 상태를 모두 다룬다.
 * 잔액 조회(인증 API)는 로그인한 사람에게만 나간다.
 */
function BettingSection({ event, fetchedAt }: { event: BettingEventDetail; fetchedAt: Date }) {
  const { status, user } = useAuth()
  const gate = resolveBetGate(event, fetchedAt.getTime())

  if (gate.kind === 'BLOCKED') {
    return (
      <>
        <OptionsCard event={event} fetchedAt={fetchedAt} />
        {/* 바깥 컨테이너가 이미 aria-live 라 여기에 live region 을 겹치지 않는다. */}
        <p className="mt-6 rounded-md bg-n-50 px-4 py-3 text-body-sm text-n-500">{gate.reason}</p>
      </>
    )
  }

  // 조회 중과 비로그인을 뭉치지 않는다. 뭉치면 로그인한 사용자가 새로고침할 때마다
  // "로그인하세요" 가 잠깐 스쳐 지나간다.
  if (status === 'loading') {
    return (
      <>
        <OptionsCard event={event} fetchedAt={fetchedAt} />
        <p className="mt-6 text-body-sm text-n-400">로그인 상태를 확인하는 중입니다…</p>
      </>
    )
  }

  if (user === null) {
    return (
      <>
        <OptionsCard event={event} fetchedAt={fetchedAt} />
        {/*
          배당과 참여 현황은 그대로 보여준다. 여기서 걸 수 있다는 사실만 알리고 고르게 하지
          않는다 — 금액까지 입력시킨 뒤 로그인으로 튕기면 입력한 값이 사라진다.
        */}
        <Link to={ROUTE_PATHS.login} className={`mt-6 inline-block ${BET_CTA}`}>
          로그인하고 베팅하기
        </Link>
      </>
    )
  }

  return <AuthedBetting boundAddress={user.walletAddress} event={event} fetchedAt={fetchedAt} />
}

/**
 * 잔액을 받아 온 뒤에 폼을 연다.
 *
 * **금액 한계와 잔액이 없는 채로 입력창을 열지 않는다** — 베팅 화면이 이벤트와 잔액을 함께
 * 기다리는 것과 같은 이유다. 열어 두면 사용자가 넣을 수 없는 금액을 다 넣고 나서 거절당한다.
 *
 * 이미 참여한 경기인지도 같은 자리에서 함께 묻는다 (S15P21A503-647). **그 조회만은 실패해도
 * 폼을 연다** — 이유는 아래 호출부 주석에 있다.
 */
function AuthedBetting({
  boundAddress,
  event,
  fetchedAt,
}: {
  boundAddress: string
  event: BettingEventDetail
  fetchedAt: Date
}) {
  // BettingSection 이 loading·비로그인을 먼저 걸러낸 뒤에만 이 컴포넌트를 렌더한다.
  const userId = useCurrentUserId()
  const [entry, setEntry] = useState<
    | { kind: 'loading' }
    | { kind: 'ready'; balance: string; existingBetStatus: BetStatus | null }
    | { kind: 'failed' }
  >({
    kind: 'loading',
  })

  useEffect(() => {
    const controller = new AbortController()
    void Promise.all([
      // 잔액은 세션(useAuth)에 없다. AuthUser 에는 잔액이 없고 정본은 GET /users/{userId} 다.
      authAdapter.getMyProfile(userId, controller.signal),
      /*
        이미 참여한 경기인지 여기서 함께 묻는다 (S15P21A503-647). 베팅 화면과 같은 이유로
        폼이 열리기 전에 답이 와 있어야 한다.

        🔴 **이 조회는 거부하지 않는다.** `findMyBetStatus` 가 실패를 삼키고 `null` 을 준다 —
        여기서 거부하면 목록 조회 한 번 실패에 **베팅 자체가 막힌다**("불러오지 못해 지금은
        베팅할 수 없습니다"). 못 찾으면 못 찾은 대로 두고 막지 않는다.
      */
      findMyBetStatus(userId, event.id, controller.signal),
    ]).then(
      ([profile, existingBetStatus]) => {
        if (!controller.signal.aborted) {
          setEntry({ kind: 'ready', balance: profile.pointBalance, existingBetStatus })
        }
      },
      () => {
        if (!controller.signal.aborted) setEntry({ kind: 'failed' })
      },
    )
    return () => controller.abort()
  }, [userId, event.id])

  if (entry.kind !== 'ready') {
    return (
      <>
        <OptionsCard event={event} fetchedAt={fetchedAt} />
        <p className="mt-6 text-body-sm text-n-400">
          {entry.kind === 'failed'
            ? '보유 포인트를 불러오지 못해 지금은 베팅할 수 없습니다. 잠시 후 다시 시도해 주세요.'
            : '보유 포인트를 불러오는 중입니다…'}
        </p>
      </>
    )
  }

  return (
    <InlineBetForm
      boundAddress={boundAddress}
      event={event}
      existingBetStatus={entry.existingBetStatus}
      fetchedAt={fetchedAt}
      pointBalance={entry.balance}
    />
  )
}

/**
 * 이 화면에서 베팅을 끝내는 폼.
 *
 * **선택지는 배당 패널이 받는다.** 라디오 목록을 따로 두면 같은 팀 이름이 한 화면에 두 번
 * 나오고, 배당을 보면서 고른다는 이 화면의 이점이 사라진다.
 *
 * 제출 절차(발급 → 서명 → 접수)와 그 안전장치는 `useBetSubmission` 에 있다 —
 * `/events/:id/bet` 과 **같은 코드**다. 여기서는 그리기만 한다.
 */
function InlineBetForm({
  boundAddress,
  event,
  existingBetStatus,
  fetchedAt,
  pointBalance,
}: {
  boundAddress: string
  event: BettingEventDetail
  existingBetStatus: BetStatus | null
  fetchedAt: Date
  pointBalance: string
}) {
  const inputId = useId()
  const errorId = useId()

  const { preselected, syncToUrl } = usePreselectedOption(event)

  const {
    selected,
    setSelected,
    input,
    setInput,
    balance,
    check,
    reason,
    gate,
    binding,
    isMismatched,
    walletReady,
    submit,
    confirmation,
    busyLabel,
    alreadyPlaced,
    canEditAmount,
    canPress,
    handleSubmit,
  } = useBetSubmission({
    boundAddress,
    event,
    existingBetStatus,
    pointBalance,
    // 화면이 "이 시각 기준" 이라고 적어 둔 값을 그대로 판정에 쓴다. 훅이 자체 시각을 잡으면
    // 화면에 보이는 기준과 마감 판정 기준이 서로 다른 값이 된다.
    now: fetchedAt.getTime(),
    initialOptionIndex: preselected,
  })

  /** 고른 것을 화면과 주소에 함께 반영한다. 둘 중 하나만 바꾸면 새로고침에서 갈라진다. */
  const selectAndSync = (optionIndex: number) => {
    setSelected(optionIndex)
    syncToUrl(optionIndex)
  }

  /*
    베팅 화면(`PlaceBetPage`)과 같은 조건으로 묻는다. `BettingSection` 이 이미 마감을 걸러
    이 폼을 그리지만, 조건을 그쪽에 기대지 않고 여기서 다시 본다 — 두 화면의 호출 조건이
    한 글자도 달라선 안 된다 (S15P21A503-419).
  */
  const quote = usePayoutQuote({
    eventId: event.id,
    optionIndex: selected,
    amount: check.kind === 'VALID' ? check.amount : null,
    isOpen: gate.kind === 'OPEN',
  })

  return (
    <form
      onSubmit={(formEvent) => {
        void handleSubmit(formEvent)
      }}
    >
      <OptionsCard
        event={event}
        fetchedAt={fetchedAt}
        onSelect={selectAndSync}
        selected={selected}
      />

      <div className="mt-4 rounded-lg border border-n-100 bg-n-0 p-6">
        {/*
          지갑 카드를 금액 아래가 아니라 **옆**에 둔다 (S15P21A503-653). 아래에 쌓으면 이 카드가
          세로로 길어져 버튼이 화면 밖으로 밀린다. 좁은 화면에서는 나란히 둘 폭이 없어
          `flex-col` 로 되돌아간다 — 그때는 지금처럼 아래에 붙는다.
        */}
        <div className="flex flex-col gap-4 sm:flex-row">
          <div className="min-w-0 flex-1">
            <div>
              <h2 className="text-h3">얼마나 베팅하실건가요?</h2>
              <label className="mt-3 block text-body-sm font-medium" htmlFor={inputId}>
                걸 포인트 (P)
              </label>
              <input
                aria-describedby={reason === null ? undefined : errorId}
                aria-invalid={reason === null ? undefined : true}
                className={AMOUNT_INPUT}
                // 걸 수 없는 상태에서는 금액도 못 고친다 (S15P21A503-647). 판정은 훅에 있다 —
                // 베팅 화면(`PlaceBetPage`)과 한 글자도 달라선 안 된다.
                disabled={!canEditAmount}
                id={inputId}
                // type="number" 를 쓰지 않는다. 스피너와 지수 표기(1e5)가 붙고, 브라우저가
                // 잘못된 값을 빈 문자열로 바꿔 버려 사용자가 무엇을 입력했는지 알 수 없다.
                inputMode="numeric"
                onChange={(changeEvent) => {
                  setInput(changeEvent.target.value)
                }}
                type="text"
                value={input}
              />
              {/* 색만으로 알리지 않는다 — 문구가 사유를 말한다. */}
              {reason === null ? (
                <p className="mt-1 text-body-sm text-n-400">
                  {formatPoint(event.minBet)} ~ {formatPoint(event.maxBet)} P · 보유{' '}
                  {formatPoint(balance)} P
                </p>
              ) : (
                <p className="mt-1 break-words text-body-sm text-failed" id={errorId} role="alert">
                  {reason}
                </p>
              )}
            </div>

            {/* 금액 바로 아래, 누르기 전에 본다. 전용 베팅 화면도 같은 자리에 같은 것을 그린다. */}
            <div className="mt-4">
              <PayoutQuoteLine state={quote} />
            </div>

            {/*
        왜 잠겼는지를 말한다 (S15P21A503-647). 잠긴 칸만 덩그러니 두면 사용자는 화면이
        고장 난 줄 안다. 문구·톤·링크는 베팅 화면(`PlaceBetPage`)과 같게 둔다 — 같은 사실을
        들어온 경로에 따라 다른 말로 하면 안 된다 (S15P21A503-417).
      */}
            {alreadyPlaced && (
              <div className="mt-4 rounded-md border border-navy bg-n-50 p-4" role="status">
                <p className="break-words text-body-sm font-medium">
                  이미 참여한 경기입니다. 한 경기에 한 번만 걸 수 있습니다.
                </p>
                <Link className={`${MY_BETS_LINK} mt-2 inline-block`} to={ROUTE_PATHS.myBets}>
                  내 참가 내역 보기
                </Link>
              </div>
            )}

            {isMismatched && (
              <div className="mt-4 rounded-md border border-failed bg-failed-bg p-3" role="alert">
                <p className="break-words text-body-sm font-medium text-failed">
                  등록한 지갑과 다른 지갑이 연결되어 있어 베팅할 수 없습니다.
                </p>
              </div>
            )}

            {/* 제출 전 재확인. 값이 다 갖춰졌을 때만 나타난다 — 빈 요약은 무엇이 남았는지 알려주지 못한다. */}
            {confirmation !== null && (
              <div className="mt-4 rounded-md border border-navy bg-n-50 p-4">
                <h3 className="text-body-sm font-medium text-n-400">베팅 내용 확인</h3>
                <dl className="mt-2 space-y-1 text-body">
                  <div className="flex gap-2">
                    <dt className="shrink-0 text-n-400">선택</dt>
                    <dd className="break-words font-medium">{confirmation.option.label}</dd>
                  </div>
                  <div className="flex gap-2">
                    <dt className="shrink-0 text-n-400">금액</dt>
                    <dd className="font-medium tabular-nums">
                      {formatPoint(confirmation.amount)} P
                    </dd>
                  </div>
                </dl>
              </div>
            )}

            {submit.kind === 'failed' && (
              <div className="mt-4 rounded-md border border-failed bg-failed-bg p-3" role="alert">
                <p className="break-words text-body-sm font-medium text-failed">{submit.message}</p>
                {submit.requestId !== undefined && (
                  <p className="mt-1 text-body-sm text-n-400">오류 번호 {submit.requestId}</p>
                )}
              </div>
            )}

            {/*
        접수됨 카드.

        🔴 **success 톤을 쓰지 않는다.** 접수는 끝이 아니라 대기의 시작이고, 초록 배지를 달면
        사용자가 온체인 확정으로 읽는다. 베팅 화면과 같은 pending 토큰을 쓴다.
      */}
            {submit.kind === 'placed' && (
              <div className="mt-4 rounded-md border border-pending bg-pending-bg p-4">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="rounded-full bg-n-0 px-3 py-1 text-body-sm font-medium text-pending">
                    접수됨
                  </span>
                  <p className="text-body font-medium">
                    {formatPoint(submit.receipt.amount)} P 베팅이 접수되었습니다.
                  </p>
                </div>
                {/* 문구는 베팅 화면(`PlaceBetPage`)과 한 글자까지 같게 둔다 — 같은 베팅이 들어온
              경로에 따라 다른 말을 하면 안 된다 (S15P21A503-417). */}
                <dl className="mt-3 space-y-1 text-body-sm">
                  <div className="flex justify-between gap-2">
                    <dt className="text-n-500">지금 쓸 수 있는 잔액</dt>
                    <dd className="font-medium tabular-nums">
                      {formatPoint(submit.receipt.pointBalance)} P
                    </dd>
                  </div>
                  <div className="flex justify-between gap-2">
                    <dt className="text-n-500">묶인 금액</dt>
                    <dd className="font-medium tabular-nums">
                      {formatPoint(submit.receipt.amount)} P
                    </dd>
                  </div>
                </dl>
                <p className="mt-3 break-words text-body-sm text-n-500">
                  온체인 확정은 대기열이 체인에 오른 뒤 정해집니다. 반영에 실패하면 묶인{' '}
                  {formatPoint(submit.receipt.amount)} P 가 풀립니다.
                </p>
                <p className="mt-1 text-body-sm text-n-400">접수 번호 {submit.receipt.id}</p>
                {/*
            위 배당·지분은 조회 시점 값이라 **방금 넣은 참여가 빠져 있다.** 같은 화면에 남아
            있어서 어긋난 숫자가 그대로 보인다. 조용히 다시 불러오지 않는다 — 접수는 아직
            온체인 확정이 아니라 서버 값도 곧바로 바뀌지 않을 수 있고, 숫자만 슬쩍 바뀌면
            사용자는 무엇 때문에 바뀌었는지 모른다.
          */}
                <p className="mt-1 text-body-sm text-n-400">
                  위 배당과 참여 현황은 방금 참여가 반영되기 전 기준입니다.
                </p>
                <Link className={`${MY_BETS_LINK} mt-2 inline-block`} to={ROUTE_PATHS.myBets}>
                  내 참가 내역 보기
                </Link>
              </div>
            )}

            {/*
        지갑이 준비되지 않은 이유를 버튼 위에 둔다. 값을 채우고 나면 시선이 버튼에 가 있다.
        MISMATCHED 는 위에서 이미 알렸다.
      */}
            {!walletReady && !isMismatched && binding !== null && (
              <p className="mt-4 text-body-sm text-n-400">
                {binding.kind === 'NOT_INSTALLED'
                  ? 'MetaMask 가 설치되어 있지 않아 서명할 수 없습니다.'
                  : '베팅에는 지갑 서명이 필요합니다. 옆 카드에서 지갑을 연결해 주세요.'}
              </p>
            )}

            <div className="mt-4 flex items-center gap-3">
              <button className={BET_CTA} disabled={!canPress} type="submit">
                {submit.kind === 'placed'
                  ? '접수 완료'
                  : busyLabel !== null
                    ? busyLabel
                    : submit.kind === 'failed' && submit.canRetry
                      ? '다시 시도'
                      : check.kind === 'VALID'
                        ? `${formatPoint(check.amount)} P 베팅하기`
                        : '베팅하기'}
              </button>
              {/* 진행 중임을 버튼 밖에서도 알린다 — 스크린리더가 버튼 라벨 변화를 놓칠 수 있다. */}
              {busyLabel !== null && <p className="text-body-sm text-n-400">{busyLabel}</p>}
            </div>

            {/*
        지갑 카드는 **필요할 때만** 편다. 이 화면의 주인공은 배당과 선택지이지 지갑이 아니다.
        다만 연결이 안 된 채로 두면 연결할 수단이 화면에 없어 막히므로, 그때는 펴 준다.
      */}
          </div>
          {!walletReady && (
            <div className="sm:w-72 sm:shrink-0">
              <ConnectedWalletCard
                boundAddress={boundAddress}
                note="베팅은 이 지갑으로 서명합니다."
                switchAsAccent
              />
            </div>
          )}
        </div>
      </div>
    </form>
  )
}

/**
 * 마감·시작 시각. **카드 밖 오른쪽 위**에 둔다 (S15P21A503-653).
 *
 * 남은 시간은 `fetchedAt` 기준이라 **1분마다 줄어들지 않는다.** 목록은 `now` 를 흘려보내
 * 살아 움직이지만, 상세는 같은 화면에서 `resolveBetGate` 가 조회 시각으로 판정한다 — 여기만
 * 다른 시계를 쓰면 "0분 남음" 인데 폼은 열려 있는 상태가 만들어진다.
 *
 * 🔴 카운트다운이 0 이 되어도 `status` 를 뒤집지 않는다 (코드 규칙 6).
 */
function EventTiming({ event, fetchedAt }: { event: BettingEventDetail; fetchedAt: Date }) {
  const left = remainingTime(event.displayClosesAt, fetchedAt.getTime())

  return (
    <dl className="flex flex-wrap gap-x-6 gap-y-2 text-body-sm sm:text-right">
      <div>
        <dt className="text-n-400">베팅 마감 시간</dt>
        <dd className="mt-1 font-medium">
          <time dateTime={event.displayClosesAt}>{formatDateTime(event.displayClosesAt)}</time>
          {event.status === 'OPEN' && left.kind === 'remaining' && (
            <span className={`ml-2 tabular-nums ${left.urgent ? 'text-failed' : 'text-n-400'}`}>
              {left.duration} 남음
            </span>
          )}
        </dd>
      </div>
      <div>
        <dt className="text-n-400">경기 시작 시간</dt>
        <dd className="mt-1 font-medium">
          <time dateTime={event.startsAt}>{formatDateTime(event.startsAt)}</time>
        </dd>
      </div>
    </dl>
  )
}

/**
 * 전체 풀과 참여 인원. 카드 오른쪽 위, 상태 뱃지 바로 앞에 붙는다 (S15P21A503-653).
 *
 * 전체 풀은 선택지 칸 아래에 있던 값이다. 거기서는 회색 문구 여럿 사이에 끼여 있었고,
 * **"이 판이 얼마나 큰가" 는 선택지를 보기 전에 알고 싶은 값**이라 머리로 올렸다.
 *
 * 둘 다 빠질 수 있다 — `participantCount` 는 응답에서 빠질 수 있고, 전체 풀은 숫자로 읽히지
 * 않으면 `formatPool` 이 `null` 을 준다. 없는 값은 빼고, 다 없으면 그리지 않는다.
 */
function EventTotals({ event }: { event: BettingEventDetail }) {
  const total = formatPool(event.totalPool)
  const parts = [
    total === null ? null : `전체 ${total} P`,
    event.participantCount === undefined
      ? null
      : `참여 ${event.participantCount.toLocaleString('ko-KR')}명`,
  ].filter((part): part is string => part !== null)

  if (parts.length === 0) return null

  return <p className="shrink-0 text-body-sm text-n-400">{parts.join(' · ')}</p>
}

/**
 * 조회 기준 시각. 카드 왼쪽 위에 둔다 (S15P21A503-653).
 *
 * 원래 카드 맨 아래에 홀로 있었다. 풀과 배당이 **조회 시점의 값이고 자동으로 갱신되지
 * 않는다**는 것을 알리는 값이라, 그 숫자들과 멀리 떨어뜨려 둘 이유가 없다.
 *
 * ⚠️ 구장명은 `S15P21A503-705` 가 **제목 옆으로 옮겼다.** 경기가 어디서 열리는지는 제목의
 * 일부이지 조회 시점을 말하는 값이 아니다.
 */
function EventMeta({ fetchedAt }: { fetchedAt: Date }) {
  return (
    <p className="min-w-0 text-body-sm text-n-400">
      <time dateTime={fetchedAt.toISOString()}>{formatDateTime(fetchedAt)}</time> 기준
    </p>
  )
}

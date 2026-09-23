import { useEffect, useId, useRef, useState } from 'react'
import { Link, useParams, useSearchParams } from 'react-router'

import { formatDateTime, remainingTime } from '@/app/datetime'
import { ROUTE_PATHS } from '@/app/routePaths'
import { authAdapter, ConnectedWalletCard, useAuth, useCurrentUserId } from '@/features/auth'
/*
  `@/features/bets`(index)가 아니라 파일을 직접 가리킨다. index 를 거치면 순환이 생긴다.

  ⚠️ **이유가 바뀌었다** (S15P21A503-728 에서 다시 확인). 전에는 *"`PlaceBetPage` 가 이 feature 의
  index 를 부르기 때문"* 이라고 적혀 있었는데 그 화면을 지웠다. 그런데 고리는 **그대로 남아 있다**
  — `bets/index` 가 `mockBetsAdapter` 를 export 하고, 그 파일이 `@/features/betting-events`
  배럴을 부른다(`mockBetsAdapter.ts:34`). 화면이 사라졌다고 배럴로 되돌리면 고리가 생긴다.

  아래 모듈들은 그 index 를 거치지 않으므로 직접 가리켜도 안전하다.
*/
import BetReceiptCard from '@/features/bets/components/BetReceiptCard'
import PayoutQuoteLine from '@/features/bets/components/PayoutQuoteLine'
import { useBetSubmission } from '@/features/bets/hooks/useBetSubmission'
import { usePayoutQuote } from '@/features/bets/hooks/usePayoutQuote'
import { formatPoint, resolveBetGate } from '@/features/bets/lib/betAmount'
import { findMyBet, isPlacedBet } from '@/features/bets/lib/findMyBet'
import type { MyBet } from '@/features/bets/model/types'
import { publicBettingEventsAdapter } from '@/features/betting-events/adapters/publicBettingEventsAdapter'
import { useEventPolling } from '@/features/betting-events/hooks/useEventPolling'
import { eventDisplayKey } from '@/features/betting-events/lib/eventChanged'
import { eventPollIntervalMs } from '@/features/betting-events/lib/eventPolling'
import { toDetailError, type DetailError } from '@/features/betting-events/lib/detailError'
import { EventCommentsButton } from '@/features/event-comments'
import { formatPool } from '@/features/betting-events/lib/odds'
import { teamNameOf } from '@/features/betting-events/lib/optionLabel'
import { teamColorOf } from '@/features/betting-events/lib/teamColor'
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

/*
  확인 값이 갖춰지면 상자가 되고, 아니면 버튼만 남는 줄.

  **상자는 내용 폭에 맞춰 줄이고 오른쪽에 붙인다**(`w-fit ml-auto`). 카드 폭을 다 쓰면 빈 면이
  넓어 무엇을 눌러야 하는지가 흐려진다 — 마지막으로 보는 것이 "무엇을 얼마에" 와 "누르는 것"
  이라 둘만 묶어 둔다.

  🔴 버튼만 남는 쪽도 `justify-end` 다. 왼쪽에 두면 금액을 다 치는 순간 버튼이 왼쪽에서
  오른쪽으로 **튄다.**
*/
/*
  확인과 실행이 사는 오른쪽 면.

  🔴 **값이 없을 때도 같은 면을 둔다.** 값이 갖춰질 때만 상자를 만들면 왼쪽 입력 묶음과 높이가
  어긋나 버튼이 붕 뜬 것처럼 보였다(2026-09-17 지적). 안이 비는 것이 아니라 **누를 것이 늘
  거기 있는 자리**다 — 값은 갖춰졌을 때만 채운다.

  면 색은 **고른 구단의 색**이다. 테두리를 없애고 색면으로 두면 무엇을 골랐는지가 글자를 읽기
  전에 보인다. 아직 안 골랐으면 `navy` 다.

  🔴 **글자는 흰색이다.** `teamColor.ts` 의 대비표가 **흰 글씨 기준**으로 측정돼 있다 — 그
  조합이 이 색들이 원래 쓰이라고 만들어진 짝이다(KT 21.00 … 한화 3.37). 한화만 AA 미달인 것도
  그 표에 적혀 있고, 원색 유지는 2026-09-16 에 이미 정한 것이다.

  위 여백(`pt-13`)이 아래(`pb-6`)보다 한 줄만큼 크다. 제목이 반달 곡선이 가장 좁아지는 자리에
  걸려 곡선에 끼인 것처럼 보였다 — `베팅 내용 확인` 한 줄 높이(28px)만큼 내려 곡선이 벌어진
  구간으로 옮겼다.

  왼쪽이 사각 입력칸이라 오른쪽은 반달로 둔다. 좁은 화면에서는 위아래로 쌓이므로 그냥 둥근
  모서리로 되돌린다 — 가로로 누운 반달은 쌓였을 때 우스꽝스럽다.

  아래 여백이 `pb-6`(24) 에서 `pb-10`(40) 으로 늘었다 (S15P21A503-801). 버튼이 면의 맨 아래에
  붙어 있었는데, 거기는 반달 곡선이 다시 좁아지는 구간이라 **위 제목에 `pt-13` 을 준 것과 같은
  이유로** 버튼도 곡선에 끼어 보였다. 위(52)보다는 여전히 작다 — 제목 쪽이 더 깊이 물린다.
*/
const BET_PANEL =
  'flex h-full flex-col gap-4 rounded-md bg-navy px-6 pt-13 pb-10 text-n-0 md:rounded-l-full md:rounded-r-lg md:pl-14'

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

  /*
    10초마다 다시 당겨 온다 (S15P21A503-813).

    🔴 **위 effect 의 경로를 타지 않는다.** 그쪽은 실패하면 `setState({ kind: 'error' })` 로
    가는데, 폴링이 그 길을 타면 잠깐 끊긴 것만으로 **보고 있던 상세가 통째로 오류 화면이
    된다.** 여기서는 실패를 되던져 훅이 백오프로 다시 시도하게 하고 화면은 그대로 둔다.

    🔴 **값이 같으면 `setState` 를 하지 않는다.** 그냥 넣으면 10초마다 리렌더가 돌고, 새
    `fetchedAt` 때문에 `event` 객체가 매번 달라져 **바와 숫자가 이유 없이 다시 흐른다.**

    ⚠️ 선택지·금액은 `useBetSubmission` 안의 `useState` 라 여기서 갈아끼워도 안 지워진다 —
    이 컴포넌트는 `id` 로만 `key` 를 받으므로 리렌더일 뿐 언마운트가 아니다.
  */
  useEventPolling({
    enabled: state.kind === 'success',
    intervalMs: () =>
      eventPollIntervalMs('detail', state.kind === 'success' ? state.event.status : null),
    poll: async (signal) => {
      const event = await publicBettingEventsAdapter.getById(id, signal)
      if (signal.aborted) return

      setState((current) => {
        if (current.kind !== 'success') return current
        if (eventDisplayKey(current.event) === eventDisplayKey(event)) return current

        return { kind: 'success', event, fetchedAt: new Date() }
      })
    },
  })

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

          {/*
            댓글은 모달이라 여기서는 버튼 하나만 그린다 (S15P21A503-724). 열림 상태·폴링·
            목록이 전부 그 컴포넌트 안쪽에 있어 이 파일이 더 길어지지 않는다.

            닫혀 있으면 모달이 언마운트되어 **폴링이 아예 안 돈다** — 상세를 연 사람 전부가
            1초마다 부르는 일이 없다.
          */}
          <EventCommentsButton eventId={id} status={state.event.status} />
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
          // 요약 응답에는 팀 정보가 없다. 문단에서 팀 이름 자리를 칠하는 데 쓴다 (-775).
          awayTeam={event.game.awayTeam}
          homeTeam={event.game.homeTeam}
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
          취소된 경기예요. 중계와 결과 요약은 제공되지 않아요.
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
  myOptionIndex,
  showAiLink = true,
}: {
  event: BettingEventDetail
  fetchedAt: Date
  selected?: number | null
  onSelect?: (optionIndex: number) => void
  /** 내가 이미 건 선택지 (S15P21A503-909). 표시 전용 카드에서 그 칸을 채운다. */
  myOptionIndex?: number | null
  /** 길잡이 카드를 이 카드 아래에 그릴지. 마감일 때는 위쪽이 그리므로 꺼 준다 (S15P21A503-742). */
  showAiLink?: boolean
}) {
  return (
    <>
      {/* `scroll-mt-20` 은 sticky 헤더가 카드 머리를 덮지 않게 하는 여백이다 (S15P21A503-706). */}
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
          winningOptionIndex={event.winningOptionIndex}
          selectedOptionIndex={selected}
          onSelect={onSelect}
          myOptionIndex={myOptionIndex}
        />
      </div>
      {showAiLink && <AiInfoLinkSlot event={event} />}
    </>
  )
}

/**
 * AI 정보로 가는 길잡이 (S15P21A503-706). 배당 카드 **밖**에 형제 카드로 둔다
 * (S15P21A503-721) — 안에 있으면 숫자 설명의 연장처럼 읽힌다. 이건 다음 행동이다.
 *
 * `game` 이 없으면 AI 영역 자체가 없다 (S15P21A503-580). **그 가드를 여기 한 번만 적는다** —
 * 마감일 때는 이 카드가 선택지 카드 위로 올라가서 (S15P21A503-742) 부르는 곳이 둘이다.
 */
function AiInfoLinkSlot({ event }: { event: BettingEventDetail }) {
  if (event.game === null) return null

  return <AiInfoLink status={event.status} />
}

/**
 * 내가 건 팀을 글자로 말하는 한 줄 (S15P21A503-909).
 *
 * 선택지 카드는 내가 건 칸을 구단색으로 채우지만 **그건 색이다** — 색만으로 전달하지 않는다
 * (`fe/docs/conventions/coding.md`). 카드에 뱃지를 붙이는 대신 이미 있는 안내 상자에 적는다.
 * 안내가 카드보다 먼저 읽히므로 카드 안에 화면 낭독기용 글자를 또 두지 않는다.
 *
 * 팀 이름은 결과 줄과 같은 `teamNameOf` 로 만든다. 모르는 번호면 아무것도 그리지 않는다.
 */
function MyBetLine({
  event,
  optionIndex,
}: {
  event: BettingEventDetail
  optionIndex: number | null
}) {
  const option = event.options.find((candidate) => candidate.optionIndex === optionIndex)
  if (option === undefined) return null

  return (
    <p className="mt-1 break-words text-body-sm font-medium">
      {teamNameOf(option.label)}에 베팅했어요.
    </p>
  )
}

/**
 * 마감·정산된 경기에서 내가 건 선택지 (S15P21A503-909).
 *
 * 베팅 중인 경기는 `AuthedBetting` 이 진입 조회로 이미 알고 있다. 마감된 경기는 그 길을 타지
 * 않아서 여기서 따로 묻는다.
 *
 * - `userId` 가 `null` 이면 **요청을 보내지 않는다** — 공개 화면이라 비로그인 방문자가 온다.
 * - 답을 기다리는 동안과 실패·못 찾음은 `null` 이다. 카드는 지금처럼 그려지고, 답이 오면 그
 *   칸만 채워진다. 이 조회 때문에 마감 화면을 늦추지 않는다.
 * - 거절된 베팅은 건 것으로 치지 않는다 — 판정은 베팅 폼과 같은 `isPlacedBet` 이다.
 *
 * 답에 누구의 어느 경기였는지를 함께 적어 둔다. 로그아웃하거나 다른 경기로 옮겨 가면 새 답이
 * 오기 전까지 **이전 값을 그리지 않는다.**
 */
function useMyPlacedOption(userId: string | null, eventId: string): number | null {
  const [found, setFound] = useState<{
    userId: string
    eventId: string
    optionIndex: number | null
  } | null>(null)

  useEffect(() => {
    if (userId === null) return
    const controller = new AbortController()
    void findMyBet(userId, eventId, controller.signal).then((bet) => {
      if (controller.signal.aborted) return
      setFound({
        userId,
        eventId,
        optionIndex: bet !== null && isPlacedBet(bet.betStatus) ? bet.optionIndex : null,
      })
    })
    return () => controller.abort()
  }, [userId, eventId])

  if (found === null || found.userId !== userId || found.eventId !== eventId) return null
  return found.optionIndex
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
  // 마감 가지에서만 묻는다. 베팅 중인 경기는 `AuthedBetting` 이 진입 조회로 이미 안다.
  const myOptionIndex = useMyPlacedOption(
    gate.kind === 'BLOCKED' && user !== null ? user.userId : null,
    event.id,
  )

  if (gate.kind === 'BLOCKED') {
    return (
      <>
        {/*
          못 건다는 사실을 **카드보다 먼저** 말한다 (S15P21A503-742). 전에는 선택지 카드 아래
          회색 한 줄이었는데, 배당을 다 내려 읽은 뒤에야 못 건다는 것을 알았다. 이 칸은 성공
          컨테이너의 첫 자식이라 여기가 곧 경기 제목 바로 아래다.

          ⚠️ **빨간 경고 면을 쓰지 않는다.** 마감은 오류가 아니라 사실이고, 빨간 면은 사용자가
          뭘 잘못한 것처럼 읽힌다. 아래 "이미 참여" 안내와 같은 모양으로 둬서 *못 거는 이유*가
          한 종류로 읽히게 한다.

          바깥 컨테이너가 이미 aria-live 라 여기에 live region 을 겹치지 않는다.
        */}
        <div className="rounded-md border border-navy bg-n-50 p-4 text-body-sm font-medium">
          <p>{gate.reason}</p>
          <MyBetLine event={event} optionIndex={myOptionIndex} />
        </div>
        {/*
          `실시간 중계 보기` 길잡이를 안내 바로 아래에 둔다 (S15P21A503-742). 걸 수 없는 경기에서
          다음 할 일은 중계를 보는 것이라, 못 거는 카드를 끝까지 지나친 뒤에 나오면 늦다.

          🔴 **옮기는 것은 길잡이 카드뿐이고 중계 패널은 제자리다.** 패널까지 올리면 이 링크가
          거꾸로 위를 가리키는 버튼이 된다.
        */}
        <AiInfoLinkSlot event={event} />
        <div className="mt-4">
          <OptionsCard
            event={event}
            fetchedAt={fetchedAt}
            myOptionIndex={myOptionIndex}
            showAiLink={false}
          />
        </div>
      </>
    )
  }

  // 조회 중과 비로그인을 뭉치지 않는다. 뭉치면 로그인한 사용자가 새로고침할 때마다
  // "로그인하세요" 가 잠깐 스쳐 지나간다.
  if (status === 'loading') {
    return (
      <>
        <OptionsCard event={event} fetchedAt={fetchedAt} />
        <p className="mt-6 text-body-sm text-n-400">로그인 상태를 확인하는 중이에요…</p>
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
    | { kind: 'ready'; balance: string; existingBet: MyBet | null }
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

        🔴 **이 조회는 거부하지 않는다.** `findMyBet` 이 실패를 삼키고 `null` 을 준다 —
        여기서 거부하면 목록 조회 한 번 실패에 **베팅 자체가 막힌다**("불러오지 못해 지금은
        베팅할 수 없습니다"). 못 찾으면 못 찾은 대로 두고 막지 않는다.
      */
      findMyBet(userId, event.id, controller.signal),
    ]).then(
      ([profile, existingBet]) => {
        if (!controller.signal.aborted) {
          setEntry({ kind: 'ready', balance: profile.pointBalance, existingBet })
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
            ? '보유 포인트를 불러오지 못해 지금은 베팅할 수 없어요. 잠시 후 다시 시도해 주세요.'
            : '보유 포인트를 불러오는 중이에요…'}
        </p>
      </>
    )
  }

  return (
    <InlineBetForm
      boundAddress={boundAddress}
      event={event}
      existingBet={entry.existingBet}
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
  existingBet,
  fetchedAt,
  pointBalance,
}: {
  boundAddress: string
  event: BettingEventDetail
  existingBet: MyBet | null
  fetchedAt: Date
  pointBalance: string
}) {
  const inputId = useId()
  const errorId = useId()

  const { preselected, syncToUrl } = usePreselectedOption(event)

  const {
    selected,
    setSelected,
    selectedOption,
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
    existingBetStatus: existingBet?.betStatus ?? null,
    pointBalance,
    // 화면이 "이 시각 기준" 이라고 적어 둔 값을 그대로 판정에 쓴다. 훅이 자체 시각을 잡으면
    // 화면에 보이는 기준과 마감 판정 기준이 서로 다른 값이 된다.
    now: fetchedAt.getTime(),
    initialOptionIndex: preselected,
  })

  /*
    고른 팀의 구단색. 표시용이라 훅(`useBetSubmission`)에 넣지 않는다 — 그쪽은 돈이 움직이는
    절차이고 이건 글자 색이다. 못 찾으면 `undefined` 이고, 그때는 기본 먹색으로 떨어진다.
  */
  const panelTeamColor =
    selectedOption === undefined ? undefined : teamColorOf(teamNameOf(selectedOption.label))
  const amountCardRef = useRef<HTMLDivElement>(null)

  /** 고른 것을 화면과 주소에 함께 반영한다. 둘 중 하나만 바꾸면 새로고침에서 갈라진다. */
  const selectAndSync = (optionIndex: number) => {
    setSelected(optionIndex)
    syncToUrl(optionIndex)

    /*
      고르고 나면 금액 칸으로 데려간다 (S15P21A503-721). 배당 패널이 화면을 가득 채워서, 고른
      뒤에 스스로 굴려 내려가야 다음 할 일이 보였다.

      `prefers-reduced-motion` 이면 부드럽게 굴리지 않고 즉시 옮긴다 — 저장소의 다른 움직임
      (`useBallFlight`·`EventOddsPanel`)과 같은 판단이다.
    */
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    amountCardRef.current?.scrollIntoView({
      behavior: reduce ? 'auto' : 'smooth',
      /*
        🔴 `'start'` 가 아니라 `'center'` 다. `'start'` 로 두면 위쪽 고정 헤더(`z-sticky`)가
        카드 머리를 덮는다. 가운데로 놓으면 헤더 높이를 몰라도 되고, 아래 입력칸까지 한눈에
        들어온다.
      */
      block: 'center',
    })
  }

  /*
    `BettingSection` 이 이미 마감을 걸러 이 폼을 그리지만, 조건을 그쪽에 기대지 않고 여기서
    다시 본다 (S15P21A503-419) — 위에서 거르는 조건이 바뀌어도 이 조회가 따라 틀어지지 않는다.
  */
  const quote = usePayoutQuote({
    eventId: event.id,
    optionIndex: selected,
    amount: check.kind === 'VALID' ? check.amount : null,
    isOpen: gate.kind === 'OPEN',
  })

  /*
    이미 건 경기에는 **금액을 묻지 않는다** (S15P21A503-742). 전에는 카드를 그대로 두고 입력칸과
    버튼만 잠갔는데, 한 번만 걸 수 있는 경기에서 "얼마나 베팅하실건가요?" 가 그대로 떠 있으면
    사용자는 화면이 고장 난 줄 안다. 카드가 통째로 없어지면서 **견적 줄과 지갑 카드도 함께
    사라진다** — 걸 수 없는 사람에게 "지갑을 연결해 주세요" 는 할 일이 아니다.

    선택지도 읽기 전용이다 (마감 가지와 같다). 골라도 갈 곳이 없어 주소창만 바뀐다.

    🔴 **판정은 훅의 `alreadyPlaced` 를 그대로 쓴다.** 부르는 쪽에서 `existingBet` 의 상태를 다시
    해석하면 `!== 'REJECTED'` 규칙이 두 곳에 적히고, 거절된 베팅을 한쪽만 다르게 센다.

    내가 건 칸(`existingBet.optionIndex`)은 이 가지에서만 카드와 안내 줄로 넘긴다
    (S15P21A503-909). `alreadyPlaced` 가 참이면 `existingBet` 은 비어 있지 않다.

    이번 세션에서 **방금 건** 경우는 여기 걸리지 않는다 — `alreadyPlaced` 는 진입 시 조회한
    값이라 접수 영수증은 아래 폼에서 그대로 뜨고, 선택지는 `canEditAmount` 로 잠긴다
    (S15P21A503-911).
  */
  if (alreadyPlaced) {
    const myOptionIndex = existingBet?.optionIndex ?? null

    return (
      <>
        {/*
          안내가 **카드보다 먼저** 온다 (S15P21A503-898). 전에는 카드 아래였는데, 배당 패널이
          화면 한 판을 다 써서 상세로 바로 들어온 사람은 **스크롤하기 전까지 자기가 이미 건
          경기라는 것을 몰랐다.** 위 마감 가지와 순서를 맞춘 것이기도 하다 — 둘은 "지금 이
          경기에 걸 수 없다" 는 같은 종류의 사실인데 한쪽만 제목 밑에서 읽혔다.

          문구는 서버가 409 로 답할 때 쓰는 것과 같게 둔다(`app/api/client.ts` 의
          `BET_ALREADY_PLACED`) — 같은 사실을 경로에 따라 다른 말로 하면 안 된다
          (S15P21A503-417).
        */}
        <div className="rounded-md border border-navy bg-n-50 p-4" role="status">
          <p className="break-words text-body-sm font-medium">
            이미 참여한 경기예요. 한 경기에 한 번만 걸 수 있어요.
          </p>
          <MyBetLine event={event} optionIndex={myOptionIndex} />
          <Link className={`${MY_BETS_LINK} mt-2 inline-block`} to={ROUTE_PATHS.myBets}>
            내 참가 내역 보기
          </Link>
        </div>
        {/*
          길잡이도 함께 올린다 — 마감 가지와 **완전히 같은 순서**로 둬서 "못 거는 이유 → 다음에
          할 일 → 참고 숫자" 하나만 남긴다.

          🔴 그래서 아래 카드의 `showAiLink` 를 끈다. 안 끄면 길잡이가 **두 번** 그려진다.
        */}
        <AiInfoLinkSlot event={event} />
        <div className="mt-4">
          <OptionsCard
            event={event}
            fetchedAt={fetchedAt}
            myOptionIndex={myOptionIndex}
            showAiLink={false}
          />
        </div>
      </>
    )
  }

  /*
    제출 버튼은 **한 번만 만든다** (S15P21A503-742). 평소에는 남색 면 안 오른쪽 아래에 있고,
    지갑이 불일치일 때는 남색 면이 없어져 **금액 입력 옆**으로 간다. 두 자리에 각각 적으면
    라벨 다섯 갈래와 잠금 조건이 갈라진다.
  */
  /*
    반달 면 아래에 오는 카드(접수 영수증 · 제출 실패)의 윗 여백 (S15P21A503-801).

    🔴 **`md:-my-6` 가 뒤에 오는 것을 24px 끌어올린다.** 그 값은 면이 카드 아래 모서리까지
    나가라고 붙인 것인데, 면의 아래쪽 24px 은 카드의 `p-6` 자리를 빌려 쓰는 것이라 **그 자리를
    다음 형제도 함께 쓴다.** `mt-4`(16) 로는 8px 이 모자라 **반달 아래쪽이 접수 카드 위를
    덮었다.** 40 이면 면의 실제 아래 끝에서 16px 이 남는다.

    지갑이 안 붙은 화면에는 그 음수 여백이 없으므로(`mt-3` 가지) 그대로 둔다.
  */
  const belowPanelGap = walletReady ? 'mt-4 md:mt-10' : 'mt-4'

  const submitButton = (
    <button className={BET_CTA} disabled={!canPress} type="submit">
      {submit.kind === 'placed'
        ? '접수 완료'
        : busyLabel !== null
          ? busyLabel
          : submit.kind === 'failed' && submit.canRetry
            ? '다시 시도'
            : confirmation !== null
              ? '이대로 베팅하기'
              : '베팅하기'}
    </button>
  )

  return (
    <form
      onSubmit={(formEvent) => {
        void handleSubmit(formEvent)
      }}
    >
      {/*
        금액 칸이 잠기면 선택지도 잠근다 (S15P21A503-911). 전에는 `onSelect` 를 늘 넘겨서 **접수를
        마친 뒤에도 다른 팀을 누를 수 있었다** — 요청은 안 나가지만 "베팅 내용 확인" 이 건 적 없는
        팀을 말했다. 조건은 훅의 `canEditAmount` 하나다(접수 완료·진행 중·터미널 실패).

        잠긴 동안 고른 칸은 `myOptionIndex` 로 넘겨 채운 채 둔다 — 진입 시 이미 건 경기와 같은
        모양이다. 진행 중·터미널 실패에서는 아직 "건" 칸이 아니지만, 채움은 고른 칸일 때와 같아
        보이는 것이 달라지지 않는다.
      */}
      <OptionsCard
        event={event}
        fetchedAt={fetchedAt}
        myOptionIndex={canEditAmount ? null : selected}
        onSelect={canEditAmount ? selectAndSync : undefined}
        selected={selected}
      />

      <div className="mt-4 rounded-lg border border-n-100 bg-n-0 p-6" ref={amountCardRef}>
        {/*
          지갑 카드를 금액 아래가 아니라 **옆**에 둔다 (S15P21A503-653). 아래에 쌓으면 이 카드가
          세로로 길어져 버튼이 화면 밖으로 밀린다. 좁은 화면에서는 나란히 둘 폭이 없어
          `flex-col` 로 되돌아간다 — 그때는 지금처럼 아래에 붙는다.
        */}
        <div className="flex flex-col gap-4 sm:flex-row">
          <div className="min-w-0 flex-1">
            {/*
              입력과 견적은 왼쪽, 확인과 실행은 오른쪽에 둔다 (S15P21A503-721). 세로로 쌓으면
              입력칸·안내줄·견적이 카드 폭을 다 쓰면서 길어지고, 정작 눌러야 할 것이 한참 아래로
              밀린다. 오른쪽 칸은 왼쪽 높이에 맞춰 늘어난다(`items-stretch`).

              오른쪽 면은 **카드 모서리까지** 나간다 — `-my-6 -mr-6` 이 카드의 `p-6` 을 상쇄한다.
              색면이 카드 안에 떠 있는 것보다 면이 카드의 한쪽을 차지하는 편이 덩어리로 읽힌다.
              제목(`h2`)을 왼쪽 칸 안으로 넣은 것도 그래서다 — 밖에 두면 면이 그 아래에서만
              시작해 카드 위끝까지 못 간다.

              ⚠️ **지갑 카드가 떠 있으면 빼지 않는다.** 그때는 오른쪽 자리를 그 카드가 쓰므로
              밀어내면 겹친다. 지갑이 연결된 평소에만 모서리까지 간다.

              좁은 화면에서는 위아래로 되돌아간다 — 나란히 둘 폭이 없다.
            */}
            <div
              className={`flex flex-col gap-4 md:flex-row md:items-stretch ${
                walletReady ? 'md:-my-6 md:-mr-6' : 'mt-3'
              }`}
            >
              {/* 입력 묶음은 카드 폭을 다 쓰지 않는다 — 나머지는 오른쪽 면이 가진다. */}
              <div className="min-w-0 flex-1 md:py-6">
                <div>
                  <h2 className="text-h3">얼마나 베팅하실건가요?</h2>
                  <label className="mt-3 block text-body-sm font-medium" htmlFor={inputId}>
                    걸 포인트 (P)
                  </label>
                  {/*
                    지갑이 불일치일 때는 남색 면이 없어져 **버튼이 갈 곳이 여기뿐**이다
                    (S15P21A503-742). 평소에는 입력칸 혼자라 `flex-1` 이 예전의 `w-full` 과
                    같은 폭이 된다 — 모양이 바뀌지 않는다.
                  */}
                  <div className="flex items-start gap-3">
                    <input
                      aria-describedby={reason === null ? undefined : errorId}
                      aria-invalid={reason === null ? undefined : true}
                      className={`${AMOUNT_INPUT} min-w-0 flex-1`}
                      // 걸 수 없는 상태에서는 금액도 못 고친다 (S15P21A503-647).
                      // 판정은 훅에 있다 — 잠그는 조건이 넷이라 화면이 다시 적지 않는다.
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
                    {/* `mt-1` 은 입력칸(`AMOUNT_INPUT`)이 가진 것과 같은 값이다 — 윗변을 맞춘다. */}
                    {isMismatched && <div className="mt-1 shrink-0">{submitButton}</div>}
                  </div>
                  {/* 색만으로 알리지 않는다 — 문구가 사유를 말한다. */}
                  {reason === null ? (
                    <p className="mt-1 text-body-sm text-n-400">
                      {formatPoint(event.minBet)} ~ {formatPoint(event.maxBet)} P · 보유{' '}
                      {formatPoint(balance)} P
                    </p>
                  ) : (
                    <p
                      className="mt-1 break-words text-body-sm text-failed"
                      id={errorId}
                      role="alert"
                    >
                      {reason}
                    </p>
                  )}
                </div>

                {/* 금액 바로 아래, 누르기 전에 본다. 전용 베팅 화면도 같은 자리에 같은 것을 그린다. */}
                <div className="mt-4">
                  <PayoutQuoteLine state={quote} />
                </div>
                {/*
                  🔴 **무승부 고지** (S15P21A503-659). 무승부는 양쪽이 다 틀린 정산이라
                  판돈 전액이 회수된다 (ADR-0012). 이 줄이 없으면 사용자는 그 규칙을
                  **모르는 채로 전액을 잃는다.**

                  ⚠️ **`PayoutQuoteLine` 안에 넣지 않는다.** 그 상자는 금액을 넣기 전
                  (`state.kind === 'idle'`) `null` 을 반환한다 — 규칙은 금액을 정하기
                  **전에** 읽혀야 하므로 사라지는 자리에 둘 수 없다.

                  🔴 **두 번째 문장을 빼지 않는다.** 화면에 이미 있는 "전액" 은 취소 환불
                  ("건 금액이 그대로 돌아와요")뿐이라, 첫 문장만 두면 그 기억과 섞여 반대로
                  읽힐 수 있다. 무승부와 취소를 한 줄 안에서 갈라 놓는 것이 요점이다.

                  색으로 알리지 않는다 (`fe/AGENTS.md`). 빨강(`failed`)은
                  `design-system.md` §1 이 **시스템 오류 전용**으로 못 박았고, 무승부는
                  오류가 아니라 정상 규칙이다. 위 안내줄과 같은 무게로 두고 문장이 말한다.
                */}
                <p className="mt-2 text-body-sm break-words text-n-500">
                  무승부로 확정되면 건 포인트를 전액 잃어요. 전액 환불은 경기가 취소될 때만이에요.
                </p>
              </div>
              {/*
                폭은 **고정이다.** 값이 갖춰질 때 넓히는 것도 해 봤는데, 면이 커지는 만큼 옆
                입력칸이 좁아져 **글자를 읽는 중에 자리가 움직였다** (2026-09-17 되돌림).

                🔴 **지갑이 불일치면 면을 통째로 그리지 않는다** (S15P21A503-742). 확인할 값이
                영영 채워지지 않는 자리라(훅이 `!isMismatched` 일 때만 `confirmation` 을 만든다)
                큰 남색 덩어리만 남는다. 버튼은 위 입력칸 옆으로 간다.
              */}
              {!isMismatched && (
                <div className="md:w-[45%] md:shrink-0">
                  {/*
                  제목은 왼쪽 "얼마나 베팅하실건가요?" 와 같은 위계(`text-h3`)로 둔다 — 카드 안의
                  두 갈래가 나란히 서야 어느 쪽부터 읽어야 할지 헷갈리지 않는다.

                  값은 갖춰졌을 때만 채운다. 실행 버튼은 **늘 있다**(못 누를 때는 잠긴 채로) —
                  그래서 면의 높이가 상태에 따라 튀지 않는다.

                  🔴 버튼 글자에서 금액을 뺐다. 바로 위에 크게 있는데 버튼이 같은 말을 또 하면
                  한 값을 두 번 읽게 된다.
                */}
                  <div
                    className={BET_PANEL}
                    style={
                      panelTeamColor === undefined ? undefined : { backgroundColor: panelTeamColor }
                    }
                  >
                    <h3 className="text-h3">베팅 내용 확인</h3>
                    {confirmation === null ? null : (
                      <dl
                        className="flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-1"
                        role="status"
                      >
                        <dt className="sr-only">선택</dt>
                        {/*
                        🔴 **라벨 문자열을 가공하지 않는다.** 이벤트마다 `SSG` 이기도
                        `한화 이글스 승` 이기도 하다(관리자가 적는 값이다). 화면이 다시 쓰기
                        시작하면 실제로 걸린 것과 다른 말이 나온다 — `teamNameOf` 는 **색을
                        찾을 때만** 쓴다.
                      */}
                        <dd className="text-metric-lg break-words">{confirmation.option.label}</dd>
                        <dt className="sr-only">금액</dt>
                        {/* 구분자는 `|` 글자가 아니라 선이다 — 글자면 스크린리더가 세로줄을 읽는다. */}
                        <dd className="text-metric-lg border-l border-n-0/40 pl-3 tabular-nums">
                          {formatPoint(confirmation.amount)} P
                        </dd>
                      </dl>
                    )}
                    <div className="mt-auto flex flex-wrap items-center justify-end gap-3">
                      {/* 진행 중임을 버튼 밖에서도 알린다 — 스크린리더가 버튼 라벨 변화를 놓칠 수 있다. */}
                      {busyLabel === null ? null : (
                        <p aria-live="polite" className="text-body-sm">
                          {busyLabel}
                        </p>
                      )}
                      {submitButton}
                    </div>
                  </div>
                </div>
              )}
            </div>

            {isMismatched && (
              <div className="mt-4 rounded-md border border-failed bg-failed-bg p-3" role="alert">
                <p className="break-words text-body-sm font-medium text-failed">
                  등록한 지갑과 다른 지갑이 연결되어 있어 베팅할 수 없어요.
                </p>
              </div>
            )}

            {submit.kind === 'failed' && (
              <div
                className={`${belowPanelGap} rounded-md border border-failed bg-failed-bg p-3`}
                role="alert"
              >
                <p className="break-words text-body-sm font-medium text-failed">{submit.message}</p>
              </div>
            )}

            {submit.kind === 'placed' && (
              <div className={belowPanelGap}>
                <BetReceiptCard receipt={submit.receipt} />
              </div>
            )}

            {/*
        지갑이 준비되지 않은 이유를 버튼 위에 둔다. 값을 채우고 나면 시선이 버튼에 가 있다.
        MISMATCHED 는 위에서 이미 알렸다.
      */}
            {!walletReady && !isMismatched && binding !== null && (
              <p className="mt-4 text-body-sm text-n-400">
                {binding.kind === 'NOT_INSTALLED'
                  ? 'MetaMask 가 설치되어 있지 않아 서명할 수 없어요.'
                  : '베팅에는 지갑 서명이 필요해요. 옆 카드에서 지갑을 연결해 주세요.'}
              </p>
            )}

            {/*
        지갑 카드는 **필요할 때만** 편다. 이 화면의 주인공은 배당과 선택지이지 지갑이 아니다.
        다만 연결이 안 된 채로 두면 연결할 수단이 화면에 없어 막히므로, 그때는 펴 준다.
      */}
          </div>
          {!walletReady && (
            /*
              불일치일 때만 넓힌다 (S15P21A503-742). 그때만 카드 안에 **주소 두 개**가 들어가는데,
              42자리 16진수가 `w-72` 에서는 각각 두 줄로 접혀 카드가 옆 칸보다 한참 길어졌다.
              `27rem` 이면 한 줄에 들어가 네 줄이 두 줄이 되고, 카드 높이가 44px 줄어 옆 칸과 맞는다.
              주소가 없는 상태(미설치·미연결)는 접힐 것이 없으므로 그대로 둔다.

              🔴 **`lg` 부터다.** `sm`(640) 에 걸면 900px 안팎에서 왼쪽 입력칸이 240px 까지
              눌려 버튼과 붙는다. 그 구간에서는 주소가 접히더라도 `w-72` 가 낫다.
            */
            <div className={`sm:w-72 sm:shrink-0 ${isMismatched ? 'lg:w-[27rem]' : ''}`}>
              <ConnectedWalletCard
                boundAddress={boundAddress}
                note="베팅은 이 지갑으로 서명해요."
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

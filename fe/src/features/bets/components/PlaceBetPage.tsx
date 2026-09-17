import { useEffect, useId, useState } from 'react'
import { Link, useParams } from 'react-router'

import { ApiError } from '@/app/api/client'
import { toErrorView, type ErrorView } from '@/app/api/errorView'
import { formatDateTime } from '@/app/datetime'
import { eventDetailPath, ROUTE_PATHS } from '@/app/routePaths'
import { authAdapter, ConnectedWalletCard, useAuth, useCurrentUserId } from '@/features/auth'
import { publicBettingEventsAdapter, type BettingEventDetail } from '@/features/betting-events'
import BetReceiptCard from '@/features/bets/components/BetReceiptCard'
import PayoutQuoteLine from '@/features/bets/components/PayoutQuoteLine'
import { useBetSubmission } from '@/features/bets/hooks/useBetSubmission'
import { usePayoutQuote } from '@/features/bets/hooks/usePayoutQuote'
import { formatPoint } from '@/features/bets/lib/betAmount'
import { findMyBetStatus } from '@/features/bets/lib/findMyBetStatus'
import type { BetStatus } from '@/features/bets/model/types'
import { teamNameOf } from '@/features/betting-events/lib/optionLabel'
import { teamColorOf } from '@/features/betting-events/lib/teamColor'

const CARD = 'rounded-lg border border-n-100 bg-n-0 p-6 shadow-raised'

const OPTION_BUTTON =
  'w-full rounded-md border p-4 text-left outline-none focus-visible:ring-3 focus-visible:ring-navy focus-visible:ring-offset-2'
const OPTION_SELECTED = `${OPTION_BUTTON} border-navy bg-navy text-n-0`
const OPTION_IDLE = `${OPTION_BUTTON} border-n-400 bg-n-0 hover:bg-n-50`

// 잠긴 입력칸은 눈으로도 잠겨 보여야 한다. 배경을 지정해 두면 브라우저 기본 회색 처리가
// 먹지 않아, disabled 만으로는 열려 있는 것과 구분되지 않는다. 값은 제출 버튼과 같은 셋이다.
const AMOUNT_INPUT =
  'w-full rounded-md border border-n-400 bg-n-0 px-3 py-2 tabular-nums outline-none focus-visible:ring-3 focus-visible:ring-navy focus-visible:ring-offset-2 aria-invalid:border-failed disabled:cursor-not-allowed disabled:bg-n-50 disabled:text-n-300'

const BACK_LINK =
  'rounded-md text-body-sm text-navy-l1 underline outline-none focus-visible:ring-3 focus-visible:ring-navy'

/*
  확인 값이 갖춰지면 상자가 되고, 아니면 버튼만 남는 줄.

  **상자는 내용 폭에 맞춰 줄이고 오른쪽에 붙인다**(`w-fit ml-auto`). 카드 폭을 다 쓰면 빈 면이
  넓어 무엇을 눌러야 하는지가 흐려진다 — 마지막으로 보는 것이 "무엇을 얼마에" 와 "누르는 것"
  이라 둘만 묶어 둔다.

  🔴 버튼만 남는 쪽도 `justify-end` 다. 왼쪽에 두면 금액을 다 치는 순간 버튼이 왼쪽에서
  오른쪽으로 **튄다.**
*/
const SUBMIT_ROW_IDLE = 'flex items-center justify-end gap-3'
const SUBMIT_ROW_READY =
  'ml-auto flex w-fit flex-wrap items-center justify-end gap-x-5 gap-y-2 rounded-md border border-navy bg-n-50 px-4 py-2'

const SUBMIT_BUTTON =
  'rounded-md bg-lime px-4 py-3 font-medium text-navy outline-none hover:bg-lime-d1 focus-visible:ring-3 focus-visible:ring-navy focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:bg-n-50 disabled:text-n-300'

/** 이벤트와 잔액을 함께 기다린다. 하나만 먼저 그리면 금액 한계 없이 입력창이 열린다. */
type LoadState =
  | { kind: 'loading' }
  | { kind: 'error'; error: ErrorView; retryable: boolean }
  | {
      kind: 'ready'
      event: BettingEventDetail
      pointBalance: string
      /** 이 경기의 내 기존 베팅 상태. 못 찾았거나 조회에 실패했으면 null 이다. */
      existingBetStatus: BetStatus | null
    }

export default function PlaceBetPage() {
  const { id = '' } = useParams()
  const { user } = useAuth()

  // AuthRouteGuard 가 authenticated 만 통과시키므로 user 는 항상 있다. 아래 화면이 훅을
  // 여러 개 쓰는데 훅은 조건부로 부를 수 없어서, 값이 확정된 뒤를 분리했다.
  if (user === null) return null

  // id 가 바뀌면 상태를 새로 만들고 이전 요청을 정리한다 (상세 화면과 같은 방식).
  return <PlaceBetContent boundAddress={user.walletAddress} eventId={id} key={id} />
}

function PlaceBetContent({ boundAddress, eventId }: { boundAddress: string; eventId: string }) {
  const userId = useCurrentUserId()
  const [state, setState] = useState<LoadState>({ kind: 'loading' })

  useEffect(() => {
    const controller = new AbortController()

    void Promise.all([
      publicBettingEventsAdapter.getById(eventId, controller.signal),
      // 잔액은 세션(useAuth)에 없다. AuthUser 에는 잔액이 없고 정본은 GET /users/{userId} 다.
      authAdapter.getMyProfile(userId, controller.signal),
      /*
        🔴 **이 세 번째는 거부하지 않는다** (S15P21A503-647). `Promise.all` 은 하나만
        실패해도 전부 거부하므로, 그냥 더하면 목록 조회 실패에 **베팅 화면 전체가 오류
        화면이 된다.** `findMyBetStatus` 가 안에서 삼키고 `null` 을 준다 — 못 찾으면 못
        찾은 대로 두고 막지 않는다.

        따로 부르지 않고 여기에 합류시키는 이유는 **폼이 열리기 전에 답이 와 있어야**
        하기 때문이다. 나중에 도착하면 그 사이에 금액을 다 입력한 사용자 눈앞에서
        입력칸이 잠긴다.
      */
      findMyBetStatus(userId, eventId, controller.signal),
    ]).then(
      ([event, profile, existingBetStatus]) => {
        if (!controller.signal.aborted) {
          setState({
            kind: 'ready',
            event,
            pointBalance: profile.pointBalance,
            existingBetStatus,
          })
        }
      },
      (cause: unknown) => {
        if (controller.signal.aborted) return
        const status = cause instanceof ApiError ? cause.status : undefined
        const error = toErrorView(cause, '베팅 화면을 불러오지 못했습니다.')
        if (status === 400) error.message = '이벤트 주소가 올바르지 않습니다.'
        if (status === 404) error.message = '이벤트를 찾을 수 없습니다.'
        setState({ kind: 'error', error, retryable: status !== 400 && status !== 404 })
      },
    )

    return () => controller.abort()
  }, [userId, eventId])

  return (
    <section aria-labelledby="place-bet-heading" className="max-w-content space-y-6">
      <div>
        <Link
          className={BACK_LINK}
          to={eventId === '' ? ROUTE_PATHS.events : eventDetailPath(eventId)}
        >
          이벤트로 돌아가기
        </Link>
        <h1 className="mt-4 text-h1" id="place-bet-heading">
          베팅하기
        </h1>
      </div>

      {state.kind === 'loading' ? <p className="text-body text-n-400">불러오는 중입니다…</p> : null}

      {state.kind === 'error' ? (
        <div className={CARD} role="alert">
          <p className="text-body break-words text-failed">{state.error.message}</p>
          {state.error.requestId === undefined ? null : (
            <p className="mt-1 text-body-sm text-n-400">오류 번호 {state.error.requestId}</p>
          )}
          {state.retryable ? (
            <p className="mt-1 text-body-sm text-n-400">잠시 후 다시 시도해 주세요.</p>
          ) : null}
        </div>
      ) : null}

      {state.kind === 'ready' ? (
        <BetForm
          boundAddress={boundAddress}
          event={state.event}
          existingBetStatus={state.existingBetStatus}
          pointBalance={state.pointBalance}
        />
      ) : null}
    </section>
  )
}

function BetForm({
  boundAddress,
  event,
  existingBetStatus,
  pointBalance,
}: {
  boundAddress: string
  event: BettingEventDetail
  existingBetStatus: BetStatus | null
  pointBalance: string
}) {
  const inputId = useId()
  const errorId = useId()

  /*
    상태와 제출 절차는 훅에 있다 (S15P21A503-411). 이벤트 상세 화면이 같은 절차를 쓰는데
    선택지를 고르는 UI 만 다르기 때문에, **갈라지면 안 되는 쪽만** 뽑아 두었다.
    이 화면의 겉모습은 훅으로 옮기기 전과 같다.
  */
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
  } = useBetSubmission({ boundAddress, event, existingBetStatus, pointBalance })

  /*
    견적은 접수 절차 밖의 조회다. `useBetSubmission` 에 넣지 않는다 — 그쪽은 돈이 움직이는
    자리이고 견적은 읽기 전용이라, 섞으면 제출 절차를 읽는 사람이 상관없는 상태까지 따라가야
    한다 (S15P21A503-419).

    `check` 가 VALID 일 때만 묻는다. 범위 밖 금액은 서버가 422 로 답하는데, 그 판정은 이미
    화면이 하고 있다 — 같은 답을 받으려고 왕복하지 않는다.
  */
  const quote = usePayoutQuote({
    eventId: event.id,
    optionIndex: selected,
    amount: check.kind === 'VALID' ? check.amount : null,
    isOpen: gate.kind === 'OPEN',
  })

  /*
    고른 팀의 구단색. 표시용이라 훅(`useBetSubmission`)에 넣지 않는다 — 그쪽은 돈이 움직이는
    절차이고 이건 글자 색이다. 못 찾으면 `undefined` 이고, 그때는 기본 먹색으로 떨어진다.
  */
  const confirmTeamColor =
    confirmation === null ? undefined : teamColorOf(teamNameOf(confirmation.option.label))
  if (gate.kind === 'BLOCKED') {
    return (
      <div className={CARD}>
        <h2 className="text-h4 break-words">{event.title}</h2>
        <p className="mt-3 text-body break-words text-n-400" role="status">
          {gate.reason}
        </p>
        <p className="mt-1 text-body-sm text-n-400">마감 {formatDateTime(event.displayClosesAt)}</p>
      </div>
    )
  }

  return (
    // 좁은 화면에서는 한 칸으로 떨어뜨린다. 3열을 유지하면 375px 에서 입력창이 170px 로
    // 찌그러져 금액을 확인하며 입력할 수 없다.
    <div className="grid gap-6 md:grid-cols-3">
      {/*
        선택지와 금액이 주 작업이라 넓은 쪽(2칸)에 두고, 지갑 확인은 옆(1칸)에 붙인다.
        아래에 두면 값을 채우는 동안 시야에서 벗어난다.
      */}
      <form
        className={`${CARD} space-y-6 md:col-span-2`}
        onSubmit={(formEvent) => {
          void handleSubmit(formEvent)
        }}
      >
        <div>
          <h2 className="text-h4 break-words">{event.title}</h2>
          <p className="mt-1 text-body-sm text-n-400">
            마감 {formatDateTime(event.displayClosesAt)}
          </p>
        </div>

        {/*
          라디오를 쓴다. 버튼 두 개로 만들면 "둘 다 선택 안 됨" 과 "하나만 선택됨" 을
          코드가 지켜야 하지만, 라디오는 같은 name 안에서 구조가 그것을 강제한다.
        */}
        <fieldset>
          <legend className="text-body-sm font-medium">선택지 (하나만)</legend>
          <div className="mt-2 space-y-2">
            {event.options.map((option) => (
              <label
                className={selected === option.optionIndex ? OPTION_SELECTED : OPTION_IDLE}
                key={option.optionIndex}
              >
                <input
                  checked={selected === option.optionIndex}
                  className="sr-only"
                  name="bet-option"
                  // 지난 실패 문구를 지우는 것은 훅의 setSelected 안에 있다.
                  onChange={() => {
                    setSelected(option.optionIndex)
                  }}
                  type="radio"
                  value={option.optionIndex}
                />
                <span className="text-body font-medium break-words">{option.label}</span>
              </label>
            ))}
          </div>
        </fieldset>

        <div>
          <label className="block text-body-sm font-medium" htmlFor={inputId}>
            걸 포인트 (P)
          </label>
          <div className="mt-1">
            <input
              aria-describedby={reason === null ? undefined : errorId}
              aria-invalid={reason === null ? undefined : true}
              className={AMOUNT_INPUT}
              // 걸 수 없는 상태에서는 금액도 못 고친다 (S15P21A503-647). 판정은 훅에 있다 —
              // 상세 화면의 인라인 베팅과 한 글자도 달라선 안 된다.
              disabled={!canEditAmount}
              id={inputId}
              // type="number" 를 쓰지 않는다. 스피너와 지수 표기(1e5)가 붙고, 브라우저가
              // 잘못된 값을 빈 문자열로 바꿔 버려 사용자가 무엇을 입력했는지 알 수 없다.
              inputMode="numeric"
              // isDirty 표시와 실패 문구 정리는 훅의 setInput 안에 있다.
              onChange={(changeEvent) => {
                setInput(changeEvent.target.value)
              }}
              type="text"
              value={input}
            />
          </div>
          {/* 색만으로 알리지 않는다 — 문구가 사유를 말한다. */}
          {reason === null ? (
            <p className="mt-1 text-body-sm text-n-400">
              {formatPoint(event.minBet)} ~ {formatPoint(event.maxBet)} P · 보유{' '}
              {formatPoint(balance)} P
            </p>
          ) : (
            <p className="mt-1 text-body-sm break-words text-failed" id={errorId} role="alert">
              {reason}
            </p>
          )}
        </div>

        {/* 금액 바로 아래, 누르기 전에 본다. 상세 인라인 베팅도 같은 자리에 같은 것을 그린다. */}
        <PayoutQuoteLine state={quote} />

        {/*
          왜 잠겼는지를 말한다 (S15P21A503-647). 잠긴 칸만 덩그러니 두면 사용자는 화면이
          고장 난 줄 안다.

          문구는 서버가 409 로 답할 때 쓰는 것과 같게 둔다(`app/api/client.ts` 의
          `BET_ALREADY_PLACED`) — 같은 사실을 경로에 따라 다른 말로 하면 안 된다. 실패
          문구가 아니므로 붉은 톤을 쓰지 않는다. 다음에 할 일은 자기 참가 내역을 보는 것이라
          링크를 함께 둔다.
        */}
        {alreadyPlaced ? (
          <div className="rounded-md border border-navy bg-n-50 p-4" role="status">
            <p className="text-body-sm font-medium break-words">
              이미 참여한 경기입니다. 한 경기에 한 번만 걸 수 있습니다.
            </p>
            <Link className={`${BACK_LINK} mt-2 inline-block`} to={ROUTE_PATHS.myBets}>
              내 참가 내역 보기
            </Link>
          </div>
        ) : null}

        {isMismatched ? (
          <div className="rounded-md border border-failed bg-failed-bg p-3" role="alert">
            <p className="text-body-sm font-medium break-words text-failed">
              등록한 지갑과 다른 지갑이 연결되어 있어 베팅할 수 없습니다.
            </p>
          </div>
        ) : null}

        {/*
          지갑이 준비되지 않은 이유를 버튼 위에 둔다. 옆 카드에도 같은 사실이 있지만, 값을
          채우고 나면 시선이 버튼에 가 있다. MISMATCHED 는 위에서 이미 알렸다.
        */}
        {!walletReady && !isMismatched && binding !== null ? (
          <p className="text-body-sm text-n-400" role="status">
            {binding.kind === 'NOT_INSTALLED'
              ? 'MetaMask 가 설치되어 있지 않아 서명할 수 없습니다.'
              : '베팅에는 지갑 서명이 필요합니다. 옆 카드에서 지갑을 연결해 주세요.'}
          </p>
        ) : null}

        {submit.kind === 'failed' ? (
          <div className="rounded-md border border-failed bg-failed-bg p-3" role="alert">
            <p className="text-body-sm font-medium break-words text-failed">{submit.message}</p>
            {submit.requestId === undefined ? null : (
              <p className="mt-1 text-body-sm text-n-400">오류 번호 {submit.requestId}</p>
            )}
          </div>
        ) : null}

        {submit.kind === 'placed' ? <BetReceiptCard receipt={submit.receipt} /> : null}

        {/*
          제출 전 재확인과 실행 버튼을 **한 줄에** 둔다 (S15P21A503-721).

          값이 다 갖춰졌을 때만 상자가 생긴다 — 빈 요약을 미리 띄우면 무엇이 남았는지 알려주지
          못한다. 반대로 **버튼은 늘 있다**(못 누를 때는 잠긴 채로). 그래서 상자가 생기고 사라져도
          버튼은 **같은 자리의 같은 element** 다 — 트리를 갈아끼우면 다시 마운트되어 포커스가 날아간다.

          🔴 버튼 글자에서 금액을 뺐다. 바로 왼쪽에 `5,000 P` 가 24px 로 있는데 버튼이 같은 말을
          또 하면 한 값을 두 번 읽게 된다. 값이 안 갖춰졌을 때는 옆에 보여줄 것이 없으므로 그냥
          "베팅하기" 다.
        */}
        <div className={confirmation === null ? SUBMIT_ROW_IDLE : SUBMIT_ROW_READY}>
          {confirmation === null ? null : (
            <h3 className="text-body font-medium text-n-500">베팅 내용 확인</h3>
          )}
          <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
            {confirmation === null ? null : (
              <dl className="flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-1" role="status">
                <dt className="sr-only">선택</dt>
                {/*
                  🔴 **라벨 문자열을 가공하지 않는다.** 이벤트마다 `SSG` 이기도 `한화 이글스 승`
                  이기도 하다(관리자가 적는 값이다). 화면이 다시 쓰기 시작하면 실제로 걸린 것과 다른
                  말이 나온다 — `teamNameOf` 는 **색을 찾을 때만** 쓴다.

                  색을 못 찾으면 `style` 을 아예 걸지 않는다 → 기본 먹색. 관리자 자유 입력·정식명
                  라벨이 그 경우다 (`teamColorOf` 가 `undefined` 를 준다).

                  ⚠️ 한화(#FC4E00)만 이 면 위에서 2.97 로 AA large(3.0) 미달이다. `teamColor.ts` 가
                  같은 상황에서 **원색 유지**를 이미 결정해 두었고(2026-09-16), 근거는 "색이 유일한
                  전달 수단이 아니다" 였다 — 여기서는 글자 자체가 팀 이름이라 그 근거가 그대로 선다.
                */}
                <dd
                  className="text-metric-md break-words"
                  style={confirmTeamColor === undefined ? undefined : { color: confirmTeamColor }}
                >
                  {confirmation.option.label}
                </dd>
                <dt className="sr-only">금액</dt>
                {/* 금액에는 구단색을 쓰지 않는다 — 빨강 계열 구단에서 `failed`(시스템 오류)와 뜻이 부딪힌다. */}
                <dd className="text-metric-md border-l border-n-200 pl-3 tabular-nums">
                  {formatPoint(confirmation.amount)} P
                </dd>
              </dl>
            )}
            <div className="flex items-center gap-3">
              <button className={SUBMIT_BUTTON} disabled={!canPress} type="submit">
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
              {/* 진행 중임을 버튼 밖에서도 알린다 — 스크린리더가 버튼 라벨 변화를 놓칠 수 있다. */}
              {busyLabel === null ? null : (
                <p aria-live="polite" className="text-body-sm text-n-400">
                  {busyLabel}
                </p>
              )}
            </div>
          </div>
        </div>
      </form>

      {/*
        내 정보·충전 화면과 같은 카드다. 세 화면이 확인시키는 것이 똑같다 — 등록한 지갑이
        지금 연결돼 있는지. 각주만 다르다: 베팅은 코인이 나가는 것이 아니라 이 지갑으로
        서명하는 것이다.
      */}
      <ConnectedWalletCard
        boundAddress={boundAddress}
        note="베팅은 이 지갑으로 서명합니다."
        switchAsAccent
      />
    </div>
  )
}

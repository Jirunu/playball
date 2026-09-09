import { useEffect, useId, useRef, useState } from 'react'
import { Link, useParams } from 'react-router'

import { ApiError } from '@/app/api/client'
import { toErrorView, type ErrorView } from '@/app/api/errorView'
import { eventDetailPath, ROUTE_PATHS } from '@/app/routePaths'
import {
  authAdapter,
  ConnectedWalletCard,
  useAuth,
  useCurrentUserId,
  useWalletBinding,
} from '@/features/auth'
import { publicBettingEventsAdapter, type BettingEventDetail } from '@/features/betting-events'
import { betsAdapter } from '@/features/bets/adapters/betsAdapter'
import { checkBetAmount, formatPoint, resolveBetGate } from '@/features/bets/lib/betAmount'
import { toSubmitRequest } from '@/features/bets/lib/toSubmitRequest'
import type { BetIntentRequest, BetReceipt } from '@/features/bets/model/types'
import {
  recoverTypedDataSigner,
  signTypedData,
  WALLET_ERROR_CODES,
  WALLET_ERROR_MESSAGES,
  WalletError,
} from '@/features/wallet'

const CARD = 'rounded-lg border border-n-100 bg-n-0 p-6 shadow-raised'

const OPTION_BUTTON =
  'w-full rounded-md border p-4 text-left outline-none focus-visible:ring-3 focus-visible:ring-navy focus-visible:ring-offset-2'
const OPTION_SELECTED = `${OPTION_BUTTON} border-navy bg-navy text-n-0`
const OPTION_IDLE = `${OPTION_BUTTON} border-n-400 bg-n-0 hover:bg-n-50`

const AMOUNT_INPUT =
  'w-full rounded-md border border-n-400 bg-n-0 px-3 py-2 tabular-nums outline-none focus-visible:ring-3 focus-visible:ring-navy focus-visible:ring-offset-2 aria-invalid:border-failed'

const BACK_LINK =
  'rounded-md text-body-sm text-navy-l1 underline outline-none focus-visible:ring-3 focus-visible:ring-navy'

const CLOSE_FORMATTER = new Intl.DateTimeFormat('ko-KR', {
  dateStyle: 'medium',
  timeStyle: 'short',
  timeZone: 'Asia/Seoul',
})

const SUBMIT_BUTTON =
  'rounded-md bg-lime px-4 py-3 font-medium text-navy outline-none hover:bg-lime-d1 focus-visible:ring-3 focus-visible:ring-navy focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:bg-n-50 disabled:text-n-300'

/**
 * 제출 진행 단계.
 *
 * `isSubmitting` 불리언 하나로 두지 않는다. **세 단계의 안내가 다르다** — "지갑에서 서명해
 * 주세요" 를 발급 중에 띄우면 사용자가 없는 창을 찾는다.
 */
type SubmitState =
  | { kind: 'idle' }
  /** 서명 문서 발급 중. 서버에 저장되는 것이 없다. */
  | { kind: 'issuing' }
  /** 지갑 창이 열려 있다. 여기서 거절해도 아무 일도 일어나지 않는다. */
  | { kind: 'signing' }
  /** 접수 중. **이 단계에서 포인트가 차감된다.** */
  | { kind: 'placing' }
  | { kind: 'placed'; receipt: BetReceipt }
  /** `canRetry` 는 같은 화면에서 다시 눌러 볼 여지가 있는지다. */
  | { kind: 'failed'; message: string; requestId?: string; canRetry: boolean }

/** 다시 눌러도 결과가 같은 오류. 버튼을 열어 두면 사용자가 헛되게 반복한다. */
const TERMINAL_CODES = ['BET_ALREADY_PLACED', 'BET_EVENT_CLOSED', 'NOT_FOUND']

const STEP_LABELS: Record<'issuing' | 'signing' | 'placing', string> = {
  issuing: '서명할 내용을 준비하는 중…',
  signing: '지갑에서 서명해 주세요…',
  placing: '접수하는 중…',
}

/** 이벤트와 잔액을 함께 기다린다. 하나만 먼저 그리면 금액 한계 없이 입력창이 열린다. */
type LoadState =
  | { kind: 'loading' }
  | { kind: 'error'; error: ErrorView; retryable: boolean }
  | { kind: 'ready'; event: BettingEventDetail; pointBalance: string }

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
    ]).then(
      ([event, profile]) => {
        if (!controller.signal.aborted) {
          setState({ kind: 'ready', event, pointBalance: profile.pointBalance })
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
          pointBalance={state.pointBalance}
        />
      ) : null}
    </section>
  )
}

function BetForm({
  boundAddress,
  event,
  pointBalance,
}: {
  boundAddress: string
  event: BettingEventDetail
  pointBalance: string
}) {
  const inputId = useId()
  const errorId = useId()

  const [selected, setSelected] = useState<number | null>(null)
  const [input, setInput] = useState('')
  // 검증 사유를 처음부터 띄우지 않는다. 들어서자마자 빨간 문구가 떠 있으면 사용자가
  // 뭔가 잘못한 것처럼 보인다.
  const [isDirty, setIsDirty] = useState(false)
  const [submit, setSubmit] = useState<SubmitState>({ kind: 'idle' })
  /*
    잔액은 진입 시점 값에 머물지 않는다. 접수 응답이 **차감 후 잔액**을 주므로 그것으로
    갈아탄다 — 차감과 접수가 한 트랜잭션이라 이미 확정된 값이다.

    정본은 여전히 `GET /api/v1/users/{userId}` 다(이 베팅이 거절되면 환불로 다시 늘어난다).
    화면을
    떠났다 돌아오면 다시 읽으므로 여기서는 갱신만 한다.
  */
  const [balance, setBalance] = useState(pointBalance)
  /*
    연속 클릭 래치. **state 로는 막을 수 없다** — 같은 tick 에 들어온 두 번째 클릭은 아직
    갱신되지 않은 렌더의 값을 보고 통과한다(실제로 세 번 눌러 서명 요청이 세 번 나갔다).
    ref 는 즉시 쓰이므로 그 틈이 없다.
  */
  const inFlight = useRef(false)

  // 지갑 카드와 같은 훅을 쓴다. 인스턴스는 둘이지만 같은 accountsChanged 에서 파생되므로
  // 두 표시가 갈라지지 않는다.
  const { binding } = useWalletBinding(boundAddress)

  // 마감은 화면을 여는 순간에 한 번 판정한다. 초 단위로 다시 그리지 않는다 —
  // 카운트다운은 요청받지 않았고, 마감 직전 값은 서버와 컨트랙트가 다시 본다.
  //
  // 렌더 중에 Date.now() 를 부르지 않는다. 매 렌더마다 값이 달라지면 입력 중에 판정이
  // 뒤집혀 폼이 사라질 수 있고, 린터(react/purity)도 그것을 잡는다.
  const [openedAt] = useState(() => Date.now())
  const gate = resolveBetGate(event, openedAt)
  const check = checkBetAmount(input, {
    minBet: event.minBet,
    maxBet: event.maxBet,
    pointBalance: balance,
  })
  const reason = check.kind === 'INVALID' && isDirty ? check.reason : null

  /*
    다른 지갑이 물려 있으면 진행시키지 않는다. 서명은 그 시점의 활성 계정으로 만들어지고,
    바인딩 지갑과 다른 서명은 서버가 400(SIGNATURE_INVALID)으로 막는다 — 지갑 창까지 갔다가
    거절당하는 것보다 여기서 막는 편이 낫다 (충전 화면과 같은 판단, S15P21A503-289).

    연결이 아예 없는 상태(DISCONNECTED)는 막지 않는다 — 지갑을 안 연 사람과 남의 지갑을 연
    사람은 다르고, 서명 요청 시점에 연결이 필요해진다.
  */
  const isMismatched = binding?.kind === 'MISMATCHED'

  if (gate.kind === 'BLOCKED') {
    return (
      <div className={CARD}>
        <h2 className="text-h4 break-words">{event.title}</h2>
        <p className="mt-3 text-body break-words text-n-400" role="status">
          {gate.reason}
        </p>
        <p className="mt-1 text-body-sm text-n-400">
          마감 {CLOSE_FORMATTER.format(new Date(event.displayClosesAt))}
        </p>
      </div>
    )
  }

  const selectedOption = event.options.find((option) => option.optionIndex === selected)

  /*
    서명이 실제로 필요한 단계라 지갑 상태를 좁게 본다. -332 는 MISMATCHED 만 막았지만,
    미설치·미연결 상태에서는 서명 요청 자체가 실패한다 — 누르기 전에 막고 옆 카드로 보낸다.
    binding 이 null 인 동안(조회 중)도 잠근다. "연결 안 됨" 을 먼저 보여줬다가 바뀌면
    사용자가 없는 문제를 걱정한다.
  */
  const walletReady = binding?.kind === 'MATCHED'
  const isBusy = submit.kind === 'issuing' || submit.kind === 'signing' || submit.kind === 'placing'
  const isReady = selectedOption !== undefined && check.kind === 'VALID' && !isMismatched
  /*
    다시 눌러도 결과가 같은 실패(마감·중복 참가)에서는 버튼을 잠근다. 열어 두면 사용자가
    같은 오류를 반복해서 받는다 — 값을 고치면 clearRetryableFailure 가 아니라 화면을
    떠나야 풀리는 종류다.
  */
  const isTerminalFailure = submit.kind === 'failed' && !submit.canRetry
  const canPress =
    isReady && walletReady && !isBusy && submit.kind !== 'placed' && !isTerminalFailure

  /** 값을 고치면 지난 실패 문구를 지운다. 남겨 두면 방금 고친 값이 틀린 것처럼 보인다. */
  const clearRetryableFailure = () => {
    if (submit.kind === 'failed' && submit.canRetry) setSubmit({ kind: 'idle' })
  }

  const handleSubmit = async (formEvent: React.FormEvent) => {
    formEvent.preventDefault()
    setIsDirty(true)

    /*
      진입 시 상태를 한 번 더 확인한다(코드 규칙 8). 버튼 disabled 만으로는 부족하다 —
      React state 갱신 전에 두 번째 클릭이 들어오면 발급·접수가 두 번 나가고, 두 번째는
      논스가 달라 **두 건이 접수된다.** 돈이 두 번 빠지는 종류의 사고다.
    */
    if (inFlight.current || isBusy || submit.kind === 'placed') return
    if (selectedOption === undefined || check.kind !== 'VALID' || !walletReady) return
    inFlight.current = true

    const request: BetIntentRequest = {
      eventId: event.id,
      optionIndex: selectedOption.optionIndex,
      amount: check.amount,
    }

    setSubmit({ kind: 'issuing' })
    try {
      // ① 서명할 문서를 받는다. 아무것도 저장되지 않는다.
      const document = await betsAdapter.createIntent(request)

      // ② 지갑 서명. MATCHED 라 연결 주소가 바인딩 주소와 같다(MATCHED 는 주소를 담지 않는다).
      setSubmit({ kind: 'signing' })
      const signature = await signTypedData(boundAddress, document)

      /*
        서명 창이 열려 있는 사이 MetaMask 에서 계정을 바꿀 수 있다(클릭 두 번이다).
        그 서명은 서버가 400 SIGNATURE_INVALID 로 막으므로 **접수를 보내지 않는다** —
        차감이 일어나지 않는 경로로 남긴다.
      */
      if (recoverTypedDataSigner(document, signature) !== boundAddress.toLowerCase()) {
        setSubmit({
          kind: 'failed',
          message: WALLET_ERROR_MESSAGES.SIGNATURE_ADDRESS_MISMATCH,
          canRetry: true,
        })
        return
      }

      // ③ 접수. 이 호출이 성공하면 포인트가 이미 차감돼 있다.
      setSubmit({ kind: 'placing' })
      const receipt = await betsAdapter.placeBet(toSubmitRequest(request, document, signature))
      setSubmit({ kind: 'placed', receipt })
      // 응답의 잔액이 곧 차감 후 확정값이다. 다시 조회하지 않는다.
      setBalance(receipt.pointBalance)
    } catch (cause) {
      // 서명 취소는 오류가 아니라 선택이다. 빨간 문구 없이 원래 자리로 되돌린다.
      if (cause instanceof WalletError && cause.code === WALLET_ERROR_CODES.SIGNATURE_REJECTED) {
        setSubmit({ kind: 'idle' })
        return
      }

      const view = toErrorView(cause, '베팅을 접수하지 못했습니다.')
      const code = cause instanceof ApiError ? cause.code : undefined

      setSubmit({
        kind: 'failed',
        message: view.message,
        requestId: view.requestId,
        /*
          BET_NONCE_DUPLICATED 는 **발급부터 다시** 받아야 하는 경우이고, 버튼을 다시 누르면
          그렇게 된다(흐름이 ①부터 시작한다). 마감·중복 참가는 다시 눌러도 결과가 같아
          버튼을 잠근다.
        */
        canRetry: code === undefined ? true : !TERMINAL_CODES.includes(code),
      })
    } finally {
      // 성공했어도 푼다. 그 뒤는 submit.kind === 'placed' 가 막는다.
      inFlight.current = false
    }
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
            마감 {CLOSE_FORMATTER.format(new Date(event.displayClosesAt))}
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
                  onChange={() => {
                    setSelected(option.optionIndex)
                    clearRetryableFailure()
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
              id={inputId}
              // type="number" 를 쓰지 않는다. 스피너와 지수 표기(1e5)가 붙고, 브라우저가
              // 잘못된 값을 빈 문자열로 바꿔 버려 사용자가 무엇을 입력했는지 알 수 없다.
              inputMode="numeric"
              onChange={(changeEvent) => {
                setInput(changeEvent.target.value)
                setIsDirty(true)
                clearRetryableFailure()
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

        {isMismatched ? (
          <div className="rounded-md border border-failed bg-failed-bg p-3" role="alert">
            <p className="text-body-sm font-medium break-words text-failed">
              등록한 지갑과 다른 지갑이 연결되어 있어 베팅할 수 없습니다.
            </p>
          </div>
        ) : null}

        {/*
          제출 전 재확인 (Slice 1.4.1). 값이 다 갖춰졌을 때만 나타난다 — 빈 요약을 미리
          띄우면 무엇이 남았는지 알려주지 못한다.

          ⚠️ 실행 버튼은 S15P21A503-333 이 붙인다. 동작하지 않는 버튼이나 "준비 중" 문구를
          지금 두지 않는다.
        */}
        {isReady ? (
          <div className="rounded-md border border-navy bg-n-50 p-4" role="status">
            <h3 className="text-body-sm font-medium text-n-400">베팅 내용 확인</h3>
            <dl className="mt-2 space-y-1 text-body">
              <div className="flex gap-2">
                <dt className="shrink-0 text-n-400">경기</dt>
                <dd className="break-words font-medium">{event.title}</dd>
              </div>
              <div className="flex gap-2">
                <dt className="shrink-0 text-n-400">선택</dt>
                <dd className="break-words font-medium">{selectedOption.label}</dd>
              </div>
              <div className="flex gap-2">
                <dt className="shrink-0 text-n-400">금액</dt>
                <dd className="font-medium tabular-nums">{formatPoint(check.amount)} P</dd>
              </div>
            </dl>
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

        {/*
          접수됨 카드 (S15P21A503-334).

          🔴 **success 톤을 쓰지 않는다.** 접수는 끝이 아니라 대기의 시작이고, 초록 배지를
          달면 사용자가 온체인 확정으로 읽는다. pending 토큰(황토)은 상태 칩이 CANCELLED 에
          쓰는 것과 같은 계열이라 저장소 안에서 뜻이 어긋나지 않는다.
        */}
        {submit.kind === 'placed' ? (
          <div className="rounded-md border border-pending bg-pending-bg p-4" role="status">
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded-full bg-n-0 px-3 py-1 text-body-sm font-medium text-pending">
                접수됨
              </span>
              <p className="text-body font-medium">
                {formatPoint(submit.receipt.amount)} P 베팅이 접수되었습니다.
              </p>
            </div>

            {/*
              두 금액을 나란히 둔다. 차감은 이미 확정됐고(접수와 한 트랜잭션) 결말은 아직인
              중간 상태라, 하나만 보여주면 어느 쪽이든 오해를 만든다.
            */}
            <dl className="mt-3 space-y-1 text-body-sm">
              <div className="flex justify-between gap-2">
                <dt className="text-n-500">확정 잔액</dt>
                <dd className="font-medium tabular-nums">
                  {formatPoint(submit.receipt.pointBalance)} P
                </dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-n-500">확정 대기 금액</dt>
                <dd className="font-medium tabular-nums">
                  {formatPoint(submit.receipt.amount)} P
                </dd>
              </div>
            </dl>

            <p className="mt-3 text-body-sm break-words text-n-500">
              온체인 확정은 대기열이 체인에 오른 뒤 정해집니다. 반영에 실패하면{' '}
              {formatPoint(submit.receipt.amount)} P 가 잔액으로 되돌아옵니다.
            </p>
            {/* 확정·거절 조회가 붙기 전까지 사용자가 이 베팅을 가리킬 수 있는 유일한 값이다. */}
            <p className="mt-1 text-body-sm text-n-400">접수 번호 {submit.receipt.id}</p>
            {/* 지금은 이 링크가 참가 내역으로 가는 유일한 경로다(내비게이션 추가는 별도 결정). */}
            <Link className={`${BACK_LINK} mt-2 inline-block`} to={ROUTE_PATHS.myBets}>
              내 참가 내역 보기
            </Link>
          </div>
        ) : null}

        <div className="flex items-center gap-3">
          <button className={SUBMIT_BUTTON} disabled={!canPress} type="submit">
            {submit.kind === 'placed'
              ? '접수 완료'
              : isBusy
                ? STEP_LABELS[submit.kind]
                : submit.kind === 'failed' && submit.canRetry
                  ? '다시 시도'
                  : check.kind === 'VALID'
                    ? `${formatPoint(check.amount)} P 베팅하기`
                    : '베팅하기'}
          </button>
          {/* 진행 중임을 버튼 밖에서도 알린다 — 스크린리더가 버튼 라벨 변화를 놓칠 수 있다. */}
          {isBusy ? (
            <p aria-live="polite" className="text-body-sm text-n-400">
              {STEP_LABELS[submit.kind]}
            </p>
          ) : null}
        </div>
      </form>

      {/*
        내 정보·충전 화면과 같은 카드다. 세 화면이 확인시키는 것이 똑같다 — 등록한 지갑이
        지금 연결돼 있는지. 각주만 다르다: 베팅은 코인이 나가는 것이 아니라 이 지갑으로
        서명하는 것이다.
      */}
      <ConnectedWalletCard
        boundAddress={boundAddress}
        note="베팅은 이 지갑으로 서명합니다. 가입시 등록한 지갑은 바꿀 수 없습니다."
        switchAsAccent
      />
    </div>
  )
}

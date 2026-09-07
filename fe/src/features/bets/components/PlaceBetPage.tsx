import { useEffect, useId, useState } from 'react'
import { Link, useParams } from 'react-router'

import { ApiError } from '@/app/api/client'
import { toErrorView, type ErrorView } from '@/app/api/errorView'
import { eventDetailPath, ROUTE_PATHS } from '@/app/routePaths'
import { authAdapter, ConnectedWalletCard, useAuth, useWalletBinding } from '@/features/auth'
import { publicBettingEventsAdapter, type BettingEventDetail } from '@/features/betting-events'
import { checkBetAmount, formatPoint, resolveBetGate } from '@/features/bets/lib/betAmount'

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
  const [state, setState] = useState<LoadState>({ kind: 'loading' })

  useEffect(() => {
    const controller = new AbortController()

    void Promise.all([
      publicBettingEventsAdapter.getById(eventId, controller.signal),
      // 잔액은 세션(useAuth)에 없다. AuthUser 에는 잔액이 없고 정본은 GET /me 다.
      authAdapter.getMyProfile(controller.signal),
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
  }, [eventId])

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
    pointBalance,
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
  const isReady = selectedOption !== undefined && check.kind === 'VALID' && !isMismatched

  return (
    // 좁은 화면에서는 한 칸으로 떨어뜨린다. 3열을 유지하면 375px 에서 입력창이 170px 로
    // 찌그러져 금액을 확인하며 입력할 수 없다.
    <div className="grid gap-6 md:grid-cols-3">
      {/*
        선택지와 금액이 주 작업이라 넓은 쪽(2칸)에 두고, 지갑 확인은 옆(1칸)에 붙인다.
        아래에 두면 값을 채우는 동안 시야에서 벗어난다.
      */}
      <div className={`${CARD} space-y-6 md:col-span-2`}>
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
                  onChange={() => setSelected(option.optionIndex)}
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
              }}
              type="text"
              value={input}
            />
          </div>
          {/* 색만으로 알리지 않는다 — 문구가 사유를 말한다. */}
          {reason === null ? (
            <p className="mt-1 text-body-sm text-n-400">
              {formatPoint(event.minBet)} ~ {formatPoint(event.maxBet)} P · 보유{' '}
              {formatPoint(pointBalance)} P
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
      </div>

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

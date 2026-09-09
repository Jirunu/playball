import { useEffect, useId, useState } from 'react'
import { Link, useParams } from 'react-router'

import { ApiError } from '@/app/api/client'
import { toErrorView, type ErrorView } from '@/app/api/errorView'
import { raffleDetailPath, ROUTE_PATHS } from '@/app/routePaths'
import { authAdapter, useCurrentUserId } from '@/features/auth'
import { raffleEventsAdapter } from '@/features/raffle-events/adapters/raffleEventsAdapter'
import { checkEntryQuantity, entryCost } from '@/features/raffle-events/lib/entryAmount'
import { formatMileage } from '@/features/raffle-events/lib/formatMileage'
import { resolveRaffleStage } from '@/features/raffle-events/lib/raffleStage'
import {
  BANNER,
  CARD,
  NUMBER_INPUT,
  PRIMARY_CTA,
  SECONDARY_ACTION,
} from '@/features/raffle-events/lib/styles'
import type { RaffleEvent } from '@/features/raffle-events/model/types'

/** 자주 쓰는 수. 입력창을 채우는 방식이라 값이 두 곳에 담기지 않는다. */
const PRESETS = [1, 5, 10] as const

const PRESET_BUTTON =
  'rounded-md border border-n-400 bg-n-0 px-3 py-2 text-body-sm font-medium tabular-nums outline-none hover:bg-n-50 focus-visible:ring-3 focus-visible:ring-navy focus-visible:ring-offset-2'

type LoadState =
  | { kind: 'loading' }
  | { kind: 'missing' }
  | { kind: 'error'; error: ErrorView }
  /** 이벤트와 잔액을 **함께** 받아야 폼을 그릴 수 있다. 하나만 와도 검증을 못 한다. */
  | { kind: 'ready'; event: RaffleEvent; mileageBalance: string }

type Loaded = { id: string; state: Exclude<LoadState, { kind: 'loading' }> }

/**
 * 응모 투입 화면 (S15P21A503-377).
 *
 * ## 이 티켓이 하는 데까지
 *
 * 엔트리 수를 정하고 **차감될 마일리지를 확인한 뒤** 넣는다. 세 가지가 후속 티켓이다.
 *
 * | 티켓 | 무엇 |
 * |---|---|
 * | S15P21A503-378 | 멱등키를 **투입 의도 단위**로 쥐고 재시도에 같은 값을 보낸다. 연속 클릭 래치. 성공 시 `features/auth` 잔액 동기화 |
 * | S15P21A503-379 | 409 네 갈래·422 를 각각 다른 문구로 가른다 |
 *
 * 지금은 제출할 때마다 새 `requestId` 를 만든다. **재시도가 이중 차감을 만들 수 있는
 * 자리이고, 그것을 없애는 것이 -378 이다.** 여기 그렇게 적어 두는 이유는 이 상태로 오래
 * 남으면 안 되기 때문이다.
 *
 * ## 잔액을 이 feature 에 두지 않는다
 *
 * 정본은 `GET /users/:userId` 이고 `features/auth` 가 읽는다. 여기서는 그 값을 **읽기만**
 * 한다 — 응모 포트에 잔액 조회가 없는 것도 같은 이유다(포트 주석).
 */
export default function RaffleEntryPage() {
  const { id } = useParams<{ id: string }>()
  const userId = useCurrentUserId()
  const [loaded, setLoaded] = useState<Loaded | null>(null)
  const [openedAt] = useState(() => Date.now())

  useEffect(() => {
    if (id === undefined) return

    const controller = new AbortController()

    /*
      이벤트와 잔액을 함께 읽는다. **잔액은 세션(`useAuth`)에 없다** — `AuthUser` 에는
      잔액이 없고 정본은 `GET /users/:userId` 다(인출·베팅 화면도 같은 이유로 프로필을
      함께 읽는다). 응모 포트에 잔액 조회를 두지 않은 것도 같은 판단이다.
    */
    void Promise.all([
      raffleEventsAdapter.getOne(id, controller.signal),
      authAdapter.getMyProfile(userId, controller.signal),
    ])
      .then(([event, profile]) => {
        setLoaded({
          id,
          state: { kind: 'ready', event, mileageBalance: profile.mileageBalance },
        })
      })
      .catch((cause: unknown) => {
        if (cause instanceof DOMException && cause.name === 'AbortError') return
        if (cause instanceof ApiError && cause.status === 404) {
          setLoaded({ id, state: { kind: 'missing' } })
          return
        }
        setLoaded({
          id,
          state: { kind: 'error', error: toErrorView(cause, '이벤트를 불러오지 못했습니다.') },
        })
      })

    return () => {
      controller.abort()
    }
  }, [id, userId])

  // 렌더 중 파생. effect 로 만들면 렌더가 연쇄되고, 이동 직후 이전 이벤트가 한 프레임 남는다.
  const state: LoadState =
    id === undefined
      ? { kind: 'missing' }
      : loaded === null || loaded.id !== id
        ? { kind: 'loading' }
        : loaded.state

  return (
    <section aria-labelledby="raffle-entry-title" aria-live="polite">
      <p className="text-body-sm font-medium text-n-400">응모 이벤트</p>
      <h1 className="mt-1 text-h1" id="raffle-entry-title">
        마일리지 넣기
      </h1>

      <div className="mt-6">
        {state.kind === 'loading' && (
          <p className="py-12 text-center text-body-sm text-n-400">불러오는 중…</p>
        )}

        {state.kind === 'missing' && (
          <div className={`${CARD} text-center`}>
            <p className="text-body-sm font-medium text-n-500">이벤트를 찾을 수 없습니다.</p>
            <Link className={`${SECONDARY_ACTION} mt-4`} to={ROUTE_PATHS.raffles}>
              응모 목록으로
            </Link>
          </div>
        )}

        {state.kind === 'error' && (
          <div className={`${CARD} text-center`}>
            <p className="break-words text-body-sm text-failed">{state.error.message}</p>
            {state.error.requestId === undefined ? null : (
              <p className="mt-1 break-all text-body-sm text-failed">
                오류 번호: {state.error.requestId}
              </p>
            )}
            <Link className={`${SECONDARY_ACTION} mt-4`} to={ROUTE_PATHS.raffles}>
              응모 목록으로
            </Link>
          </div>
        )}

        {state.kind === 'ready' && (
          <EntrySection event={state.event} mileageBalance={state.mileageBalance} now={openedAt} />
        )}
      </div>
    </section>
  )
}

function EntrySection({
  event,
  mileageBalance,
  now,
}: {
  event: RaffleEvent
  mileageBalance: string
  now: number
}) {
  const stage = resolveRaffleStage(event, now)

  /*
    투입할 수 없는 판이면 폼을 아예 그리지 않는다.

    ⚠️ **여기 문구는 임시다.** S15P21A503-379 가 시작 전 / 마감 / 추첨 완료를 각각 다른
    문구로 가르고 서버 409·422 도 함께 맡는다. 지금 한 줄로 뭉쳐 두는 것은 이 티켓만
    머지된 상태에서 **마감된 이벤트에 폼이 열리는 것을 막기 위해서**다.
  */
  if (stage !== 'OPEN') {
    return (
      <div className={CARD}>
        <h2 className="break-words text-h2 text-navy">{event.title}</h2>
        <p className={`${BANNER.neutral} mt-4`}>지금은 이 이벤트에 응모할 수 없습니다.</p>
        <Link className={`${SECONDARY_ACTION} mt-4`} to={raffleDetailPath(event.id)}>
          이벤트 상세로
        </Link>
      </div>
    )
  }

  return <EntryForm event={event} mileageBalance={mileageBalance} />
}

/** 제출 진행 상태. 성공 화면과 실패 문구가 서로 다른 자리를 쓴다. */
type SubmitState =
  | { kind: 'idle' }
  | { kind: 'submitting' }
  | { kind: 'done'; spentMileage: string; myEntries: number }
  | { kind: 'failed'; error: ErrorView }

function EntryForm({ event, mileageBalance }: { event: RaffleEvent; mileageBalance: string }) {
  const inputId = useId()
  const errorId = useId()
  const [input, setInput] = useState('1')
  // 들어서자마자 빨간 문구가 떠 있으면 사용자가 뭔가 잘못한 것처럼 보인다.
  const [isDirty, setIsDirty] = useState(false)
  const [submit, setSubmit] = useState<SubmitState>({ kind: 'idle' })

  const limits = { entryPrice: event.entryPrice, mileageBalance }
  const check = checkEntryQuantity(input, limits)
  const reason = check.kind === 'INVALID' && isDirty ? check.reason : null
  const isBusy = submit.kind === 'submitting'

  const handleSubmit = (formEvent: React.FormEvent) => {
    formEvent.preventDefault()
    setIsDirty(true)

    // 버튼이 disabled 라도 Enter 로 submit 될 수 있어 여기서 한 번 더 본다.
    if (check.kind !== 'VALID' || isBusy || submit.kind === 'done') return

    setSubmit({ kind: 'submitting' })
    void raffleEventsAdapter
      .createEntry({
        raffleEventId: event.id,
        /*
          🔴 **제출할 때마다 새로 만든다 — 재시도가 이중 차감을 만들 수 있다.**
          멱등키는 "한 번의 사용자 의도" 에 붙는 값이라 실패 후 재시도에는 **같은 값**을
          보내야 한다. 그 수명 관리가 S15P21A503-378 이다.
        */
        requestId: crypto.randomUUID(),
        quantity: check.quantity,
      })
      .then((receipt) => {
        setSubmit({
          kind: 'done',
          spentMileage: receipt.spentMileage,
          myEntries: receipt.myEntries,
        })
      })
      .catch((cause: unknown) => {
        // 원인별 문구 분기는 S15P21A503-379 가 맡는다. 여기서는 서버 문구를 그대로 낸다.
        setSubmit({ kind: 'failed', error: toErrorView(cause, '응모하지 못했습니다.') })
      })
  }

  if (submit.kind === 'done') {
    return <EntryDone event={event} myEntries={submit.myEntries} spent={submit.spentMileage} />
  }

  return (
    <>
      <div className={CARD}>
        <h2 className="break-words text-h2 text-navy">{event.title}</h2>
        <p className="mt-2 text-body-sm text-n-400">
          상품 <span className="font-medium text-n-500">{event.prize.name}</span> · 당첨{' '}
          {event.prize.quantity}명
        </p>
        <p className="mt-4 text-body-sm text-n-400">
          1엔트리{' '}
          <span className="text-metric-sm tabular-nums text-navy">
            {formatMileage(event.entryPrice)} M
          </span>
        </p>
      </div>

      <form className={`${CARD} mt-4`} onSubmit={handleSubmit}>
        <h2 className="text-h4">넣을 엔트리 수</h2>

        {/* 프리셋은 입력창을 채운다. 값을 두 곳에 담으면 어느 쪽이 나가는지 모호해진다. */}
        <div className="mt-3 flex flex-wrap gap-2">
          {PRESETS.map((preset) => (
            <button
              className={PRESET_BUTTON}
              key={preset}
              onClick={() => {
                setInput(String(preset))
                setIsDirty(true)
              }}
              type="button"
            >
              {preset}개
            </button>
          ))}
        </div>

        <div className="mt-4">
          <label className="block text-body-sm font-medium" htmlFor={inputId}>
            직접 입력 (개)
          </label>
          <div className="mt-1">
            <input
              aria-describedby={reason === null ? undefined : errorId}
              aria-invalid={reason === null ? undefined : true}
              className={NUMBER_INPUT}
              disabled={isBusy}
              id={inputId}
              // type="number" 를 쓰지 않는다. 스피너와 지수 표기(1e5)가 붙고, 브라우저가
              // 잘못된 값을 빈 문자열로 바꿔 버려 사용자가 무엇을 입력했는지 알 수 없다.
              inputMode="numeric"
              onChange={(changeEvent) => {
                setInput(changeEvent.target.value)
                setIsDirty(true)
                // 값을 고치면 지난 실패 문구를 지운다. 남겨 두면 방금 고친 값이 틀린 것처럼 보인다.
                if (submit.kind === 'failed') setSubmit({ kind: 'idle' })
              }}
              type="text"
              value={input}
            />
          </div>
          {/* 색만으로 알리지 않는다 — 문구가 사유를 말한다. */}
          {reason === null ? (
            <p className="mt-1 text-body-sm text-n-400">보유 {formatMileage(mileageBalance)} M</p>
          ) : (
            <p className="mt-1 break-words text-body-sm text-failed" id={errorId} role="alert">
              {reason}
            </p>
          )}
        </div>

        {/*
          차감액 미리보기. **검증을 통과하지 못한 값에도 보여준다** — 얼마가 드는지는
          살 수 있는지와 별개이고, 모자란 사용자에게 "얼마가 필요한지" 를 알려야 한다.
        */}
        <dl className="mt-4 flex items-baseline justify-between gap-2">
          <dt className="text-body-sm text-n-400">차감될 마일리지</dt>
          <dd className="text-metric-md tabular-nums text-navy">
            {formatMileage(previewCost(event.entryPrice, input))} M
          </dd>
        </dl>

        {submit.kind === 'failed' && (
          <div className={`${BANNER.failed} mt-4`} role="alert">
            <p className="break-words font-medium">{submit.error.message}</p>
            {submit.error.requestId === undefined ? null : (
              <p className="mt-1 break-all">오류 번호: {submit.error.requestId}</p>
            )}
          </div>
        )}

        <button
          className={`${PRIMARY_CTA} mt-4`}
          disabled={check.kind !== 'VALID' || isBusy}
          type="submit"
        >
          {isBusy ? '응모하는 중…' : '응모하기'}
        </button>
      </form>
    </>
  )
}

/**
 * 미리보기용 차감액. 입력이 숫자가 아니면 0 을 보여준다 — 지난 값을 남겨 두면 지금 입력에
 * 대한 금액으로 읽힌다.
 */
function previewCost(entryPrice: string, raw: string): string {
  const trimmed = raw.trim()
  if (!/^\d+$/.test(trimmed)) return '0'

  const quantity = BigInt(trimmed)
  if (quantity > BigInt(Number.MAX_SAFE_INTEGER)) return '0'

  return entryCost(entryPrice, Number(quantity))
}

/**
 * 투입 성공.
 *
 * 🔴 **"내역에서 확인하세요" 라고 말하지 않는다.** ADR-0008 이 마일리지 차감 원장을 두지
 * 않기로 해서 **나간 쪽이 남는 곳이 없다** — 지갑 내역에는 포인트만 있고, 마일리지 탭은
 * 적립만 보여준다. 그래서 응답값과 상세 화면으로 확인시킨다.
 */
function EntryDone({
  event,
  myEntries,
  spent,
}: {
  event: RaffleEvent
  myEntries: number
  spent: string
}) {
  return (
    <div className={CARD} role="status">
      <div className="flex flex-wrap items-center gap-2">
        <span className="rounded-full bg-success-bg px-3 py-1 text-body-sm font-medium text-success">
          응모 완료
        </span>
        <p className="text-body font-medium">{formatMileage(spent)} M 을 넣었습니다.</p>
      </div>

      <dl className="mt-4 flex items-baseline justify-between gap-2">
        <dt className="text-body-sm text-n-400">이 이벤트에 넣은 총 엔트리</dt>
        <dd className="text-metric-md tabular-nums text-navy">{myEntries}</dd>
      </dl>

      <Link className={`${SECONDARY_ACTION} mt-4`} to={raffleDetailPath(event.id)}>
        이벤트 상세로
      </Link>
    </div>
  )
}

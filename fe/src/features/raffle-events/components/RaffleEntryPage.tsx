import { useEffect, useId, useRef, useState } from 'react'
import { Link, useParams } from 'react-router'

import { ApiError } from '@/app/api/client'
import { toErrorView, type ErrorView } from '@/app/api/errorView'
import { raffleDetailPath, raffleResultPath, ROUTE_PATHS } from '@/app/routePaths'
import { authAdapter, useCurrentUserId } from '@/features/auth'
import { raffleEventsAdapter } from '@/features/raffle-events/adapters/raffleEventsAdapter'
import { checkEntryQuantity, entryCost } from '@/features/raffle-events/lib/entryAmount'
import {
  describeInsufficientMileage,
  describeRequestIdConflict,
  describeStageBlock,
  type BlockAction,
  type EntryBlock,
} from '@/features/raffle-events/lib/entryBlock'
import {
  entryIntentKey,
  resolveEntryIntent,
  type EntryIntent,
} from '@/features/raffle-events/lib/entryRequestId'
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

const DATE_FORMATTER = new Intl.DateTimeFormat('ko-KR', {
  dateStyle: 'medium',
  timeStyle: 'short',
})

/*
  ⚠️ `RaffleCard` · `RaffleDetailPage` 에 같은 두 함수가 있다. 이 feature 안에서 **세 번째
  사본**이다. 묶을 만하지만 그 둘은 다른 티켓(-375 · -376)의 파일이라 이 티켓에서 건드리지
  않는다 — 정리는 별도로 다룬다(결과 문서에 남겼다).
*/
function formatDate(value: string): string {
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? '확인 필요' : DATE_FORMATTER.format(date)
}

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
 * 응모 투입 화면 (S15P21A503-377 · -378).
 *
 * ## 돈이 움직이는 화면이다
 *
 * 마일리지 차감이 **응답 시점에 이미 확정된다** — 충전·인출과 달리 체인을 기다리지 않는다.
 * 그래서 아래 셋이 이 파일의 핵심이고, 하나라도 빠지면 사용자가 두 번 잃는다 (`-378`).
 *
 *   ① **멱등키를 투입 의도 단위로 쥔다** — 재시도에 같은 키를 보낸다(`lib/entryRequestId.ts`)
 *   ② **연속 클릭 래치** — `useRef` 로 즉시 잠근다. state 로는 같은 tick 을 못 막는다
 *   ③ **재시도를 잔액으로 막지 않는다** — 앞선 시도가 이미 성공했을 수 있다
 *
 * ## 남은 것
 *
 * 409 네 갈래(시작 전·마감·추첨 완료·멱등키 충돌)와 422 를 각각 다른 문구로 가르는 것은
 * **S15P21A503-379** 다. 지금은 서버 문구를 그대로 낸다.
 *
 * ## 잔액을 이 feature 에 두지 않는다
 *
 * 정본은 `GET /users/:userId` 다. 여기서는 진입할 때 **읽기만** 하고, 성공 후에는 응답이 준
 * `myMileageBalance` 를 그린다 — 재조회하지 않는다. 응모 포트에 잔액 조회가 없는 것도 같은
 * 판단이다(포트 주석).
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
  // 넣을 수 없는 판이면 폼을 아예 그리지 않는다. 채워 넣고 나서 거절당하는 것보다 낫다.
  const block = describeStageBlock(stage, formatDate(event.opensAt))

  if (block !== null) {
    return (
      <div className={CARD}>
        <h2 className="break-words text-h2 text-navy">{event.title}</h2>
        <BlockNotice block={block} eventId={event.id} />
      </div>
    )
  }

  return <EntryForm event={event} mileageBalance={mileageBalance} />
}

/**
 * 차단 안내 한 벌. **색만으로 알리지 않는다** — 문구가 반드시 함께 있다.
 *
 * 톤은 `EntryBlock` 이 정하고 클래스는 여기서 고른다. 순수함수가 Tailwind 클래스를 알면
 * 디자인이 바뀔 때 순수함수를 고쳐야 한다.
 */
function BlockNotice({ block, eventId }: { block: EntryBlock; eventId: string }) {
  return (
    <div className="mt-4">
      <div className={BANNER[block.tone]} role="status">
        <p className="break-words font-medium">{block.message}</p>
        {block.hint !== null && <p className="mt-1 break-words">{block.hint}</p>}
      </div>
      <BlockLink action={block.action} eventId={eventId} />
    </div>
  )
}

function BlockLink({ action, eventId }: { action: BlockAction; eventId: string }) {
  switch (action) {
    case 'none':
      return null
    case 'detail':
      return (
        <Link className={`${SECONDARY_ACTION} mt-4`} to={raffleDetailPath(eventId)}>
          이벤트 상세로
        </Link>
      )
    case 'result':
      return (
        <Link className={`${SECONDARY_ACTION} mt-4`} to={raffleResultPath(eventId)}>
          추첨 결과 확인
        </Link>
      )
    case 'events':
      /* 🔴 충전이 아니라 예측 이벤트다. 마일리지는 충전으로 생기지 않는다. */
      return (
        <Link className={`${SECONDARY_ACTION} mt-4`} to={ROUTE_PATHS.events}>
          예측 이벤트 보러 가기
        </Link>
      )
  }
}

/** 제출 진행 상태. 성공 화면과 실패 문구가 서로 다른 자리를 쓴다. */
type SubmitState =
  | { kind: 'idle' }
  | { kind: 'submitting' }
  /** 응답이 준 값 그대로. 이 셋이면 재조회 없이 결과를 다 그릴 수 있다. */
  | { kind: 'done'; spentMileage: string; myMileageBalance: string; myEntries: number }
  /**
   * `intentKey` 를 함께 들고 있는다. **재시도 판정을 렌더 중에 해야 하는데** `useRef` 를
   * 렌더에서 읽으면 React 가 갱신을 보장하지 않는다(린터 `react(refs)`). 키를 상태에 담으면
   * 그 문제 없이 지금 입력과 대조할 수 있다.
   */
  | { kind: 'failed'; error: ErrorView; intentKey: string }
  /**
   * 넣을 수 없는 상태로 판정됐다(409·422). **`failed` 와 갈라 둔다** — 이쪽은 시스템 오류가
   * 아니라 정상적인 거절이라 톤도 다음 행동도 다르다. 폼을 닫고 안내만 남긴다.
   */
  | { kind: 'blocked'; block: EntryBlock }

function EntryForm({ event, mileageBalance }: { event: RaffleEvent; mileageBalance: string }) {
  const inputId = useId()
  const errorId = useId()
  const [input, setInput] = useState('1')
  // 들어서자마자 빨간 문구가 떠 있으면 사용자가 뭔가 잘못한 것처럼 보인다.
  const [isDirty, setIsDirty] = useState(false)
  const [submit, setSubmit] = useState<SubmitState>({ kind: 'idle' })

  /*
    쥐고 있는 멱등키. **`useState` 가 아니라 `useRef` 다** — 화면에 그려지지 않는 값이라
    상태로 두면 키를 새로 만들 때마다 렌더가 한 번 더 돈다.
  */
  const intentRef = useRef<EntryIntent | null>(null)

  /*
    연속 클릭 래치 (코드 규칙 8). **state 로는 막을 수 없다** — 같은 tick 에 들어온 두 번째
    클릭은 아직 갱신되지 않은 렌더의 값을 보고 통과한다. ref 는 즉시 쓰이므로 그 틈이 없다.
    베팅 제출(`useBetSubmission`)이 실제로 세 번 나갔던 자리와 같은 방어다.
  */
  const inFlight = useRef(false)

  const limits = { entryPrice: event.entryPrice, mileageBalance }
  const check = checkEntryQuantity(input, limits)
  const reason = check.kind === 'INVALID' && isDirty ? check.reason : null
  const isBusy = submit.kind === 'submitting'

  /*
    🔴 **재시도는 잔액으로 막지 않는다.**

    앞선 시도가 서버에 도달해 이미 차감이 끝났을 수 있다. 그때 잔액은 0 인데, 화면이 "잔액
    부족" 으로 버튼을 잠그면 **이미 성공한 응모를 사용자가 확인할 길이 없어진다.** 서버는
    멱등 선조회를 차감보다 먼저 하므로 같은 키를 보내면 앞선 결과가 그대로 돌아온다.

    형식 오류(`FORMAT` 등)는 그대로 막는다 — 그건 보낼 수 없는 값이다.
  */
  const quantity = parseQuantity(input)
  const isRetry =
    submit.kind === 'failed' &&
    check.kind === 'INVALID' &&
    check.code === 'INSUFFICIENT' &&
    quantity !== null &&
    // 앞서 실패한 것과 **같은 의도**일 때만 열어 준다. 수량을 바꿨으면 새 시도다.
    submit.intentKey === entryIntentKey(event.id, quantity)

  const canSubmit = (check.kind === 'VALID' || isRetry) && !isBusy && submit.kind !== 'done'

  const handleSubmit = (formEvent: React.FormEvent) => {
    formEvent.preventDefault()
    setIsDirty(true)

    /*
      진입 시 상태를 한 번 더 확인한다(코드 규칙 8). 버튼 `disabled` 만으로는 부족하다 —
      Enter 로도 submit 되고, React state 갱신 전에 두 번째 클릭이 들어올 수 있다.
    */
    if (inFlight.current || !canSubmit || quantity === null) return

    inFlight.current = true

    /*
      같은 의도면 쥐고 있던 키를 그대로 쓴다. 수량을 바꿨으면 새 키가 나온다 —
      같은 키로 다른 수량을 보내면 서버가 409(`REQUEST_ID_REUSED`)로 막는다.
    */
    const intent = resolveEntryIntent(intentRef.current, event.id, quantity)
    intentRef.current = intent

    setSubmit({ kind: 'submitting' })
    void raffleEventsAdapter
      .createEntry({ raffleEventId: event.id, requestId: intent.requestId, quantity })
      .then((receipt) => {
        /*
          응답값으로 화면을 갱신한다. **`GET /users/:userId` 를 다시 부르지 않는다** —
          투입은 즉시 확정이라 응답 시점에 잔액과 누적 엔트리가 이미 정해져 있다.
        */
        setSubmit({
          kind: 'done',
          spentMileage: receipt.spentMileage,
          myMileageBalance: receipt.myMileageBalance,
          myEntries: receipt.myEntries,
        })
        // 성공한 의도는 놓는다. 같은 수량으로 한 번 더 넣으면 그것은 새 의도다.
        intentRef.current = null
      })
      .catch((cause: unknown) => {
        /*
          마일리지 부족(422)은 409 와 **뭉개지 않는다.** 사용자가 할 행동이 다르다 — 기간
          문제는 기다리거나 포기하는 것이고, 잔액 문제는 예측 이벤트에 참여하는 것이다.
          상태 코드가 이미 갈라 주므로 문자열을 볼 필요가 없다.
        */
        if (cause instanceof ApiError && cause.status === 422) {
          setSubmit({ kind: 'blocked', block: describeInsufficientMileage() })
          return
        }

        if (cause instanceof ApiError && cause.status === 409) {
          // 원인이 넷인데 서버가 코드를 하나(`CONFLICT`)로 준다. 이벤트를 다시 읽어 가른다.
          void resolveConflict(event.id).then((block) => {
            setSubmit({ kind: 'blocked', block })
          })
          return
        }

        // 나머지는 시스템 오류다. **키는 놓지 않는다** — 다시 누르면 같은 키가 나가야 한다.
        setSubmit({
          kind: 'failed',
          error: toErrorView(cause, '응모하지 못했습니다.'),
          intentKey: intent.key,
        })
      })
      .finally(() => {
        inFlight.current = false
      })
  }

  if (submit.kind === 'done') {
    return (
      <EntryDone
        balance={submit.myMileageBalance}
        event={event}
        myEntries={submit.myEntries}
        spent={submit.spentMileage}
      />
    )
  }

  /*
    거절당하면 폼을 닫는다. 열어 두면 같은 값으로 다시 눌러 같은 거절을 받는다.

    🔴 **잔액 표시를 낙관적으로 줄이지 않는다.** 차감이 일어나지 않았으므로 화면의 숫자도
    그대로여야 한다 — 여기서는 아예 폼을 닫으므로 줄일 자리 자체가 없다.
  */
  if (submit.kind === 'blocked') {
    return (
      <div className={CARD}>
        <h2 className="break-words text-h2 text-navy">{event.title}</h2>
        <BlockNotice block={submit.block} eventId={event.id} />
      </div>
    )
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

        <button className={`${PRIMARY_CTA} mt-4`} disabled={!canSubmit} type="submit">
          {isBusy ? '응모하는 중…' : submit.kind === 'failed' ? '다시 시도' : '응모하기'}
        </button>
        {isRetry && (
          <p className="mt-2 text-body-sm text-n-400">
            앞선 요청이 서버에 닿았을 수 있어 같은 요청으로 다시 보냅니다. 마일리지가 두 번 빠지지
            않습니다.
          </p>
        )}
      </form>
    </>
  )
}

/**
 * 409 의 원인을 가른다.
 *
 * ## 왜 이렇게까지 하는가
 *
 * 백엔드가 **네 가지 원인에 같은 코드(`CONFLICT`)를 준다** — 시작 전 · 마감 · 추첨 완료 ·
 * 멱등키 충돌(`raffle-entries.service.ts` 의 `assertOpen`). 구분할 신호가 응답 메시지
 * 문자열뿐인데, 문자열로 가르면 **백엔드가 문구를 다듬는 순간 조용히 깨진다.**
 *
 * 대신 **이벤트를 다시 읽어 단계를 판정한다.** 앞 셋은 전부 단계로 드러나고, 단계가 여전히
 * `OPEN` 이면 **남은 원인은 멱등키 충돌뿐**이다. 문자열을 보지 않고도 넷이 갈린다.
 *
 * ⚠️ 재조회와 409 사이에 상태가 또 바뀔 수 있다. 그때도 **읽은 시점의 사실**을 말하므로
 * 사용자에게 틀린 안내가 되지는 않는다.
 *
 * 재조회 자체가 실패하면 원인을 모른다 — 지어내지 않고 그 사실을 말한다.
 */
async function resolveConflict(eventId: string): Promise<EntryBlock> {
  try {
    const fresh = await raffleEventsAdapter.getOne(eventId)
    const stage = resolveRaffleStage(fresh, Date.now())
    return describeStageBlock(stage, formatDate(fresh.opensAt)) ?? describeRequestIdConflict()
  } catch {
    return {
      tone: 'failed',
      message: '지금은 응모할 수 없습니다.',
      hint: '이벤트 상태를 확인하지 못했습니다. 잠시 후 다시 시도해 주세요.',
      action: 'detail',
    }
  }
}

/**
 * 미리보기용 차감액. 입력이 숫자가 아니면 0 을 보여준다 — 지난 값을 남겨 두면 지금 입력에
 * 대한 금액으로 읽힌다.
 */
function previewCost(entryPrice: string, raw: string): string {
  const quantity = parseQuantity(raw)
  return quantity === null ? '0' : entryCost(entryPrice, quantity)
}

/**
 * 입력을 안전한 수로 바꾼다. 아니면 `null`.
 *
 * 검증(`checkEntryQuantity`)과 **별개로 둔다** — 그쪽은 잔액까지 보고 사유를 만드는 반면,
 * 여기는 *"요청에 실을 수 있는 수인가"* 만 본다. 재시도 판정과 미리보기가 잔액과 무관하게
 * 수량을 알아야 해서다.
 */
function parseQuantity(raw: string): number | null {
  const trimmed = raw.trim()
  if (!/^\d+$/.test(trimmed)) return null

  const value = BigInt(trimmed)
  if (value < 1n || value > BigInt(Number.MAX_SAFE_INTEGER)) return null

  return Number(value)
}

/**
 * 투입 성공.
 *
 * 🔴 **"내역에서 확인하세요" 라고 말하지 않는다.** ADR-0008 이 마일리지 차감 원장을 두지
 * 않기로 해서 **나간 쪽이 남는 곳이 없다** — 지갑 내역에는 포인트만 있고, 마일리지 탭은
 * 적립만 보여준다. 그래서 응답값과 상세 화면으로 확인시킨다.
 */
function EntryDone({
  balance,
  event,
  myEntries,
  spent,
}: {
  balance: string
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

      {/* 응답이 준 차감 후 잔액. 재조회하지 않는다 — 투입은 즉시 확정이다. */}
      <dl className="mt-4 flex items-baseline justify-between gap-2">
        <dt className="text-body-sm text-n-400">남은 마일리지</dt>
        <dd className="text-metric-sm tabular-nums text-navy">{formatMileage(balance)} M</dd>
      </dl>

      <dl className="mt-2 flex items-baseline justify-between gap-2">
        <dt className="text-body-sm text-n-400">이 이벤트에 넣은 총 엔트리</dt>
        <dd className="text-metric-md tabular-nums text-navy">{myEntries}</dd>
      </dl>

      <Link className={`${SECONDARY_ACTION} mt-4`} to={raffleDetailPath(event.id)}>
        이벤트 상세로
      </Link>
    </div>
  )
}

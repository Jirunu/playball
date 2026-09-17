import { useEffect, useId, useRef, useState } from 'react'
import { Link, useParams } from 'react-router'

import { ApiError } from '@/app/api/client'
import { toErrorView, type ErrorView } from '@/app/api/errorView'
import { formatDateTime } from '@/app/datetime'
import { raffleDetailPath, raffleResultPath, ROUTE_PATHS } from '@/app/routePaths'
import { authAdapter, useCurrentUserId } from '@/features/auth'
import { raffleEventsAdapter } from '@/features/raffle-events/adapters/raffleEventsAdapter'
import { checkEntryQuantity, entryCost } from '@/features/raffle-events/lib/entryAmount'
import {
  describeEntryConflict,
  describeInsufficientMileage,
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
  /*
    응모가 끝나면 제목이 바뀐다 (S15P21A503-708). 제목은 이 화면 맨 위 한 곳뿐이라
    성공 여부를 여기까지 올려야 한다 — 완료 카드가 자기 제목을 또 달면 한 화면에 h1 이
    둘이 된다.
  */
  const [isDone, setIsDone] = useState(false)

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
          state: { kind: 'error', error: toErrorView(cause, '이벤트를 불러오지 못했어요.') },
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
      {/*
        🔴 **넣는 것은 `응모권` 이다** (S15P21A503-708). 마일리지는 그 응모권을 사는 데 쓰는
        화폐이고, 화면의 다른 자리(폼 제목·프리셋·완료 화면)는 전부 응모권으로 센다 —
        제목만 다른 단위로 세면 한 화면 안에서 말이 갈린다.

        마일리지가 빠져나간다는 사실은 버튼 바로 위 `차감될 마일리지` 줄이 말한다. 누르기
        직전에 반드시 읽히는 자리다.

        눈썹 문구(`응모 이벤트`)는 뺐다 — 목록·상세에서 같은 이유로 지웠다.
      */}
      <h1 className="break-keep text-h1" id="raffle-entry-title">
        {isDone ? `응모가 완료됐어요!` : `응모권 넣기`}
      </h1>

      <div className="mt-6">
        {state.kind === 'loading' && (
          <p className="py-12 text-center text-body-sm text-n-400">불러오는 중…</p>
        )}

        {state.kind === 'missing' && (
          <div className={`${CARD} text-center`}>
            <p className="text-body-sm font-medium text-n-500">이벤트를 찾을 수 없어요.</p>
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
          <EntrySection
            event={state.event}
            mileageBalance={state.mileageBalance}
            now={openedAt}
            onDone={() => setIsDone(true)}
          />
        )}
      </div>
    </section>
  )
}

function EntrySection({
  event,
  mileageBalance,
  now,
  onDone,
}: {
  event: RaffleEvent
  mileageBalance: string
  now: number
  onDone: () => void
}) {
  const stage = resolveRaffleStage(event, now)
  // 넣을 수 없는 판이면 폼을 아예 그리지 않는다. 채워 넣고 나서 거절당하는 것보다 낫다.
  const block = describeStageBlock(stage, formatDateTime(event.opensAt))

  if (block !== null) {
    return (
      <div className={CARD}>
        <h2 className="break-words text-h2 text-navy">{event.title}</h2>
        <BlockNotice block={block} eventId={event.id} />
      </div>
    )
  }

  return <EntryForm event={event} mileageBalance={mileageBalance} onDone={onDone} />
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
          베팅하러 가기
        </Link>
      )
  }
}

/** 제출 진행 상태. 성공 화면과 실패 문구가 서로 다른 자리를 쓴다. */
type SubmitState =
  | { kind: 'idle' }
  | { kind: 'submitting' }
  /** 응답이 준 값 그대로. 이 셋이면 재조회 없이 결과를 다 그릴 수 있다. */
  | {
      kind: 'done'
      spentMileage: string
      myMileageBalance: string
      /** 이번에 넣은 응모권 수. **누적(`myEntries`)과 갈라 둔다** — 화면이 둘을 따로 말한다. */
      quantity: number
      myEntries: number
    }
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

function EntryForm({
  event,
  mileageBalance,
  onDone,
}: {
  event: RaffleEvent
  mileageBalance: string
  onDone: () => void
}) {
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
  /** 넣고 나면 남을 잔액. 모자라거나 읽을 수 없으면 `null` 이다. */
  const remaining = remainingAfterEntry(mileageBalance, previewCost(event.entryPrice, input))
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
          quantity: receipt.quantity,
          myEntries: receipt.myEntries,
        })
        // 제목을 바꾸는 것은 화면 맨 위라 부모가 한다.
        onDone()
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
          // 원인 다섯을 `error.code` 가 갈라 준다 (S15P21A503-514). 재조회하지 않는다.
          setSubmit({
            kind: 'blocked',
            block: describeEntryConflict(cause.code, formatDateTime(event.opensAt)),
          })
          return
        }

        // 나머지는 시스템 오류다. **키는 놓지 않는다** — 다시 누르면 같은 키가 나가야 한다.
        setSubmit({
          kind: 'failed',
          error: toErrorView(cause, '응모하지 못했어요.'),
          intentKey: intent.key,
        })
      })
      .finally(() => {
        inFlight.current = false
      })
  }

  if (submit.kind === 'done') {
    /*
      완료 화면에도 **같은 유도 카드**를 옆에 둔다 (S15P21A503-708). 응모를 막 끝낸 사람이
      다음에 막히는 지점은 "마일리지가 더 없다" 이고, 그 답이 이 화면 밖(베팅)에 있다.
      폼 화면과 같은 비율(2:1)이라 두 화면의 뼈대가 같다.
    */
    return (
      <div className="grid gap-4 lg:grid-cols-3">
        <div className="lg:col-span-2">
          <EntryDone
            myEntries={submit.myEntries}
            quantity={submit.quantity}
            spent={submit.spentMileage}
          />
        </div>
        <MileageBoostCard />
      </div>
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
        {/*
          🔴 **앞 화면과 위계를 맞춘다** (S15P21A503-708). 상세에서 큰 글자는 **상품**이고
          이벤트 제목은 그 위 작은 줄이었다. 여기서 뒤집으면 같은 이벤트인데 넘어올 때마다
          눈이 다른 줄로 먼저 간다.

          상품 줄의 묶음(`상품명 · 당첨 N명`)도 목록·상세와 같다.
        */}
        <p className="break-keep text-body-sm text-n-400">{event.title}</p>
        <h2 className="mt-1 break-keep text-h2 text-navy">
          {event.prize.name}
          <span className="font-normal text-n-400">
            {' · '}당첨 {event.prize.quantity}명
          </span>
        </h2>
      </div>

      {/*
        폼과 마일리지 안내를 **나란히** 둔다 (S15P21A503-708). 마일리지가 모자라서 막히는
        사람이 실제로 막히는 자리가 여기이고, 그때 필요한 답(어디서 얻나)이 화면 밖에 있으면
        되돌아 나가야 한다.

        `lg:` 에서만 두 칸이다 — 그보다 좁으면 폼이 반 폭으로 눌려 프리셋 버튼과 숫자가
        비좁아진다. 좁은 화면에서는 안내가 폼 아래로 내려온다.
      */}
      <div className="mt-4 grid gap-4 lg:grid-cols-3">
        <form className={`${CARD} lg:col-span-2`} onSubmit={handleSubmit}>
          {/*
            단가를 **폼 오른쪽 위**에 둔다 (S15P21A503-708). 위 카드에서 빼낸 것은 그것이
            이벤트를 소개하는 값이 아니라 **지금 채울 수를 정하는 데 쓰는 값**이어서다.
            수를 고르는 자리에 단가가 있어야 곱셈이 눈앞에서 된다.
          */}
          <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
            <h2 className="text-h4">넣을 응모권 수</h2>
            <p className="flex items-baseline gap-2 break-keep">
              <span className="text-body-sm text-n-400">응모권 1장 =</span>
              <span className="text-metric-sm tabular-nums text-navy">
                {formatMileage(event.entryPrice)} M
              </span>
            </p>
          </div>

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
                {preset}장
              </button>
            ))}
          </div>

          <div className="mt-4">
            <label className="block text-body-sm font-medium" htmlFor={inputId}>
              직접 입력 (장)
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
            {/*
            색만으로 알리지 않는다 — 문구가 사유를 말한다.

            **보유 잔액은 여기 두지 않는다** (S15P21A503-708). 아래 `차감될 마일리지` 와 같은
            성격(마일리지 수치)이라 둘을 같은 자리에 나란히 두어야 **얼마 있고 얼마 나가는지**
            가 한눈에 견줘진다.
          */}
            {reason === null ? null : (
              <p className="mt-1 break-words text-body-sm text-failed" id={errorId} role="alert">
                {reason}
              </p>
            )}
          </div>

          {/*
          차감액 미리보기. **검증을 통과하지 못한 값에도 보여준다** — 얼마가 드는지는
          살 수 있는지와 별개이고, 모자란 사용자에게 "얼마가 필요한지" 를 알려야 한다.
        */}
          {/*
            **세 줄을 같은 크기로 둔다** (S15P21A503-708). 있는 것 → 나가는 것 → 남는 것이
            한 흐름이라, 하나만 크면 나머지가 곁다리로 읽힌다.
          */}
          <dl className="mt-4 space-y-2">
            <div className="flex items-baseline justify-between gap-2">
              <dt className="text-body-sm text-n-400">보유 마일리지</dt>
              <dd className="text-metric-sm tabular-nums text-n-500">
                {formatMileage(mileageBalance)} M
              </dd>
            </div>
            {/*
              차감액은 **라벨 없이 부호로** 말한다 (S15P21A503-708). 위아래가 `보유` 와
              `차감 후` 라 이 줄이 무엇인지는 자리와 `-` 가 이미 말한다 — 셋이 세로로 놓인
              뺄셈 한 벌로 읽힌다.

              ⚠️ **라벨을 지우는 것이 아니라 감춘다.** `dd` 혼자 있는 `dl` 은 규칙 위반이고,
              낭독기에는 "무엇을 뺀 값인지" 가 남아야 한다.
            */}
            <div className="flex items-baseline justify-end gap-2">
              <dt className="sr-only">차감될 마일리지</dt>
              <dd className="text-metric-sm tabular-nums text-navy">
                - {formatMileage(previewCost(event.entryPrice, input))} M
              </dd>
            </div>
            <div className="flex items-baseline justify-between gap-2">
              <dt className="text-body-sm text-n-400">차감 후 마일리지</dt>
              {/*
                🔴 **모자라면 숫자를 쓰지 않는다.** 음수를 그대로 찍으면 "마이너스 잔액" 이라는
                없는 상태를 말하게 되고, 0 으로 깎으면 거짓이다. 모자란다는 사실만 말한다 —
                얼마나 모자란지는 위 입력창 아래 문구가 이미 말한다.
              */}
              <dd
                className={`text-metric-sm tabular-nums ${
                  remaining === null ? 'text-failed' : 'text-n-500'
                }`}
              >
                {remaining === null ? '모자라요' : `${formatMileage(remaining)} M`}
              </dd>
            </div>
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
              앞선 요청이 서버에 닿았을 수 있어 같은 요청으로 다시 보내요. 마일리지가 두 번 빠지지
              않아요.
            </p>
          )}
        </form>

        <MileageBoostCard />
      </div>
    </>
  )
}

/**
 * 마일리지를 더 얻는 길 (S15P21A503-708).
 *
 * 🔴 **충전이 아니라 베팅이다.** 마일리지는 베팅 정산 뒤에 베팅액의 10% 가 쌓인다
 * (`mileage_grants.betId` UNIQUE). 충전으로 보내면 돈을 넣고도 마일리지가 안 생긴다 —
 * `entryBlock` 의 잔액 부족 안내가 같은 이유로 `/events` 를 가리킨다.
 *
 * **모자란 뒤에 보여주지 않고 늘 둔다.** 막히고 나서 안내하면 이미 되돌아 나갈 마음이
 * 든 다음이다. 응모 목록의 라임 배너와 같은 말을, 실제로 막히는 자리에서 한 번 더 한다.
 *
 * ⚠️ **연한 라임이다(`bg-lime/20`).** 목록 배너는 라임을 꽉 채웠지만 그쪽에는 버튼이
 * 없었다. 이 화면의 accent 는 `응모하기` 하나여야 한다(§6) — 고르는 순간 눈이 갈 곳이
 * 둘이면 둘 다 신호가 아니다.
 */
const BOOST_CARD = 'flex h-full flex-col rounded-lg bg-lime/20 p-6'

/** 라임 면 위의 네이비 버튼. 목록 배너와 같은 판단이다 — 라임 위 라임은 경계가 안 보인다. */
const BOOST_BUTTON =
  'inline-block shrink-0 rounded-full bg-navy px-5 py-2.5 font-medium text-n-0 outline-none hover:bg-navy-l1 focus-visible:ring-3 focus-visible:ring-navy focus-visible:ring-offset-2'

function MileageBoostCard() {
  return (
    <aside className={BOOST_CARD}>
      <h2 className="break-keep text-h3 text-navy">
        베팅에 참여하면 마일리지를 더 받을 수 있어요!
      </h2>
      <p className="mt-2 break-keep text-body-sm text-n-500">베팅액의 10%가 마일리지로 적립돼요.</p>
      {/*
        버튼은 **카드 아래 왼쪽**이다 (`mt-auto`). 옆 카드와 높이를 맞추면 남는 자리가
        생기는데, 버튼이 글 바로 밑에 붙어 있으면 그 아래가 통째로 빈 면이 된다.

        여백을 감싸는 `div` 가 드는 이유: `mt-auto` 와 `mt-4` 를 한 요소에 같이 주면 둘 중
        무엇이 이길지 클래스 순서로 정해지지 않는다.
      */}
      <div className="mt-auto pt-6">
        <Link className={BOOST_BUTTON} to={ROUTE_PATHS.events}>
          베팅하러 가기 <span aria-hidden="true">›</span>
        </Link>
      </div>
    </aside>
  )
}

/**
 * 넣고 나면 남을 잔액 (S15P21A503-708).
 *
 * 🔴 **모자라면 숫자를 내지 않는다.** 음수를 그대로 내면 화면이 "마이너스 잔액" 이라는
 * 없는 상태를 말하게 되고, 0 으로 깎으면 거짓이다. 읽을 수 없는 값도 같은 갈래로 떨어뜨린다 —
 * 어느 쪽이든 "이 수로는 못 넣는다" 는 같은 사실이고, 얼마나 모자란지는 검증 문구가 말한다.
 */
function remainingAfterEntry(balance: string, cost: string): string | null {
  try {
    const left = BigInt(balance) - BigInt(cost)
    return left < 0n ? null : left.toString()
  } catch {
    return null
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
  myEntries,
  quantity,
  spent,
}: {
  myEntries: number
  quantity: number
  spent: string
}) {
  /*
    이번이 처음인가, 더 넣은 것인가 (S15P21A503-708). 누적이 이번 수보다 많으면 앞서 넣은
    적이 있다는 뜻이다. **여러 번 넣을 수 있다는 것이 이 도메인에서 가장 안 알려진 규칙**이라,
    방금 그렇게 한 사람에게는 그 사실을 문장으로 확인해 준다.
  */
  const isAdditional = myEntries > quantity

  return (
    <div className={CARD} role="status">
      <div className="flex flex-wrap items-center gap-2">
        <span className="rounded-full bg-success-bg px-3 py-1 text-body-sm font-medium text-success">
          응모 완료
        </span>
        {/*
          **얼마로 몇 장을 넣었는지를 한 문장에 담는다** (S15P21A503-708). 금액을 따로 한 줄
          더 두면 같은 한 번의 일을 두 문장이 나눠 말하게 된다.
        */}
        <p className="break-keep text-body font-medium">
          {formatMileage(spent)}M로 응모권 {quantity.toLocaleString('ko-KR')}장을{' '}
          {isAdditional ? '더 ' : ''}넣었어요.
        </p>
      </div>

      {/*
        **이번 것과 누적을 함께 보여준다.** 둘 중 하나만 있으면 "내가 지금 몇 장을 가진
        건가" 를 계산해야 한다. **두 값의 크기는 같다** — 견주는 값이라 한쪽만 크면 주·부로
        읽힌다.

        잔액은 두지 않는다 — 헤더 자산 칩이 늘 같은 값을 보여주고, 이 화면에서 방금 한 일은
        응모권을 넣은 것이다.
      */}
      <dl className="mt-4 space-y-2">
        <div className="flex items-baseline justify-between gap-2">
          <dt className="text-body-sm text-n-400">이번에 넣은 응모권</dt>
          <dd className="text-metric-md tabular-nums text-navy">
            {quantity.toLocaleString('ko-KR')}
            <span className="text-body-sm font-normal text-n-500">장</span>
          </dd>
        </div>
        <div className="flex items-baseline justify-between gap-2">
          <dt className="text-body-sm text-n-400">이 응모에 넣은 총 응모권</dt>
          <dd className="text-metric-md tabular-nums text-navy">
            {myEntries.toLocaleString('ko-KR')}
            <span className="text-body-sm font-normal text-n-500">장</span>
          </dd>
        </div>
      </dl>

      {/*
        다음 갈 곳은 **하나만** 낸다. 베팅으로 가는 길은 옆 카드가 맡는다 — 같은 목적지로
        가는 버튼이 한 화면에 둘이면 어느 쪽을 눌러야 하는지 생각하게 된다.
      */}
      <Link className={`${SECONDARY_ACTION} mt-6`} to={ROUTE_PATHS.raffles}>
        응모 이벤트 목록으로
      </Link>
    </div>
  )
}

import { useRef, useState, type ChangeEvent, type FormEvent } from 'react'
import { Link } from 'react-router'

import { isRetryableError, toErrorView, type ErrorView } from '@/app/api/errorView'
import { clampNumericInput } from '@/app/numericInput'
import { ROUTE_PATHS } from '@/app/routePaths'

import { adminBettingEventsAdapter } from '@/features/betting-events/adapters/adminBettingEventsAdapter'
import { toCreateRequest } from '@/features/betting-events/api/adminBettingEventsApi'
import {
  KBO_TEAMS,
  type CreateBettingEventResponse,
  type BettingEventForm,
} from '@/features/betting-events/model/types'
import { TxHashLink } from '@/features/wallet'

const LABEL = 'block text-body-sm font-medium'
const FIELD =
  'w-full rounded-md border border-n-400 bg-n-0 px-3 py-2 outline-none focus-visible:ring-3 focus-visible:ring-navy focus-visible:ring-offset-2 aria-invalid:border-failed'
/**
 * 읽기 전용 선택지 칸 (S15P21A503-694).
 *
 * `disabled` 가 아니라 `readOnly` 인 이유: `disabled` 는 초점을 받지 못해 **키보드·낭독기
 * 사용자가 값을 읽을 수 없다.** 여기 있는 값은 온체인에 기록되는 값이라 읽히는 편이 낫다.
 */
const FIELD_READONLY = `${FIELD} cursor-default bg-n-25 text-n-500`
const PRIMARY_BUTTON =
  'w-auto rounded-md bg-lime px-4 py-3 font-medium text-navy outline-none hover:bg-lime-d1 focus-visible:ring-3 focus-visible:ring-navy focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-60'
const SECONDARY_LINK =
  'inline-block rounded-md border border-n-400 bg-n-0 px-4 py-3 font-medium outline-none hover:bg-n-50 focus-visible:ring-3 focus-visible:ring-navy focus-visible:ring-offset-2'

/**
 * 필드 하나에 오류 문구 하나. 키는 input 의 id 와 같아서 초점 이동에 그대로 쓴다.
 *
 * 🔴 **선택지(`labels`)에는 오류를 달지 않는다** (S15P21A503-694). 라벨은 팀 선택에서
 * 나오는 파생값이라 고칠 수 있는 자리가 아니다 — 빈 라벨은 곧 **팀을 안 골랐다**는 뜻이고,
 * 오류는 고칠 수 있는 칸에 붙어야 한다.
 */
type FormErrors = Partial<Record<keyof BettingEventForm, string>>

type SubmitError = ErrorView & { canRetry: boolean }

/** 오류를 이 순서로 훑어 첫 번째 필드에 초점을 준다. 화면 배치 순서와 같다. */
const FIELD_ORDER = [
  'title',
  'teamA',
  'teamB',
  'startsAtDate',
  'startsAtTime',
  'closesAtDate',
  'closesAtTime',
  'minBet',
  'maxBet',
] as const

const EMPTY_FORM: BettingEventForm = {
  title: '',
  category: 'KBO',
  teamA: '',
  teamB: '',
  labels: ['', ''],
  startsAtDate: '',
  startsAtTime: '',
  closesAtDate: '',
  closesAtTime: '',
  minBet: '',
  maxBet: '',
}

/**
 * 제목 상한 (S15P21A503-805, 2026-09-21 에 200 → 20 으로 좁혔다).
 *
 * 🔴 **화면 정책이지 도메인 제약이 아니다.** BE 의 생성 DTO 는 여전히 `@Length(1, 200)`
 * 이라(`create-betting-event.request.dto.ts`) **서버는 계속 200자를 받는다** — 다른
 * 클라이언트나 API 직접 호출은 긴 제목으로 통과한다. 여기서 조이는 것은 이 관리자 폼이
 * 만드는 제목을 짧게 유지하려는 화면 쪽 결정이다.
 *
 * ⚠️ **자동 생성 제목은 이 상한을 거치지 않는다.** 워커의 `buildTitle`
 * (`event-creation.worker.ts`)이 만드는 `{원정} vs {홈}` 은 축약 팀명이라 지금은 10자
 * 안팎이지만, 그 경로는 이 파일을 지나지 않는다 — 형식이 길어져도 여기서는 아무것도
 * 막히지 않는다.
 *
 * 입력칸 `maxLength` 와 `validate()` 가 **둘 다 이 값을 본다.** 숫자를 두 곳에 적으면
 * 한쪽만 바뀌는 날 입력칸과 검증이 어긋난다.
 */
const TITLE_MAX_LENGTH = 20

/** 표시 단위 정수 문자열. number 로 바꾸지 않는다 — 큰 수에서 조용히 값이 틀어진다. */
function isPositiveIntegerString(value: string): boolean {
  return /^\d+$/.test(value) && value !== '0'.repeat(value.length)
}

/**
 * 관리자가 정할 수 있는 베팅 금액의 범위 (S15P21A503-842).
 *
 * 🔴 **이 둘이 사용자의 베팅 가능 범위를 그대로 정한다.** `betAmount.ts` 의
 * `checkBetAmount` 가 서버에서 받은 `minBet`·`maxBet` 으로 판정하므로, 관리자 입력만
 * 좁히면 사용자 쪽은 따로 막을 것이 없다.
 *
 * 🔴 **화면 제한이지 서버 계약이 아니다.** `create-betting-event.request.dto.ts` 는
 * `@Matches(/^[1-9][0-9]*$/)` 뿐이라 API 를 직접 부르면 이 범위 밖도 통과한다
 * (`TITLE_MAX_LENGTH` 와 같은 성격이다).
 *
 * ⚠️ **이미 만들어진 이벤트는 못 바꾼다.** 두 값은 `EventCreated` 로 체인에 실려 인덱서가
 * `betting_events` 에 넣은 것이라, 여기서 좁히는 것은 앞으로 만들 이벤트뿐이다.
 */
const BET_AMOUNT_MIN = 100
const BET_AMOUNT_MAX = 100_000

/**
 * 🔴 **두 칸 모두 같은 범위를 본다.** 티켓 문구는 *"최소는 100 이상, 최대는 100,000 이하"*
 * 였는데 그러면 `min=200000 / max=300000` 에서 **최대 칸 오류만** 뜨고, 고치면 그제서야
 * `min <= max` 가 깨져 관리자가 두 번 왕복한다. 같은 범위를 걸면 한 번에 다 보인다.
 */
function isInBetRange(value: string): boolean {
  const amount = BigInt(value)
  return amount >= BigInt(BET_AMOUNT_MIN) && amount <= BigInt(BET_AMOUNT_MAX)
}

/** 두 칸이 같은 문구를 쓴다. 범위가 하나라 문장도 하나다. */
const BET_RANGE_MESSAGE = `${BET_AMOUNT_MIN.toLocaleString('ko-KR')} P 부터 ${BET_AMOUNT_MAX.toLocaleString('ko-KR')} P 사이로 정해 주세요.`

/**
 * <input type="date"> 는 연도를 네 자리로 제한하지 않는다. HTML 명세가 275760년까지
 * 허용해서 "202699-09-09" 같은 값이 정상 입력으로 들어온다. max 속성을 붙여도 브라우저는
 * 막지 않고 :invalid 표시만 한다.
 *
 * 아래 시각 비교가 문자열 사전순에 기대는 것도 이 형식이 지켜준다 — 자릿수가 다르면
 * 사전순이 시간순과 어긋난다.
 */
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/

/** 다섯 자리 이상 연도를 네 자리로 자른다. 입력 시점에 잘라 6자리가 화면에 남지 않게 한다. */
function clampYear(value: string): string {
  const parts = /^(\d+)(-\d{2}-\d{2})$/.exec(value)
  const year = parts?.[1]
  const rest = parts?.[2]
  if (year === undefined || rest === undefined) return value
  return year.length > 4 ? `${year.slice(0, 4)}${rest}` : value
}

/**
 * 로컬 시각 기준 "YYYY-MM-DDTHH:MM".
 *
 * Date 를 문자열로 만들 때 toISOString() 을 쓰지 않는다 — UTC 로 바뀌어 자정 근처에서
 * 날짜가 하루 어긋난다. 입력값과 같은 형식으로 직접 조립해 문자열끼리 비교한다.
 */
function nowLocalMinute(): string {
  const now = new Date()
  const pad = (value: number) => String(value).padStart(2, '0')
  const date = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
  return `${date}T${pad(now.getHours())}:${pad(now.getMinutes())}`
}

/** now 를 인자로 받는다. 시계를 함수 안에서 읽으면 같은 입력에 결과가 달라진다. */
function validate(form: BettingEventForm, now: string): FormErrors {
  const errors: FormErrors = {}

  if (!form.title.trim()) errors.title = '제목을 입력하세요.'
  /*
    서버로 나가는 값은 `toCreateRequest` 가 trim 한 제목이다(`adminBettingEventsApi.ts`).
    원문 길이를 보면 앞뒤 공백 때문에 **서버가 받아 줄 값을 화면이 막는다.**

    입력칸의 `maxLength` 와 겹치지만, `maxLength` 는 **브라우저가 사용자 입력에만** 거는
    제한이다. 폼 상태를 코드가 채우면 그대로 통과한다 — 제목은 온체인 메타데이터 해시에
    들어가고 생성 후 고칠 수 없어서, 제출 직전에 한 번 더 본다.
  */
  else if (form.title.trim().length > TITLE_MAX_LENGTH)
    errors.title = `제목은 ${TITLE_MAX_LENGTH}자 이내여야 해요.`
  /*
    선택지가 아니라 **팀 선택**을 본다 (S15P21A503-694). 선택지는 여기서 파생되므로
    빈 선택지는 곧 안 고른 팀이고, 오류는 고칠 수 있는 칸에 붙어야 한다.

    **같은 팀인지는 검사하지 않는다.** 드롭다운이 반대편에서 고른 팀을 목록에서 빼므로
    구조적으로 고를 수 없다 — 일어날 수 없는 상황에 예외 처리를 넣지 않는다.
  */
  if (!form.teamA) errors.teamA = '원정 팀을 고르세요.'
  if (!form.teamB) errors.teamB = '홈 팀을 고르세요.'

  if (!form.startsAtDate) errors.startsAtDate = '경기 시작 날짜를 입력하세요.'
  else if (!DATE_PATTERN.test(form.startsAtDate))
    errors.startsAtDate = '연도를 네 자리로 입력하세요.'
  if (!form.startsAtTime) errors.startsAtTime = '경기 시작 시각을 입력하세요.'

  if (!form.closesAtDate) errors.closesAtDate = '참가 마감 날짜를 입력하세요.'
  else if (!DATE_PATTERN.test(form.closesAtDate))
    errors.closesAtDate = '연도를 네 자리로 입력하세요.'
  if (!form.closesAtTime) errors.closesAtTime = '참가 마감 시각을 입력하세요.'

  // 형식이 같으면 사전순이 곧 시간순이라 문자열 비교로 충분하다. 위에서 자릿수를
  // 확인했을 때만 성립하므로, 형식 오류가 있으면 아래 비교를 건너뛴다.
  const startsAt = `${form.startsAtDate}T${form.startsAtTime}`
  const closesAt = `${form.closesAtDate}T${form.closesAtTime}`
  const startsAtReady = !errors.startsAtDate && !errors.startsAtTime
  const closesAtReady = !errors.closesAtDate && !errors.closesAtTime

  // 지난 시각으로는 만들 수 없다. 이미 끝난 경기에 베팅을 받을 수 없고,
  // 마감이 지난 이벤트는 만들자마자 닫혀 있다.
  if (startsAtReady && startsAt <= now) {
    errors.startsAtDate = '경기 시작은 현재 시각 이후여야 합니다.'
  }
  if (closesAtReady && closesAt <= now) {
    errors.closesAtDate = '참가 마감은 현재 시각 이후여야 합니다.'
  }

  // 마감이 경기 시작보다 앞이어야 한다. 베팅은 경기 시작 전에 닫힌다.
  if (
    startsAtReady &&
    closesAtReady &&
    !errors.startsAtDate &&
    !errors.closesAtDate &&
    closesAt >= startsAt
  ) {
    errors.closesAtDate = '참가 마감은 경기 시작보다 앞이어야 합니다.'
  }

  if (!isPositiveIntegerString(form.minBet.trim())) {
    errors.minBet = '최소 금액을 1 이상의 정수로 입력하세요.'
  } else if (!isInBetRange(form.minBet.trim())) {
    errors.minBet = BET_RANGE_MESSAGE
  }
  if (!isPositiveIntegerString(form.maxBet.trim())) {
    errors.maxBet = '최대 금액을 1 이상의 정수로 입력하세요.'
  } else if (!isInBetRange(form.maxBet.trim())) {
    errors.maxBet = BET_RANGE_MESSAGE
  }
  /*
    두 칸이 각자 통과한 뒤에만 본다. 앞 분기가 이미 문구를 넣었으면 덮지 않는다 —
    "범위를 벗어났다" 가 "최대가 최소보다 작다" 보다 먼저 고칠 것이다. 앞 분기를
    통과했다는 것이 곧 `BigInt` 가 던지지 않는다는 보장이기도 하다.
  */
  if (
    errors.minBet === undefined &&
    errors.maxBet === undefined &&
    BigInt(form.minBet.trim()) > BigInt(form.maxBet.trim())
  ) {
    errors.maxBet = '최대 금액은 최소 금액보다 크거나 같아야 합니다.'
  }

  return errors
}

export default function AdminEventCreate() {
  // 달력에서 지난 날짜를 고르지 못하게 한다. 실제 방어는 validate 가 하고, 이건 안내다.
  const today = nowLocalMinute().slice(0, 10)
  const [form, setForm] = useState<BettingEventForm>(EMPTY_FORM)
  const [errors, setErrors] = useState<FormErrors>({})
  const [submitError, setSubmitError] = useState<SubmitError | null>(null)
  const [created, setCreated] = useState<CreateBettingEventResponse | null>(null)
  const [isSubmitting, setIsSubmitting] = useState(false)
  const submitLockRef = useRef(false)

  const update = <K extends keyof BettingEventForm>(key: K, value: BettingEventForm[K]) => {
    setForm((current) => ({ ...current, [key]: value }))
  }

  const clearError = (key: keyof FormErrors) => {
    setErrors((current) => {
      if (!current[key]) return current
      const next = { ...current }
      delete next[key]
      return next
    })
  }

  /**
   * 고른 구단에서 선택지를 만든다 (S15P21A503-694).
   *
   * 🔴 **값이 곧 라벨이다.** `KBO_TEAMS.value` 는 축약명이고, BE 생성 워커가 만드는 라벨
   * (`labels = [game.awayTeam, game.homeTeam]`)과 **같은 문자열**이다. `승` 을 붙이지
   * 않는다 — 붙이면 관리자가 만든 이벤트만 형식이 달라진다 (ADR-0013).
   *
   * 전에는 "이미 손댄 칸은 덮지 않는다" 는 분기가 있었다. 선택지를 읽기 전용으로 바꾼
   * 뒤로는 손댈 수가 없어 **물어볼 필요가 없어졌다.** 라벨은 순수 파생값이다.
   */
  const updateTeam = (side: 'teamA' | 'teamB', value: string) => {
    const index = side === 'teamA' ? 0 : 1

    setForm((current) => {
      const labels: [string, string] = [...current.labels]
      labels[index] = value
      return { ...current, [side]: value, labels }
    })
    clearError(side)
  }

  /**
   * 날짜 입력은 연도를 잘라서 받는다.
   *
   * 잘린 값이 직전 상태와 같으면 React 가 DOM 을 다시 쓰지 않아 입력창에 여섯 자리가
   * 그대로 남는다. 그래서 DOM 값을 직접 되돌린다.
   */
  const handleDateChange = (
    key: 'startsAtDate' | 'closesAtDate',
    event: ChangeEvent<HTMLInputElement>,
  ) => {
    const raw = event.currentTarget.value
    const clamped = clampYear(raw)
    if (clamped !== raw) event.currentTarget.value = clamped

    update(key, clamped)
    clearError('startsAtDate')
    clearError('closesAtDate')
  }

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    // React state 갱신 전에 두 번 눌리는 경우를 막는다.
    if (submitLockRef.current) return

    const nextErrors = validate(form, nowLocalMinute())
    setErrors(nextErrors)
    setSubmitError(null)

    const firstInvalid = FIELD_ORDER.find((key) => nextErrors[key])
    if (firstInvalid) {
      requestAnimationFrame(() => document.getElementById(`event-${firstInvalid}`)?.focus())
      return
    }

    submitLockRef.current = true
    setIsSubmitting(true)
    try {
      const result = await adminBettingEventsAdapter.create(toCreateRequest(form))
      setCreated(result)
    } catch (cause) {
      // 입력값은 그대로 둔다. 다시 채우게 하면 안 된다.
      setSubmitError({
        ...toErrorView(cause, '이벤트를 생성하지 못했습니다.'),
        canRetry: isRetryableError(cause),
      })
    } finally {
      submitLockRef.current = false
      setIsSubmitting(false)
    }
  }

  if (created) {
    return (
      <section className="space-y-6" aria-live="polite">
        <h1 className="text-h1">이벤트 생성 요청을 보냈습니다</h1>

        <div className="rounded-lg border border-n-100 bg-n-0 p-6 shadow-raised">
          <h2 className="text-h3">입력 내용</h2>
          <dl className="mt-4 grid grid-cols-2 gap-4">
            <div className="col-span-2 space-y-1">
              <dt className="text-body-sm text-n-400">제목</dt>
              <dd className="text-body-lg break-words font-medium">{form.title}</dd>
            </div>
            <div className="space-y-1">
              <dt className="text-body-sm text-n-400">선택지 1 · 원정</dt>
              <dd className="break-words">{form.labels[0]}</dd>
            </div>
            <div className="space-y-1">
              <dt className="text-body-sm text-n-400">선택지 2 · 홈</dt>
              <dd className="break-words">{form.labels[1]}</dd>
            </div>
            <div className="space-y-1">
              <dt className="text-body-sm text-n-400">경기 시작</dt>
              <dd className="tabular-nums">
                {form.startsAtDate} {form.startsAtTime}
              </dd>
            </div>
            <div className="space-y-1">
              <dt className="text-body-sm text-n-400">참가 마감</dt>
              <dd className="tabular-nums">
                {form.closesAtDate} {form.closesAtTime}
              </dd>
            </div>
            <div className="space-y-1">
              <dt className="text-body-sm text-n-400">최소 포인트</dt>
              <dd>
                <span className="text-metric-sm tabular-nums">{form.minBet}</span> 포인트
              </dd>
            </div>
            <div className="space-y-1">
              <dt className="text-body-sm text-n-400">최대 포인트</dt>
              <dd>
                <span className="text-metric-sm tabular-nums">{form.maxBet}</span> 포인트
              </dd>
            </div>
          </dl>
        </div>

        <div className="space-y-2 rounded-lg border border-n-100 bg-n-0 p-4">
          <p className="text-body-sm font-medium">트랜잭션 해시</p>
          {/*
            안내 문구를 붙이지 않는다 (S15P21A503-846). 관리자 화면이라 해시가 무엇인지 이미
            알고, 여기서 필요한 것은 **눌러서 확인할 길**뿐이다. 설명은 사용자 화면 다섯 곳에만
            둔다.
          */}
          <p className="rounded-md bg-n-50 px-3 py-2 font-mono text-body-sm break-all">
            <TxHashLink chainId={created.chainId} txHash={created.txHash} />
          </p>
        </div>

        {/* 생성 직후 목록에 없는 것이 정상이다. 실패로 오해하지 않게 먼저 알린다. */}
        <p className="break-words text-n-400">
          생성 응답에는 이벤트 번호가 포함되지 않습니다. 이벤트 번호는 블록체인 기록과 인덱서 반영이
          끝난 뒤 목록에서 확인할 수 있습니다. 반영까지 시간이 걸리므로 목록에 바로 보이지 않아도
          실패한 것이 아닙니다.
        </p>

        <div className="flex flex-row gap-2">
          <Link className={SECONDARY_LINK} to={ROUTE_PATHS.adminEvents}>
            이벤트 목록으로
          </Link>
          <button
            className={SECONDARY_LINK}
            onClick={() => {
              setCreated(null)
              setForm(EMPTY_FORM)
            }}
            type="button"
          >
            새 이벤트 만들기
          </button>
        </div>
      </section>
    )
  }

  return (
    <section className="space-y-6">
      <div>
        <Link
          className="text-body-sm font-medium text-navy-l1 underline underline-offset-4 outline-none hover:text-navy focus-visible:ring-3 focus-visible:ring-navy focus-visible:ring-offset-2"
          to={ROUTE_PATHS.adminEvents}
        >
          ← 이벤트 목록
        </Link>
        <h1 className="mt-4 text-h1">이벤트 생성</h1>
      </div>

      <form className="space-y-6" noValidate onSubmit={handleSubmit}>
        <div className="space-y-2">
          <label className={LABEL} htmlFor="event-title">
            제목
          </label>
          {/*
            placeholder 가 워커의 제목 형식 `M/D {원정} vs {홈}` 을 그대로 보여준다
            (S15P21A503-694). 제목 자체는 **자유 입력으로 남긴다** — 관리자가 자기 제목을 쓸
            수 있어야 하고, 목록 카드의 홈 배지가 *"제목을 다시 조립하지 않는다"* 를 전제로
            깔고 있다.
          */}
          <input
            aria-invalid={errors.title ? true : undefined}
            className={FIELD}
            id="event-title"
            /* 상한을 다 치고 나서 저장 단계에서 알 일이 아니다. 값의 성격은 TITLE_MAX_LENGTH 주석에 있다. */
            maxLength={TITLE_MAX_LENGTH}
            onChange={(e) => {
              update('title', e.currentTarget.value)
              clearError('title')
            }}
            placeholder="10/2 두산 vs LG"
            type="text"
            value={form.title}
          />
          {errors.title ? <p className="text-body-sm text-failed">{errors.title}</p> : null}
        </div>

        <dl className="space-y-2">
          <dt className={LABEL}>종목</dt>
          <dd className="text-body text-navy">야구</dd>
        </dl>

        {/*
          팀 (S15P21A503-694).

          🔴 **`팀 A`·`팀 B` 가 아니라 `원정`·`홈` 이다.** `optionIndex 0` 이 원정이고
          **그 순서가 온체인에 기록된다.** A/B 라고만 쓰면 관리자가 순서를 반대로 넣어도
          알 방법이 없는데, 목록 카드의 홈 배지가 이 순서를 믿고 붙는다.

          🔴 **자유 입력이 아니라 고정 목록이다.** 전에는 관리자가 친 글자가 그대로 선택지
          라벨이 되었고, 폼이 거기에 `승` 까지 붙여 `두산 베어스 승` 을 만들었다. 라벨은
          온체인 메타데이터 해시의 입력이라 **한 번 잘못 만들면 영구히 남는다** — 틀린 값을
          만들 방법 자체를 없앴다.
        */}
        <fieldset className="space-y-3">
          <legend className={LABEL}>팀</legend>
          <p className="text-body-sm text-n-400">
            고르면 아래 선택지가 채워집니다. 팀 자체는 서버에 보내지 않습니다.
          </p>
          <div className="grid grid-cols-2 gap-3">
            {/*
              반대편에서 고른 팀을 목록에서 뺀다. 목록 화면의 팀 필터와 같은 방식이고,
              **같은 팀을 고르는 일이 구조적으로 불가능**해진다 — 그래서 `validate` 에
              같은 팀 검사가 없다.
            */}
            <div className="space-y-2">
              <label className="text-body-sm text-n-400" htmlFor="event-teamA">
                원정 팀
              </label>
              <select
                aria-invalid={errors.teamA ? true : undefined}
                className={FIELD}
                id="event-teamA"
                onChange={(e) => updateTeam('teamA', e.currentTarget.value)}
                value={form.teamA}
              >
                <option value="">원정 팀 선택</option>
                {KBO_TEAMS.filter((team) => team.value !== form.teamB).map((team) => (
                  <option key={team.value} value={team.value}>
                    {team.label}
                  </option>
                ))}
              </select>
              {errors.teamA ? (
                <p className="text-body-sm text-failed" role="alert">
                  {errors.teamA}
                </p>
              ) : null}
            </div>
            <div className="space-y-2">
              <label className="text-body-sm text-n-400" htmlFor="event-teamB">
                홈 팀
              </label>
              <select
                aria-invalid={errors.teamB ? true : undefined}
                className={FIELD}
                id="event-teamB"
                onChange={(e) => updateTeam('teamB', e.currentTarget.value)}
                value={form.teamB}
              >
                <option value="">홈 팀 선택</option>
                {KBO_TEAMS.filter((team) => team.value !== form.teamA).map((team) => (
                  <option key={team.value} value={team.value}>
                    {team.label}
                  </option>
                ))}
              </select>
              {errors.teamB ? (
                <p className="text-body-sm text-failed" role="alert">
                  {errors.teamB}
                </p>
              ) : null}
            </div>
          </div>
        </fieldset>

        {/*
          선택지 (S15P21A503-694).

          **고를 수 없다 — 위에서 고른 팀이 그대로 내려온다.** 그런데도 칸을 남기는 이유는,
          여기 있는 값이 **온체인 메타데이터 해시의 입력**이라 무엇이 기록되는지 보여줄
          값어치가 있어서다. 생성 후 못 바꾼다는 경고가 이미 붙어 있는 자리이기도 하다.

          🔴 **`승` 을 붙이지 않는다.** BE 생성 워커는 `labels = [game.awayTeam,
          game.homeTeam]` 로 팀 이름만 넣는다. 관리자 이벤트도 같은 형식이어야 목록 카드에
          구단색이 칠해진다 (`lib/teamColor.ts`, S15P21A503-684).
        */}
        <fieldset className="space-y-3">
          <legend className={LABEL}>선택지</legend>
          <p className="text-body-sm text-n-400">
            고른 팀에서 자동으로 만들어집니다. 이 순서가 그대로 블록체인에 기록되고, 생성 후에는
            바꿀 수 없습니다.
          </p>
          <div className="space-y-2">
            {(['원정', '홈'] as const).map((side, index) => (
              <div className="space-y-1" key={side}>
                <label className="text-body-sm text-n-400" htmlFor={`event-labels${String(index)}`}>
                  {`선택지 ${String(index + 1)} · ${side}`}
                </label>
                {/*
                  `disabled` 가 아니라 `readOnly` 다 — `disabled` 는 초점을 못 받아
                  키보드·낭독기 사용자가 값을 읽을 수 없다.
                */}
                <input
                  className={FIELD_READONLY}
                  id={`event-labels${String(index)}`}
                  placeholder="팀을 고르면 채워집니다"
                  readOnly
                  type="text"
                  value={form.labels[index] ?? ''}
                />
              </div>
            ))}
          </div>
        </fieldset>

        <fieldset className="space-y-3">
          <legend className={LABEL}>경기 시작</legend>
          <p className="text-body-sm text-n-400">
            지난 시각은 선택할 수 없습니다. 생성 후에는 바꿀 수 없습니다 — 블록체인에 기록되는
            값입니다.
          </p>
          <div className="grid grid-cols-2 gap-3">
            <input
              aria-invalid={errors.startsAtDate ? true : undefined}
              aria-label="경기 시작 날짜"
              className={FIELD}
              id="event-startsAtDate"
              max="9999-12-31"
              min={today}
              onChange={(e) => handleDateChange('startsAtDate', e)}
              type="date"
              value={form.startsAtDate}
            />
            <input
              aria-invalid={errors.startsAtTime ? true : undefined}
              aria-label="경기 시작 시각"
              className={FIELD}
              id="event-startsAtTime"
              onChange={(e) => {
                update('startsAtTime', e.currentTarget.value)
                clearError('startsAtTime')
                clearError('closesAtDate')
              }}
              type="time"
              value={form.startsAtTime}
            />
          </div>
          {errors.startsAtDate ? (
            <p className="text-body-sm text-failed">{errors.startsAtDate}</p>
          ) : null}
          {errors.startsAtTime ? (
            <p className="text-body-sm text-failed">{errors.startsAtTime}</p>
          ) : null}
        </fieldset>

        <fieldset className="space-y-3">
          <legend className={LABEL}>참가 마감</legend>
          <p className="text-body-sm text-n-400">
            지난 시각은 선택할 수 없습니다. 경기 시작보다 앞이어야 합니다.
          </p>
          <div className="grid grid-cols-2 gap-3">
            <input
              aria-invalid={errors.closesAtDate ? true : undefined}
              aria-label="참가 마감 날짜"
              className={FIELD}
              id="event-closesAtDate"
              max="9999-12-31"
              min={today}
              onChange={(e) => handleDateChange('closesAtDate', e)}
              type="date"
              value={form.closesAtDate}
            />
            <input
              aria-invalid={errors.closesAtTime ? true : undefined}
              aria-label="참가 마감 시각"
              className={FIELD}
              id="event-closesAtTime"
              onChange={(e) => {
                update('closesAtTime', e.currentTarget.value)
                clearError('closesAtTime')
              }}
              type="time"
              value={form.closesAtTime}
            />
          </div>
          {errors.closesAtDate ? (
            <p className="text-body-sm text-failed">{errors.closesAtDate}</p>
          ) : null}
          {errors.closesAtTime ? (
            <p className="text-body-sm text-failed">{errors.closesAtTime}</p>
          ) : null}
        </fieldset>

        <fieldset className="space-y-3">
          <legend className={LABEL}>베팅 금액</legend>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-2">
              <label className="text-body-sm text-n-400" htmlFor="event-minBet">
                최소
              </label>
              <input
                aria-invalid={errors.minBet ? true : undefined}
                className={`${FIELD} text-metric-sm tabular-nums`}
                id="event-minBet"
                inputMode="numeric"
                onChange={(e) => {
                  update('minBet', clampNumericInput(e.currentTarget.value, BET_AMOUNT_MAX))
                  clearError('minBet')
                  clearError('maxBet')
                }}
                placeholder="100"
                type="text"
                value={form.minBet}
              />
              {errors.minBet ? <p className="text-body-sm text-failed">{errors.minBet}</p> : null}
            </div>
            <div className="space-y-2">
              <label className="text-body-sm text-n-400" htmlFor="event-maxBet">
                최대
              </label>
              <input
                aria-invalid={errors.maxBet ? true : undefined}
                className={`${FIELD} text-metric-sm tabular-nums`}
                id="event-maxBet"
                inputMode="numeric"
                onChange={(e) => {
                  update('maxBet', clampNumericInput(e.currentTarget.value, BET_AMOUNT_MAX))
                  clearError('maxBet')
                }}
                placeholder="10000"
                type="text"
                value={form.maxBet}
              />
              {errors.maxBet ? <p className="text-body-sm text-failed">{errors.maxBet}</p> : null}
            </div>
          </div>
        </fieldset>

        {submitError ? (
          <div
            className="rounded-lg border border-failed bg-failed-bg p-6 text-center"
            role="alert"
          >
            <p className="text-body-sm break-words text-failed">{submitError.message}</p>
            {submitError.canRetry ? (
              <button
                className="mt-3 rounded-md border border-failed bg-n-0 px-3 py-2 text-body-sm font-medium text-failed outline-none hover:bg-n-50 focus-visible:ring-3 focus-visible:ring-navy focus-visible:ring-offset-2"
                disabled={isSubmitting}
                type="submit"
              >
                다시 시도
              </button>
            ) : null}
          </div>
        ) : null}

        <button className={PRIMARY_BUTTON} disabled={isSubmitting} type="submit">
          {isSubmitting ? '생성 중…' : '이벤트 생성'}
        </button>
      </form>
    </section>
  )
}

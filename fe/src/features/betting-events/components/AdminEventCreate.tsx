import { useRef, useState, type ChangeEvent, type FormEvent } from 'react'
import { Link } from 'react-router'

import { isRetryableError, toErrorView, type ErrorView } from '@/app/api/errorView'
import { ROUTE_PATHS } from '@/app/routePaths'

import { adminBettingEventsAdapter } from '@/features/betting-events/adapters/adminBettingEventsAdapter'
import { toCreateRequest } from '@/features/betting-events/api/adminBettingEventsApi'
import {
  type CreateBettingEventResponse,
  type BettingEventForm,
} from '@/features/betting-events/model/types'

const LABEL = 'block text-body-sm font-medium'
const FIELD =
  'w-full rounded-md border border-n-400 bg-n-0 px-3 py-2 outline-none focus-visible:ring-3 focus-visible:ring-navy focus-visible:ring-offset-2 aria-invalid:border-failed'
const PRIMARY_BUTTON =
  'w-auto rounded-md bg-lime px-4 py-3 font-medium text-navy outline-none hover:bg-lime-d1 focus-visible:ring-3 focus-visible:ring-navy focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-60'
const SECONDARY_LINK =
  'inline-block rounded-md border border-n-400 bg-n-0 px-4 py-3 font-medium outline-none hover:bg-n-50 focus-visible:ring-3 focus-visible:ring-navy focus-visible:ring-offset-2'

/** 필드 하나에 오류 문구 하나. 키는 input 의 id 와 같아서 초점 이동에 그대로 쓴다. */
type FormErrors = Partial<Record<keyof BettingEventForm | 'labels0' | 'labels1', string>>

type SubmitError = ErrorView & { canRetry: boolean }

/** 오류를 이 순서로 훑어 첫 번째 필드에 초점을 준다. 화면 배치 순서와 같다. */
const FIELD_ORDER = [
  'title',
  'teamB',
  'labels0',
  'labels1',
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

/** 표시 단위 정수 문자열. number 로 바꾸지 않는다 — 큰 수에서 조용히 값이 틀어진다. */
function isPositiveIntegerString(value: string): boolean {
  return /^\d+$/.test(value) && value !== '0'.repeat(value.length)
}

/** 팀명 비교용 공백 정규화. 입력값 자체는 바꾸지 않는다. */
function normalizeTeamName(value: string): string {
  return value.trim().replace(/\s+/g, ' ')
}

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
  if (!form.labels[0].trim()) errors.labels0 = '첫 번째 선택지를 입력하세요.'
  if (!form.labels[1].trim()) errors.labels1 = '두 번째 선택지를 입력하세요.'
  if (form.labels[0].trim() && form.labels[0].trim() === form.labels[1].trim()) {
    errors.labels1 = '두 선택지를 다르게 입력하세요.'
  }
  const teamA = normalizeTeamName(form.teamA)
  const teamB = normalizeTeamName(form.teamB)
  if (teamA && teamA === teamB) {
    errors.teamB = '두 팀명을 다르게 입력하세요.'
  }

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
  }
  if (!isPositiveIntegerString(form.maxBet.trim())) {
    errors.maxBet = '최대 금액을 1 이상의 정수로 입력하세요.'
  }
  if (
    isPositiveIntegerString(form.minBet.trim()) &&
    isPositiveIntegerString(form.maxBet.trim()) &&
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
   * 팀 명을 넣으면 선택지를 채운다. 다만 이미 손댄 칸은 덮지 않는다 —
   * 관리자가 "무승부" 같은 값을 넣어 뒀는데 팀 명을 고치다 날려버리면 안 된다.
   */
  const updateTeam = (side: 'teamA' | 'teamB', value: string) => {
    const index = side === 'teamA' ? 0 : 1
    const previousSuggestion = `${form[side].trim()} 승`

    setForm((current) => {
      const labels: [string, string] = [...current.labels]
      const isUntouched = labels[index] === '' || labels[index] === previousSuggestion
      if (isUntouched) labels[index] = value.trim() ? `${value.trim()} 승` : ''
      return { ...current, [side]: value, labels }
    })
    clearError(index === 0 ? 'labels0' : 'labels1')
    clearError('teamB')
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

  const updateLabel = (index: 0 | 1, value: string) => {
    setForm((current) => {
      const labels: [string, string] = [...current.labels]
      labels[index] = value
      return { ...current, labels }
    })
    clearError(index === 0 ? 'labels0' : 'labels1')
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
              <dt className="text-body-sm text-n-400">선택지 1</dt>
              <dd className="break-words">{form.labels[0]}</dd>
            </div>
            <div className="space-y-1">
              <dt className="text-body-sm text-n-400">선택지 2</dt>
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
          <p className="rounded-md bg-n-50 px-3 py-2 font-mono text-body-sm break-all">
            {created.txHash}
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
          <input
            aria-invalid={errors.title ? true : undefined}
            className={FIELD}
            id="event-title"
            onChange={(e) => {
              update('title', e.currentTarget.value)
              clearError('title')
            }}
            placeholder="두산 베어스 vs LG 트윈스"
            type="text"
            value={form.title}
          />
          {errors.title ? <p className="text-body-sm text-failed">{errors.title}</p> : null}
        </div>

        <dl className="space-y-2">
          <dt className={LABEL}>종목</dt>
          <dd className="text-body text-navy">야구</dd>
        </dl>

        <fieldset className="space-y-3">
          <legend className={LABEL}>팀 명</legend>
          <p className="text-body-sm text-n-400">
            입력하면 아래 선택지가 자동으로 채워집니다. 서버에는 보내지 않습니다.
          </p>
          <div className="grid grid-cols-2 gap-3">
            <input
              aria-label="팀 A"
              className={FIELD}
              id="event-teamA"
              onChange={(e) => updateTeam('teamA', e.currentTarget.value)}
              placeholder="두산 베어스"
              type="text"
              value={form.teamA}
            />
            <input
              aria-describedby={errors.teamB ? 'event-teamB-error' : undefined}
              aria-invalid={errors.teamB ? true : undefined}
              aria-label="팀 B"
              className={FIELD}
              id="event-teamB"
              onChange={(e) => updateTeam('teamB', e.currentTarget.value)}
              placeholder="LG 트윈스"
              type="text"
              value={form.teamB}
            />
          </div>
          {errors.teamB ? (
            <p className="text-body-sm text-failed" id="event-teamB-error" role="alert">
              {errors.teamB}
            </p>
          ) : null}
        </fieldset>

        <fieldset className="space-y-3">
          <legend className={LABEL}>선택지</legend>
          <p className="text-body-sm text-n-400">
            입력 순서가 그대로 블록체인에 기록됩니다. 생성 후에는 바꿀 수 없습니다.
          </p>
          <div className="space-y-2">
            <input
              aria-invalid={errors.labels0 ? true : undefined}
              aria-label="첫 번째 선택지"
              className={FIELD}
              id="event-labels0"
              onChange={(e) => updateLabel(0, e.currentTarget.value)}
              placeholder="두산 베어스 승"
              type="text"
              value={form.labels[0]}
            />
            {errors.labels0 ? (
              <p className="text-body-sm text-failed">{errors.labels0}</p>
            ) : null}
            <input
              aria-invalid={errors.labels1 ? true : undefined}
              aria-label="두 번째 선택지"
              className={FIELD}
              id="event-labels1"
              onChange={(e) => updateLabel(1, e.currentTarget.value)}
              placeholder="LG 트윈스 승"
              type="text"
              value={form.labels[1]}
            />
            {errors.labels1 ? (
              <p className="text-body-sm text-failed">{errors.labels1}</p>
            ) : null}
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
                  update('minBet', e.currentTarget.value)
                  clearError('minBet')
                  clearError('maxBet')
                }}
                placeholder="100"
                type="text"
                value={form.minBet}
              />
              {errors.minBet ? (
                <p className="text-body-sm text-failed">{errors.minBet}</p>
              ) : null}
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
                  update('maxBet', e.currentTarget.value)
                  clearError('maxBet')
                }}
                placeholder="10000"
                type="text"
                value={form.maxBet}
              />
              {errors.maxBet ? (
                <p className="text-body-sm text-failed">{errors.maxBet}</p>
              ) : null}
            </div>
          </div>
        </fieldset>

        {submitError ? (
          <div
            className="rounded-lg border border-failed bg-failed-bg p-6 text-center"
            role="alert"
          >
            <p className="text-body-sm break-words text-failed">{submitError.message}</p>
            {/* 서버가 낸 오류에만 붙는다. UUID 36글자라 좁은 화면에서 넘치지 않게 break-all. */}
            {submitError.requestId === undefined ? null : (
              <p className="mt-1 text-body-sm break-all text-failed">
                오류 번호: {submitError.requestId}
              </p>
            )}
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

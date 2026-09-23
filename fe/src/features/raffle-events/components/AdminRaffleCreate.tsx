import { useRef, useState, type FormEvent } from 'react'
import { Link } from 'react-router'

import { ApiError } from '@/app/api/client'
import { clampNumericInput } from '@/app/numericInput'
import { isRetryableError, toErrorView, type ErrorView } from '@/app/api/errorView'
import { raffleDetailPath, ROUTE_PATHS } from '@/app/routePaths'
import { adminRaffleEventsAdapter } from '@/features/raffle-events/adapters/adminRaffleEventsAdapter'
import { toCreateRaffleEventRequest } from '@/features/raffle-events/api/adminRaffleEventsApi'
import { formatMileage } from '@/features/raffle-events/lib/formatMileage'
import {
  firstInvalidField,
  kstToday,
  validateCreateForm,
  ENTRY_PRICE_MAX,
  PRIZE_DESCRIPTION_MAX,
  PRIZE_IMAGE_URL_MAX,
  PRIZE_NAME_MAX,
  PRIZE_QUANTITY_MAX,
  type CreateFormErrors,
  type CreateFormField,
} from '@/features/raffle-events/lib/validateCreateForm'
import {
  CARD,
  PRIMARY_CTA,
  READ_WIDTH,
  SECONDARY_ACTION,
} from '@/features/raffle-events/lib/styles'
import type { CreateRaffleEventResult, RaffleEventForm } from '@/features/raffle-events/model/types'

const LABEL = 'block text-body-sm font-medium text-n-400'
const FIELD =
  'w-full rounded-md border border-n-400 bg-n-0 px-3 py-2 outline-none focus-visible:ring-3 focus-visible:ring-navy focus-visible:ring-offset-2 aria-invalid:border-failed'
/** 숫자 칸만 자릿수를 고정한다. 제목·설명에는 붙이지 않는다. */
const NUMBER_FIELD = `${FIELD} tabular-nums`

const EMPTY_FORM: RaffleEventForm = {
  title: '',
  opensAtDate: '',
  opensAtTime: '',
  closesAtDate: '',
  closesAtTime: '',
  entryPrice: '',
  prizeName: '',
  prizeQuantity: '',
  prizeDescription: '',
  prizeImageUrl: '',
}

type SubmitError = ErrorView & { canRetry: boolean; isValidation: boolean }

/**
 * `<input type="date">` 의 연도를 네 자리로 자른다.
 *
 * HTML 명세가 275760년까지 허용해서 `"202699-09-09"` 가 정상 입력으로 들어오고, `max`
 * 속성을 붙여도 브라우저는 막지 않는다. **입력 시점에 잘라** 여섯 자리가 화면에 남지 않게
 * 한다 (`betting-events/components/AdminEventCreate.tsx` 의 같은 함수).
 */
function clampYear(value: string): string {
  const parts = /^(\d+)(-\d{2}-\d{2})$/.exec(value)
  const year = parts?.[1]
  const rest = parts?.[2]
  if (year === undefined || rest === undefined) return value
  return year.length > 4 ? `${year.slice(0, 4)}${rest}` : value
}

/**
 * 오류가 있는 칸에 붙일 접근성 속성.
 *
 * **색만으로 알리지 않는다** — `aria-invalid` 가 `border-failed` 를 켜고,
 * `aria-describedby` 가 아래 문구를 읽어 준다. 오류가 없으면 두 속성을 아예 안 붙인다
 * (`undefined` 는 React 가 속성을 생략한다).
 *
 * id 는 `useId()` 가 아니라 **필드 이름에서 만든다** — 초점을 옮길 때
 * `document.getElementById(`raffle-${field}`)` 로 같은 규칙을 써야 하기 때문이다.
 */
function invalidProps(field: CreateFormField, errors: CreateFormErrors) {
  if (errors[field] === undefined) return {}
  return { 'aria-invalid': true, 'aria-describedby': `raffle-${field}-error` } as const
}

/** 필드 아래 오류 문구. 없으면 아무것도 그리지 않는다. */
function FieldError({ field, errors }: { field: CreateFormField; errors: CreateFormErrors }) {
  const message = errors[field]
  if (message === undefined) return null

  return (
    <p
      className="mt-1 break-words text-body-sm text-failed"
      id={`raffle-${field}-error`}
      role="alert"
    >
      {message}
    </p>
  )
}

/**
 * 관리자 응모 이벤트 등록 (S15P21A503-381 · -382).
 *
 * ## 시각을 `Date` 로 옮기지 않는다
 *
 * 🔴 `<input type="date">` 와 `<input type="time">` 이 주는 `"YYYY-MM-DD"` · `"HH:MM"` 을
 * **문자열 그대로 이어 붙여** `+09:00` 을 단다. `new Date(...).toISOString()` 을 거치면
 * UTC 로 바뀌어 **브라우저 타임존에 따라 값이 흔들리는데 오류가 나지 않는다** — 시연 기기가
 * 다른 타임존이면 관리자가 입력한 시각과 다른 이벤트가 만들어진다.
 *
 * 그 조립은 `api/adminRaffleEventsApi.ts` 의 `toCreateRaffleEventRequest` 가 한다
 * (`-374`). 화면마다 조립하면 두 화면에서 각자 틀린다.
 *
 * ## 날짜 라이브러리를 추가하지 않는다
 *
 * `dayjs`·`date-fns` 없이 `Intl` 과 문자열 조합으로 끝난다. 폼 라이브러리(`react-hook-form`)
 * 와 스키마 검증(`zod`)도 쓰지 않는다 — `useState` 와 순수함수로 한다.
 *
 * ## 입력값 검증 (`-382`)
 *
 * 모든 칸을 제출 전에 본다(`lib/validateCreateForm.ts`). **첫 오류 필드로 초점을
 * 옮긴다** — 카드 두 장짜리 폼이라 화면 밖의 칸이 틀렸을 수 있고, 상단 요약만으로는
 * 어디를 고쳐야 하는지 찾아 헤맨다.
 *
 * 기준 시각은 **제출하는 순간의 `Date.now()`** 를 넘긴다. 검증 함수는 순수함수라 시계를
 * 직접 읽지 않는다 (S15P21A503-438).
 *
 * 🔴 **서버 400 을 폼 전체 오류로 뭉개지 않는다.** 화면 검증을 통과했는데 거절당했다면
 * **화면이 모르는 규칙**이 있다는 뜻이다. 어느 필드인지 알 수 없으므로 그 사실을 밝힌다.
 */
export default function AdminRaffleCreate() {
  const [form, setForm] = useState<RaffleEventForm>(EMPTY_FORM)
  const [errors, setErrors] = useState<CreateFormErrors>({})
  const [created, setCreated] = useState<CreateRaffleEventResult | null>(null)
  const [submitError, setSubmitError] = useState<SubmitError | null>(null)
  const [isSubmitting, setIsSubmitting] = useState(false)

  /** React state 갱신 전에 두 번 눌리는 경우를 막는다 (코드 규칙 8). */
  const submitLockRef = useRef(false)

  /*
    달력에서 지난 날짜를 고르지 못하게 하는 **안내**다. 실제 차단은 `validateCreateForm` 이
    한다 — 폼이 `noValidate` 라 브라우저는 `min` 밖의 값도 그대로 넘긴다.

    화면을 연 순간을 한 번만 잡는다(`RaffleEntryPage` 의 `openedAt` 과 같다). 렌더마다
    시계를 읽으면 같은 화면이 매번 다른 값을 그린다.
  */
  const [today] = useState(() => kstToday(Date.now()))

  const set = (key: keyof RaffleEventForm) => (value: string) => {
    setForm((prev) => ({ ...prev, [key]: value }))
    // 고친 칸의 오류만 지운다. 전부 지우면 아직 안 고친 칸의 안내까지 사라진다.
    setErrors((prev) => (key in prev ? { ...prev, [key]: undefined } : prev))
  }

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (submitLockRef.current) return

    const nextErrors = validateCreateForm(form, Date.now())
    setErrors(nextErrors)
    setSubmitError(null)

    /*
      첫 오류 필드로 초점을 옮긴다. **상단 요약만 띄우고 끝내지 않는다** — 이 폼은 카드
      두 장이라 화면 밖의 칸이 틀렸을 수 있다.

      `requestAnimationFrame` 으로 미루는 것은 `setErrors` 가 만든 렌더가 끝난 뒤에
      `aria-invalid` 가 붙은 요소를 잡기 위해서다.
    */
    const firstInvalid = firstInvalidField(nextErrors)
    if (firstInvalid !== null) {
      requestAnimationFrame(() => document.getElementById(`raffle-${firstInvalid}`)?.focus())
      return
    }

    submitLockRef.current = true
    setIsSubmitting(true)
    setSubmitError(null)

    try {
      const result = await adminRaffleEventsAdapter.createEvent(toCreateRaffleEventRequest(form))
      setCreated(result)
    } catch (cause) {
      /*
        🔴 **서버 400 을 폼 전체 오류로 뭉개지 않는다.** 화면 검증을 통과했는데 서버가
        거절했다면 **화면이 모르는 규칙**이 있다는 뜻이다. 어느 필드인지 알 수 없으므로
        그 사실을 문구로 밝힌다 — 관리자가 자기 입력을 다시 훑어볼 근거가 된다.

        입력값은 그대로 둔다. 다시 채우게 하면 안 된다.
      */
      setSubmitError({
        ...toErrorView(cause, '응모 이벤트를 만들지 못했습니다.'),
        canRetry: isRetryableError(cause),
        isValidation: cause instanceof ApiError && cause.status === 400,
      })
    } finally {
      submitLockRef.current = false
      setIsSubmitting(false)
    }
  }

  if (created !== null) {
    return (
      <CreatedView
        created={created}
        onReset={() => {
          setCreated(null)
          setForm(EMPTY_FORM)
        }}
      />
    )
  }

  return (
    <section className={`${READ_WIDTH} space-y-6`}>
      <div>
        <Link
          className="text-body-sm font-medium text-navy-l1 underline underline-offset-4 outline-none hover:text-navy focus-visible:ring-3 focus-visible:ring-navy focus-visible:ring-offset-2"
          to={ROUTE_PATHS.adminRaffles}
        >
          ← 응모 이벤트 관리
        </Link>
        <h1 className="mt-4 text-h1">응모 이벤트 등록</h1>
      </div>

      {/* noValidate: 브라우저 기본 말풍선 대신 화면 문구를 쓴다. 문구를 우리가 정한다. */}
      <form className="space-y-6" noValidate onSubmit={handleSubmit}>
        <div className={`${CARD} space-y-4`}>
          <h2 className="text-h4">기본 정보</h2>

          <div>
            <label className={LABEL} htmlFor="raffle-title">
              제목
            </label>
            <input
              className={`${FIELD} mt-1`}
              id="raffle-title"
              maxLength={200}
              onChange={(e) => set('title')(e.target.value)}
              type="text"
              value={form.title}
              {...invalidProps('title', errors)}
            />
            <FieldError field="title" errors={errors} />
          </div>

          <fieldset>
            <legend className={LABEL}>응모 시작</legend>
            <div className="mt-1 flex flex-wrap gap-2">
              <input
                className={FIELD}
                id="raffle-opensAtDate"
                max="9999-12-31"
                min={today}
                onChange={(e) => set('opensAtDate')(clampYear(e.target.value))}
                type="date"
                value={form.opensAtDate}
                {...invalidProps('opensAtDate', errors)}
              />
              <input
                className={FIELD}
                id="raffle-opensAtTime"
                onChange={(e) => set('opensAtTime')(e.target.value)}
                type="time"
                value={form.opensAtTime}
                {...invalidProps('opensAtTime', errors)}
              />
            </div>
            <FieldError field="opensAtDate" errors={errors} />
            <FieldError field="opensAtTime" errors={errors} />
          </fieldset>

          <fieldset>
            <legend className={LABEL}>응모 마감</legend>
            <div className="mt-1 flex flex-wrap gap-2">
              <input
                className={FIELD}
                id="raffle-closesAtDate"
                max="9999-12-31"
                min={today}
                onChange={(e) => set('closesAtDate')(clampYear(e.target.value))}
                type="date"
                value={form.closesAtDate}
                {...invalidProps('closesAtDate', errors)}
              />
              <input
                className={FIELD}
                id="raffle-closesAtTime"
                onChange={(e) => set('closesAtTime')(e.target.value)}
                type="time"
                value={form.closesAtTime}
                {...invalidProps('closesAtTime', errors)}
              />
            </div>
            <FieldError field="closesAtDate" errors={errors} />
            <FieldError field="closesAtTime" errors={errors} />
            {/* 오프셋을 직접 붙인다는 사실을 관리자에게도 알린다. */}
            <p className="mt-1 text-body-sm text-n-400">한국 시간(KST, +09:00) 기준입니다.</p>
          </fieldset>

          <div>
            <label className={LABEL} htmlFor="raffle-entryPrice">
              1엔트리당 마일리지
            </label>
            <input
              className={`${NUMBER_FIELD} mt-1`}
              id="raffle-entryPrice"
              inputMode="numeric"
              onChange={(e) => set('entryPrice')(clampNumericInput(e.target.value, ENTRY_PRICE_MAX))}
              // type="number" 를 쓰지 않는다. 스피너·지수 표기가 붙고, 브라우저가 잘못된
              // 값을 빈 문자열로 바꿔 관리자가 무엇을 입력했는지 알 수 없다.
              type="text"
              value={form.entryPrice}
              {...invalidProps('entryPrice', errors)}
            />
            <FieldError field="entryPrice" errors={errors} />
          </div>
        </div>

        <div className={`${CARD} space-y-4`}>
          <h2 className="text-h4">상품</h2>

          <div>
            <label className={LABEL} htmlFor="raffle-prizeName">
              상품명
            </label>
            <input
              className={`${FIELD} mt-1`}
              id="raffle-prizeName"
              maxLength={PRIZE_NAME_MAX}
              onChange={(e) => set('prizeName')(e.target.value)}
              type="text"
              value={form.prizeName}
              {...invalidProps('prizeName', errors)}
            />
            <FieldError field="prizeName" errors={errors} />
          </div>

          <div>
            <label className={LABEL} htmlFor="raffle-prizeQuantity">
              당첨 인원
            </label>
            <input
              className={`${NUMBER_FIELD} mt-1`}
              id="raffle-prizeQuantity"
              inputMode="numeric"
              onChange={(e) => set('prizeQuantity')(clampNumericInput(e.target.value, PRIZE_QUANTITY_MAX))}
              type="text"
              value={form.prizeQuantity}
              {...invalidProps('prizeQuantity', errors)}
            />
            <FieldError field="prizeQuantity" errors={errors} />
            {/* `quantity` 는 상품 개수가 아니라 당첨 인원이다(모델 주석). 헷갈리기 쉬워 적어 둔다. */}
            <p className="mt-1 text-body-sm text-n-400">이 이벤트에서 뽑을 사람 수입니다.</p>
          </div>

          <div>
            <label className={LABEL} htmlFor="raffle-prizeDescription">
              상품 설명 <span className="font-normal">(선택)</span>
            </label>
            <textarea
              className={`${FIELD} mt-1`}
              id="raffle-prizeDescription"
              maxLength={PRIZE_DESCRIPTION_MAX}
              onChange={(e) => set('prizeDescription')(e.target.value)}
              rows={3}
              value={form.prizeDescription}
              {...invalidProps('prizeDescription', errors)}
            />
            <FieldError field="prizeDescription" errors={errors} />
          </div>

          <div>
            <label className={LABEL} htmlFor="raffle-prizeImageUrl">
              상품 이미지 URL <span className="font-normal">(선택)</span>
            </label>
            <input
              className={`${FIELD} mt-1`}
              id="raffle-prizeImageUrl"
              maxLength={PRIZE_IMAGE_URL_MAX}
              onChange={(e) => set('prizeImageUrl')(e.target.value)}
              type="text"
              value={form.prizeImageUrl}
              {...invalidProps('prizeImageUrl', errors)}
            />
            <FieldError field="prizeImageUrl" errors={errors} />
            {/* 안 보내면 공개 상세가 영원히 빈칸이다. 선택이지만 그 사실을 알린다. */}
            <p className="mt-1 text-body-sm text-n-400">
              비워 두면 공개 상세에 이미지가 표시되지 않습니다.
            </p>
          </div>
        </div>

        {submitError !== null && (
          <div className="rounded-md bg-failed-bg p-4 text-body-sm text-failed" role="alert">
            <p className="break-words font-medium">{submitError.message}</p>
            {submitError.isValidation && (
              // 어느 칸인지 서버가 알려주지 않는다. 모르는 것을 아는 척하지 않는다.
              <p className="mt-1 break-words">
                어떤 입력이 문제인지는 서버가 알려주지 않았습니다. 위 입력을 다시 확인해 주세요.
              </p>
            )}
            {submitError.canRetry && <p className="mt-1">잠시 후 다시 시도해 주세요.</p>}
          </div>
        )}

        <button className={PRIMARY_CTA} disabled={isSubmitting} type="submit">
          {isSubmitting ? '만드는 중…' : '응모 이벤트 만들기'}
        </button>
      </form>
    </section>
  )
}

/**
 * 등록 성공.
 *
 * 🔴 **관리 목록으로 자동 이동하지 않는다.** 티켓이 열어 둔 두 선택지 중 **성공 안내를 이
 * 화면에 남기는 쪽**을 골랐다 — 등록 직후 만들어진 이벤트를 확인하는 것이 완료 기준이고,
 * 목록으로 튕기면 방금 만든 것이 어디 있는지 다시 찾아야 한다.
 *
 * (`-381` 을 쓸 당시 `/admin/raffles` 가 `ComingSoon` 자리표시여서 보낼 곳 자체가 없기도
 * 했다. `-383` 이 그 화면을 채웠지만 판단은 그대로 둔다.)
 *
 * 대신 **공개 상세로 가는 링크**를 준다. 응모는 체인을 거치지 않아 **즉시 조회된다**
 * (예측 이벤트와 다른 점이다).
 */
function CreatedView({
  created,
  onReset,
}: {
  created: CreateRaffleEventResult
  onReset: () => void
}) {
  return (
    <section aria-live="polite" className={`${READ_WIDTH} space-y-6`}>
      <h1 className="text-h1">응모 이벤트를 만들었습니다</h1>

      <div className={CARD}>
        <h2 className="break-words text-h3 text-navy">{created.title}</h2>
        <dl className="mt-4 grid grid-cols-2 gap-4">
          <div>
            <dt className="text-body-sm text-n-400">이벤트 번호</dt>
            <dd className="mt-1 text-metric-sm tabular-nums text-navy">{created.id}</dd>
          </div>
          <div>
            <dt className="text-body-sm text-n-400">1엔트리</dt>
            <dd className="mt-1 text-metric-sm tabular-nums text-navy">
              {formatMileage(created.entryPrice)} M
            </dd>
          </div>
          <div>
            <dt className="text-body-sm text-n-400">상품</dt>
            <dd className="mt-1 break-words">{created.prize.name}</dd>
          </div>
          <div>
            <dt className="text-body-sm text-n-400">당첨 인원</dt>
            <dd className="mt-1 text-metric-sm tabular-nums text-navy">{created.prize.quantity}</dd>
          </div>
        </dl>
      </div>

      {/*
        예측 이벤트 등록과 다른 점을 짚는다. 그쪽은 체인·인덱서를 거쳐 목록에 늦게 뜨는데,
        응모는 DB 뿐이라 즉시 보인다 — 같은 관리자가 두 화면을 쓰므로 헷갈릴 수 있다.
      */}
      <p className="break-words text-body-sm text-n-400">
        응모 이벤트는 체인을 거치지 않아 목록과 상세에서 바로 확인할 수 있습니다.
      </p>

      <div className="flex flex-wrap gap-2">
        <Link className={SECONDARY_ACTION} to={raffleDetailPath(created.id)}>
          만든 이벤트 보기
        </Link>
        <button className={SECONDARY_ACTION} onClick={onReset} type="button">
          새 이벤트 만들기
        </button>
      </div>
    </section>
  )
}

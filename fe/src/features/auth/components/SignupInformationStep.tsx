import { useEffect, useRef, useState, type FormEvent } from 'react'

import { authAdapter } from '@/features/auth/adapters/authAdapter'
import {
  COMMON_EMAIL_DOMAINS,
  joinEmail,
  splitEmail,
} from '@/features/auth/components/signupInformationFields'
import type {
  SignupInformationDraft,
  SignupInformationField,
  SignupInformationKey,
} from '@/features/auth/components/signupInformationFields'
import {
  validateSignupInformation,
  type SignupInformationErrors,
} from '@/features/auth/components/signupInformationValidation'
import type { AvailabilityField } from '@/features/auth/model/types'
import {
  ACCENT_BUTTON,
  FIELD_BUTTON,
  SECONDARY_BUTTON,
} from '@/features/auth/components/buttonStyles'

type AvailabilityStatus = 'unchecked' | 'checking' | 'available' | 'unavailable' | 'error'

type AvailabilityState = {
  status: AvailabilityStatus
  checkedValue: string | null
}

type AvailabilityStates = Record<AvailabilityField, AvailabilityState>

type AvailabilityRequest = {
  requestId: number
  controller: AbortController | null
}

const AVAILABILITY_LABELS: Record<AvailabilityField, string> = {
  loginId: '아이디',
  nickname: '닉네임',
}

const INITIAL_AVAILABILITY_STATE: AvailabilityStates = {
  loginId: { status: 'unchecked', checkedValue: null },
  nickname: { status: 'unchecked', checkedValue: null },
}

function isAvailabilityField(field: SignupInformationKey): field is AvailabilityField {
  return field === 'loginId' || field === 'nickname'
}

function getAvailabilityMessage(field: AvailabilityField, status: AvailabilityStatus): string {
  const label = AVAILABILITY_LABELS[field]
  switch (status) {
    case 'unchecked':
      return `${label} 중복 확인이 필요해요.`
    case 'checking':
      return `${label} 사용 가능 여부를 확인하고 있어요.`
    case 'available':
      return `${label}, 사용할 수 있어요.`
    case 'unavailable':
      return `${label}, 이미 사용 중이에요.`
    case 'error':
      return `${label} 중복 확인에 실패했어요. 다시 시도해 주세요.`
  }
}

function getAvailabilitySubmitError(field: AvailabilityField, status: AvailabilityStatus): string {
  if (status === 'checking') return `${AVAILABILITY_LABELS[field]} 중복 확인이 진행 중이에요.`
  if (status === 'unavailable') return `${AVAILABILITY_LABELS[field]}, 이미 사용 중이에요.`
  if (status === 'error') {
    return `${AVAILABILITY_LABELS[field]} 중복 확인에 실패했어요. 다시 확인해 주세요.`
  }
  return `${AVAILABILITY_LABELS[field]} 중복 확인을 완료해 주세요.`
}

/*
  이메일 칸의 테두리·포커스 링. 다른 두 분기(`<input>`·`<select>`)가 쓰는 문자열과 같은
  값이다. 여기서 상수로 뽑은 것은 **이 분기 하나가 같은 문자열을 세 번 더 쓰기** 때문이고,
  기존 두 분기는 건드리지 않았다 (S15P21A503-807).
*/
const EMAIL_CONTROL =
  'rounded-md border border-n-400 bg-n-0 px-3 py-2 outline-none focus-visible:ring-3 focus-visible:ring-navy focus-visible:ring-offset-2 aria-invalid:border-failed'

type EmailControlProps = {
  describedBy: string
  field: SignupInformationField
  inputId: string
  invalid: boolean
  onChange: (value: string) => void
  value: string
}

/**
 * 앞부분과 도메인을 나눠 받는 이메일 칸 (S15P21A503-807).
 *
 * ```
 * [ 앞부분 ]  @  [ 도메인 ]   [ 자주 쓰는 도메인 ▾ ]
 * ```
 *
 * 🔴 **폼 상태는 지금도 `email` 문자열 하나다.** 쪼개고 합치는 것은 이 컴포넌트 안에서만
 * 한다 — `SignupInformationDraft` 를 둘로 늘리면 `SignupFlow`·`SignupSubmitStep`·전송
 * 경로가 전부 딸려 온다.
 *
 * **고르는 칸은 상태가 아니라 파생값이다.** 지금 도메인이 목록에 있으면 그것을 가리키고,
 * 없으면 자리표시 항목에 머문다. "직접 입력 모드" 같은 것을 두지 않았기 때문에 도메인 칸이
 * 타이핑 중에 사라지거나 나타나지 않는다 — 고르는 칸은 도메인 칸을 **채워 주는 도구**다.
 *
 * ⚠️ 두 칸을 합쳐 100자를 넘길 수 있다. 각 칸의 `maxLength` 는 한 칸 기준이라 합계를
 * 막지 못하고, 그 경우는 검증 문구가 잡는다.
 */
function EmailControl({ describedBy, field, inputId, invalid, onChange, value }: EmailControlProps) {
  const { localPart, domain } = splitEmail(value)
  const preset = COMMON_EMAIL_DOMAINS.find((candidate) => candidate === domain) ?? ''

  /*
    앞부분 칸에 `@` 가 들어오면 거기서 갈라 두 칸에 나눠 넣는다.

    🔴 **칸을 쪼개면 브라우저 이메일 자동완성이 앞칸에 주소를 통째로 넣는다.** 붙여넣기도
    같다. 이 처리가 없으면 자동완성이 곧바로 형식 오류가 된다.
  */
  const handleLocalPartChange = (next: string) => {
    if (!next.includes('@')) {
      onChange(joinEmail(next, domain))
      return
    }
    const split = splitEmail(next)
    onChange(joinEmail(split.localPart, split.domain))
  }

  return (
    <div className={`${field.width ?? ''} flex w-full items-center gap-2`}>
      <input
        aria-describedby={describedBy}
        aria-invalid={invalid ? true : undefined}
        autoComplete={field.autoComplete}
        className={`${EMAIL_CONTROL} w-full min-w-0`}
        id={inputId}
        maxLength={field.maxLength}
        name={field.key}
        onChange={(event) => handleLocalPartChange(event.currentTarget.value)}
        placeholder={field.placeholder}
        type={field.type}
        value={localPart}
      />
      <span aria-hidden="true">@</span>
      <input
        aria-invalid={invalid ? true : undefined}
        aria-label="이메일 도메인"
        autoComplete="off"
        className={`${EMAIL_CONTROL} w-full min-w-0`}
        maxLength={field.maxLength}
        onChange={(event) => onChange(joinEmail(localPart, event.currentTarget.value))}
        placeholder="email.com"
        type="text"
        value={domain}
      />
      {/*
        고르는 칸에는 `aria-invalid` 를 붙이지 않는다. 값이 늘 목록 안이라 이 칸 자체가
        틀릴 수 없고, 틀린 것은 옆의 도메인 칸이다. 세 칸이 한 줄이라 칸마다 보이는
        `<label>` 을 세우면 줄이 무너지므로 `aria-label` 로 이름을 준다.
      */}
      <select
        aria-label="자주 쓰는 도메인 고르기"
        className={EMAIL_CONTROL}
        onChange={(event) => onChange(joinEmail(localPart, event.currentTarget.value))}
        value={preset}
      >
        {/* 고른 뒤 되돌아올 자리가 아니다 — 비우려면 도메인 칸을 지운다. */}
        <option disabled value="">
          도메인 고르기
        </option>
        {COMMON_EMAIL_DOMAINS.map((candidate) => (
          <option key={candidate} value={candidate}>
            {candidate}
          </option>
        ))}
      </select>
    </div>
  )
}

type SignupInformationStepProps = {
  fields: readonly SignupInformationField[]
  values: SignupInformationDraft
  onChange: (field: SignupInformationKey, value: string) => void
  onContinue: () => void | Promise<void>
  /**
   * 지갑 단계로 되돌아간다 (S15P21A503-603).
   *
   * 이 단계가 2번이 되면서 생겼다. **지갑을 고칠 수 있는 유일한 출구**다 — 잘못된 계정을
   * 연결했거나 다른 계정으로 바꾸고 싶을 때 이것이 없으면 가입을 처음부터 다시 해야 한다.
   *
   * 입력값은 SignupFlow 가 들고 있으므로 돌아갔다 와도 그대로다.
   */
  onBack: () => void
}

export default function SignupInformationStep({
  fields,
  values,
  onChange,
  onContinue,
  onBack,
}: SignupInformationStepProps) {
  const [errors, setErrors] = useState<SignupInformationErrors>({})
  const [availability, setAvailability] = useState<AvailabilityStates>(INITIAL_AVAILABILITY_STATE)
  const [isSubmitting, setIsSubmitting] = useState(false)
  const submitLockRef = useRef(false)
  const availabilityRequestsRef = useRef<Record<AvailabilityField, AvailabilityRequest>>({
    loginId: { requestId: 0, controller: null },
    nickname: { requestId: 0, controller: null },
  })

  useEffect(() => {
    const requests = availabilityRequestsRef.current
    return () => {
      requests.loginId.controller?.abort()
      requests.nickname.controller?.abort()
    }
  }, [])

  const handleChange = (field: SignupInformationKey, value: string) => {
    if (isAvailabilityField(field)) {
      const request = availabilityRequestsRef.current[field]
      request.controller?.abort()
      request.controller = null
      request.requestId += 1
      setAvailability((current) => ({
        ...current,
        [field]: { status: 'unchecked', checkedValue: null },
      }))
    }

    onChange(field, value)
    setErrors((current) => {
      if (!current[field] && !(field === 'password' && current.passwordConfirmation)) return current
      const next = { ...current }
      delete next[field]
      if (field === 'password') delete next.passwordConfirmation
      return next
    })
  }

  const handleAvailabilityCheck = async (field: AvailabilityField) => {
    const value = values[field]
    const validationError = validateSignupInformation(values)[field]

    if (validationError) {
      setErrors((current) => ({ ...current, [field]: validationError }))
      document.getElementById(`signup-${field}`)?.focus()
      return
    }

    setErrors((current) => {
      if (!current[field]) return current
      const next = { ...current }
      delete next[field]
      return next
    })

    const request = availabilityRequestsRef.current[field]
    request.controller?.abort()
    const controller = new AbortController()
    const requestId = request.requestId + 1
    request.requestId = requestId
    request.controller = controller

    setAvailability((current) => ({
      ...current,
      [field]: { status: 'checking', checkedValue: value },
    }))

    try {
      const available = await authAdapter.checkAvailability(field, value, controller.signal)
      const latestRequest = availabilityRequestsRef.current[field]
      if (controller.signal.aborted || latestRequest.requestId !== requestId) return

      setAvailability((current) => ({
        ...current,
        [field]: {
          status: available ? 'available' : 'unavailable',
          checkedValue: value,
        },
      }))
    } catch (cause) {
      const latestRequest = availabilityRequestsRef.current[field]
      if (
        controller.signal.aborted ||
        latestRequest.requestId !== requestId ||
        (cause instanceof DOMException && cause.name === 'AbortError')
      ) {
        return
      }

      setAvailability((current) => ({
        ...current,
        [field]: { status: 'error', checkedValue: value },
      }))
    } finally {
      const latestRequest = availabilityRequestsRef.current[field]
      if (latestRequest.requestId === requestId) latestRequest.controller = null
    }
  }

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (submitLockRef.current) return

    const nextErrors = validateSignupInformation(values)
    for (const field of ['loginId', 'nickname'] as const) {
      const state = availability[field]
      const confirmed = state.status === 'available' && state.checkedValue === values[field]
      if (!nextErrors[field] && !confirmed) {
        nextErrors[field] = getAvailabilitySubmitError(field, state.status)
      }
    }
    setErrors(nextErrors)

    const firstInvalidField = fields.find(({ key }) => nextErrors[key])
    if (firstInvalidField) {
      requestAnimationFrame(() =>
        document.getElementById(`signup-${firstInvalidField.key}`)?.focus(),
      )
      return
    }

    submitLockRef.current = true
    setIsSubmitting(true)
    try {
      await onContinue()
    } finally {
      submitLockRef.current = false
      setIsSubmitting(false)
    }
  }

  return (
    <form className="space-y-4" noValidate onSubmit={handleSubmit}>
      {fields.map((field) => {
        const inputId = `signup-${field.key}`
        const descriptionId = `${inputId}-description`
        const errorId = `${inputId}-error`
        const error = errors[field.key]
        const availabilityField = isAvailabilityField(field.key) ? field.key : null
        const availabilityState = availabilityField ? availability[availabilityField] : null
        const availabilityId = availabilityField ? `${inputId}-availability` : null
        const describedBy = [descriptionId, error ? errorId : null, availabilityId]
          .filter((id): id is string => id !== null)
          .join(' ')
        const availabilityInvalid =
          availabilityState?.status === 'unavailable' || availabilityState?.status === 'error'

        return (
          <div className="space-y-2" key={field.key}>
            <label className="block text-body-sm font-medium" htmlFor={inputId}>
              {field.label}
            </label>
            <div className="flex items-start gap-2">
              {/*
                고르는 칸은 `<select>` 로 그린다 (S15P21A503-725). 구단이 10개라 한 줄에
                담기고, 모바일에서 네이티브 피커가 뜬다. 칩으로 늘어놓으면 세로로 길어지고
                구단색을 쓰게 되는데 그 색표는 아직 FE 사본(`teamColor.ts`)에 label 로
                묶여 있다 — `@app/shared` 로 옮기는 것은 S15P21A503-689 의 몫이다.

                테두리·포커스 링은 입력창과 같은 값을 쓴다. 두 칸이 다르게 보이면 같은
                폼 안에서 어느 쪽이 입력인지 매번 다시 판단하게 된다.
              */}
              {field.control === 'email' ? (
                <EmailControl
                  describedBy={describedBy}
                  field={field}
                  inputId={inputId}
                  invalid={Boolean(error)}
                  onChange={(next) => handleChange(field.key, next)}
                  value={values[field.key]}
                />
              ) : field.control === 'select' && field.options ? (
                <select
                  aria-describedby={describedBy}
                  className={`${field.width ?? ''} w-full rounded-md border border-n-400 bg-n-0 px-3 py-2 outline-none focus-visible:ring-3 focus-visible:ring-navy focus-visible:ring-offset-2`}
                  id={inputId}
                  name={field.key}
                  onChange={(event) => handleChange(field.key, event.currentTarget.value)}
                  value={values[field.key]}
                >
                  {field.options.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
              ) : (
              <input
                aria-describedby={describedBy}
                aria-invalid={Boolean(error) || availabilityInvalid ? true : undefined}
                autoComplete={field.autoComplete}
                // 테두리가 이 요소의 유일한 식별 수단이라 3:1 이 필요하다. n-400(5.42)과
                // navy 만 그 선을 넘고 n-100·n-200·n-300 은 전부 미달이다 (§6).
                className={`${field.width ?? ''} w-full rounded-md border border-n-400 bg-n-0 px-3 py-2 outline-none focus-visible:ring-3 focus-visible:ring-navy focus-visible:ring-offset-2 aria-invalid:border-failed`}
                id={inputId}
                maxLength={field.maxLength}
                name={field.key}
                onChange={(event) => handleChange(field.key, event.currentTarget.value)}
                placeholder={field.placeholder}
                type={field.type}
                value={values[field.key]}
              />
              )}
              {availabilityField && availabilityState ? (
                <button
                  className={FIELD_BUTTON}
                  disabled={availabilityState.status === 'checking'}
                  onClick={() => void handleAvailabilityCheck(availabilityField)}
                  type="button"
                >
                  {availabilityState.status === 'checking' ? '확인 중…' : '중복 확인'}
                </button>
              ) : null}
            </div>
            <p className="text-body-sm break-words text-n-400" id={descriptionId}>
              {field.description}
            </p>
            {error ? (
              <p className="text-body-sm break-words text-failed" id={errorId}>
                {error}
              </p>
            ) : null}
            {/*
              빈 칸에는 "중복 확인이 필요합니다" 를 띄우지 않는다. 아직 아무것도 하지
              않은 사람에게 이미 떠 있는 경고이고, 필드마다 한 줄씩 쌓여 회색 소음이 된다.
              값을 넣은 순간부터 할 일이 된다.
            */}
            {availabilityField && availabilityState && availabilityId ? (
              <p
                aria-live="polite"
                className={`text-body-sm break-words ${
                  availabilityState.status === 'available'
                    ? 'font-medium text-success'
                    : availabilityInvalid
                      ? 'text-failed'
                      : 'text-n-400'
                }`}
                id={availabilityId}
              >
                {availabilityState.status === 'unchecked' && values[field.key].length === 0
                  ? ''
                  : getAvailabilityMessage(availabilityField, availabilityState.status)}
              </p>
            ) : null}
          </div>
        )
      })}

      {/*
        되돌아가기는 왼쪽 끝, 진행은 오른쪽 끝. 읽는 방향과 진행 방향이 같아진다.
        문구는 갈 곳의 이름을 쓴다 — 다른 단계의 이동 버튼과 같은 규칙이다.

        🔴 type="button" 이다. 이 폼은 submit 으로 다음 단계에 가므로, 빼면 되돌아가기가
        폼 제출이 되어 검증을 돌리고 앞으로 가 버린다.
      */}
      <div className="flex justify-between gap-2">
        <button className={SECONDARY_BUTTON} onClick={onBack} type="button">
          <span aria-hidden="true">←</span> 지갑 연결
        </button>
        <button className={ACCENT_BUTTON} disabled={isSubmitting} type="submit">
          {isSubmitting ? (
            '처리 중…'
          ) : (
            <>
              서명 <span aria-hidden="true">→</span>
            </>
          )}
        </button>
      </div>
    </form>
  )
}

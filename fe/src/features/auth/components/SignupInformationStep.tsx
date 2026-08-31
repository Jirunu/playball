import { useRef, useState, type FormEvent } from 'react'

import type {
  SignupInformationDraft,
  SignupInformationField,
  SignupInformationKey,
} from '@/features/auth/components/signupInformationFields'
import {
  validateSignupInformation,
  type SignupInformationErrors,
} from '@/features/auth/components/signupInformationValidation'

type SignupInformationStepProps = {
  fields: readonly SignupInformationField[]
  values: SignupInformationDraft
  onChange: (field: SignupInformationKey, value: string) => void
  onContinue: () => void | Promise<void>
}

export default function SignupInformationStep({
  fields,
  values,
  onChange,
  onContinue,
}: SignupInformationStepProps) {
  const [errors, setErrors] = useState<SignupInformationErrors>({})
  const [isSubmitting, setIsSubmitting] = useState(false)
  const submitLockRef = useRef(false)

  const handleChange = (field: SignupInformationKey, value: string) => {
    onChange(field, value)
    setErrors((current) => {
      if (!current[field] && !(field === 'password' && current.passwordConfirmation)) return current
      const next = { ...current }
      delete next[field]
      if (field === 'password') delete next.passwordConfirmation
      return next
    })
  }

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (submitLockRef.current) return

    const nextErrors = validateSignupInformation(values)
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
    <form className="space-y-6" noValidate onSubmit={handleSubmit}>
      {fields.map((field) => {
        const inputId = `signup-${field.key}`
        const descriptionId = `${inputId}-description`
        const errorId = `${inputId}-error`
        const error = errors[field.key]

        return (
          <div className="space-y-2" key={field.key}>
            <label className="block text-sm font-medium" htmlFor={inputId}>
              {field.label}
            </label>
            <input
              aria-describedby={error ? `${descriptionId} ${errorId}` : descriptionId}
              aria-invalid={error ? true : undefined}
              autoComplete={field.autoComplete}
              className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 outline-none focus-visible:ring-2 focus-visible:ring-slate-600 focus-visible:ring-offset-2 aria-invalid:border-red-700"
              id={inputId}
              maxLength={field.maxLength}
              name={field.key}
              onChange={(event) => handleChange(field.key, event.currentTarget.value)}
              placeholder={field.placeholder}
              type={field.type}
              value={values[field.key]}
            />
            <p className="text-sm break-words text-slate-600" id={descriptionId}>
              {field.description}
            </p>
            {error ? (
              <p className="text-sm break-words text-red-700" id={errorId}>
                {error}
              </p>
            ) : null}
          </div>
        )
      })}

      <button
        className="w-full rounded-md bg-slate-900 px-4 py-2.5 font-medium text-white outline-none hover:bg-slate-700 focus-visible:ring-2 focus-visible:ring-slate-600 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-60 sm:w-auto"
        disabled={isSubmitting}
        type="submit"
      >
        {isSubmitting ? '처리 중…' : '계속'}
      </button>
    </form>
  )
}

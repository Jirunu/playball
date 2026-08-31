import type { FormEvent } from 'react'

import type {
  SignupInformationDraft,
  SignupInformationField,
} from '@/app/components/signup/signupInformationAdapter'

type SignupInformationStepProps = {
  fields: readonly SignupInformationField[]
  values: SignupInformationDraft
  onChange: (field: string, value: string) => void
  onContinue: () => void
}

export default function SignupInformationStep({
  fields,
  values,
  onChange,
  onContinue,
}: SignupInformationStepProps) {
  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    onContinue()
  }

  return (
    <form className="space-y-6" onSubmit={handleSubmit}>
      {fields.map((field) => {
        const inputId = `signup-${field.key}`

        return (
          <div className="space-y-2" key={field.key}>
            <label className="block text-sm font-medium" htmlFor={inputId}>
              {field.label}
            </label>
            <input
              aria-describedby={`${inputId}-description`}
              className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 outline-none focus-visible:ring-2 focus-visible:ring-slate-600 focus-visible:ring-offset-2"
              id={inputId}
              name={field.key}
              onChange={(event) => onChange(field.key, event.currentTarget.value)}
              placeholder={field.placeholder}
              type="text"
              value={values[field.key] ?? ''}
            />
            <p className="text-sm break-words text-slate-600" id={`${inputId}-description`}>
              {field.description}
            </p>
          </div>
        )
      })}

      <button
        className="w-full rounded-md bg-slate-900 px-4 py-2.5 font-medium text-white outline-none hover:bg-slate-700 focus-visible:ring-2 focus-visible:ring-slate-600 focus-visible:ring-offset-2 sm:w-auto"
        type="submit"
      >
        계속
      </button>
    </form>
  )
}

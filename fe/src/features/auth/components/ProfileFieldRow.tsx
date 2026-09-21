import { useId, useState } from 'react'

import { KBO_TEAMS } from '@app/shared'

import { FIELD_BUTTON, PRIMARY_BUTTON } from '@/features/auth/components/buttonStyles'

/**
 * 내 정보 계정 카드의 한 행 (S15P21A503-730).
 *
 * 🔴 **한 행이 한 번의 `PATCH` 다.** 서버가 부분 수정을 받으므로(`PATCH /users/{userId}`)
 * 화면도 한 칸씩 보낸다. 카드 전체를 한 번에 제출하면 서버 계약과 화면이 어긋나 그 차이를
 * 여기서 메워야 한다 — 빈 칸을 걸러내고(빈 문자열은 400), *"바뀐 칸이 하나도 없음"* 도
 * 걸러내야 한다(그것도 400). 한 칸씩 보내면 둘 다 생기지 않는다.
 */

/** 보기 전용 행. 편집 대상이 아닌 값(권한 등)에 쓴다. */
export function ReadOnlyRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="border-b border-n-100 py-3 last:border-b-0">
      <dt className="text-body-sm text-n-400">{label}</dt>
      <dd className="mt-1 break-all">{children}</dd>
    </div>
  )
}

const INPUT =
  'w-full max-w-sm rounded-md border border-n-400 bg-n-0 px-3 py-2 outline-none focus-visible:ring-3 focus-visible:ring-navy focus-visible:ring-offset-2 aria-invalid:border-failed'

/** 구단 미선택. 여기서는 **지움**을 뜻한다 — 서버에는 `null` 로 나간다. */
const NO_TEAM = ''

type ProfileFieldRowProps = {
  label: string
  /**
   * 저장된 값. 구단은 미선택이 `null` 이다.
   *
   * **편집을 열 때 이 값이 초안의 시작점**이므로, 고르는 칸에서는 화면 표시가 아니라
   * **서버가 받는 코드**(`'LG'`)여야 한다.
   */
  value: string | null
  /**
   * 보기 모드에만 쓰는 표시값. 없으면 `value` 를 그대로 보여준다.
   *
   * 구단이 이것을 쓴다 — 저장 값은 축약명(`'LG'`)인데 사람이 읽는 것은 정식명
   * (`'LG 트윈스'`)이다 (S15P21A503-617).
   */
  display?: string | null
  /** 없으면 입력창, 'select' 면 구단 고르기다. */
  control?: 'select'
  /** 입력 중 값을 다듬는다. 전화번호 자동 하이픈에 쓴다. */
  format?: (value: string) => string
  type?: 'text' | 'email' | 'tel'
  maxLength?: number
  /**
   * 값의 형식을 본다. 오류 문구를 돌려주면 저장이 잠기고 그 문구가 그 자리에 뜬다. 통과는
   * `undefined` 다 (S15P21A503-820).
   *
   * 🔴 **가입과 같은 함수를 넘긴다** (`signupInformationValidation.ts` 의
   * `validateNickname`·`validateEmail`·`validatePhone`). 여기서 정규식을 직접 쓰면 같은
   * 규칙이 두 벌이 되고 한쪽만 고쳐진다.
   */
  validate?: (value: string) => string | undefined
  /** 이 행이 편집 중인가. **카드 전체에서 한 행만 참이다.** */
  isEditing: boolean
  /** 다른 행이 편집 중이면 수정 버튼을 잠근다. */
  isLocked: boolean
  isSaving: boolean
  /** 저장 실패 사유. 편집 상태를 유지한 채 이 자리에 뜬다 (완료 기준 4). */
  error: string | null
  onEdit: () => void
  onCancel: () => void
  /** 구단은 미선택을 `null` 로 올린다. 나머지는 문자열이다. */
  onSave: (next: string | null) => void
}

export default function ProfileFieldRow({
  label,
  value,
  display,
  control,
  format,
  type = 'text',
  maxLength,
  validate,
  isEditing,
  isLocked,
  isSaving,
  error,
  onEdit,
  onCancel,
  onSave,
}: ProfileFieldRowProps) {
  const inputId = useId()
  const errorId = useId()
  const [draft, setDraft] = useState('')

  const startEditing = () => {
    setDraft(value ?? NO_TEAM)
    onEdit()
  }

  const trimmed = draft.trim()
  /*
    🔴 **저장 버튼이 세 경우를 막는다.** ①②는 서버가 400 으로 거절할 요청이고, ③은 화면
    정책이다(아래).

    ① 빈 값 — 구단을 뺀 나머지는 `@Length(1, …)` 이라 빈 문자열이 400 이다. 구단만 빈 값이
       "지움" 이라는 뜻을 갖는다.
    ② 값이 그대로 — 서버가 *"바꿀 항목이 하나도 없음"* 을 400 으로 막는다. 한 행이 한 번의
       요청이므로, 값이 안 바뀌었으면 보낼 것이 없다.

    둘 다 서버가 어차피 거절하는 요청이다. 버튼을 잠그면 그 거절을 사용자가 안 만난다.
  */
  const isEmptyAllowed = control === 'select'
  const isBlank = trimmed === NO_TEAM
  const isUnchanged = trimmed === (value ?? NO_TEAM)

  /*
    🔴 **③ 형식이 틀린 값** (S15P21A503-820). `-730` 은 형식을 서버에 맡겼는데, 그 대가로
    이메일 오타를 **저장을 눌러야** 알 수 있었다. 가입 화면은 같은 값을 그 자리에서 막으므로
    두 화면이 서로 다르게 굴었다.

    ⚠️ **값이 바뀌었을 때만 본다.** 지금 값이 새 규칙에 어긋나는 기존 회원이 있을 수 있다 —
    금칙어 닉네임(S15P21A503-819)이나 `02` 로 시작하는 전화번호를 이미 쓰는 사람이다. 열자마자
    빨간 글씨를 띄우면 고칠 생각이 없던 사람에게 고장난 화면으로 보이고, 금칙어를 쓰는 회원은
    *"그 이름을 그대로 두는 것"* 조차 잘못된 상태로 읽힌다. **고치려 할 때만 걸린다.**

    안 바뀐 값은 어차피 ②가 저장을 잠그므로(보낼 것이 없다) 판정을 건너뛰어도 **더 느슨해지지
    않는다.** 그리고 이 판정은 이 행 안에서만 돌기 때문에 **다른 행의 저장을 막지 않는다** —
    한 행이 한 번의 `PATCH` 이기 때문이다.
  */
  const validationError = isUnchanged ? undefined : validate?.(trimmed)

  const canSave =
    !isSaving && !isUnchanged && (isEmptyAllowed || !isBlank) && validationError === undefined

  /** 지금 이 순간의 오류. 방금 친 값에 대한 판정이 서버가 준 지난 사유보다 앞선다. */
  const message = validationError ?? error

  if (!isEditing) {
    return (
      <div className="border-b border-n-100 py-3 last:border-b-0">
        <dt className="text-body-sm text-n-400">{label}</dt>
        <dd className="mt-1 flex items-start justify-between gap-3">
          {/* 미선택은 값 대신 그 사실을 적는다. 빈 칸만 두면 불러오기 실패처럼 보인다. */}
          <span className="break-all">
            {value === null ? <span className="text-n-400">선택 안 함</span> : (display ?? value)}
          </span>
          <button className={FIELD_BUTTON} disabled={isLocked} onClick={startEditing} type="button">
            수정
          </button>
        </dd>
      </div>
    )
  }

  return (
    <div className="border-b border-n-100 py-3 last:border-b-0">
      <label className="text-body-sm text-n-400" htmlFor={inputId}>
        {label}
      </label>
      <div className="mt-1 space-y-2">
        {control === 'select' ? (
          <select
            className={INPUT}
            id={inputId}
            onChange={(event) => setDraft(event.currentTarget.value)}
            value={draft}
          >
            {/*
              가입 화면과 같은 라벨을 쓴다 (S15P21A503-725). 거기서는 "안 보냄" 이고 여기서는
              "지움" 이지만, 사용자에게는 결과가 같다 — 라벨을 갈라 두면 같은 목록을 두 벌
              관리하게 된다.
            */}
            <option value={NO_TEAM}>선택 안 함</option>
            {KBO_TEAMS.map((team) => (
              <option key={team.code} value={team.code}>
                {team.name}
              </option>
            ))}
          </select>
        ) : (
          <input
            aria-describedby={message === null ? undefined : errorId}
            aria-invalid={message === null ? undefined : true}
            className={INPUT}
            id={inputId}
            maxLength={maxLength}
            onChange={(event) =>
              setDraft(format ? format(event.currentTarget.value) : event.currentTarget.value)
            }
            type={type}
            value={draft}
          />
        )}

        {message === null ? null : (
          <p className="text-body-sm break-words text-failed" id={errorId} role="alert">
            {message}
          </p>
        )}

        <div className="flex flex-wrap gap-2">
          <button
            className={PRIMARY_BUTTON}
            disabled={!canSave}
            onClick={() => onSave(isEmptyAllowed && isBlank ? null : trimmed)}
            type="button"
          >
            {isSaving ? '저장 중…' : '저장'}
          </button>
          <button className={FIELD_BUTTON} disabled={isSaving} onClick={onCancel} type="button">
            취소
          </button>
        </div>
      </div>
    </div>
  )
}

import { useId, useState } from 'react'

import { CONSENT_VERSIONS } from '@app/shared'

import { ACCENT_BUTTON } from '@/features/auth/components/buttonStyles'
import PrivacyConsentText from '@/features/auth/legal/PrivacyConsentText'
import TermsOfServiceText from '@/features/auth/legal/TermsOfServiceText'

/**
 * 가입 1단계 — 약관·개인정보 동의 (S15P21A503-726).
 *
 * 🔴 **지갑 연결보다 앞이다.** 무엇에 동의하는지 읽기도 전에 브라우저 확장을 열게 하지
 * 않는다. `-603` 이 지갑을 맨 앞으로 옮긴 이유(새로고침이 입력값을 지운다)는 이 단계에
 * 해당하지 않는다 — 체크박스 두 개라 잃을 것이 거의 없다.
 *
 * **동의 여부를 두 개로 나눠 밖으로 내보내지 않는다.** 둘 다 필수라 "하나만 동의" 는 다음으로
 * 못 넘어가는 상태이고, 그 구분은 이 화면 안에서만 의미가 있다.
 */

type ConsentDocumentProps = {
  title: string
  version: string
  checked: boolean
  onChange: (checked: boolean) => void
  children: React.ReactNode
}

/**
 * 약관 하나. **본문을 접어 둔다** — 두 글을 펼친 채로 두면 체크박스가 스크롤 한참 아래로
 * 밀려 "동의" 버튼을 찾지 못한다.
 *
 * `<details>` 를 쓴 것은 펼침 상태·키보드·스크린 리더를 브라우저가 이미 처리하기 때문이다.
 * 직접 만들면 `aria-expanded` 와 포커스 관리를 다시 구현하게 된다.
 */
function ConsentDocument({ title, version, checked, onChange, children }: ConsentDocumentProps) {
  const checkboxId = useId()

  return (
    <section className="rounded-md border border-n-100 p-4">
      <div className="flex items-start gap-2">
        <input
          checked={checked}
          className="mt-1 size-4 shrink-0 accent-navy outline-none focus-visible:ring-3 focus-visible:ring-navy focus-visible:ring-offset-2"
          id={checkboxId}
          onChange={(event) => onChange(event.currentTarget.checked)}
          type="checkbox"
        />
        <label className="text-body font-medium break-words" htmlFor={checkboxId}>
          {title} <span className="text-body-sm text-n-400">(필수)</span>
        </label>
      </div>

      <details className="mt-3">
        <summary className="cursor-pointer text-body-sm text-navy-l1 underline underline-offset-4 outline-none hover:text-navy focus-visible:ring-3 focus-visible:ring-navy focus-visible:ring-offset-2">
          전문 보기
        </summary>
        {/*
          긴 글이라 높이를 제한하고 그 안에서 스크롤한다. 제한하지 않으면 펼친 순간
          페이지가 몇 배로 길어져 접은 의미가 사라진다.
        */}
        <div className="mt-3 max-h-80 overflow-y-auto rounded-md bg-n-50 p-4">{children}</div>
        {/*
          버전을 보여준다. 동의한 판이 무엇인지는 나중에 되짚을 때 필요한 값이고,
          서버에 기록되는 값과 같다 (S15P21A503-722).
        */}
        <p className="mt-2 text-body-sm text-n-400">버전 {version}</p>
      </details>
    </section>
  )
}

type SignupConsentStepProps = {
  onContinue: () => void
}

export default function SignupConsentStep({ onContinue }: SignupConsentStepProps) {
  const [agreedTerms, setAgreedTerms] = useState(false)
  const [agreedPrivacy, setAgreedPrivacy] = useState(false)

  const canContinue = agreedTerms && agreedPrivacy

  return (
    <div className="space-y-6">
      <div className="space-y-2">
        <h2 className="text-h3 break-words">약관에 동의해주세요</h2>
        {/*
          🔴 블록체인 기록이 지워지지 않는다는 사실을 여기서 한 번 말한다. 전문 안에도
          있지만(개인정보 동의서 5번), 전문을 펼치지 않는 사람이 대부분이다. 가입을
          되돌릴 수 없게 만드는 유일한 성질이라 접힌 글 안에만 두지 않는다.
        */}
        <p className="break-words text-n-400">
          참여와 정산 기록은 블록체인에 남고, 한 번 기록되면 탈퇴해도 지울 수 없어요.
        </p>
      </div>

      <div className="space-y-3">
        <ConsentDocument
          checked={agreedTerms}
          onChange={setAgreedTerms}
          title="이용약관"
          version={CONSENT_VERSIONS.TERMS_OF_SERVICE}
        >
          <TermsOfServiceText />
        </ConsentDocument>

        <ConsentDocument
          checked={agreedPrivacy}
          onChange={setAgreedPrivacy}
          title="개인정보 수집·이용"
          version={CONSENT_VERSIONS.PRIVACY_COLLECTION}
        >
          <PrivacyConsentText />
        </ConsentDocument>
      </div>

      {/*
        전체 동의 버튼을 두지 않는다. 두 개뿐이라 한 번 더 누르는 것이 줄지 않고,
        읽지 않고 통과하는 경로만 하나 는다.
      */}
      <button className={ACCENT_BUTTON} disabled={!canContinue} onClick={onContinue} type="button">
        동의하고 계속하기
      </button>
    </div>
  )
}

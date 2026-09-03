import { useEffect, useState } from 'react'

import { toErrorView, type ErrorView } from '@/app/api/errorView'
import { authAdapter } from '@/features/auth/adapters/authAdapter'
import WalletBindingStatus from '@/features/auth/components/WalletBindingStatus'
import type { MyProfile } from '@/features/auth/model/types'
import { toChecksumAddress } from '@/features/wallet'

const CARD = 'rounded-lg border border-n-100 bg-n-0 p-6 shadow-raised'

const ROLE_LABELS: Record<string, string> = {
  USER: '일반 회원',
  ADMIN: '관리자',
}

/**
 * 잔액 표시.
 *
 * 서버가 문자열로 준다 — 체인 값이라 자바스크립트 안전 정수 범위를 넘을 수 있고,
 * Number() 로 바꾸면 조용히 값이 틀어진다. BigInt 는 그 범위를 넘어도 정확하다.
 *
 * 변환에 실패하면 원본을 그대로 보여준다. 잔액을 못 읽었다고 화면을 죽이는 것보다,
 * 서버가 준 값을 보여주는 편이 사용자에게도 문의에도 낫다.
 */
function formatBalance(value: string): string {
  try {
    return BigInt(value).toLocaleString('ko-KR')
  } catch {
    return value
  }
}

type FieldProps = {
  label: string
  children: React.ReactNode
}

function Field({ label, children }: FieldProps) {
  return (
    <div className="border-b border-n-100 py-3 last:border-b-0">
      <dt className="text-body-sm text-n-400">{label}</dt>
      <dd className="mt-1 break-all">{children}</dd>
    </div>
  )
}

export default function MyProfilePage() {
  const [profile, setProfile] = useState<MyProfile | null>(null)
  const [error, setError] = useState<ErrorView | null>(null)
  const [retryCount, setRetryCount] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    void retryCount

    void authAdapter
      .getMyProfile(controller.signal)
      .then((value) => {
        if (controller.signal.aborted) return
        setProfile(value)
      })
      .catch((cause: unknown) => {
        if (cause instanceof DOMException && cause.name === 'AbortError') return
        setError(toErrorView(cause, '내 정보를 불러오지 못했습니다.'))
      })

    return () => controller.abort()
  }, [retryCount])

  if (error !== null) {
    return (
      <section className="space-y-4" aria-labelledby="my-profile-heading">
        <h1 className="text-h1" id="my-profile-heading">
          내 정보
        </h1>
        <div className="rounded-lg border border-failed bg-failed-bg p-6" role="alert">
          <p className="text-body-sm break-words text-failed">{error.message}</p>
          {/* 서버가 낸 오류에만 붙는다 (S15P21A503-250). */}
          {error.requestId === undefined ? null : (
            <p className="mt-1 text-body-sm break-all text-failed">오류 번호: {error.requestId}</p>
          )}
          <button
            className="mt-3 rounded-md border border-failed bg-n-0 px-3 py-2 text-body-sm font-medium text-failed hover:bg-n-50"
            onClick={() => {
              setError(null)
              setRetryCount((count) => count + 1)
            }}
            type="button"
          >
            다시 시도
          </button>
        </div>
      </section>
    )
  }

  if (profile === null) {
    return (
      <section className="space-y-4" aria-labelledby="my-profile-heading">
        <h1 className="text-h1" id="my-profile-heading">
          내 정보
        </h1>
        <p className="py-12 text-center text-body-sm text-n-400">불러오는 중…</p>
      </section>
    )
  }

  return (
    <section className="space-y-6" aria-labelledby="my-profile-heading">
      <h1 className="text-h1" id="my-profile-heading">
        내 정보
      </h1>

      {/*
        계정과 잔액을 나란히 둔다. 둘 다 짧아서 한 줄씩 쌓으면 세로만 길어지고
        콘텐츠 영역(1200)의 가로가 빈다. 연락처·지갑은 값이 길어 아래에 폭을 다 쓴다.
      */}
      <div className="grid grid-cols-2 gap-6">
        <div className={CARD}>
          <h2 className="text-h4">계정</h2>
          <dl className="mt-2">
            <Field label="닉네임">{profile.nickname}</Field>
            <Field label="권한">{ROLE_LABELS[profile.role] ?? profile.role}</Field>
          </dl>
        </div>

        <div className={CARD}>
          <h2 className="text-h4">잔액</h2>
          {/*
            숫자를 heading 으로 키우지 않는다 (§7-15). metric 은 크기·굵기에 더해
            tabular-nums 를 전제로 하는 별도 계열이고, 그래야 포인트와 마일리지의
            자릿수가 세로로 맞는다. 등폭 글꼴은 필요 없다 — 숫자 폭만 고정하면 된다.
          */}
          <dl className="mt-2">
            <Field label="포인트">
              <span className="text-metric-md tabular-nums">
                {formatBalance(profile.pointBalance)}
              </span>
            </Field>
            <Field label="마일리지">
              <span className="text-metric-md tabular-nums">
                {formatBalance(profile.mileageBalance)}
              </span>
            </Field>
          </dl>
        </div>
      </div>

      <div className={CARD}>
        <h2 className="text-h4">연락처</h2>
        <dl className="mt-2">
          <Field label="이메일">{profile.email}</Field>
          <Field label="전화번호">{profile.phone}</Field>
          <Field label="주소">{profile.address}</Field>
        </dl>
      </div>

      <div className={CARD}>
        <h2 className="text-h4">지갑</h2>
        {/*
          읽기 전용이다. 변경 UI 를 두지 않는다 -- 지갑은 가입 때 한 번 바인딩되고
          users.walletAddress 가 NOT NULL UNIQUE 라 바꾸는 개념이 없다.

          마스킹하지 않는다. 지갑 주소는 비밀이 아니라 체인에 공개된 식별자이고,
          가리면 사용자가 자기 지갑을 대조할 수 없다. 가입 흐름의 다른 화면들과도 맞춘다.
        */}
        <dl className="mt-2">
          <Field label="등록된 지갑 주소">
            <span className="font-mono text-body-sm">
              {toChecksumAddress(profile.walletAddress)}
            </span>
          </Field>
        </dl>
        {/* 등록된 지갑(서버)과 지금 연결된 지갑(브라우저)은 다른 것이다 (S15P21A503-126). */}
        <WalletBindingStatus boundAddress={profile.walletAddress} />
        <p className="mt-3 text-body-sm text-n-400">
          지갑 주소는 가입할 때 확인된 값이며 변경할 수 없습니다.
        </p>
      </div>
    </section>
  )
}

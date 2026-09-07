import { useEffect, useId, useState } from 'react'
import { Link } from 'react-router'

import { toErrorView, type ErrorView } from '@/app/api/errorView'
import { ROUTE_PATHS } from '@/app/routePaths'
import { authAdapter } from '@/features/auth/adapters/authAdapter'
import WalletBindingStatus from '@/features/auth/components/WalletBindingStatus'
import type { MyProfile } from '@/features/auth/model/types'
import { ChargeHistory } from '@/features/point-charge'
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

/**
 * PlayBall 지갑 안의 두 화폐.
 *
 * 탭이 잔액과 내역을 함께 바꾼다 — 포인트 탭이면 포인트 잔액과 포인트 내역, 마일리지 탭이면
 * 마일리지 쪽이다.
 */
const CURRENCIES = ['POINT', 'MILEAGE'] as const
type Currency = (typeof CURRENCIES)[number]

const CURRENCY_LABELS: Record<Currency, string> = {
  POINT: '포인트',
  MILEAGE: '마일리지',
}

const CURRENCY_UNITS: Record<Currency, string> = {
  POINT: 'P',
  MILEAGE: 'M',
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
    <section className="max-w-read space-y-6" aria-labelledby="my-profile-heading">
      <h1 className="text-h1" id="my-profile-heading">
        내 정보
      </h1>

      {/*
        화면을 두 축으로 나눈다 (S15P21A503-289).

          나의 PlayBall 지갑   서비스 안에 있는 내 자산. 잔액·내역·충전
          연결된 MetaMask 지갑  지금 이 브라우저가 열어 둔 계정

        전에는 "지갑" 카드 하나에 둘이 섞여 있어서, 사용자가 "내 자산이 어디 있나" 와
        "지금 뭘 연결했나" 를 구분하지 못했다.
      */}
      <PlayBallWallet profile={profile} />

      <ConnectedWallet boundAddress={profile.walletAddress} />

      <div className={CARD}>
        <h2 className="text-h4">계정</h2>
        <dl className="mt-2">
          <Field label="닉네임">{profile.nickname}</Field>
          <Field label="권한">{ROLE_LABELS[profile.role] ?? profile.role}</Field>
          <Field label="이메일">{profile.email}</Field>
          <Field label="전화번호">{profile.phone}</Field>
          <Field label="주소">{profile.address}</Field>
        </dl>
      </div>
    </section>
  )
}

function PlayBallWallet({ profile }: { profile: MyProfile }) {
  const [currency, setCurrency] = useState<Currency>('POINT')
  const tabsId = useId()

  const balance = currency === 'POINT' ? profile.pointBalance : profile.mileageBalance

  return (
    <div className={CARD}>
      <h2 className="text-h4">나의 PlayBall 지갑</h2>

      <div className="mt-3 flex gap-2" role="tablist" aria-label="자산 종류">
        {CURRENCIES.map((value) => {
          const selected = value === currency
          return (
            <button
              aria-controls={`${tabsId}-panel`}
              aria-selected={selected}
              className={`rounded-md px-3 py-2 text-body-sm font-medium outline-none focus-visible:ring-3 focus-visible:ring-navy focus-visible:ring-offset-2 ${
                selected ? 'bg-navy text-n-0' : 'border border-n-400 bg-n-0 hover:bg-n-50'
              }`}
              id={`${tabsId}-tab-${value}`}
              key={value}
              onClick={() => {
                setCurrency(value)
              }}
              role="tab"
              type="button"
            >
              {CURRENCY_LABELS[value]}
            </button>
          )
        })}
      </div>

      <div
        aria-labelledby={`${tabsId}-tab-${currency}`}
        className="mt-4"
        id={`${tabsId}-panel`}
        role="tabpanel"
      >
        <p className="text-body-sm text-n-400">{CURRENCY_LABELS[currency]} 잔액</p>
        <p className="mt-1">
          <span className="text-metric-lg tabular-nums">{formatBalance(balance)}</span>{' '}
          {CURRENCY_UNITS[currency]}
        </p>

        {/*
          충전은 포인트만이다. 마일리지는 베팅 보상으로 적립되고 응모에 쓰는 화폐라 직접
          충전하는 경로가 없다. 인출은 컨트랙트(S15P21A503-198)만 있고 API·화면이 없어
          버튼을 두지 않는다 — 누를 데가 없는 버튼은 사용자를 속인다.
        */}
        {currency === 'POINT' ? (
          <Link
            className="mt-4 inline-block rounded-md bg-lime px-4 py-3 font-medium text-navy outline-none hover:bg-lime-d1 focus-visible:ring-3 focus-visible:ring-navy focus-visible:ring-offset-2"
            to={ROUTE_PATHS.charge}
          >
            충전하기
          </Link>
        ) : null}

        <p className="mt-4 text-body-sm text-n-400">지갑 주소</p>
        <p className="mt-1 font-mono text-body-sm break-all">
          {toChecksumAddress(profile.walletAddress)}
        </p>

        <h3 className="mt-6 text-h5">내역</h3>
        <div className="mt-2">
          {currency === 'POINT' ? (
            <ChargeHistory />
          ) : (
            /*
              마일리지 내역은 백엔드에 데이터 구조가 없다. ADR-0008 이 차감 원장을 두지
              않기로 확정했고, 사용 내역은 raffle_entries × entryPrice 로 역산해야 한다.
              목업으로 만들면 백엔드가 만들 수 없는 응답을 프론트가 그려 놓는 상태가 된다.
            */
            <p className="py-8 text-center text-body-sm text-n-400">
              마일리지 내역은 준비 중입니다. 잔액만 먼저 보여드립니다.
            </p>
          )}
        </div>
      </div>
    </div>
  )
}

function ConnectedWallet({ boundAddress }: { boundAddress: string }) {
  return (
    <div className={CARD}>
      <h2 className="text-h4">연결된 MetaMask 지갑</h2>
      {/*
        위 PlayBall 지갑과 다른 것이다. 이쪽은 브라우저가 지금 열어 둔 계정이고, 포인트가
        들어 있는 곳이 아니다. WalletBindingStatus 가 등록 지갑과 대조해 알려준다
        (S15P21A503-126).
      */}
      <WalletBindingStatus boundAddress={boundAddress} />
      <p className="mt-3 text-body-sm text-n-400">
        가입할 때 등록한 지갑은 바꿀 수 없습니다. 브라우저에 다른 계정을 열어 두어도 포인트는 위
        PlayBall 지갑에 그대로 있습니다.
      </p>
    </div>
  )
}

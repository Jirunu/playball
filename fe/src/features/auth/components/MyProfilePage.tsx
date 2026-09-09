import { useEffect, useState } from 'react'
import { Link } from 'react-router'

import { toErrorView, type ErrorView } from '@/app/api/errorView'
import { ROUTE_PATHS } from '@/app/routePaths'
import { authAdapter } from '@/features/auth/adapters/authAdapter'
import ConnectedWalletCard from '@/features/auth/components/ConnectedWalletCard'
import { useCurrentUserId } from '@/features/auth/hooks/useCurrentUserId'
import type { MyProfile } from '@/features/auth/model/types'
import { WalletHistory } from '@/features/point-charge'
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
  const userId = useCurrentUserId()
  const [profile, setProfile] = useState<MyProfile | null>(null)
  const [error, setError] = useState<ErrorView | null>(null)
  const [reloadCount, setReloadCount] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    void reloadCount

    void authAdapter
      .getMyProfile(userId, controller.signal)
      .then((value) => {
        if (controller.signal.aborted) return
        setProfile(value)
      })
      .catch((cause: unknown) => {
        if (cause instanceof DOMException && cause.name === 'AbortError') return
        setError(toErrorView(cause, '내 정보를 불러오지 못했습니다.'))
      })

    return () => controller.abort()
  }, [userId, reloadCount])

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
              setReloadCount((count) => count + 1)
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
        화면을 두 축으로 나눈다 (S15P21A503-289).

          나의 PlayBall 지갑    서비스 안에 있는 내 자산. 포인트·마일리지 잔액
          연결된 MetaMask 지갑  지금 이 브라우저가 열어 둔 지갑

        전에는 "지갑" 카드 하나에 둘이 섞여 있어서, 사용자가 "내 자산이 어디 있나" 와
        "지금 뭘 연결했나" 를 구분하지 못했다. 나란히 두어 대비시킨다.

        MetaMask 를 오른쪽에 둔다 — 확장 팝업이 브라우저 오른쪽에서 열리므로, 화면의 카드와
        실제로 열리는 창의 자리가 맞는다. 그러면 코인의 흐름은 오른쪽에서 왼쪽이 된다.
      */}
      {/*
        좁은 화면에서는 한 칸으로 떨어뜨린다 (S15P21A503-394). 브레이크포인트가 없어서
        375px 에서 카드가 각각 158px 이 됐다 — 잔액·버튼·주소가 그 안에서 줄바꿈됐다.
        인출·베팅 화면은 이미 `md:` 를 쓰고 있다.
      */}
      <div className="grid gap-6 md:grid-cols-2">
        <PlayBallWallet profile={profile} />
        {/*
          각주를 이 화면에 맞게 바꾼다 (S15P21A503-394). 기본 문구는 "충전할 코인은 이
          지갑에서 나갑니다" 인데, 내 정보는 충전과 인출 **둘 다의 출발점**이라 절반만
          설명하는 말이 된다. 인출 화면도 같은 이유로 자기 문구를 넘긴다.
        */}
        <ConnectedWalletCard
          boundAddress={profile.walletAddress}
          note="충전한 코인은 이 지갑에서 나가고, 인출한 코인은 이 지갑으로 들어옵니다. 가입시 등록한 지갑은 바꿀 수 없습니다."
        />
      </div>

      <div className={CARD}>
        <h2 className="text-h4">내역</h2>
        <p className="mt-1 text-body-sm text-n-400">
          충전·인출 기록을 조건으로 찾아볼 수 있습니다.
        </p>
        <div className="mt-4">
          {/*
            확정이 뒤늦게 오는 흐름(충전 민팅·인출 소각)에서 표는 스스로 다시 읽는데,
            잔액 카드는 진입 시 한 번만 읽었다. 그래서 *내역은 실패, 잔액은 아직 묶인 값*
            인 화면이 됐다 (S15P21A503-391). 표가 결말을 보면 여기서 잔액을 다시 읽는다.
          */}
          <WalletHistory onSettled={() => setReloadCount((count) => count + 1)} />
        </div>
      </div>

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

/**
 * 나의 PlayBall 지갑 — 서비스 안에 있는 내 자산.
 *
 * **두 잔액을 한 번에 보여준다.** 탭으로 갈랐더니 한쪽을 보려면 다른 쪽이 사라져서, "지금
 * 얼마씩 갖고 있나" 를 한눈에 볼 수 없었다. 내역은 조건이 많아 아래 카드로 내렸다.
 *
 * 🔴 **두 화폐를 블록으로 가른다** (S15P21A503-394). 전에는 두 잔액을 2열로 놓고 아래에
 * `포인트 충전하기`·`포인트 인출하기` 를 나란히 뒀는데, 그 버튼이 **마일리지 열 아래까지
 * 걸쳐 보여** 마일리지도 충전·인출되는 것처럼 읽혔다. 액션을 그 화폐 블록 안에 넣는다.
 */
function PlayBallWallet({ profile }: { profile: MyProfile }) {
  /*
    인출 가용액은 포인트 잔액과 **다를 수 있다** (S15P21A503-418) — 체인에 실재하는 토큰만
    소각할 수 있어서다. 같을 때는 보조 줄을 숨긴다: 지금은 Soft 가 0 이라 늘 같고, 없는
    구분을 설명하면 "포인트가 왜 두 개냐" 를 먼저 묻게 된다. 갈라지는 순간에만 나타난다.
  */
  const showWithdrawable = profile.withdrawableBalance !== profile.pointBalance

  return (
    <div className={CARD}>
      <h2 className="text-h4">나의 PlayBall 지갑</h2>

      {/* 화폐마다 한 블록. 경계선이 "여기까지가 포인트" 를 말한다. */}
      <dl className="mt-4 divide-y divide-n-100">
        <div className="pb-5">
          <dt className="text-body-sm text-n-400">{CURRENCY_LABELS.POINT}</dt>
          <dd className="mt-1">
            {/* 자릿수가 세로로 맞도록 tabular-nums 를 쓴다 (design-system.md §7-15). */}
            <span className="text-metric-md tabular-nums">
              {formatBalance(profile.pointBalance)}
            </span>{' '}
            {CURRENCY_UNITS.POINT}
            {showWithdrawable ? (
              <span className="mt-1 block text-body-sm text-n-400">
                이 중 인출 가능{' '}
                <span className="tabular-nums">{formatBalance(profile.withdrawableBalance)}</span>{' '}
                {CURRENCY_UNITS.POINT} — 나머지는 블록체인 반영이나 처리 중인 건으로 묶여 있습니다.
              </span>
            ) : null}
          </dd>

          {/*
            액션은 **포인트 블록 안에** 둔다. 충전·인출은 포인트만이고, 마일리지는 베팅
            보상으로 적립되어 응모에 쓰는 화폐라 직접 충전하거나 인출하는 경로가 없다.

            인출 진입점은 여기 하나다. 첫 화면에는 두지 않았다 — 잔액을 보고 결정하는 일이라
            내 정보에서 들어가는 것이 자연스럽다.
          */}
          <div className="mt-4 flex flex-wrap gap-3">
            <Link
              className="inline-block rounded-md bg-lime px-4 py-3 font-medium text-navy outline-none hover:bg-lime-d1 focus-visible:ring-3 focus-visible:ring-navy focus-visible:ring-offset-2"
              to={ROUTE_PATHS.charge}
            >
              충전하기
            </Link>
            <Link
              className="inline-block rounded-md border border-navy px-4 py-3 font-medium text-navy outline-none hover:bg-n-50 focus-visible:ring-3 focus-visible:ring-navy focus-visible:ring-offset-2"
              to={ROUTE_PATHS.withdraw}
            >
              인출하기
            </Link>
          </div>
        </div>

        <div className="pt-5">
          <dt className="text-body-sm text-n-400">{CURRENCY_LABELS.MILEAGE}</dt>
          <dd className="mt-1">
            <span className="text-metric-md tabular-nums">
              {formatBalance(profile.mileageBalance)}
            </span>{' '}
            {CURRENCY_UNITS.MILEAGE}
            {/* 액션이 없는 이유를 그 자리에서 말한다. 없는 버튼을 찾지 않게 한다. */}
            <span className="mt-1 block text-body-sm text-n-400">
              베팅 보상으로 적립되고 응모에 씁니다. 충전·인출은 없습니다.
            </span>
          </dd>
        </div>
      </dl>
      <p className="mt-5 text-body-sm text-n-400">지갑 주소</p>
      <p className="mt-1 font-mono text-body-sm break-all">
        {toChecksumAddress(profile.walletAddress)}
      </p>
    </div>
  )
}

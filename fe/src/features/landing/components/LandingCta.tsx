import { useEffect, useState } from 'react'
import { Link } from 'react-router'

import { ROUTE_PATHS } from '@/app/routePaths'
import { authAdapter, formatBalance, useAuth, useCurrentUserId } from '@/features/auth'
import type { MyProfile } from '@/features/auth'

/*
  버튼 두 모양. design-system §6 의 토큰 수준 제약을 따른다.

  - accent 는 `lime` 면 + **`navy` 글자** — 흰 글씨는 라임 위에서 대비 1.17 로 안 읽힌다
  - secondary 는 테두리가 유일한 식별 수단이라 `navy`(12.27). `n-100`·`n-200` 은 3:1 미달
  - 포커스 링은 `navy` 3px (§6 포커스)

  `/account` 의 충전·인출 버튼과 같은 조합이되 **랜딩은 첫 행동을 받는 자리라 한 단계 크다** —
  글자 `body-lg`(18px), 여백 `px-8 py-4`. §6 은 버튼 글자를 `body`/`body-sm` 으로 적지만
  그 크기로는 32px 짜리 제목 아래에서 눌러야 할 것으로 보이지 않는다.

  🔴 **accent 는 화면당 하나다** (§6). 이 랜딩에서 라임 면은 주 버튼 하나뿐이다.
*/
const BUTTON_BASE =
  'text-body-lg inline-block rounded-md px-8 py-4 font-medium outline-none focus-visible:ring-3 focus-visible:ring-navy focus-visible:ring-offset-2'
const PRIMARY_BUTTON = `${BUTTON_BASE} bg-lime text-navy hover:bg-lime-d1`
const SECONDARY_BUTTON = `${BUTTON_BASE} border border-navy text-navy hover:bg-n-50`

/**
 * 로그인 사용자의 잔액 한 줄.
 *
 * **프로필에서 읽는다.** 잔액 자원(`getMyBalance`)에는 마일리지가 없다 — `availableForBet`
 * 과 `availableForWithdraw` 둘뿐이다(`-434`). 두 화폐를 한 줄에 보여야 해서 프로필 쪽이다.
 *
 * **실패해도 화면을 죽이지 않는다.** 잔액은 랜딩의 곁가지고 버튼이 본체다. 못 읽으면
 * 이 줄만 사라진다 — 오류 문구를 랜딩 첫 화면에 띄우는 것보다 낫다. 정확한 잔액과
 * 그 실패 안내는 `/account` 가 맡는다.
 */
function BalanceLine() {
  const userId = useCurrentUserId()
  const [profile, setProfile] = useState<MyProfile | null>(null)

  useEffect(() => {
    const controller = new AbortController()

    void authAdapter
      .getMyProfile(userId, controller.signal)
      .then((value) => {
        if (controller.signal.aborted) return
        setProfile(value)
      })
      .catch(() => {
        // 위 주석 참고 — 잔액 줄만 비운다.
      })

    return () => controller.abort()
  }, [userId])

  if (profile === null) return null

  return (
    <div className="flex flex-wrap gap-3">
      <BalanceChip label="포인트" unit="P" value={profile.pointBalance} />
      <BalanceChip label="마일리지" unit="M" value={profile.mileageBalance} />
    </div>
  )
}

/**
 * 잔액 칩 하나.
 *
 * **`bg-n-50`(가라앉은 면)인 이유** — 캔버스(`n-25`) 위에 놓이므로 흰 칩으로 만들면
 * 경계가 흐리다. 한 단계 진한 면이라야 떠 보인다.
 *
 * **라벨을 붙였다.** 전에는 "보유 12,000 P · 1,200 M" 한 줄이라 `P`·`M` 이 무엇의 약자인지
 * 알 수 없었다. 숫자는 `metric` 계열이다 (§7-5: 숫자를 heading 으로 키우지 않는다).
 */
function BalanceChip({ label, unit, value }: { label: string; unit: string; value: string }) {
  return (
    <span className="inline-flex items-baseline gap-2 rounded-full border border-n-100 bg-n-50 px-5 py-2">
      <span className="text-body-sm text-n-400">{label}</span>
      <span className="text-metric-sm tabular-nums text-navy">{formatBalance(value)}</span>
      <span className="text-body-sm text-n-400">{unit}</span>
    </span>
  )
}

/**
 * 로그인 여부로 갈리는 다음 행동.
 *
 * 🔴 **리다이렉트하지 않는다** (티켓 완료 기준). 로그인 사용자를 `/events` 로 튕기면
 * 서비스 소개를 다시 볼 방법이 없어지고, 뒤로가기가 곧바로 되돌아온다.
 *
 * `status === 'loading'` 동안 버튼을 그리지 않는다. 헤더와 같은 이유다 — 비로그인용
 * "시작하기" 가 보였다가 "예측 보러가기" 로 바뀌면 새로고침마다 깜빡인다. 자리는
 * `min-h` 로 잡아 둬서 버튼이 나타날 때 아래 내용이 밀리지 않는다.
 */
export default function LandingCta() {
  const { status, user } = useAuth()

  return (
    <div className="flex min-h-32 flex-col items-start gap-4">
      {status === 'authenticated' && user !== null ? (
        <>
          <BalanceLine />
          <div className="flex flex-wrap gap-3">
            <Link className={PRIMARY_BUTTON} to={ROUTE_PATHS.events}>
              오늘의 베팅 보러가기
            </Link>
            <Link className={SECONDARY_BUTTON} to={ROUTE_PATHS.myBets}>
              내 베팅
            </Link>
          </div>
        </>
      ) : null}

      {status === 'anonymous' ? (
        <div className="flex flex-wrap gap-3">
          <Link className={PRIMARY_BUTTON} to={ROUTE_PATHS.signup}>
            가입하고 시작하기
          </Link>
          <Link className={SECONDARY_BUTTON} to={ROUTE_PATHS.events}>
            오늘의 베팅 구경하기
          </Link>
        </div>
      ) : null}
    </div>
  )
}

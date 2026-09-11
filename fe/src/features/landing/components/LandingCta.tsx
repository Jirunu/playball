import { useEffect, useState } from 'react'
import { Link } from 'react-router'

import { ROUTE_PATHS } from '@/app/routePaths'
import { authAdapter, useAuth, useCurrentUserId } from '@/features/auth'
import type { MyProfile } from '@/features/auth'

/*
  버튼 두 모양. design-system §6 의 토큰 수준 제약을 따른다.

  - accent 는 `lime` 면 + **`navy` 글자** — 흰 글씨는 라임 위에서 대비 1.17 로 안 읽힌다
  - secondary 는 테두리가 유일한 식별 수단이라 `navy`(12.27). `n-100`·`n-200` 은 3:1 미달
  - 포커스 링은 `navy` 3px (§6 포커스)

  `/me` 의 충전·인출 버튼과 같은 조합이다. 랜딩은 첫 행동을 받는 자리라 좌우 여백만
  `px-4` → `px-6` 으로 넓혔다.

  🔴 **accent 는 화면당 하나다** (§6). 이 랜딩에서 라임 면은 주 버튼 하나뿐이다.
*/
const PRIMARY_BUTTON =
  'inline-block rounded-md bg-lime px-6 py-3 font-medium text-navy outline-none hover:bg-lime-d1 focus-visible:ring-3 focus-visible:ring-navy focus-visible:ring-offset-2'
const SECONDARY_BUTTON =
  'inline-block rounded-md border border-navy px-6 py-3 font-medium text-navy outline-none hover:bg-n-50 focus-visible:ring-3 focus-visible:ring-navy focus-visible:ring-offset-2'

/**
 * 잔액 표시.
 *
 * 서버가 문자열로 준다 — 체인 값이라 자바스크립트 안전 정수 범위를 넘을 수 있고
 * `Number()` 로 바꾸면 조용히 값이 틀어진다.
 *
 * ⚠️ `MyProfilePage` 에 같은 함수가 있다. 세 번째 사용처가 생기면 `features/auth` 로
 * 올린다 — 지금 옮기면 이 티켓과 무관한 파일이 diff 에 들어온다.
 */
function formatBalance(value: string): string {
  try {
    return BigInt(value).toLocaleString('ko-KR')
  } catch {
    return value
  }
}

/**
 * 로그인 사용자의 잔액 한 줄.
 *
 * **프로필에서 읽는다.** 잔액 자원(`getMyBalance`)에는 마일리지가 없다 — `availableForBet`
 * 과 `availableForWithdraw` 둘뿐이다(`-434`). 두 화폐를 한 줄에 보여야 해서 프로필 쪽이다.
 *
 * **실패해도 화면을 죽이지 않는다.** 잔액은 랜딩의 곁가지고 버튼이 본체다. 못 읽으면
 * 이 줄만 사라진다 — 오류 문구를 랜딩 첫 화면에 띄우는 것보다 낫다. 정확한 잔액과
 * 그 실패 안내는 `/me` 가 맡는다.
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
    <p className="text-body text-n-400">
      보유{' '}
      <span className="text-metric-sm tabular-nums text-navy">
        {formatBalance(profile.pointBalance)}
      </span>{' '}
      P<span aria-hidden="true"> · </span>
      <span className="text-metric-sm tabular-nums text-navy">
        {formatBalance(profile.mileageBalance)}
      </span>{' '}
      M
    </p>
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
              예측 보러가기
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
            시작하기
          </Link>
          <Link className={SECONDARY_BUTTON} to={ROUTE_PATHS.events}>
            예측 구경하기
          </Link>
        </div>
      ) : null}
    </div>
  )
}

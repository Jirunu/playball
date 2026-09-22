import { Navigate } from 'react-router'
import type { ReactNode } from 'react'

import { ROUTE_PATHS } from '@/app/routePaths'
import { useAuth } from '@/features/auth'

/**
 * 비로그인 전용 가드. `AuthRouteGuard` 의 반대편이다.
 *
 * 로그인한 사용자에게 로그인·가입 폼은 할 일이 없는 화면이고, 실수로 다른 계정으로
 * 갈아타기 쉽다. `/signup` 은 지갑 연결·서명까지 타는 4단계 흐름이라 더 그렇다.
 *
 * **홈으로 보낸다.** `LoginPage` 가 로그인 성공 시 이미 홈으로 `replace` 이동하므로, 같은
 * 상황의 목적지를 둘로 만들지 않는다. 직전 경로로 되돌리려면 `returnTo` 를 저장할 장치가
 * 필요한데 저장소에 없다 (S15P21A503-513).
 *
 * ⚠️ **이 가드는 화면 진입만 막는다. API 호출은 막지 않는다** — 로그인 요청의 401 을
 * 세션 만료와 구분하는 처리(S15P21A503-517)는 그대로 필요하다. 다른 탭에서 로그아웃한 뒤
 * 이 탭이 로그인 요청을 보내는 경우처럼, 라우팅이 닫아도 요청은 나갈 수 있다.
 */
export default function GuestRouteGuard({ children }: { children: ReactNode }) {
  const { status } = useAuth()

  /*
    조회 중에는 튕기지 않는다. AuthProvider 는 토큰이 없으면 초기값부터 anonymous 라
    **처음 오는 사용자는 이 갈래를 거치지 않고** 폼을 바로 본다 — loading 은 토큰을 가진
    사람에게만 잠깐 스친다.

    여기서 children 을 그리면 로그인된 사용자에게 폼이 한 번 번쩍였다가 사라진다.
  */
  if (status === 'loading') {
    return <p className="text-body text-n-400">로그인 상태를 확인하는 중이에요…</p>
  }

  // replace 를 쓴다. 안 쓰면 히스토리에 로그인 경로가 남아 뒤로가기가 다시 가드로 들어와
  // 제자리를 맴돈다 (AuthRouteGuard 와 같은 이유).
  if (status === 'authenticated') {
    return <Navigate replace to={ROUTE_PATHS.home} />
  }

  return children
}

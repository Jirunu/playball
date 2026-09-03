import { Navigate } from 'react-router'
import type { ReactNode } from 'react'

import { ROUTE_PATHS } from '@/app/routePaths'
import { useAuth } from '@/features/auth'

/**
 * 로그인만 요구하는 가드. 역할은 보지 않는다.
 *
 * AdminRouteGuard 가 이것을 감싸므로, 세 상태 판정이 한 곳에만 있다. 두 벌로 두면
 * loading 처리 같은 결정이 갈라져 한 화면에서만 재현되는 버그가 된다.
 */
export default function AuthRouteGuard({ children }: { children: ReactNode }) {
  const { status } = useAuth()

  // 조회 중과 비로그인을 반드시 구분한다. 뭉치면 로그인한 사용자가 새로고침할 때마다
  // 세션 조회가 끝나기도 전에 로그인 화면으로 튕겨 나간다.
  if (status === 'loading') {
    return <p className="text-sm text-slate-500">로그인 상태를 확인하는 중입니다…</p>
  }

  // replace 를 쓴다. 안 쓰면 히스토리에 보호된 경로가 남아 뒤로가기가 다시 가드로
  // 들어와 제자리를 맴돈다.
  if (status === 'anonymous') {
    return <Navigate replace to={ROUTE_PATHS.login} />
  }

  return children
}

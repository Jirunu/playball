import { Navigate } from 'react-router'
import type { ReactNode } from 'react'

import { ROUTE_PATHS } from '@/app/routePaths'
import { useAuth } from '@/features/auth'

export default function AdminRouteGuard({ children }: { children: ReactNode }) {
  const { status, user } = useAuth()

  // 조회 중과 비로그인을 반드시 구분한다. 뭉치면 로그인한 관리자가 새로고침할 때마다
  // 세션 조회가 끝나기도 전에 로그인 화면으로 튕겨 나간다.
  if (status === 'loading') {
    return <p className="text-sm text-slate-500">로그인 상태를 확인하는 중입니다…</p>
  }

  // replace 를 쓴다. 안 쓰면 히스토리에 /admin/events 가 남아 뒤로가기가 다시 가드로
  // 들어와 제자리를 맴돈다.
  if (status === 'anonymous') {
    return <Navigate replace to={ROUTE_PATHS.login} />
  }

  // 로그인은 했는데 권한이 없는 경우다. 로그인 화면으로 보내지 않는다 --
  // 이미 로그인한 사람에게 다시 로그인하라고 하면 무한 반복처럼 보인다.
  if (user?.role !== 'ADMIN') {
    return <p className="text-sm text-slate-500">관리자만 접근할 수 있습니다.</p>
  }

  return children
}

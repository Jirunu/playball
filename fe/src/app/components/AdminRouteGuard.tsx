import type { ReactNode } from 'react'

import AuthRouteGuard from '@/app/components/AuthRouteGuard'
import { useAuth } from '@/features/auth'

/**
 * 관리자 전용 가드 = 로그인 검사(AuthRouteGuard) + 역할 검사.
 *
 * 로그인 검사가 **먼저**여야 한다. 반대면 비로그인 사용자에게 "관리자만 접근할 수
 * 있습니다" 라고 하게 된다 -- 로그인하면 될 수도 있는데 안 된다고 말하는 셈이다.
 */
export default function AdminRouteGuard({ children }: { children: ReactNode }) {
  const { user } = useAuth()

  return (
    <AuthRouteGuard>
      {/*
        로그인은 했는데 권한이 없는 경우다. 로그인 화면으로 보내지 않는다 --
        이미 로그인한 사람에게 다시 로그인하라고 하면 무한 반복처럼 보인다.
      */}
      {user?.role !== 'ADMIN' ? (
        <p className="text-sm text-slate-500">관리자만 접근할 수 있습니다.</p>
      ) : (
        children
      )}
    </AuthRouteGuard>
  )
}

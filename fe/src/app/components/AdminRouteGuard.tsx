import type { ReactNode } from 'react'

// 로그인/세션 기능이 아직 없다. 관리자 판정 근거가 생기기 전까지 임시 플래그로 통과시킨다.
// 로그인은 별도 Story 에서 붙이고, 그때 이 상수만 실제 세션 조회로 교체한다.
const IS_ADMIN_TEMPORARILY_ALLOWED = true

export default function AdminRouteGuard({ children }: { children: ReactNode }) {
  if (!IS_ADMIN_TEMPORARILY_ALLOWED) {
    return <p className="text-sm text-slate-500">관리자만 접근할 수 있습니다.</p>
  }
  return children
}

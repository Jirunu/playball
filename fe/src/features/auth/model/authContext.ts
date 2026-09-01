import { createContext, useContext } from 'react'

import type { AuthUser, LogInRequest } from '@/features/auth/model/types'

/**
 * 세션 상태 세 가지.
 *
 * `user !== null` 로 대신하지 않는다. **조회 중(loading)과 비로그인(anonymous)은 둘 다
 * user 가 null** 이라 구분되지 않고, 그러면 라우트 가드가 조회가 끝나기도 전에
 * 로그인 화면으로 튕겨 낸다.
 */
export type AuthStatus = 'loading' | 'authenticated' | 'anonymous'

export type AuthState = {
  status: AuthStatus
  /** loading·anonymous 에서는 null 이다. */
  user: AuthUser | null
  /** 어댑터 호출 → 토큰 저장 → 상태 갱신까지 한 묶음이다. 실패는 그대로 던진다. */
  logIn(request: LogInRequest): Promise<AuthUser>
  /** 서버 호출이 실패해도 로컬 토큰과 상태는 반드시 지워진다. 던지지 않는다. */
  logOut(): Promise<void>
}

export const AuthContext = createContext<AuthState | null>(null)

export function useAuth(): AuthState {
  const value = useContext(AuthContext)
  // Provider 밖에서 부르면 조용히 "비로그인" 처럼 보이는 대신 즉시 알린다.
  if (value === null) throw new Error('useAuth 는 AuthProvider 안에서만 쓸 수 있습니다.')
  return value
}

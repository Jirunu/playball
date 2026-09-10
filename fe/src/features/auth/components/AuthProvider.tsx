import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'

import {
  clearAccessToken,
  getAccessToken,
  onAccessTokenRemoved,
  setAccessToken,
} from '@/app/api/authToken'
import { onUnauthorized } from '@/app/api/unauthorizedSignal'
import { authAdapter } from '@/features/auth/adapters/authAdapter'
import { AuthContext, type AuthState, type AuthStatus } from '@/features/auth/model/authContext'
import type { AuthUser, LogInRequest } from '@/features/auth/model/types'

/**
 * 앱 시작 시 세션을 한 번 복원하고, 결과를 전역으로 내려준다.
 *
 * **로딩 중에도 children 을 그대로 그린다.** 앱 전체를 가로막지 않는다 — 이벤트 목록·상세는
 * 비로그인에서도 열려야 하는데, 세션 조회를 기다리느라 화면이 멈추면 그 규칙이 깨진다.
 * 기다릴지 말지는 status 를 보는 쪽(라우트 가드, S15P21A503-128)이 정한다.
 */
export default function AuthProvider({ children }: { children: ReactNode }) {
  // 토큰이 없으면 조회할 것이 없다. 첫 방문자가 매번 401 을 한 번씩 받을 이유가 없어
  // 초기값부터 anonymous 로 둔다.
  const [status, setStatus] = useState<AuthStatus>(() =>
    getAccessToken() === null ? 'anonymous' : 'loading',
  )
  const [user, setUser] = useState<AuthUser | null>(null)

  useEffect(() => {
    if (getAccessToken() === null) return

    // StrictMode 가 개발 모드에서 effect 를 두 번 돌린다. 끊지 않으면 첫 번째 응답이
    // 나중에 도착해 두 번째 결과를 덮어쓸 수 있다.
    const controller = new AbortController()

    void (async () => {
      try {
        const session = await authAdapter.getSession(controller.signal)
        if (controller.signal.aborted) return

        // null 은 서버가 모르는 토큰이라는 뜻이다. 남겨 두면 이후 모든 요청에
        // 죽은 토큰이 실려 나간다.
        if (session === null) clearAccessToken()

        setUser(session)
        setStatus(session === null ? 'anonymous' : 'authenticated')
      } catch {
        if (controller.signal.aborted) return
        // 조회 실패는 비로그인과 같게 다루되 **토큰은 지우지 않는다.** 네트워크가 잠깐
        // 끊긴 것일 수 있고, 그때 지우면 복구된 뒤에도 다시 로그인해야 한다.
        setStatus('anonymous')
      }
    })()

    return () => controller.abort()
  }, [])

  /**
   * 세션이 끊긴 것을 두 경로로 듣는다 (S15P21A503-505).
   *
   * - **401 응답** — 이 탭의 토큰이 만료됐거나 서버가 모르는 토큰이다
   * - **다른 탭의 토큰 삭제** — 거기서 로그아웃했다
   *
   * 결론이 같으므로 처리도 같다. **여기서 화면을 이동시키지 않는다** — 상태만 anonymous 로
   * 두면 AuthRouteGuard 가 보호된 화면만 로그인 화면으로 보낸다. 전역으로 이동시키면
   * 비로그인에서도 열려야 하는 목록·상세까지 끌려간다.
   *
   * 이미 anonymous 인 경우를 따로 거르지 않는다. 같은 값을 다시 쓰는 setState 는 React 가
   * 리렌더를 건너뛰고, clearAccessToken 은 지울 것이 없으면 아무 일도 하지 않는다.
   */
  useEffect(() => {
    const dropSession = () => {
      clearAccessToken()
      setUser(null)
      setStatus('anonymous')
    }

    const offUnauthorized = onUnauthorized(dropSession)
    const offTokenRemoved = onAccessTokenRemoved(dropSession)

    return () => {
      offUnauthorized()
      offTokenRemoved()
    }
  }, [])

  const logIn = useCallback(async (request: LogInRequest): Promise<AuthUser> => {
    const result = await authAdapter.logIn(request)
    // 토큰을 먼저 저장한다. 상태가 먼저 바뀌면 그 렌더에서 나가는 요청에 토큰이 안 실린다.
    setAccessToken(result.accessToken)
    setUser(result.user)
    setStatus('authenticated')
    return result.user
  }, [])

  const logOut = useCallback(async (): Promise<void> => {
    try {
      await authAdapter.logOut()
    } catch {
      // 삼킨다. 만료된 토큰으로 로그아웃하면 서버가 401 을 주는데(S15P21A503-170),
      // 그때 로그인 상태로 남으면 사용자는 로그아웃을 영원히 못 한다.
      // 실패해도 이 기기에서 나간다는 결과는 아래에서 그대로 지켜진다.
    }
    clearAccessToken()
    setUser(null)
    setStatus('anonymous')
  }, [])

  const value = useMemo<AuthState>(
    () => ({ status, user, logIn, logOut }),
    [status, user, logIn, logOut],
  )

  return <AuthContext value={value}>{children}</AuthContext>
}

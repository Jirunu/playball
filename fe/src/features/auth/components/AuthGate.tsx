import type { ReactNode } from 'react'

import { useAuth } from '@/features/auth/model/authContext'

type AuthGateProps = {
  /**
   * 비로그인 방문자에게 그릴 것. **영역마다 문구가 다르므로 여기서 정하지 않는다** —
   * 정하면 영역이 늘 때마다 이 파일을 고쳐야 하고, 인증 컴포넌트가 도메인을 알게 된다.
   */
  anonymous: ReactNode
  /**
   * 인증 판정이 끝나기 전 자리표시. 생략하면 아무것도 그리지 않는다.
   *
   * 부르는 쪽에 자체 `loading` 표시가 있으면 생략하는 편이 낫다 — 판정은 보통 즉시 끝나고
   * 곧바로 그쪽 로딩이 이어져서, 둘 다 그리면 문구가 두 번 바뀌는 것처럼 보인다.
   */
  loading?: ReactNode
  /** 🔴 인증됐을 때만 마운트된다. */
  children: ReactNode
}

/**
 * 화면 일부를 로그인한 방문자에게만 보여준다 (S15P21A503-602).
 *
 * 공개 화면 안에 **인증이 필요한 영역**이 섞여 있을 때 쓴다. 이벤트 상세가 그렇다 — 화면
 * 자체는 누구나 볼 수 있는데 AI 영역(사전 정보·중계·사후 요약)은 로그인이 필요하다.
 *
 * 🔴 **라우트 가드가 아니다.** 화면 전체를 막는 것은 `-513` 의 영역이고, 이것은 그 화면
 * 안의 한 조각만 가린다. 그래서 이름이 `RequireAuth`·`AuthGuard` 가 아니다.
 *
 * ### 왜 `if` 로 거르지 않고 마운트하지 않나
 *
 * ```tsx
 * <AuthGate anonymous={<안내 />}>
 *   <조회하는_컴포넌트 />      ← 인증 전에는 이 함수가 아예 실행되지 않는다
 * </AuthGate>
 * ```
 *
 * 조회하는 쪽에서 `if (status !== 'authenticated') return` 으로 거르면 **조건과 컴포넌트
 * 경계가 어긋난다.** 나중에 누가 조건 위에 effect 를 하나 추가하거나 조건을 아래로 옮기면
 * 그 틈으로 요청이 새어 나간다. 경계를 조건과 일치시키면 **effect 가 존재조차 하지 않는다.**
 *
 * JSX 는 요소를 만들 뿐 실행하지 않으므로, `children` 으로 넘겨도 인증 전에는 그 컴포넌트
 * 함수가 돌지 않는다.
 *
 * 🔴 **비로그인으로 한 번이라도 인증 API 를 부르면 멀쩡한 방문자가 로그아웃된다.** 401 이
 * `notifyUnauthorized()` 로 가서 그대로 세션 만료 신호가 되고(`app/api/client.ts`),
 * `AuthProvider` 가 `dropSession()` 한다. 우회 플래그는 S15P21A503-517 이 없앴고, `-561` 의
 * 익명 재시도(`anonymousFallback`)도 답이 아니다 — 토큰을 떼고 다시 물어도 401 이다.
 *
 * ### 🔴 `loading` 과 `anonymous` 를 뭉치지 않는다
 *
 * 뭉치면 로그인한 사용자가 새로고침할 때마다 *"로그인하세요"* 가 잠깐 스쳐 지나간다.
 * `AuthStatus` 가 세 값인 이유가 그것이다 (`model/authContext.ts`).
 */
export default function AuthGate({ anonymous, loading = null, children }: AuthGateProps) {
  const { status } = useAuth()

  if (status === 'loading') return <>{loading}</>
  if (status === 'anonymous') return <>{anonymous}</>

  return <>{children}</>
}

import { useAuth } from '@/features/auth/model/authContext'

/**
 * 지금 로그인한 사용자의 ID. 본인 조회 API 경로(`/api/v1/users/{userId}/…`)에 넣는 값이다.
 *
 * **`null` 을 돌려주지 않는다.** `useAuth().user` 는 `AuthUser | null` 이라 그대로 쓰면 호출부
 * 9곳마다 절대 타지 않는 `if (user === null)` 분기나 `user!` 단언이 하나씩 생긴다. 판정을
 * 여기 한 곳에 모아 두면 호출부는 `string` 만 본다.
 *
 * **`null` 인 채로 불릴 경로가 없다.** 이 훅을 쓰는 화면은 전부 `AuthRouteGuard` 아래에 있고,
 * 그 가드는 `status === 'loading'` 동안 children 을 렌더하지 않는다(S15P21A503-128). 세션
 * 조회가 끝난 뒤에야 화면이 그려지므로, `user` 가 비어 있다면 사용자 상태가 아니라 **가드
 * 밖에서 불렀다는 개발 실수**다. 그래서 빈 값을 돌려주는 대신 던진다.
 */
export function useCurrentUserId(): string {
  const { user } = useAuth()
  if (user === null) {
    throw new Error(
      'useCurrentUserId 는 로그인 상태에서만 쓸 수 있습니다. AuthRouteGuard 안에서 부르세요.',
    )
  }
  return user.userId
}

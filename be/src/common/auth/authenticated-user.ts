/**
 * @file 인증 사용자 컨텍스트 타입 (Authenticated User Context)
 * @description JwtAuthGuard를 통과한 요청의 `request.user`에 바인딩되며, 컨트롤러에서 `@CurrentUser()` 데코레이터로 주입받는다.
 */
export type AuthenticatedUser = {
  /** 사용자 식별자 (`users.id` 문자열) */
  userId: string;
  /** 사용자 닉네임 */
  nickname: string;
  /** 소문자 정규화된 바인딩 지갑 주소 */
  walletAddress: string;
  /** 계정 권한 역할 (`USER` 또는 `ADMIN`) */
  role: string;
  /** 발급 세션 토큰 버전 (로그아웃 및 동시 세션 무효화 검증용) */
  tokenVersion: number;
};

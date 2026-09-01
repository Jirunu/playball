// 액세스 토큰 보관소. 도메인을 모르는 transport 관심사라 app/api/ 에 둔다.
//
// 저장 위치는 백엔드가 리프레시 토큰을 둘지 정해야 확정된다.
//   리프레시 있음 → 메모리 유지 (XSS 로 토큰이 새지 않는다)
//   리프레시 없음 → localStorage (없으면 새로고침마다 로그아웃된다)
// 지금은 메모리만 쓴다. 새로고침 후 세션 복원은 S15P21A503-127 에서 다룬다.

let accessToken: string | null = null

export function getAccessToken(): string | null {
  return accessToken
}

export function setAccessToken(token: string | null): void {
  accessToken = token
}

export function clearAccessToken(): void {
  accessToken = null
}

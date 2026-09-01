// 액세스 토큰 보관소. 도메인을 모르는 transport 관심사라 app/api/ 에 둔다.
//
// localStorage 에 둔다. 백엔드가 리프레시 토큰을 두지 않기로 확정해서(S15P21A503-170)
// 메모리에 두면 새로고침마다 로그아웃된다. XSS 로 토큰이 새는 것을 막지는 못하지만,
// 갱신 수단이 없는 이상 다른 선택지가 없다.

const STORAGE_KEY = 'accessToken'

export function getAccessToken(): string | null {
  // 사파리 프라이빗 모드나 "사이트 데이터 차단" 설정에서는 접근 자체가 던진다.
  // 감싸지 않으면 앱이 통째로 죽는다. 못 읽는 것은 "로그인 안 됨" 과 같은 상태다.
  try {
    return window.localStorage.getItem(STORAGE_KEY)
  } catch {
    return null
  }
}

export function setAccessToken(token: string): void {
  // 여기서는 삼키지 않는다. 저장이 실패했는데 로그인에 성공한 것처럼 두면
  // 새로고침 한 번에 세션이 사라지고 사용자는 이유를 알 수 없다.
  window.localStorage.setItem(STORAGE_KEY, token)
}

export function clearAccessToken(): void {
  // 여기서는 삼킨다. 지우기가 실패하는 환경은 애초에 저장도 못 한 환경이라 지울 토큰이
  // 없고, 로그아웃이 예외로 중단되면 사용자가 로그아웃을 못 하게 된다.
  try {
    window.localStorage.removeItem(STORAGE_KEY)
  } catch {
    // 저장소를 쓸 수 없는 환경. 저장된 토큰도 없다.
  }
}

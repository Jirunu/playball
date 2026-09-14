// 액세스 토큰 보관소. 도메인을 모르는 transport 관심사라 app/api/ 에 둔다.
//
// localStorage 에 둔다. 백엔드가 리프레시 토큰을 두지 않기로 확정해서(S15P21A503-170)
// 메모리에 두면 새로고침마다 로그아웃된다. XSS 로 토큰이 새는 것을 막지는 못하지만,
// 갱신 수단이 없는 이상 다른 선택지가 없다.

// 접두사를 붙인다. localStorage 는 origin(프로토콜+호스트+포트) 단위라 localhost:5173 에서
// 돌았던 다른 프로젝트와 저장 공간을 공유한다. 'accessToken' 같은 일반적인 이름을 쓰면
// 서로의 값을 읽고 지운다 -- 우리 앱은 모르는 토큰을 지우게 되어 있어서 더 그렇다.
// 배포 도메인에서는 안 일어나지만, 개발 중에 원인 찾기가 아주 어려운 종류의 문제다.
const STORAGE_KEY = 'playball:accessToken'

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

/**
 * **다른 탭**에서 토큰이 지워지면 알린다. 돌려받은 함수를 부르면 해제된다.
 *
 * `storage` 이벤트는 값을 바꾼 탭에는 오지 않고 나머지 탭에만 온다 — 그래서 이 구독이
 * 자기 자신의 로그아웃에는 반응하지 않는다.
 *
 * 구독을 여기 두는 이유는 `STORAGE_KEY` 다. 키를 밖으로 내보내면 저장소 지식이 두 파일로
 * 갈라져, 키를 바꿀 때 한쪽만 고치는 일이 생긴다 (S15P21A503-505).
 */
export function onAccessTokenRemoved(listener: () => void): () => void {
  const handle = (event: StorageEvent) => {
    // 다른 키의 변경과 "값이 바뀐" 경우를 거른다. 지워진 것(newValue === null)만 본다.
    if (event.key !== STORAGE_KEY || event.newValue !== null) return
    listener()
  }

  window.addEventListener('storage', handle)
  return () => window.removeEventListener('storage', handle)
}

/**
 * 표시용 천 단위 구분. 정수 문자열만 들어온다.
 *
 * `features/bets`·`features/point-withdrawal` 에 같은 두 줄이 있다. 가져다 쓰지 않는 것은
 * 도메인 feature 끼리 서로를 import 하기 시작하면 경계가 사라지기 때문이고, 인출 feature 가
 * 앞서 같은 판단을 했다. 공용으로 뺄 자리(`app/` 또는 `utils/`)는 세 번째가 생긴 지금이
 * 후보지만, 이 브랜치의 범위가 아니라 옮기지 않는다.
 *
 * 실제로는 **서버가 준 값이 검증 없이 들어온다.** 파서는 `typeof === 'string'` 까지만 보고
 * 숫자로 읽히는지는 확인하지 않는다. 읽을 수 없으면 **원본을 그대로 보여준다** — 여기서
 * 던지면 수령 화면이 통째로 폴백으로 바뀐다(`auth/MyProfilePage` 와 같은 판단).
 */
export function formatPoint(value: string): string {
  try {
    return BigInt(value).toLocaleString('ko-KR')
  } catch {
    return value
  }
}

/**
 * 표시용 천 단위 구분. 정수 문자열만 들어온다.
 *
 * ⚠️ **같은 두 줄이 이제 네 곳에 있다** — `features/bets`·`features/claims`·
 * `features/point-withdrawal`, 그리고 여기. 도메인 feature 끼리 서로를 import 하지 않기로 한
 * 판단을 따른 결과다. 공용으로 뺄 자리(`app/` 또는 `utils/`)를 만드는 것은 이 티켓의 범위가
 * 아니라 옮기지 않는다. **네 번째가 생겼다는 사실은 별도 chore 로 남긴다.**
 *
 * 실제로는 **서버가 준 값이 검증 없이 들어온다.** 파서는 `typeof === 'string'` 까지만 보고
 * 숫자로 읽히는지는 확인하지 않는다. 읽을 수 없으면 **원본을 그대로 보여준다** — 여기서
 * 던지면 마일리지 화면이 통째로 폴백으로 바뀐다(`auth/MyProfilePage` 와 같은 판단).
 */
export function formatMileage(value: string): string {
  try {
    return BigInt(value).toLocaleString('ko-KR')
  } catch {
    return value
  }
}

/**
 * 표시용 천 단위 구분. 정수 문자열만 들어온다.
 *
 * ⚠️ **같은 두 줄이 이제 네 곳에 있다** — `features/bets`·`features/claims`·
 * `features/point-withdrawal`, 그리고 여기. 도메인 feature 끼리 서로를 import 하지 않기로 한
 * 판단을 따른 결과다. 공용으로 뺄 자리(`app/` 또는 `utils/`)를 만드는 것은 이 티켓의 범위가
 * 아니라 옮기지 않는다. **네 번째가 생겼다는 사실은 별도 chore 로 남긴다.**
 */
export function formatMileage(value: string): string {
  return BigInt(value).toLocaleString('ko-KR')
}

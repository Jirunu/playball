/**
 * 표시용 천 단위 구분. 정수 문자열만 들어온다.
 *
 * 같은 두 줄이 여러 feature 에 흩어져 있다 — 도메인 feature 끼리 서로를 import 하지 않기로
 * 한 판단을 따른 결과다(`features/mileage/lib/formatMileage.ts` 와 같은 이유). 공용으로 뺄
 * 자리를 만드는 것은 이 티켓 범위가 아니다.
 */
export function formatMileage(value: string): string {
  return BigInt(value).toLocaleString('ko-KR')
}

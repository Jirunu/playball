/**
 * 잔액 표시용 포맷.
 *
 * 서버가 **문자열로** 준다 — 체인 값이라 자바스크립트 안전 정수 범위를 넘을 수 있고,
 * `Number()` 로 바꾸면 조용히 값이 틀어진다. `BigInt` 는 그 범위를 넘어도 정확하다.
 *
 * 변환에 실패하면 원본을 그대로 돌려준다. 잔액을 못 읽었다고 화면을 죽이는 것보다,
 * 서버가 준 값을 보여주는 편이 사용자에게도 문의에도 낫다.
 *
 * 🔴 **세 곳이 같은 규칙을 써야 해서 여기로 올렸다** — 내 정보(`MyProfilePage`) · 랜딩
 * CTA · 헤더. 셋이 따로 두면 천 단위 구분이나 실패 처리가 갈라진다.
 */
export function formatBalance(value: string): string {
  try {
    return BigInt(value).toLocaleString('ko-KR')
  } catch {
    return value
  }
}

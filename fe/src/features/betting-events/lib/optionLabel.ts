/**
 * 선택지 라벨에서 팀 이름만 뽑는다 (S15P21A503-528).
 *
 * ⚠️ **`승` 이 붙은 라벨은 관리자 수동 생성분뿐이다** (S15P21A503-684). BE 생성 워커는
 * `labels = [game.awayTeam, game.homeTeam]` 로 만들어 `키움` 한 마디로 온다 — 그쪽에는
 * 뗄 것이 없다. 이 함수가 남아 있는 것은 **관리자가 폼에 `한화 이글스 승` 이라고 칠 수
 * 있어서**다. 목록 카드의 비율 바는 두 칸이 좁아서 `한화 이글스 승 25%` 가 되면 잘린다.
 *
 * 🔴 **라벨은 관리자가 자유 입력하는 값이다.** `AdminEventCreate` 폼이 형식을 강제하지
 * 않으므로 `승` 으로 끝나지 않을 수 있다. 그때는 **자르지 않고 그대로 돌려준다** —
 * 규칙에 안 맞는 라벨을 억지로 깎으면 팀 이름의 일부가 사라진다.
 *
 * 서버에 팀 이름 칸이 따로 있으면 이 함수가 필요 없다. 지금은 없다.
 */
export function teamNameOf(label: string): string {
  const trimmed = label.trim()
  const withoutSuffix = trimmed.replace(/\s*승(리)?$/, '')

  // 전부 깎여 빈 문자열이 되면(라벨이 `승` 한 글자인 경우) 원본을 쓴다.
  return withoutSuffix === '' ? trimmed : withoutSuffix
}

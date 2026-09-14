/**
 * 선택지 라벨에서 팀 이름만 뽑는다 (S15P21A503-528).
 *
 * 라벨은 `한화 이글스 승` 처럼 온다. 목록 카드의 비율 바는 두 칸이 좁아서 `승` 까지 넣으면
 * `한화 이글스 승 25%` 가 되어 잘린다. 바 안에서는 **팀 이름과 퍼센트**만 읽히면 된다.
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

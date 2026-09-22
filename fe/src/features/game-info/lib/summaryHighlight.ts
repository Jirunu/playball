// 결과 요약 문단에서 **팀 이름 자리만** 찾아 낸다 (S15P21A503-775).
//
// 🔴 **원문을 바꾸지 않는다.** 조각을 순서대로 이으면 **원래 문자열과 글자 단위로 같다.**
// 자르거나 다시 쓰지 않고 *어디부터 어디까지가 팀 이름인지*만 표시한다 — 화면은 그 자리에
// 색을 깔 뿐이다.
//
// 🔴 **아무것도 import 하지 않는 순수함수만 둔다** (`utils/` 규칙).

/** 문단 조각 하나. `team` 이 `null` 이면 그냥 글자다. */
export type SummarySegment = {
  text: string
  /** 이 조각이 가리키는 팀의 축약명. 색을 고르는 데 쓴다 */
  team: string | null
}

/**
 * 요약 문단을 **팀 이름 조각과 그 사이 글자**로 쪼갠다.
 *
 * 🔴 **양 팀이 모두 등장할 때만 쪼갠다.** 한쪽만 나오는 문단에서 그 팀만 칠하면 **한 팀만
 * 눈에 띄는 화면**이 된다 — AI 가 양 팀에 균형을 맞춰 쓴 문장을 화면이 한쪽으로 기울이는
 * 셈이라 `ai/CLAUDE.md` 의 선별 편향 금지에 걸린다. 그래서 둘 중 하나라도 없으면 **아무것도
 * 칠하지 않고** 통째로 한 조각을 돌려준다.
 *
 * ⚠️ **축약명 정확 일치로만 찾는다** (`'NC'` · `'KT'`). 응답이 정식명(`'NC 다이노스'`)을 쓰면
 * 못 찾는데, 그때는 조용히 **칠하지 않는 것**이 맞다 — 억지로 맞히려다 엉뚱한 자리를 칠하는
 * 것보다 낫다 (`docs/adr/0013-team-name-notation.md` 가 말하는 한계와 같은 종류다).
 */
export function toSummarySegments(
  summary: string,
  awayTeam: string,
  homeTeam: string,
): SummarySegment[] {
  const names = [awayTeam, homeTeam].filter((name) => name.length > 0)
  // 양 팀이 다 나와야 칠한다. 같은 이름이 두 번 들어오는 경우(같은 팀끼리는 없다)도 막힌다.
  if (names.length < 2 || !names.every((name) => summary.includes(name))) {
    return [{ text: summary, team: null }]
  }

  // 한 이름이 다른 이름의 일부일 때 긴 쪽이 먼저 걸리게 한다.
  const ordered = [...names].sort((a, b) => b.length - a.length)

  const segments: SummarySegment[] = []
  let rest = summary

  while (rest.length > 0) {
    let hitIndex = -1
    let hitName = ''

    for (const name of ordered) {
      const index = rest.indexOf(name)
      if (index === -1) continue
      // 가장 앞에 나오는 것부터. 같은 자리면 위에서 정렬한 순서(긴 이름)가 이긴다.
      if (hitIndex === -1 || index < hitIndex) {
        hitIndex = index
        hitName = name
      }
    }

    if (hitIndex === -1) {
      segments.push({ text: rest, team: null })
      break
    }

    if (hitIndex > 0) segments.push({ text: rest.slice(0, hitIndex), team: null })
    segments.push({ text: hitName, team: hitName })
    rest = rest.slice(hitIndex + hitName.length)
  }

  return segments
}

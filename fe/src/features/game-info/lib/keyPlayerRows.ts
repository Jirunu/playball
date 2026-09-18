// 주요 선수를 **범주 → 순위** 두 겹의 대칭 행으로 바꾼다 (S15P21A503-773).
//
// 🔴 **`pregameRows.ts` 와 같은 이유로 존재한다.** 팀별로 그리면 한쪽 칸을 빠뜨리기 쉬우므로,
// 범주·순위 목록을 먼저 세우고 양쪽 값을 채운다. 행이 고정 목록이라 한쪽만 빠지는 일이
// 구조적으로 불가능하다 (`ai/CLAUDE.md` 선별 편향 금지).
//
// ⚠️ 다만 이 칸은 **한쪽만 있는 상태가 오지 않는다** — 양 팀 개수가 어긋나면 BE 가 양쪽 다
// `null` 로 만든다. 그래도 같은 모양을 쓰는 것은, 범주·순위가 어긋나는 경우(한쪽에만 `3위`가
// 있는 식)까지 BE 가 막아 주지는 않기 때문이다.

import type { PregameBrief, PregameKeyPlayer } from '@/features/game-info/model/types'

/**
 * 범주 영문값 → 화면 라벨.
 *
 * 🔴 **BE 가 표시 문구를 지어내지 않기로 해서 화면이 정한다.** 응답은 `win_contribution`
 * 같은 영문 그대로 온다.
 */
const CATEGORY_LABELS: Record<string, string> = {
  win_contribution: '타자 승리기여',
  avg: '타율',
  ops: 'OPS',
}

/** 알려진 범주의 표시 순서. 여기 없는 범주는 응답에 나온 순서대로 뒤에 붙는다. */
const CATEGORY_ORDER = ['win_contribution', 'avg', 'ops']

/**
 * 라벨을 찾는다. **모르는 범주면 원문을 그대로 쓴다.**
 *
 * 던지지도 감추지도 않는다 — AI 가 범주를 늘렸을 때 화면이 죽거나 그 줄이 조용히 사라지는
 * 것보다, 영문이 보여서 "새 범주가 생겼다" 를 알아차리는 편이 낫다.
 */
export function keyPlayerCategoryLabel(category: string): string {
  return CATEGORY_LABELS[category] ?? category
}

export type KeyPlayerCell = {
  player: string
  /**
   * 범주별 수치. **범주마다 모양이 다르다** — 파싱하지 않고 그대로 보여준다.
   */
  value: string | null
  /** `win_contribution` 1위에만 붙는 그날 기록. */
  detail: string | null
}

export type KeyPlayerRow = {
  /** `"1위"` 형태 그대로. 팀 순위(`"3"`)와 표기가 다르다. */
  rank: string
  away: KeyPlayerCell | null
  home: KeyPlayerCell | null
}

export type KeyPlayerGroup = {
  /** 응답의 원문 범주값. `key` 로 쓴다. */
  category: string
  label: string
  rows: KeyPlayerRow[]
}

function toCell(entry: PregameKeyPlayer): KeyPlayerCell {
  return { player: entry.player, value: entry.value, detail: entry.detail }
}

/** `category` 별로 묶는다. **처음 나온 순서를 유지**한다. */
function groupByCategory(entries: PregameKeyPlayer[]): Map<string, PregameKeyPlayer[]> {
  const groups = new Map<string, PregameKeyPlayer[]>()

  for (const entry of entries) {
    const bucket = groups.get(entry.category)
    if (bucket === undefined) groups.set(entry.category, [entry])
    else bucket.push(entry)
  }

  return groups
}

/** 알려진 범주를 앞에, 나머지를 나온 순서대로 뒤에. */
function orderCategories(away: Map<string, unknown>, home: Map<string, unknown>): string[] {
  const seen = [...away.keys(), ...home.keys()]
  const unique = [...new Set(seen)]

  const known = CATEGORY_ORDER.filter((category) => unique.includes(category))
  const unknown = unique.filter((category) => !CATEGORY_ORDER.includes(category))

  return [...known, ...unknown]
}

/**
 * 한 범주 안의 순위 목록. **양쪽을 합집합으로** 세운다.
 *
 * 한쪽에만 `3위` 가 있어도 그 줄이 사라지지 않게 하려는 것이다 — 사라지면 값이 있는 팀의
 * 3위가 통째로 안 보인다.
 */
function orderRanks(away: PregameKeyPlayer[], home: PregameKeyPlayer[]): string[] {
  return [...new Set([...away, ...home].map((entry) => entry.rank))]
}

function findByRank(entries: PregameKeyPlayer[], rank: string): KeyPlayerCell | null {
  // 같은 순위가 두 번 오면 첫 번째를 쓴다. 지어내거나 합치지 않는다.
  const found = entries.find((entry) => entry.rank === rank)
  return found === undefined ? null : toCell(found)
}

/**
 * 주요 선수 블록에 그릴 범주 묶음들.
 *
 * **양쪽 다 `null` 이면 빈 배열**이다 — 화면이 블록째 접는다.
 */
export function toKeyPlayerGroups(brief: PregameBrief): KeyPlayerGroup[] {
  const awayEntries = brief.away.keyPlayers ?? []
  const homeEntries = brief.home.keyPlayers ?? []
  if (awayEntries.length === 0 && homeEntries.length === 0) return []

  const awayGroups = groupByCategory(awayEntries)
  const homeGroups = groupByCategory(homeEntries)

  return orderCategories(awayGroups, homeGroups).map((category) => {
    const away = awayGroups.get(category) ?? []
    const home = homeGroups.get(category) ?? []

    return {
      category,
      label: keyPlayerCategoryLabel(category),
      rows: orderRanks(away, home).map((rank) => ({
        rank,
        away: findByRank(away, rank),
        home: findByRank(home, rank),
      })),
    }
  })
}

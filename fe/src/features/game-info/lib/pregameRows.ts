// 사전 정보를 **범주 단위 행**으로 바꾼다. 화면이 팀별로 그리지 않게 하려는 것이다.
//
// 🔴 **이 파일이 이 기능의 핵심 제약을 떠안는다.**
//
// `ai/CLAUDE.md` 의 절대 원칙: *"양 팀에 동일한 카테고리로 균형 있게 정보 제공 (한쪽만
// 긍정적 사실, 다른 쪽만 부정적 사실을 골라 보여주는 선별 편향 금지)"*
//
// 그래서 **"한쪽 값이 없으면 그 칸을 감춘다" 가 금지된다.** 감추면 값이 있는 팀만 그 범주가
// 보여서 비교가 한쪽으로 기운다. 없으면 양쪽 다 "정보 없음" 으로 적어야 한다.
//
// 팀별로 그리면 한쪽 칸을 빠뜨리기 쉬우므로, **범주 목록을 먼저 세우고 양쪽 값을 채우는**
// 모양으로 뒤집었다. 행이 고정 목록이라 한쪽만 빠지는 일이 구조적으로 불가능하다.

import type { PregameBrief, PregameTeamBrief } from '@/features/game-info/model/types'

/**
 * 값이 없을 때 쓰는 문구.
 *
 * **화면이 정한다.** BE 는 값을 지어내지 않고 `null` 로 흘리며, 무엇이라 쓸지는 화면 몫이라고
 * 계약이 넘겼다 (S15P21A503-522).
 */
export const NO_DATA = '정보 없음'

export type PregameRow = {
  /** 범주 이름. 두 팀에 **같은** 라벨이 쓰인다 */
  label: string
  away: string
  home: string
  /** 양쪽 다 값이 없는 행. 화면이 흐리게 처리할 수 있다 */
  bothMissing: boolean
}

/** `null` 을 문구로 바꾸는 유일한 자리. */
function show(value: string | null): string {
  return value ?? NO_DATA
}

/**
 * 숫자 칸을 그대로 문자열로 (S15P21A503-773).
 *
 * 🔴 **자릿수를 지어내지 않는다.** 타율을 `.269` 로 다듬거나 평균자책점을 소수 둘째 자리로
 * 고정하고 싶어지지만, **응답이 몇 자리까지를 의미 있는 값으로 보는지 알 방법이 없다.**
 * 자리를 고정하면 있지도 않은 정밀도를 화면이 주장하게 된다.
 *
 * ⚠️ 대신 **`6.0` 이 `6` 으로 보인다** — JSON 숫자에는 애초에 뒤따르는 0 이 없어서 파싱
 * 시점에 이미 사라진 정보다. 문자열 칸(`rank`·`winRate`)과 달리 여기서는 "원래 표기" 라는
 * 것이 남아 있지 않다.
 */
function showNumber(value: number | null): string | null {
  return value === null ? null : String(value)
}

/**
 * 승·패·무를 한 칸으로 합친다.
 *
 * **셋 중 하나라도 없으면 통째로 "정보 없음"** 이다 — `"8승 - 0무"` 처럼 반만 채운 문자열은
 * 읽는 사람이 "무승부가 0" 인지 "모르는 것" 인지 구분할 수 없다.
 */
function record(team: PregameTeamBrief): string | null {
  const { wins, losses, draws } = team
  if (wins === null || losses === null || draws === null) return null
  return `${wins}승 ${draws}무 ${losses}패`
}

/**
 * 표에 들어갈 범주. **순서가 화면 순서다.**
 *
 * `newsSummary` 는 문단이라 여기 넣지 않는다 — 팀별 블록으로 따로 그린다.
 */
const CATEGORIES: { label: string; pick: (team: PregameTeamBrief) => string | null }[] = [
  { label: '순위', pick: (t) => t.rank },
  { label: '전적', pick: record },
  // 🔴 "승리 확률" 이 아니다. 중계 응답의 같은 이름 필드와 뜻이 다르다 (model/types.ts 참고).
  { label: '승률', pick: (t) => t.winRate },
  { label: '게임차', pick: (t) => t.gamesBehind },
  { label: '최근 5경기', pick: (t) => t.recentForm },
  // 문자열을 파싱하지 않는다. 승-무-패 순서를 재해석하면 AI 표기 변경에 조용히 깨진다.
  { label: '상대전적', pick: (t) => t.headToHead },
  /*
    팀 전력비교 네 칸 (S15P21A503-773).

    **별도 블록을 만들지 않고 이 표에 붙인다.** 숫자 넷을 양 팀 나란히 보는 것이라 이 표가
    정확히 그 모양이고, 여기 넣으면 균형 규칙(한쪽만 있어도 양쪽 범주를 보여준다)을 공짜로
    얻는다. 블록을 따로 세우면 그 규칙을 거기서 다시 구현해야 한다.

    ⚠️ `teamRecord` 는 통째로 `null` 일 수 있다 — 네 행이 한꺼번에 "정보 없음" 이 된다.
  */
  { label: '팀 평균자책점', pick: (t) => showNumber(t.teamRecord?.era ?? null) },
  { label: '팀 타율', pick: (t) => showNumber(t.teamRecord?.avg ?? null) },
  { label: '평균 득점', pick: (t) => showNumber(t.teamRecord?.avgRunsScored ?? null) },
  { label: '평균 실점', pick: (t) => showNumber(t.teamRecord?.avgRunsAllowed ?? null) },
]

export function toPregameRows(brief: PregameBrief): PregameRow[] {
  return CATEGORIES.map(({ label, pick }) => {
    const away = pick(brief.away)
    const home = pick(brief.home)

    return {
      label,
      away: show(away),
      home: show(home),
      bothMissing: away === null && home === null,
    }
  })
}

/**
 * 표에 실제 값이 하나도 없는지.
 *
 * 완료 기준의 *"자료가 부족하면 있는 것만, 아예 없으면 영역을 이용 불가로 표시한다"* 에서
 * **뒤쪽**을 판정한다. 뉴스 요약은 `null` 이 오지 않으므로 이 판정에 넣지 않는다 —
 * 넣으면 `"관련 뉴스 없음"` 도 값으로 세어 영영 참이 되지 않는다.
 */
export function isEmptyBrief(rows: PregameRow[]): boolean {
  return rows.every((row) => row.bothMissing)
}

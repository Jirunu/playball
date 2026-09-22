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
  /**
   * 그 칸이 `정보 없음` 인가 (S15P21A503-891).
   *
   * 강조 행에서 **없는 값을 굵게 쓰지 않으려고** 둔다 — 한쪽만 비어 있을 때 `정보 없음` 이
   * 진짜 값과 똑같이 진하게 보였다.
   *
   * ⚠️ 화면이 `value === NO_DATA` 로 비교하지 않게 하려는 것이기도 하다. 문구를 바꾸는 날
   * 그 비교가 조용히 거짓이 된다.
   */
  awayMissing: boolean
  homeMissing: boolean
  /**
   * 먼저 읽어야 하는 행인가 (S15P21A503-891).
   *
   * 🔴 **화면이 라벨 문자열로 판정하지 않게 하려고 둔다.** `row.label === '최근 5경기'` 로
   * 쓰면 라벨을 고치는 날 **조용히 강조가 사라진다.** 어떤 범주가 강조인지는 아래
   * `CATEGORIES` 한 곳에서 정한다.
   *
   * ⚠️ **행 전체에 걸리는 값이다.** 팀별 강조가 아니다 — 이 파일 머리말의 선별 편향 금지를
   * 보라. 어느 팀 값이 나은지를 화면이 고르기 시작하면 그 원칙이 깨진다.
   */
  emphasis: boolean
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
const CATEGORIES: {
  label: string
  pick: (team: PregameTeamBrief) => string | null
  emphasis?: boolean
}[] = [
  { label: '순위', pick: (t) => t.rank },
  { label: '전적', pick: record },
  // 🔴 "승리 확률" 이 아니다. 중계 응답의 같은 이름 필드와 뜻이 다르다 (model/types.ts 참고).
  { label: '승률', pick: (t) => t.winRate },
  { label: '게임차', pick: (t) => t.gamesBehind },
  /*
    🔴 **이 둘이 먼저 읽혀야 한다** (S15P21A503-891).

    사전 정보 중 사람들이 실제로 찾는 것은 **지금 두 팀이 어떤 흐름인가**와 **붙었을 때
    어땠나**다. 나머지는 시즌 누적이라 오늘 경기를 가늠하는 데 덜 쓰인다.

    ⚠️ **자리는 그대로 두고 강조만 한다** (2026-09-22 사용자 결정). 한 번 맨 위로 올렸다가
    되돌렸다 — 표는 지금 순서(누적 → 최근 → 전력)로 읽는 편이 자연스럽다는 판단이다.

    ⚠️ **예측을 돕는 표시가 아니다.** 이 패널은 `ai/CLAUDE.md` 가 "사실 정보만" 으로 못 박은
    자리다. 어느 범주를 먼저 보게 할지일 뿐, 어느 팀이 유리하다는 해석은 없다.
  */
  { label: '최근 5경기', pick: (t) => t.recentForm, emphasis: true },
  // 문자열을 파싱하지 않는다. 승-무-패 순서를 재해석하면 AI 표기 변경에 조용히 깨진다.
  { label: '상대전적', pick: (t) => t.headToHead, emphasis: true },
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
  return CATEGORIES.map(({ label, pick, emphasis = false }) => {
    const away = pick(brief.away)
    const home = pick(brief.home)
    const bothMissing = away === null && home === null

    return {
      label,
      away: show(away),
      home: show(home),
      bothMissing,
      awayMissing: away === null,
      homeMissing: home === null,
      /*
        🔴 **양쪽 다 없으면 강조하지 않는다.** `정보 없음 / 정보 없음` 을 굵게 쓸 이유가
        없고, 그러면 화면이 "굵은 회색" 이라는 앞뒤 안 맞는 모습이 된다. 흐림이 이긴다.
      */
      emphasis: emphasis && !bothMissing,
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

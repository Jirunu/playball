/**
 * 도크 여닫이 연출 (S15P21A503-724).
 *
 * 🔴 **버튼에서 펼쳐지고 버튼으로 빨려 들어간다** (2026-09-17 결정).
 *
 * ```
 *  열기  판(+입력창)이 버튼에서 자라남 → 잠시 뒤 말풍선이 아래에서 위로 하나씩
 *  닫기  말풍선이 위에서 아래로 하나씩 버튼 쪽으로 빨려 들어감 → 마지막에 판이 접힘
 * ```
 *
 * ## 🔴 두 가지가 이 파일 밖과 맞물려 있다 — 어긋나면 조용히 깨진다
 *
 * | 맞물린 곳 | 무엇이 | 어긋나면 |
 * |---|---|---|
 * | `eventComments.css` | `animation-duration` 이 `BUBBLE_MS`·`PANEL_MS` 와 같아야 한다 | 연출 중간에 튀거나 끊긴다 |
 * | `EventCommentsButton` | `CLOSE_TOTAL_MS` 뒤에 언마운트한다 | 짧으면 **연출이 잘리고**, 길면 빈 화면이 남는다 |
 *
 * ## 🔴 계단은 **아래에서부터 세고 위쪽은 잘라 낸다**
 *
 * 목록에 60개가 쌓여 있어도 보이는 것은 아래 몇 개뿐이다. 그래서 지연을 **맨 아래 말풍선
 * 기준**(`indexFromBottom`)으로 재고 `MAX_STAGGER_STEPS` 에서 자른다. 목록 전체 길이로
 * 재면 화면 밖 댓글이 계단을 다 써 버려서 **보이는 것들이 전부 같은 시각에 움직인다** —
 * 계단이 있으나 마나가 된다.
 *
 * 닫을 때는 같은 값을 뒤집어 쓴다(`MAX - step`). 그래서 **위가 먼저** 빠지고, 잘린 구간
 * (화면 밖)은 지연 0 이라 어차피 안 보인 채로 사라진다.
 */

/** 말풍선 사이 간격(ms) */
const STAGGER_MS = 35

/** 계단을 놓는 최대 개수. 이보다 위는 전부 같은 칸으로 묶인다 */
const MAX_STAGGER_STEPS = 6

/** 말풍선 하나가 나타나거나 사라지는 시간(ms). CSS 와 같아야 한다 */
const BUBBLE_MS = 180

/** 판이 자라거나 접히는 시간(ms). CSS 와 같아야 한다 */
const PANEL_MS = 180

/** 판이 자란 뒤 첫 말풍선이 나오기까지 기다리는 시간(ms) */
const OPEN_LEAD_MS = 120

/** 말풍선이 전부 빠지는 데 걸리는 시간(ms). 판은 이 뒤에 접힌다 */
export const BUBBLES_OUT_MS = MAX_STAGGER_STEPS * STAGGER_MS + BUBBLE_MS

/** 닫기 연출 전체 길이(ms). 이 뒤에 도크를 언마운트한다 */
export const CLOSE_TOTAL_MS = BUBBLES_OUT_MS + PANEL_MS

/** 열기 연출 전체 길이(ms). 이 뒤로는 새 댓글이 계단 없이 바로 붙는다 */
export const OPEN_TOTAL_MS = OPEN_LEAD_MS + MAX_STAGGER_STEPS * STAGGER_MS + BUBBLE_MS

/**
 * 말풍선 하나의 지연(ms).
 *
 * @param indexFromBottom 맨 아래가 0. 위로 갈수록 커진다
 * @param closing 닫는 중이면 순서가 뒤집힌다 (위가 먼저)
 */
export function bubbleDelayMs(indexFromBottom: number, closing: boolean): number {
  const step = Math.min(indexFromBottom, MAX_STAGGER_STEPS)
  return closing ? (MAX_STAGGER_STEPS - step) * STAGGER_MS : OPEN_LEAD_MS + step * STAGGER_MS
}

/**
 * 움직임을 줄이도록 설정했는가.
 *
 * 🔴 **CSS 만으로는 부족하다.** `@media (prefers-reduced-motion)` 로 애니메이션을 꺼도
 * 닫기 타이머(`CLOSE_TOTAL_MS`)는 그대로 돌아서 **아무 일도 안 일어나는 0.6초**가 생긴다.
 * JS 쪽에서도 같이 물어봐야 그 시간을 건너뛴다.
 */
export function prefersReducedMotion(): boolean {
  return matchMedia('(prefers-reduced-motion: reduce)').matches
}

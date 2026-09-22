// 폴링 응답이 **화면에 보이는 값을 바꾸는가**를 판정한다 (S15P21A503-813).
//
// 🔴 **값이 그대로인데 화면이 흔들리면 읽기를 방해한다.** 목록은 30초, 상세는 10초마다
// 응답이 오는데 참여가 없으면 내용이 같다. 그때는 `setState` 자체를 하지 않아 리렌더도
// 애니메이션도 돌지 않게 한다.

import type { BettingEvent, BettingEventPage } from '@/features/betting-events/model/types'

/**
 * 화면에 보이는 값만 모은 지문.
 *
 * ## 무엇을 넣는가
 *
 * | 넣는다 | 왜 |
 * |---|---|
 * | `status` | 뱃지·참여 가능 여부가 바뀐다 |
 * | `winningOptionIndex` | 승리 팀 표시가 바뀐다 (S15P21A503-824). 보통 `status` 와 함께 오지만, 재정산처럼 상태가 그대로인 채 결과만 바뀌는 응답에서 옛 승자가 남지 않게 한다 |
 * | `participantCount` | 카드 아래 줄에 숫자로 보인다 |
 * | `commentCount` | 그 옆에 숫자로 보인다 (S15P21A503-810) |
 * | 선택지별 `poolShareBp` | 비율 바의 폭 |
 * | 선택지별 `oddsBp` | 배당 숫자 |
 * | 선택지별 `pool` | 상세의 금액. 목록 타입에는 없어 있을 때만 읽는다 |
 *
 * ## 🔴 빼는 것이 더 중요하다
 *
 * - **`myBetPlaced`** — 내가 거는 순간에만 바뀐다. 그건 폴링이 알려 줄 일이 아니라
 *   **내 행동**이고, 그 경로는 베팅 제출이 따로 처리한다. 넣으면 로그인·로그아웃마다
 *   이유 없이 화면이 움직인다
 * - **`fetchedAt`** — 응답마다 바뀌므로 넣으면 **항상 변경됨**이 되어 이 판정이 무의미해진다
 * - **`title`·`closesAt` 같은 고정값** — 이벤트가 만들어진 뒤 바뀌지 않는다. 넣어도 해는
 *   없지만 지문만 길어진다
 *
 * ⚠️ **문자열 하나로 합친다.** 깊은 비교를 쓰지 않는 것은 비교 대상이 얕고 고정된
 * 모양이라서다 — 여기서 `JSON.stringify` 를 쓰면 키 순서까지 지문에 들어가 응답 형태가
 * 조금만 달라져도 "바뀐 것" 이 된다.
 */
export function eventDisplayKey(event: BettingEvent): string {
  const options = event.options
    .map((option) => {
      // `pool` 은 상세에만 있다. 목록 타입에는 없으므로 있을 때만 읽는다.
      const pool = 'pool' in option ? String(option.pool) : ''
      return `${String(option.optionIndex)}:${String(option.poolShareBp ?? '')}:${option.oddsBp}:${pool}`
    })
    .join(',')

  /*
    🔴 **댓글 수를 빠뜨리면 댓글이 달려도 카드가 안 바뀐다** (S15P21A503-810). 폴링이 새
    수를 받아 와도 지문이 같아 `setState` 를 건너뛰므로, 지분이나 참여 인원이 함께 움직일
    때까지 옛 수가 남는다.
  */
  const counts = `${String(event.participantCount ?? '')}/${String(event.commentCount ?? '')}`

  // 칸이 없는 응답(관리자 목록)과 `null`(정산 전)을 같은 빈 문자열로 둔다 — 화면도 둘을
  // 같게 다룬다(`lib/settlementResult.ts`).
  const winner = String(event.winningOptionIndex ?? '')

  return `${event.id}|${event.status}|${winner}|${counts}|${options}`
}

/**
 * 목록 한 쪽의 지문.
 *
 * **쪽 전체를 한 문자열로 본다.** 카드별로 가르지 않는 이유는, 어느 카드가 움직여야
 * 하는지를 목록이 알 필요가 없기 때문이다 — 목록은 "이 쪽이 달라졌는가" 만 판정해
 * `setState` 여부를 정하고, 어느 값이 얼마나 움직이는지는 카드가 자기 안에서 판단한다.
 *
 * 건수도 넣는다 — 항목 내용이 같아도 전체 건수가 달라지면 쪽 넘김 버튼이 바뀐다.
 */
export function eventPageDisplayKey(page: BettingEventPage): string {
  return `${String(page.totalElements)}|${page.items.map(eventDisplayKey).join(';')}`
}

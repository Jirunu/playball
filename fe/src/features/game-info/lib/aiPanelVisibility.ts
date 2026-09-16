// 이벤트 상태별 AI 정보 영역 노출 규칙 (S15P21A503-656).
//
// 전에는 조건이 화면에 세 줄로 흩어져 있었다 — 경기 정보와 중계는 `game !== null` 만 보고
// 상태를 아예 안 봤고, 결과 요약만 경기 상태를 봤다. 그래서 **정산까지 끝난 경기에도 순위·
// 전적이 베팅 전과 똑같이 펼쳐져 있었다.** 표를 코드로 한 번만 적고 화면은 읽기만 한다.

import type { BettingEventStatus } from '@/features/betting-events'

/**
 * 한 패널이 화면에서 갖는 상태.
 *
 * | 값 | 화면 | 조회 |
 * |---|---|---|
 * | `expanded` | 본문까지 보인다 | 마운트 시 조회 |
 * | `collapsed` | 카드 제목만. 누르면 열린다 | 🔴 **열기 전에는 안 나간다** |
 * | `hidden` | 카드 자체가 없다 | 🔴 안 나간다 |
 *
 * 🔴 **`collapsed` 에서도 요청을 막는 것이 이 규칙의 핵심이다.** 성능 때문이 아니라,
 * 비로그인에게 401 이 나가면 **멀쩡한 방문자의 세션이 내려가기 때문**이다
 * (S15P21A503-602). 안 보이는 영역이 사용자를 로그아웃시키면 안 된다.
 */
export type PanelVisibility = 'expanded' | 'collapsed' | 'hidden'

export type AiPanelVisibility = {
  pregame: PanelVisibility
  relay: PanelVisibility
  summary: PanelVisibility
}

/**
 * 🔴 **`event.status`(베팅) 이지 `game.status`(경기) 가 아니다.**
 *
 * 둘은 같이 움직이지 않는다 — 이벤트가 `CLOSED`(베팅 마감)인데 경기는 아직 `SCHEDULED` 인
 * 구간이 있다(목업 `55`). 규칙의 기준은 **사용자가 지금 이 이벤트에서 무엇을 하는가**라서
 * 베팅 쪽 상태를 본다.
 *
 * `Record` 로 적어 **상태가 늘면 타입 검사가 먼저 잡게** 한다. 안 그러면 새 상태에서 세 패널이
 * 조용히 사라진다.
 */
const VISIBILITY: Record<BettingEventStatus, AiPanelVisibility> = {
  // 베팅하는 중 — 고르는 데 쓰는 것은 사전 정보다. 경기는 아직 시작 전이라 중계는 접어 둔다.
  OPEN: { pregame: 'expanded', relay: 'collapsed', summary: 'hidden' },
  // 마감됐고 곧 경기다 — 이제 볼 것은 중계다. 사전 정보는 접어 두되 지우지는 않는다.
  CLOSED: { pregame: 'collapsed', relay: 'expanded', summary: 'hidden' },
  // 끝나고 정산까지 됐다 — 요약이 주인공이다. 중계는 더 이상 움직이지 않으므로 숨긴다.
  SETTLED: { pregame: 'collapsed', relay: 'hidden', summary: 'expanded' },
  // 경기가 열리지 않았다 — 중계도 요약도 **영원히 생기지 않는다**. 사전 정보만 사실로 남는다.
  CANCELLED: { pregame: 'expanded', relay: 'hidden', summary: 'hidden' },
}

export function aiPanelVisibility(status: BettingEventStatus): AiPanelVisibility {
  return VISIBILITY[status]
}

/**
 * 패널마다 제목과 **제목 요소의 id**. 길잡이 링크가 이 둘을 쓴다 (S15P21A503-706).
 *
 * 🔴 **id 는 각 패널이 `InfoPanel` 에 넘기는 값과 같아야 한다.** 갈라지면 링크가 아무 데도
 * 데려가지 못하고, 그 실패는 조용하다(`getElementById` 가 `null` 을 준다).
 */
export const AI_PANELS = {
  pregame: { title: '경기 정보', headingId: 'pregame-brief-title' },
  relay: { title: '실시간 중계', headingId: 'live-relay-title' },
  summary: { title: '경기 결과 요약', headingId: 'result-summary-title' },
} as const

export type AiPanelKey = keyof AiPanelVisibility

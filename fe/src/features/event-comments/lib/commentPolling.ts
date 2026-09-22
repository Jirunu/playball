import type { BettingEventStatus } from '@/features/betting-events/model/types'

/**
 * 댓글 폴링 주기 (S15P21A503-724).
 *
 * `features/game-info/lib/relayPolling.ts` 와 같은 모양의 순수 함수다. 다른 점이 둘 있다.
 *
 * ① **완전 중단(`null`)이 없다.** 중계는 경기가 끝나면 값이 영영 안 바뀌지만 댓글은
 *    정산 후에도 달린다. 대신 탭 가시성과 무활동으로 끊는다 — 그 판단은 `useEventComments`
 *    가 하고 여기서는 주기만 정한다.
 *
 * ② **모달이 닫히면 컴포넌트가 언마운트되어 아예 안 돈다.** 페이지에 박힌 패널이었으면
 *    상세를 연 사람 전부가 폴링했겠지만, 모달은 **연 사람만** 한다. 1초를 감당하는 근거
 *    중 하나다.
 */

/**
 * 🔴 **1초는 서버 설정과 한 쌍이다.**
 *
 * 뷰어 한 명이 분당 60회이고, 같은 페이지의 중계 폴링(3초)까지 더하면 80회다. 백엔드의
 * 기본 레이트리밋은 분당 120회이고 **추적 단위가 사용자가 아니라 IP** 라, 같은 공인 IP 를
 * 쓰는 두 명이면 넘긴다.
 *
 * 그래서 BE 가 댓글 조회 라우트에만 별도 상한(`THROTTLE_COMMENT_POLL_LIMIT`, 분당 400)을
 * 얹어 두었다 (S15P21A503-723). **이 값을 내리려면 그쪽을 함께 봐야 한다** — 500ms 로
 * 내리면 분당 120 이라 혼자서도 전역 상한을 넘는다.
 */
const ACTIVE_INTERVAL_MS = 1_000

/**
 * 정산·취소된 경기.
 *
 * 반응은 계속 달리지만 뜸하다. 1초와의 격차를 30배로 벌리면 *"끝난 경기는 사실상 갱신되지
 * 않는다"* 에 가까워져서 10초로 둔다.
 */
const SETTLED_INTERVAL_MS = 10_000

/**
 * 🔴 **실패 재시도는 훨씬 느리게 간다.**
 *
 * 서버가 아플 때 초당 한 번씩 헛요청을 보태면 안 된다. `relayPolling.ts` 가
 * `UNKNOWN_STATUS_INTERVAL_MS` 를 30초로 둔 것과 같은 판단이고, 여기서는 첫 재시도만
 * 5초로 시작해 늘린다({@link retryDelayMs}).
 */
const RETRY_BASE_MS = 5_000
/** 재시도 상한. 이보다 길게 기다리지 않는다 */
const RETRY_MAX_MS = 30_000

/**
 * 다음 폴까지의 간격(ms).
 *
 * @param status 이벤트 상태. 아직 모르면 `null` — 활성으로 본다(첫 폴은 어차피 즉시다)
 * @returns 대기 시간(ms)
 */
export function commentPollIntervalMs(status: BettingEventStatus | null): number {
  if (status === 'SETTLED' || status === 'CANCELLED') return SETTLED_INTERVAL_MS
  return ACTIVE_INTERVAL_MS
}

/**
 * 연속 실패 횟수에 따른 재시도 대기(ms). 5초에서 시작해 두 배씩 늘리고 30초에서 멈춘다.
 *
 * @param consecutiveFailures 1 이면 첫 실패
 */
export function retryDelayMs(consecutiveFailures: number): number {
  const grown = RETRY_BASE_MS * 2 ** Math.max(0, consecutiveFailures - 1)
  return Math.min(grown, RETRY_MAX_MS)
}

/**
 * 🔴 **닫혀 있을 때의 주기** — 티저용 (S15P21A503-858 이후 추가).
 *
 * 위 ②번 근거("모달이 닫히면 아예 안 돈다")를 **의도적으로 깬다.** 닫힌 버튼이 새 댓글을
 * 알리려면 누군가는 물어봐야 하기 때문이다. 대신 격차를 15배로 벌린다.
 *
 * | | 주기 | 분당 | 누가 |
 * |---|---|---|---|
 * | 열린 모달 | 1초 | 60 | 연 사람만 |
 * | 중계 폴링 | 3초 | 20 | 상세 방문자 전원 |
 * | **닫힌 티저** | **15초** | **4** | 상세 방문자 전원 |
 *
 * 같은 페이지의 중계 폴링이 이미 전원에게서 분당 20회를 받고 있다. 여기에 4회를 더하는
 * 것이라 댓글 전용 상한(분당 400)에 여유가 크다. 요청 하나도 `size=1` + `after` 라
 * 평소에는 `items: []` 만 돌아오는 **빈 왕복**이다.
 *
 * ⚠️ 이 값을 내릴 생각이면 위 "1초는 서버 설정과 한 쌍이다" 를 먼저 읽는다. 이쪽은
 * **전원이 도는 폴링**이라 같은 숫자라도 무게가 다르다.
 */
const PULSE_INTERVAL_MS = 15_000

/** 정산·취소된 경기의 티저 주기(ms). 새 댓글이 뜸하므로 1분에 한 번이면 충분하다 */
const PULSE_SETTLED_INTERVAL_MS = 60_000

/**
 * 닫힌 버튼이 다음으로 물어볼 때까지의 간격(ms).
 *
 * @param status 이벤트 상태. 아직 모르면 `null` — 활성으로 본다
 */
export function pulseIntervalMs(status: BettingEventStatus | null): number {
  if (status === 'SETTLED' || status === 'CANCELLED') return PULSE_SETTLED_INTERVAL_MS
  return PULSE_INTERVAL_MS
}

/** 이 시간 동안 모달 안에서 아무 조작이 없으면 폴링을 멈춘다 (ms). */
export const IDLE_STOP_MS = 5 * 60 * 1_000

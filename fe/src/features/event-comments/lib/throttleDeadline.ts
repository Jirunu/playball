/**
 * 레이트리밋이 풀리는 시각 (S15P21A503-750).
 *
 * ## 🔴 왜 컴포넌트 밖에 두나
 *
 * 도크를 닫으면 `CommentComposer` 가 **언마운트되어 상태가 날아간다.** 다시 열면
 * 카운트다운이 사라지는데 서버 쪽 제한은 그대로라 **누르면 또 429** 다. 마감 시각을
 * 모듈 스코프에 두면 다시 마운트될 때 이어서 셀 수 있다.
 *
 * ## 🔴 남은 "초" 가 아니라 마감 "시각" 을 저장한다
 *
 * 초를 저장해 1초마다 빼면 **탭이 백그라운드로 갈 때 타이머가 눌려** 실제보다 느리게
 * 줄어든다. 돌아왔을 때 화면은 "20초 남음" 인데 서버는 이미 풀려 있는 식이다. 시각을
 * 두고 매 틱 `deadline - Date.now()` 로 다시 계산하면 그 어긋남이 없다.
 *
 * ## localStorage 를 쓰지 않는 이유
 *
 * 새로고침하면 어차피 한 번 시도해 봐야 알 수 있고, 저장소에 남기면 **다른 탭·다른
 * 시점까지** 영향을 준다. 제한은 서버가 IP 로 관리하므로 화면이 기억을 오래 들고 있을
 * 이유가 없다.
 *
 * ⚠️ 이벤트별로 나누지 않는다. 상한도 **IP 단위**라 이벤트를 옮겨도 같이 걸린다.
 */

/** 제한이 풀리는 시각(ms). 걸린 적이 없으면 `0` */
let deadlineMs = 0

/** 서버가 준 남은 초로 마감 시각을 세운다. */
export function startThrottleWindow(retryAfterSec: number): void {
  deadlineMs = Date.now() + retryAfterSec * 1000
}

/**
 * 지금 기준 남은 초. 안 걸려 있으면 `0`.
 *
 * 올림한다 — 0.2초 남았는데 `0` 을 돌려주면 화면이 풀렸다고 보고 보내다가 또 막힌다.
 */
export function remainingThrottleSec(): number {
  const left = deadlineMs - Date.now()
  return left <= 0 ? 0 : Math.ceil(left / 1000)
}

/**
 * 429 응답에서 남은 초를 꺼낸다. 없거나 모양이 다르면 `null`.
 *
 * 🔴 `ApiError.details` 는 `unknown` 이다. 749 이전 서버나 이 가드를 안 거친 429 에서는
 * 값이 없을 수 있으므로 **모양을 확인하고 쓴다** — 없으면 호출부가 기존 1초 경고로
 * 떨어지면 된다.
 */
export function retryAfterSecOf(details: unknown): number | null {
  if (typeof details !== 'object' || details === null) return null
  const value = (details as { retryAfterSec?: unknown }).retryAfterSec
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null
}

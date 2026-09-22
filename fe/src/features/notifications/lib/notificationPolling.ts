/**
 * 알림 폴링의 주기를 정한다 (S15P21A503-881).
 *
 * `betting-events/lib/eventPolling.ts` · `event-comments/lib/commentPolling.ts` ·
 * `game-info/lib/relayPolling.ts` 와 같은 모양의 순수함수다. **주기만 정하고 타이머·가시성·
 * 재시도는 훅이 맡는다** (`hooks/useNotificationPolling.ts`).
 *
 * 기준도 저들과 같다 — *"지금 이 값이 실제로 얼마나 자주 바뀌는가."*
 */

/**
 * 폴링 간격.
 *
 * | 무엇 | 주기 | 왜 |
 * |---|---|---|
 * | 댓글 | 1초 | 대화라 한 박자만 늦어도 어색하다 |
 * | 중계 | 3초 | 경기가 실시간으로 움직인다 |
 * | 베팅 목록 | 30초 | 훑어보는 화면 |
 * | **알림** | **20초** | 분 단위로 드문 일이지만 *"지금 무슨 일이 났다"* 를 알리는 것이라 훑어보기보다는 빨라야 한다 |
 *
 * 사용자 한 명이 분당 3회다. BE 기본 레이트리밋이 IP 당 분당 120회이므로 다른 폴링과 겹쳐도
 * 여유가 있다.
 *
 * 🔴 **주기를 상태에 따라 가르지 않는다.** 베팅 상세는 `SETTLED` 가 되면 멈출 수 있지만
 * (`eventPollIntervalMs` 가 `null` 을 준다), 알림은 **로그인해 있는 동안 늘 올 수 있어**
 * 멈출 조건이 없다. 멈추는 것은 탭이 숨었을 때뿐이고 그건 훅이 본다.
 */
export const NOTIFICATION_POLL_INTERVAL_MS = 20_000

/** 실패 재시도의 첫 간격. `eventPolling.ts`·`commentPolling.ts` 와 같은 값이다. */
const RETRY_BASE_MS = 5_000
/** 재시도 상한. 이보다 길게 기다리지 않는다. */
const RETRY_MAX_MS = 30_000

/**
 * 연속 실패 뒤 다시 시도하기까지의 간격(ms).
 *
 * 🔴 **서버가 아플 때 헛요청을 보태지 않는다.** 실패할 때마다 두 배로 벌리고
 * {@link RETRY_MAX_MS} 에서 멈춘다.
 *
 * @param failures 연속 실패 횟수. 첫 실패가 `1` 이다
 */
export function notificationRetryDelayMs(failures: number): number {
  const doubled = RETRY_BASE_MS * Math.pow(2, Math.max(0, failures - 1))

  return Math.min(RETRY_MAX_MS, doubled)
}

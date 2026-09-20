// 베팅 목록·상세의 폴링 주기를 정한다 (S15P21A503-813).
//
// `game-info/lib/relayPolling.ts` · `event-comments/lib/commentPolling.ts` 와 같은 모양의
// 순수함수다. **주기만 정하고 타이머·가시성·재시도는 훅이 맡는다**(`useEventPolling`).
//
// 기준은 저 둘과 같다 — *"지금 이 값이 실제로 바뀌는가."*

import type { BettingEventStatus } from '@/features/betting-events/model/types'

/**
 * 베팅 상세. **베팅 직전에 보는 화면**이라 현황이 가장 중요한 자리다.
 *
 * 중계 폴링(3초)과 댓글 폴링(1초)이 같은 화면에서 돌 수 있지만, 이쪽은 10초라 분당 6회다.
 * BE 기본 레이트리밋이 IP 당 분당 120회이므로 셋을 합쳐도 여유가 있다.
 */
const DETAIL_OPEN_INTERVAL_MS = 10_000

/**
 * 마감된 상세. **멈추지 않는 이유가 있다.**
 *
 * 베팅은 끝났지만 정산이 아직이라 `status` 가 곧 `SETTLED` 로 바뀐다. 여기서 멈추면 그
 * 전이를 놓쳐 **화면이 영영 `베팅 마감` 으로 남는다.** 참여 현황은 더 안 바뀌므로 자주
 * 물을 이유는 없다.
 */
const DETAIL_CLOSED_INTERVAL_MS = 60_000

/**
 * 베팅 목록. **상세보다 느리다.**
 *
 * 🔴 **목록 응답의 배당은 온체인 조회다** — 응답에 `oddsBlockNumber` 가 실려 오는 이유가
 * 그것이다. 한 쪽(8건)의 배당을 체인에서 읽으므로 10초로 두면 체인 왕복이 그만큼 잦아진다.
 * 훑어보는 화면이라 30초로 충분하다 (2026-09-18 결정).
 *
 * ⚠️ 문제는 요청 횟수가 아니라 체인 왕복이다 — 뷰어 한 명이 분당 2회라 레이트리밋에는
 * 한참 못 미친다. 실제로 붙여 본 뒤 BE 와 함께 다시 볼 값이다.
 */
const LIST_INTERVAL_MS = 30_000

/** 실패 재시도의 첫 간격. `commentPolling.ts` 와 같은 값이다. */
const RETRY_BASE_MS = 5_000
/** 재시도 상한. 이보다 길게 기다리지 않는다. */
const RETRY_MAX_MS = 30_000

/** 폴링을 거는 화면. 주기가 화면마다 다른 이유는 위 상수 주석에 있다. */
export type PollScreen = 'list' | 'detail'

/**
 * 다음 폴까지의 간격(ms). **`null` 이면 더 부르지 않는다.**
 *
 * 🔴 **`SETTLED`·`CANCELLED` 에서 멈추지 않으면 끝난 경기를 영원히 10초마다 부른다.**
 * 사용자가 지난 경기 상세를 열어 두고 자리를 비우면 한 시간에 360번이고, 값은 한 번도
 * 바뀌지 않는다. `relayPolling.ts` 가 `RESULT`·`CANCEL` 에서 멈추는 것과 같은 판단이다.
 *
 * 🔴 **목록은 상태로 가르지 않는다.** 한 쪽에 여러 상태가 섞여 있어 "이 목록의 상태" 라는
 * 것이 없다. 그래서 `status` 를 받더라도 무시한다.
 *
 * @param screen 폴링을 거는 화면
 * @param status 상세에서 보고 있는 이벤트의 상태. 아직 모르면 `null` — 활성으로 본다
 */
export function eventPollIntervalMs(
  screen: PollScreen,
  status: BettingEventStatus | null,
): number | null {
  if (screen === 'list') return LIST_INTERVAL_MS
  if (status === 'SETTLED' || status === 'CANCELLED') return null
  if (status === 'CLOSED') return DETAIL_CLOSED_INTERVAL_MS

  return DETAIL_OPEN_INTERVAL_MS
}

/**
 * 연속 실패 뒤 다시 시도하기까지의 간격(ms).
 *
 * 🔴 **서버가 아플 때 헛요청을 보태지 않는다.** 실패할 때마다 두 배로 벌리고
 * {@link RETRY_MAX_MS} 에서 멈춘다 — `commentPolling.ts` 와 같은 모양이다.
 *
 * @param failures 연속 실패 횟수. 첫 실패가 `1` 이다
 */
export function eventRetryDelayMs(failures: number): number {
  const doubled = RETRY_BASE_MS * Math.pow(2, Math.max(0, failures - 1))

  return Math.min(RETRY_MAX_MS, doubled)
}

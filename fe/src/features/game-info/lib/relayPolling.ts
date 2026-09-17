// 폴링 주기를 **응답의 `status` 로** 정한다 (S15P21A503-581 계획서 §3-4).
//
// 기준은 하나다 — *"지금 이 값이 실제로 바뀌는가."*
//
// 🔴 **주기를 3초보다 짧게 하지 않는다.** 서버 캐시 TTL 이 3초라 더 자주 불러도 같은 값이
// 온다(컨트롤러 주석). 요청만 늘고 얻는 것이 없다.

import type { RelayGameStatus } from '@/features/game-info/model/relayTypes'

/**
 * 상태별 폴링 주기(ms). `null` 은 **멈춘다** 는 뜻이다.
 *
 * 🔴 **`RESULT`·`CANCEL` 에서 멈추지 않으면 끝난 경기를 영원히 3초마다 부른다.** 사용자가
 * 지난 경기 상세를 열어 두고 자리를 비우면 한 시간에 1,200 번이고, 값은 한 번도 바뀌지
 * 않는다. 이 티켓에서 가장 틀리기 쉬운 항목이다.
 *
 * ## `SUSPENDED` 는 왜 멈춤이 아니라 5분인가
 *
 * 서스펜디드는 **중단하되 무효로 하지 않고 나중에 그 시점부터 이어서 하는 것**이다. 중단된
 * 이닝·아웃카운트·주자·볼카운트가 그대로 보존되고 다음 날이나 다음 맞대결에 재개된다.
 *
 * | | 뜻 | 기록 |
 * |---|---|---|
 * | `CANCEL` | 취소 — 아예 없던 경기 | 처음부터 다시 |
 * | `SUSPENDED` | **일시 중단** — 이어서 함 | 중단 시점 보존 |
 * | `RESULT` | 종료 | 확정 |
 *
 * **끝난 것이 아니라서 멈추면 재개를 놓친다.** 그렇다고 3초를 유지하면 몇 시간 동안 수천 번을
 * 헛되이 부른다. 재개는 몇 시간 뒤이므로 5분 지연은 체감되지 않는다.
 */
const INTERVAL_BY_STATUS: Record<RelayGameStatus, number | null> = {
  /** 실제로 값이 바뀐다. 서버 캐시 TTL 과 같은 주기다 */
  STARTED: 3_000,
  /** 경기 전. 선발·구장 정도만 바뀐다 */
  READY: 30_000,
  BEFORE: 30_000,
  /** 재개까지 몇 시간이다 */
  SUSPENDED: 300_000,
  /** 끝났다 */
  RESULT: null,
  CANCEL: null,
}

/**
 * 상태를 **아직 모를 때** 쓰는 주기.
 *
 * 첫 응답을 받기 전이거나 조회가 실패해서 `status` 를 얻지 못한 경우다. 첫 폴은 즉시 하므로
 * 실제로는 **조회가 계속 실패하는 동안의 재시도 간격**이다.
 *
 * 3초로 두면 서버가 아플 때 초당 헛요청을 보태고, 멈추면 재시도 가능한
 * `RELAY_UPSTREAM_FAILED`(502) 가 영영 회복되지 않는다. 경기 전과 같은 30초로 둔다.
 */
const UNKNOWN_STATUS_INTERVAL_MS = 30_000

/**
 * 다음 폴까지의 간격(ms). `null` 이면 **더 부르지 않는다.**
 *
 * `status` 가 `null` 이면 아직 모르는 것이다 — {@link UNKNOWN_STATUS_INTERVAL_MS}.
 */
export function relayPollIntervalMs(status: RelayGameStatus | null): number | null {
  if (status === null) return UNKNOWN_STATUS_INTERVAL_MS
  return INTERVAL_BY_STATUS[status]
}

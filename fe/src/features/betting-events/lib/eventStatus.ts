/**
 * 이벤트 상태의 문구와 색.
 *
 * **두 곳이 그린다** — 상세는 pill 모양 칩(`BettingEventStatusChip`), 목록 카드는 모서리에
 * 붙는 뱃지(`BettingEventCard`, S15P21A503-528)다.
 *
 * **문구는 여기 하나뿐이다.** 두 곳에 적어 두면 한쪽만 고쳐지는 날 같은 상태가 화면마다 다른
 * 이름으로 나온다.
 *
 * 색은 **기본값**이다. 목록 카드는 `OPEN` 만 라임으로 덮는다 — 여러 이벤트를 나란히 놓고
 * 고르는 화면이라 "지금 할 수 있는 것" 하나가 튀어야 하고, 상세는 이벤트가 하나뿐이라
 * 견줄 대상이 없다. 나머지 세 상태는 두 화면이 같은 색을 쓴다.
 *
 * 컴포넌트 파일이 아니라 여기에 두는 이유는 Fast Refresh 다 — 컴포넌트 파일이 상수를 함께
 * 내보내면 저장할 때마다 화면이 통째로 새로 그려진다(`react/only-export-components`).
 */
import type { BettingEventStatus } from '@/features/betting-events/model/types'

/**
 * `진행 중`·`마감` 이 아니라 `베팅 가능`·`베팅 마감` 이다 (S15P21A503-528).
 *
 * 상태 이름을 그대로 옮기면 사용자는 "그래서 내가 뭘 할 수 있나" 를 한 번 더 번역해야 한다.
 * 이 화면에서 상태가 뜻하는 것은 **지금 걸 수 있는지**다.
 */
export const STATUS_LABELS: Record<BettingEventStatus, string> = {
  OPEN: '베팅 가능',
  CLOSED: '베팅 마감',
  SETTLED: '정산 완료',
  CANCELLED: '취소',
}

export const STATUS_STYLES: Record<BettingEventStatus, string> = {
  OPEN: 'bg-info-bg text-info',
  CLOSED: 'bg-n-50 text-n-500',
  SETTLED: 'bg-success-bg text-success',
  CANCELLED: 'bg-pending-bg text-pending',
}

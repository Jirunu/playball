import { STATUS_LABELS, STATUS_STYLES } from '@/features/betting-events/lib/eventStatus'
import type { BettingEventStatus } from '@/features/betting-events/model/types'

/**
 * 베팅 중만 라임으로 덮는다 (S15P21A503-653). 목록 카드의 모서리 뱃지와 같은 색이다.
 *
 * 호버로 뒤집히지 않는다 — 목록에서는 카드 전체가 링크라 그 신호가 필요하지만, 상세의 이
 * 뱃지는 아무 데도 가지 않는다.
 */
const OPEN_TONE = 'bg-lime text-navy'

const PILL = 'rounded-full px-3 py-1 text-body-sm font-medium'

/**
 * 카드 오른쪽 위 모서리에 붙는 뱃지. 목록 카드와 같은 모양이다 (S15P21A503-653).
 *
 * 카드와 닿는 모서리(오른쪽 위)는 카드의 둥글기를 그대로 따르고, 반대쪽(왼쪽 아래)만 크게
 * 둥글린다. **감싸는 카드에 `relative overflow-hidden` 과 `rounded-lg` 가 있어야 한다** —
 * `overflow-hidden` 이 없으면 뱃지가 카드의 둥근 모서리 밖으로 삐져나온다.
 *
 * ⚠️ 목록 카드(`BettingEventCard`)가 같은 클래스 문자열을 자기 파일 안에 들고 있다. 그 파일은
 * 다른 작업이 열어 두고 있어 이번에 합치지 않았다. **둘 중 하나를 고치면 다른 쪽도 고친다.**
 */
const CORNER_BADGE =
  'absolute right-0 top-0 rounded-tr-lg rounded-bl-full py-2 pl-6 pr-4 text-body-sm font-medium'

export default function BettingEventStatusChip({
  status,
  openAsAccent = false,
  variant = 'pill',
}: {
  status: BettingEventStatus
  /**
   * `OPEN` 을 라임으로 그릴지. **상세만 켠다.**
   *
   * 기본값을 끈 채로 두는 이유는 내 베팅 목록(`MyBetsPage`)도 이 칩을 쓰기 때문이다. 거기서는
   * 이벤트 상태가 주인공이 아니라 내 베팅 줄의 곁다리라 튈 이유가 없다.
   */
  openAsAccent?: boolean
  /** 알약(기본)인지, 카드 모서리에 붙는 뱃지인지. */
  variant?: 'pill' | 'corner'
}) {
  const tone = status === 'OPEN' && openAsAccent ? OPEN_TONE : STATUS_STYLES[status]
  const shape = variant === 'corner' ? CORNER_BADGE : PILL

  return <span className={`${shape} ${tone}`}>{STATUS_LABELS[status]}</span>
}

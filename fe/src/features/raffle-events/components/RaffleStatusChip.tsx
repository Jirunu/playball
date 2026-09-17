import type { RaffleEventStatus } from '@/features/raffle-events/model/types'

/*
  베팅 칩(BettingEventStatusChip)을 재사용하지 않는다 — 그쪽은 BettingEventStatus(4값)에
  묶여 있어 DRAWN 이 없다. 토큰은 같은 것을 쓴다.
*/

const STATUS_LABELS: Record<RaffleEventStatus, string> = {
  OPEN: '진행 중',
  CLOSED: '마감',
  DRAWN: '추첨 완료',
}

const STATUS_STYLES: Record<RaffleEventStatus, string> = {
  OPEN: 'bg-info-bg text-info',
  CLOSED: 'bg-n-50 text-n-500',
  DRAWN: 'bg-success-bg text-success',
}

/**
 * 진행 중만 라임으로 덮는다 (S15P21A503-692). 베팅 칩의 `OPEN_TONE` 과 같은 값이다.
 *
 * **지금 할 수 있는 것 하나만 눈에 띄어야 한다.** 마감·추첨 완료는 이미 끝난 일이라
 * 중립색(`STATUS_STYLES`)으로 둔다.
 */
const OPEN_TONE = 'bg-lime text-navy'

const PILL = 'rounded-full px-3 py-1 text-body-sm font-medium'

/**
 * 카드 오른쪽 위 모서리에 붙는 뱃지.
 *
 * 카드와 닿는 모서리(오른쪽 위)는 카드의 둥글기를 그대로 따르고, 반대쪽(왼쪽 아래)만 크게
 * 둥글린다. **감싸는 카드에 `relative overflow-hidden` 과 `rounded-lg` 가 있어야 한다** —
 * `overflow-hidden` 이 없으면 뱃지가 카드의 둥근 모서리 밖으로 삐져나온다.
 *
 * ⚠️ 같은 클래스 문자열이 저장소에 **셋** 있다 — `BettingEventStatusChip` ·
 * `BettingEventCard` · 여기. **하나를 고치면 나머지도 고친다.** 공용으로 빼려면 `app/` 에
 * 컴포넌트 계층을 새로 만들어야 해서 S15P21A503-692 에서는 하지 않았다.
 *
 * **모양만 export 한다** (S15P21A503-727). 결과 화면의 당첨 카드는 같은 모서리 뱃지를
 * 쓰면서 색은 이 칩의 상태 색이 아니라 그 카드의 색을 따라야 해서, 넷째 사본을 만드는 대신
 * 모양을 가져다 쓴다. **색은 가져가지 않는다.**
 */
export const CORNER_BADGE =
  'absolute right-0 top-0 rounded-tr-lg rounded-bl-full py-2 pl-6 pr-4 text-body-sm font-medium'

export default function RaffleStatusChip({
  status,
  beforeOpen = false,
  openAsAccent = false,
  variant = 'pill',
}: {
  status: RaffleEventStatus
  /**
   * 아직 열리지 않은 이벤트인가 (S15P21A503-692).
   *
   * 🔴 **서버 `status` 에는 "시작 전" 이 없다.** 판정에 `opensAt` 이 들어가지 않아서 아직
   * 열리지 않은 이벤트도 `OPEN` 으로 오고, 그대로 그리면 **`9/18 오픈` 이라고 써 놓고 칩은
   * `진행 중`** 이라고 말하는 카드가 된다.
   *
   * 프론트가 서버 상태를 뒤집는 것이 아니다 — `model/types.ts` 가 *"시작 여부는 화면이
   * `opensAt` 을 현재 시각과 비교해서 판단해야 한다"* 고 적어 둔 그 자리다. 투입 자체는
   * 서버가 409 로 막는다.
   *
   * 판정은 **부르는 쪽이 한다.** 칩이 `Date.now()` 를 부르면 한 화면에 시계가 여럿 생긴다.
   */
  beforeOpen?: boolean
  /**
   * `OPEN` 을 라임으로 그릴지. **목록 카드만 켠다.**
   *
   * 기본값을 끈 채로 두는 이유는 상세·결과·관리자 목록도 이 칩을 쓰기 때문이다. 상세에는
   * 이미 응모하기 버튼이 라임이라 칩까지 라임이면 화면에 신호가 둘이 되고, 관리자 목록에서는
   * 이벤트 상태가 표의 한 칸이라 튈 이유가 없다.
   */
  openAsAccent?: boolean
  /** 알약(기본)인지, 카드 모서리에 붙는 뱃지인지. */
  variant?: 'pill' | 'corner'
}) {
  /*
    시작 전에는 라임을 쓰지 않는다. 라임은 **지금 할 수 있는 것** 에 붙는 신호인데, 아직
    넣을 수 없는 이벤트에 붙이면 눌러 보고 나서야 막힌 것을 안다.
  */
  const tone = beforeOpen
    ? STATUS_STYLES.CLOSED
    : status === 'OPEN' && openAsAccent
      ? OPEN_TONE
      : STATUS_STYLES[status]
  const shape = variant === 'corner' ? CORNER_BADGE : PILL

  // 색만으로 상태를 전달하지 않는다. 라벨을 함께 낸다.
  return (
    <span className={`${shape} ${tone}`}>{beforeOpen ? '오픈 예정' : STATUS_LABELS[status]}</span>
  )
}

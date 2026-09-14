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

export default function RaffleStatusChip({ status }: { status: RaffleEventStatus }) {
  return (
    // 색만으로 상태를 전달하지 않는다. 라벨을 함께 낸다.
    <span className={`rounded-full px-3 py-1 text-body-sm font-medium ${STATUS_STYLES[status]}`}>
      {STATUS_LABELS[status]}
    </span>
  )
}

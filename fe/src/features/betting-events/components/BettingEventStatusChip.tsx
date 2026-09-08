import type { BettingEventStatus } from '@/features/betting-events/model/types'

const STATUS_LABELS: Record<BettingEventStatus, string> = {
  OPEN: '진행 중',
  CLOSED: '마감',
  SETTLED: '정산 완료',
  CANCELLED: '취소',
}

const STATUS_STYLES: Record<BettingEventStatus, string> = {
  OPEN: 'bg-info-bg text-info',
  CLOSED: 'bg-n-50 text-n-500',
  SETTLED: 'bg-success-bg text-success',
  CANCELLED: 'bg-pending-bg text-pending',
}

export default function BettingEventStatusChip({ status }: { status: BettingEventStatus }) {
  return (
    <span className={`rounded-full px-3 py-1 text-body-sm font-medium ${STATUS_STYLES[status]}`}>
      {STATUS_LABELS[status]}
    </span>
  )
}

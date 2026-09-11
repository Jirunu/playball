import { STATUS_LABELS, STATUS_STYLES } from '@/features/betting-events/lib/eventStatus'
import type { BettingEventStatus } from '@/features/betting-events/model/types'

export default function BettingEventStatusChip({ status }: { status: BettingEventStatus }) {
  return (
    <span className={`rounded-full px-3 py-1 text-body-sm font-medium ${STATUS_STYLES[status]}`}>
      {STATUS_LABELS[status]}
    </span>
  )
}

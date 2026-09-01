import BettingEventCard from '@/features/betting-events/components/BettingEventCard'
import type { BettingEvent } from '@/features/betting-events/model/types'

type AdminBettingEventCardProps = {
  event: BettingEvent
}

export default function AdminBettingEventCard({ event }: AdminBettingEventCardProps) {
  return <BettingEventCard event={event} />
}

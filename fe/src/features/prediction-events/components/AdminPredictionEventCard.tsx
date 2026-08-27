import PredictionEventCard from '@/features/prediction-events/components/PredictionEventCard'
import type { PredictionEvent } from '@/features/prediction-events/model/types'

type AdminPredictionEventCardProps = {
  event: PredictionEvent
}

export default function AdminPredictionEventCard({ event }: AdminPredictionEventCardProps) {
  return <PredictionEventCard event={event} />
}

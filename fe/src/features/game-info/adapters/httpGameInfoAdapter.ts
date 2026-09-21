import { fetchAiAvailability } from '@/features/game-info/api/aiAvailabilityApi'
import { askAiQuestion } from '@/features/game-info/api/aiQuestionApi'
import { fetchPregameBrief } from '@/features/game-info/api/pregameBriefApi'
import { fetchGameRelay } from '@/features/game-info/api/relayApi'
import { fetchResultSummary } from '@/features/game-info/api/resultSummaryApi'
import type { GameInfoAdapter } from '@/features/game-info/adapters/gameInfoAdapterPort'
import type { GameRelay } from '@/features/game-info/model/relayTypes'
import type {
  AiAnswer,
  AiAvailability,
  AskQuestionParams,
  PregameBrief,
  ResultSummary,
} from '@/features/game-info/model/types'

export class HttpGameInfoAdapter implements GameInfoAdapter {
  getPregameBrief(eventId: string, signal?: AbortSignal): Promise<PregameBrief> {
    return fetchPregameBrief(eventId, signal)
  }

  getRelay(eventId: string, signal?: AbortSignal): Promise<GameRelay> {
    return fetchGameRelay(eventId, signal)
  }

  getResultSummary(eventId: string, signal?: AbortSignal): Promise<ResultSummary> {
    return fetchResultSummary(eventId, signal)
  }

  getAiAvailability(eventId: string, signal?: AbortSignal): Promise<AiAvailability> {
    return fetchAiAvailability(eventId, signal)
  }

  askQuestion(params: AskQuestionParams): Promise<AiAnswer> {
    return askAiQuestion(params)
  }
}

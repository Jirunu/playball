import { askAiQuestion } from '@/features/game-info/api/aiQuestionApi'
import { fetchPregameBrief } from '@/features/game-info/api/pregameBriefApi'
import { fetchGameRelay } from '@/features/game-info/api/relayApi'
import type { GameInfoAdapter } from '@/features/game-info/adapters/gameInfoAdapterPort'
import type { GameRelay } from '@/features/game-info/model/relayTypes'
import type { AiAnswer, AskQuestionParams, PregameBrief } from '@/features/game-info/model/types'

export class HttpGameInfoAdapter implements GameInfoAdapter {
  getPregameBrief(eventId: string, signal?: AbortSignal): Promise<PregameBrief> {
    return fetchPregameBrief(eventId, signal)
  }

  getRelay(eventId: string, signal?: AbortSignal): Promise<GameRelay> {
    return fetchGameRelay(eventId, signal)
  }

  askQuestion(params: AskQuestionParams): Promise<AiAnswer> {
    return askAiQuestion(params)
  }
}

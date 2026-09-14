import { fetchPregameBrief } from '@/features/game-info/api/pregameBriefApi'
import type { GameInfoAdapter } from '@/features/game-info/adapters/gameInfoAdapterPort'
import type { PregameBrief } from '@/features/game-info/model/types'

export class HttpGameInfoAdapter implements GameInfoAdapter {
  getPregameBrief(eventId: string, signal?: AbortSignal): Promise<PregameBrief> {
    return fetchPregameBrief(eventId, signal)
  }
}

// feature 밖에서 쓰는 것만 내보낸다. 파서·목업 내부는 내지 않는다.
export { adminRaffleEventsAdapter } from './adapters/adminRaffleEventsAdapter'
export type { AdminRaffleEventsAdapter } from './adapters/adminRaffleEventsAdapterPort'
export { raffleEventsAdapter } from './adapters/raffleEventsAdapter'
export type { RaffleEventsAdapter } from './adapters/raffleEventsAdapterPort'
// 폼 원본값 → 요청 바디. 등록 화면(-381)이 제출 직전에 부른다.
export { toCreateRaffleEventRequest } from './api/adminRaffleEventsApi'
export { RAFFLE_EVENT_STATUSES } from './model/types'
export type {
  CreateRaffleEntryRequest,
  CreateRaffleEventRequest,
  CreateRaffleEventResult,
  CreateRafflePrizeRequest,
  ListRafflesQuery,
  MyRafflePrize,
  MyRaffleResult,
  RaffleDrawResult,
  RaffleDrawWinner,
  RaffleEntryReceipt,
  RaffleEvent,
  RaffleEventForm,
  RaffleEventStatus,
  RaffleEventsPage,
  RafflePrize,
  RaffleResult,
  RaffleWinner,
} from './model/types'

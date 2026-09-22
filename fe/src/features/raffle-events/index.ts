// feature 밖에서 쓰는 것만 내보낸다. 파서·목업 내부는 내지 않는다.
export { adminRaffleEventsAdapter } from './adapters/adminRaffleEventsAdapter'
export type { AdminRaffleEventsAdapter } from './adapters/adminRaffleEventsAdapterPort'
export { raffleEventsAdapter } from './adapters/raffleEventsAdapter'
export type { RaffleEventsAdapter } from './adapters/raffleEventsAdapterPort'
// 내 응모 내역 목업이 같은 응모 줄을 읽는다 (S15P21A503-857). 목업 밖에서는 쓰지 않는다.
export { readMockRaffleEntries } from './adapters/mockRaffleEventsAdapter'
// 폼 원본값 → 요청 바디. 등록 화면(-381)이 제출 직전에 부른다.
export { toCreateRaffleEventRequest } from './api/adminRaffleEventsApi'
/*
  상태 칩만 낸다 (S15P21A503-857). 원래 "카드·칩은 내지 않는다" 였고 같은 feature 안에서는
  지금도 직접 import 한다 — 그 규칙이 선 것은 **쓸 사람이 전부 이 feature 안에 있을 때**였다.

  내 응모 내역(`features/raffle-entries`)이 같은 카드 모양을 써야 해서 조건이 바뀌었다.
  값만 베껴 두면 문구·색이 갈라지는 날 **같은 상태가 화면마다 다른 이름**으로 나온다.
  카드 자체는 여전히 내지 않는다 — 그쪽은 보여주는 값이 달라 같은 컴포넌트가 될 수 없다.
*/
export { default as RaffleStatusChip } from './components/RaffleStatusChip'
// 결과 스티커도 같은 이유로 낸다 (S15P21A503-866). 내 응모 내역이 같은 것을 붙인다.
export { default as RaffleResultStamp } from './components/RaffleResultStamp'
// "이 결과를 봤나" 저장소. 결과 페이지가 적고, 두 목록 화면이 읽는다 (S15P21A503-866).
export { readSeenResults } from './lib/resultSeen'
export type { SeenResult } from './lib/resultSeen'
export { default as RaffleListPage } from './components/RaffleListPage'
export { default as RaffleDetailPage } from './components/RaffleDetailPage'
export { default as RaffleEntryPage } from './components/RaffleEntryPage'
export { default as RaffleResultPage } from './components/RaffleResultPage'
export { default as AdminRaffleCreate } from './components/AdminRaffleCreate'
export { default as AdminRaffleList } from './components/AdminRaffleList'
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

export { default as MyBetsPage } from './components/MyBetsPage'
export { default as PlaceBetPage } from './components/PlaceBetPage'
export { betsAdapter } from './adapters/betsAdapter'
// 마일리지 목업이 같은 적립 줄을 읽는다 (S15P21A503-400). 목업 밖에서는 쓰지 않는다.
export { readMockMileageGrants } from './adapters/mockBetsAdapter'
export { toSubmitRequest } from './lib/toSubmitRequest'
export {
  BET_ERROR_CODES,
  BET_STATUSES,
  CLAIM_STATUSES,
  SETTLEMENT_TYPES,
} from './model/types'
export type {
  BetErrorCode,
  BetIntentRequest,
  BetReceipt,
  BetSigningDocument,
  BetStatus,
  BetSubmitRequest,
  ClaimStatus,
  MyBet,
  MyBetResponse,
  MyBetsPage as MyBetsPageData,
  MyBetsPageResponse,
  MyBetsQuery,
  SettlementType,
} from './model/types'

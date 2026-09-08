// feature 밖에서 쓰는 것만 내보낸다.
export { claimsAdapter } from './adapters/claimsAdapter'
export { default as ClaimPage } from './components/ClaimPage'
// 내 참가 내역이 수령 링크를 보일지 판단할 때 쓴다 (features/bets).
export { CLAIM_STATUSES } from './model/types'
export type { ClaimStatus, MyClaim } from './model/types'

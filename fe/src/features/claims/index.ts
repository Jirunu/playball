// feature 밖에서 쓰는 것만 내보낸다.
export { claimsAdapter } from './adapters/claimsAdapter'
// 참가 내역 목업이 수령 결과를 반영할 때 읽는다 (S15P21A503-384). 목업 밖에서는 쓰지 않는다.
export { readMockClaimState } from './adapters/mockClaimsAdapter'
export { default as ClaimPage } from './components/ClaimPage'
/*
  수령 상태의 문구·색. **두 화면이 나눠 쓴다** (S15P21A503-736) — 내 참가 내역의 모서리 칩과
  수령 화면의 상태 칩이다. 이 feature 가 `ClaimStatus` 의 주인이라 여기 둔다.
*/
export { CLAIM_STATUS_LABELS, CLAIM_STATUS_STYLES } from './lib/claimStatus'
// 내 참가 내역이 수령 링크를 보일지 판단할 때 쓴다 (features/bets).
export { CLAIM_STATUSES } from './model/types'
export type { ClaimStatus, MyClaim } from './model/types'

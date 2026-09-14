// feature 밖에서 쓰는 것만 내보낸다.
export { withdrawalAdapter } from './adapters/withdrawalAdapter'
// 지갑 내역 목업이 같은 인출 줄을 읽는다 (S15P21A503-401). 목업 밖에서는 쓰지 않는다.
export { readMockWithdrawalRows } from './adapters/mockWithdrawalAdapter'
export { default as WithdrawConfirmPage } from './components/WithdrawConfirmPage'
export { default as WithdrawPage } from './components/WithdrawPage'
export type { MyWithdrawalsPage, MyWithdrawalsQuery, WithdrawalReceipt } from './model/types'

export { isWalletInstalled } from './lib/ethereum'
export {
  connectWallet,
  getWalletStatus,
  subscribeToAccountChange,
  toChecksumAddress,
} from './lib/walletConnection'
export { WALLET_ERROR_CODES, WALLET_ERROR_MESSAGES, WalletError } from './model/types'
export type { WalletErrorCode, WalletStatus } from './model/types'

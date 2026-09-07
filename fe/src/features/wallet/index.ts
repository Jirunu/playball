export { isWalletInstalled } from './lib/ethereum'
export { recoverSigner, signMessage } from './lib/messageSigning'
export { getCurrentChainId, requestNetworkSwitch, subscribeToChainChange } from './lib/networkGuard'
export {
  connectWallet,
  getWalletStatus,
  requestAccountSelection,
  subscribeToAccountChange,
  toChecksumAddress,
} from './lib/walletConnection'
export { describeChain, isSupportedChain, targetChain } from './model/networks'
export { WALLET_ERROR_CODES, WALLET_ERROR_MESSAGES, WalletError } from './model/types'
export type { ChainMeta, TargetChain } from './model/networks'
export type { WalletErrorCode, WalletStatus } from './model/types'

export { authAdapter } from './adapters/authAdapter'
// 목업 포인트·마일리지 잔액의 유일한 출처 (S15P21A503-384, -373). 목업 어댑터들만 쓴다.
export {
  earnPoints,
  readMileageBalance,
  readPointBalance,
  spendMileage,
  spendPoints,
} from './adapters/mockPointLedger'
export type { AuthAdapter } from './adapters/authAdapterPort'
export { default as AuthGate } from './components/AuthGate'
export { default as AuthProvider } from './components/AuthProvider'
// 내 정보와 충전 화면이 같은 카드를 쓴다.
export { default as ConnectedWalletCard } from './components/ConnectedWalletCard'
export { default as LoginPage } from './components/LoginPage'
export { default as MyProfilePage } from './components/MyProfilePage'
export { default as SignupFlow } from './components/SignupFlow'
export { useCurrentUserId } from './hooks/useCurrentUserId'
export { formatBalance } from './lib/formatBalance'
export { useWalletBinding } from './hooks/useWalletBinding'
export type { WalletBindingView } from './hooks/useWalletBinding'
export type { WalletBindingState } from './lib/walletBinding'
export { useAuth } from './model/authContext'
export type { AuthState, AuthStatus } from './model/authContext'
export { AUTH_ERROR_CODES, AVAILABILITY_FIELDS, USER_ROLES } from './model/types'
export type {
  AuthDomainErrorCode,
  AuthUser,
  AvailabilityField,
  LogInRequest,
  LogInResult,
  MyProfile,
  SignUpRequest,
  UserRole,
  WalletNonce,
} from './model/types'

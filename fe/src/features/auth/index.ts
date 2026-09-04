export { authAdapter } from './adapters/authAdapter'
export type { AuthAdapter } from './adapters/authAdapterPort'
export { default as AuthProvider } from './components/AuthProvider'
export { default as LoginPage } from './components/LoginPage'
export { default as MyProfilePage } from './components/MyProfilePage'
export { default as SignupFlow } from './components/SignupFlow'
// 충전 화면(S15P21A503-286)이 등록 지갑 ↔ 연결 지갑 대조를 그대로 쓴다.
export { default as WalletBindingStatus } from './components/WalletBindingStatus'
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

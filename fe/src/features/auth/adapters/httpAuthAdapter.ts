import * as authApi from '@/features/auth/api/authApi'
import type { AuthAdapter } from '@/features/auth/adapters/authAdapterPort'
import type {
  AuthUser,
  AvailabilityField,
  AvailabilityResult,
  LogInRequest,
  LogInResult,
  MyBalance,
  MyProfile,
  SignUpRequest,
  UpdateMyProfileRequest,
  WalletNonce,
} from '@/features/auth/model/types'

export class HttpAuthAdapter implements AuthAdapter {
  checkAvailability(
    field: AvailabilityField,
    value: string,
    signal?: AbortSignal,
  ): Promise<AvailabilityResult> {
    return authApi.checkAvailability(field, value, signal)
  }

  requestWalletNonce(walletAddress: string): Promise<WalletNonce> {
    return authApi.requestWalletNonce(walletAddress)
  }

  signUp(request: SignUpRequest): Promise<AuthUser> {
    return authApi.signUp(request)
  }

  logIn(request: LogInRequest): Promise<LogInResult> {
    return authApi.logIn(request)
  }

  logOut(): Promise<void> {
    return authApi.logOut()
  }

  getSession(signal?: AbortSignal): Promise<AuthUser | null> {
    return authApi.getSession(signal)
  }

  getMyProfile(userId: string, signal?: AbortSignal): Promise<MyProfile> {
    return authApi.getMyProfile(userId, signal)
  }

  setProfileImage(userId: string, imageCid: string | null): Promise<MyProfile> {
    return authApi.setProfileImage(userId, imageCid)
  }

  updateMyProfile(userId: string, request: UpdateMyProfileRequest): Promise<MyProfile> {
    return authApi.updateMyProfile(userId, request)
  }

  getMyBalance(userId: string, signal?: AbortSignal): Promise<MyBalance> {
    return authApi.getMyBalance(userId, signal)
  }
}

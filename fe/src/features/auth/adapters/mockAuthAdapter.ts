import { ApiError } from '@/app/api/client'
import {
  parseAuthUser,
  parseAvailability,
  parseLogInResult,
  parseMyProfile,
  parseWalletNonce,
} from '@/features/auth/api/authApi'
import type { AuthAdapter } from '@/features/auth/adapters/authAdapterPort'
import {
  AUTH_ERROR_CODES,
  type AuthUser,
  type AvailabilityField,
  type LogInRequest,
  type LogInResult,
  type MyProfile,
  type SignUpRequest,
  type WalletNonce,
} from '@/features/auth/model/types'

// 시드 유저는 백엔드 인증 스텁(x-mock-user)의 목록과 맞춘다.
// 지갑 미바인딩 유저를 하나 포함하는 것도 그쪽 합의 사항이다.
type MockUser = {
  userId: string
  loginId: string
  password: string
  nickname: string
  walletAddress: string | null
  role: 'USER' | 'ADMIN'
  address: string
  email: string
  phone: string
  pointBalance: string
  mileageBalance: string
}

const MOCK_PASSWORD = 'password1'

const MOCK_USERS: MockUser[] = [
  {
    userId: 'user_001',
    loginId: 'yebin',
    password: MOCK_PASSWORD,
    nickname: '왕밤빵',
    walletAddress: '0x1111111111111111111111111111111111111111',
    role: 'USER',
    address: '서울특별시 강남구 테헤란로 212',
    email: 'yebin@example.com',
    phone: '010-1111-1111',
    pointBalance: '12000',
    mileageBalance: '1200',
  },
  {
    userId: 'user_002',
    loginId: 'dohyun',
    password: MOCK_PASSWORD,
    nickname: '초코송이',
    walletAddress: '0x2222222222222222222222222222222222222222',
    role: 'USER',
    address: '부산광역시 해운대구 센텀중앙로 90',
    email: 'dohyun@example.com',
    phone: '010-2222-2222',
    pointBalance: '0',
    mileageBalance: '0',
  },
  {
    // 지갑 미바인딩 유저 — 충전·베팅 같은 재화 기능이 막히는 경로를 확인하는 용도
    userId: 'user_003',
    loginId: 'nowallet',
    password: MOCK_PASSWORD,
    nickname: '지갑없는사람',
    walletAddress: null,
    role: 'USER',
    address: '대전광역시 유성구 대학로 99',
    email: 'nowallet@example.com',
    phone: '010-3333-3333',
    pointBalance: '0',
    mileageBalance: '0',
  },
  {
    userId: 'admin_001',
    loginId: 'admin',
    password: MOCK_PASSWORD,
    nickname: '운영자',
    walletAddress: '0x9999999999999999999999999999999999999999',
    role: 'ADMIN',
    address: '서울특별시 강남구 역삼로 1',
    email: 'admin@example.com',
    phone: '010-9999-9999',
    pointBalance: '0',
    mileageBalance: '0',
  },
]

/** 목업이 만들어 내는 원본 응답. 실제 서버가 보내는 모양과 같아야 한다. */
function toWireUser(user: MockUser): unknown {
  return {
    userId: user.userId,
    nickname: user.nickname,
    walletAddress: user.walletAddress,
    role: user.role,
  }
}

function toWireProfile(user: MockUser): unknown {
  return {
    ...(toWireUser(user) as Record<string, unknown>),
    address: user.address,
    email: user.email,
    phone: user.phone,
    pointBalance: user.pointBalance,
    mileageBalance: user.mileageBalance,
  }
}

function findByField(field: AvailabilityField, value: string): MockUser | undefined {
  return MOCK_USERS.find((user) => user[field] === value)
}

export class MockAuthAdapter implements AuthAdapter {
  private currentUserId: string | null = null
  private issuedNonces = new Map<string, string>()

  async checkAvailability(
    field: AvailabilityField,
    value: string,
    signal?: AbortSignal,
  ): Promise<boolean> {
    await Promise.resolve()
    if (signal?.aborted) throw new DOMException('요청이 취소되었습니다.', 'AbortError')

    return parseAvailability({ available: findByField(field, value) === undefined })
  }

  async requestWalletNonce(walletAddress: string): Promise<WalletNonce> {
    await Promise.resolve()

    const address = walletAddress.toLowerCase()
    const nonce = `mock-nonce-${address.slice(2, 10)}-${MOCK_USERS.length}`
    this.issuedNonces.set(address, nonce)

    return parseWalletNonce({
      nonce,
      // 실제 서버도 완성된 문구를 내려준다. 프론트가 조립하지 않는다.
      message: `예측 서비스 지갑 소유권 확인\n주소: ${address}\n논스: ${nonce}`,
      expiresAt: '2026-12-31T23:59:59Z',
    })
  }

  async signUp(request: SignUpRequest): Promise<AuthUser> {
    await Promise.resolve()

    if (findByField('loginId', request.loginId)) {
      throw new ApiError(AUTH_ERROR_CODES.LOGIN_ID_DUPLICATED, 409, '이미 사용 중인 아이디입니다.')
    }
    if (findByField('nickname', request.nickname)) {
      throw new ApiError(AUTH_ERROR_CODES.NICKNAME_DUPLICATED, 409, '이미 사용 중인 닉네임입니다.')
    }

    const address = request.walletAddress.toLowerCase()
    if (MOCK_USERS.some((user) => user.walletAddress === address)) {
      throw new ApiError(
        AUTH_ERROR_CODES.WALLET_ALREADY_BOUND,
        409,
        '이미 다른 계정에 연결된 지갑입니다.',
      )
    }
    // 목업은 서명을 실제로 복구하지 않는다. 발급한 논스와 값이 있는지만 확인한다.
    if (this.issuedNonces.get(address) !== request.nonce) {
      throw new ApiError(
        AUTH_ERROR_CODES.NONCE_EXPIRED,
        400,
        '논스가 만료되었거나 올바르지 않습니다.',
      )
    }
    if (request.walletSignature.length === 0) {
      throw new ApiError(AUTH_ERROR_CODES.SIGNATURE_INVALID, 400, '지갑 서명을 확인할 수 없습니다.')
    }

    const created: MockUser = {
      userId: `user_${String(MOCK_USERS.length + 1).padStart(3, '0')}`,
      loginId: request.loginId,
      password: request.password,
      nickname: request.nickname,
      walletAddress: address,
      role: 'USER',
      address: request.address,
      email: request.email,
      phone: request.phone,
      // 가입 시 재화를 지급하지 않는다.
      pointBalance: '0',
      mileageBalance: '0',
    }
    MOCK_USERS.push(created)
    this.issuedNonces.delete(address)

    return parseAuthUser(toWireUser(created))
  }

  async logIn(request: LogInRequest): Promise<LogInResult> {
    await Promise.resolve()

    const user = MOCK_USERS.find(
      (candidate) =>
        candidate.loginId === request.loginId && candidate.password === request.password,
    )
    // 아이디 존재 여부를 드러내지 않도록 실패 문구를 하나로 둔다.
    if (!user) {
      throw new ApiError('UNAUTHORIZED', 401, '아이디 또는 비밀번호를 확인해 주세요.')
    }

    this.currentUserId = user.userId
    return parseLogInResult({
      user: toWireUser(user),
      accessToken: `mock-access-token.${user.userId}`,
    })
  }

  async logOut(): Promise<void> {
    await Promise.resolve()
    this.currentUserId = null
  }

  async getSession(signal?: AbortSignal): Promise<AuthUser | null> {
    await Promise.resolve()
    if (signal?.aborted) throw new DOMException('요청이 취소되었습니다.', 'AbortError')

    const user = MOCK_USERS.find((candidate) => candidate.userId === this.currentUserId)
    return user ? parseAuthUser(toWireUser(user)) : null
  }

  async getMyProfile(signal?: AbortSignal): Promise<MyProfile> {
    await Promise.resolve()
    if (signal?.aborted) throw new DOMException('요청이 취소되었습니다.', 'AbortError')

    const user = MOCK_USERS.find((candidate) => candidate.userId === this.currentUserId)
    if (!user) throw new ApiError('UNAUTHORIZED', 401)

    return parseMyProfile(toWireProfile(user))
  }
}

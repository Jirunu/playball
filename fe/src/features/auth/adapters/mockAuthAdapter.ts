import { getAccessToken } from '@/app/api/authToken'
import { ApiError } from '@/app/api/client'
import {
  parseAuthUser,
  parseAvailability,
  parseLogInResult,
  parseMyBalance,
  parseMyProfile,
  parseWalletNonce,
} from '@/features/auth/api/authApi'
import type { AuthAdapter } from '@/features/auth/adapters/authAdapterPort'
import {
  AUTH_ERROR_CODES,
  type AuthUser,
  type AvailabilityField,
  type AvailabilityReason,
  type AvailabilityResult,
  type LogInRequest,
  type LogInResult,
  type MyBalance,
  type MyProfile,
  type SignUpRequest,
  type UpdateMyProfileRequest,
  type WalletNonce,
} from '@/features/auth/model/types'

// 시드 유저는 백엔드 인증 스텁의 목록과 맞춘다.
// 지갑 미바인딩 유저는 두지 않는다 — users.walletAddress 가 NOT NULL 이라
// 그런 상태가 존재할 수 없다.
type MockUser = {
  userId: string
  loginId: string
  password: string
  nickname: string
  walletAddress: string
  role: 'USER' | 'ADMIN'
  /**
   * 🔴 **`null` 인 씨앗이 하나 있어야 한다** (S15P21A503-652). 가입 화면이 주소를 묻지 않게
   * 되면서 주소 없는 회원이 생기는데, 전부 값을 채워 두면 **"없으면 행을 그리지 않는다"**
   * 를 눌러 볼 자리가 사라진다. 반대로 전부 `null` 로 바꾸면 **"있으면 보인다"** 를 잃는다.
   */
  address: string | null
  /**
   * 응원 구단 코드. `null` 이 미선택이다 (S15P21A503-725).
   *
   * **씨앗을 섞어 둔다** — 전부 값이 있으면 "미선택 회원" 화면을, 전부 `null` 이면
   * "고른 회원" 화면을 확인할 자리가 사라진다.
   */
  supportedTeam: string | null
  email: string
  phone: string
  pointBalance: string
  /**
   * 가용 인출액. **서버는 아직 이 칸을 주지 않는다** (S15P21A503-418).
   *
   * 목업은 soft/hard 를 나누지 않는다 — 그 모델을 흉내 내는 것이 아니라 **두 숫자가
   * 어긋난 화면을 눌러볼 수 있게** 시드만 둔다. `wallet` 계정이 그 경우다.
   */
  withdrawableBalance: string
  mileageBalance: string
  /**
   * 프로필 사진으로 쓰는 카드 CID (S15P21A503-830). 선택 칸이라 시드에는 없다 —
   * `setProfileImage` 가 채우고, 없으면 "안 씀" 이다.
   */
  profileImageCid?: string | null
  /**
   * 오늘(KST) 이미 충전한 금액 (S15P21A503-666).
   *
   * 🔴 **`null` 은 "0" 이 아니라 "서버가 이 칸을 안 준다"** 는 뜻이다. 일일 한도 네 칸이
   * 응답에서 통째로 빠진 배포를 목업에서 눌러 보려고 둔 씨앗이다 — 그 경우 화면은
   * 막히지 않고 정적 상한만 적용해야 한다(완료 기준 3).
   */
  dailyCharged: string | null
}

const MOCK_PASSWORD = 'password1'

/** 실제 서버(S15P21A503-168)와 같은 5분. */
const NONCE_TTL_MS = 5 * 60 * 1000

/** 논스 가운데 칸이 만료 유닉스 초다. 서버도 저장소 없이 이 값으로 판단한다. */
function isNonceExpired(nonce: string): boolean {
  const exp = Number(nonce.split('.')[1])
  return !Number.isFinite(exp) || exp * 1000 <= Date.now()
}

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
    supportedTeam: 'LG',
    pointBalance: '12000',
    // 지금 실서버와 같은 상태 — Soft 가 0 이라 두 값이 같다.
    withdrawableBalance: '12000',
    mileageBalance: '1200',
    // 오늘 아직 충전하지 않았다 — 잔여가 한도 전액(100,000)이다.
    dailyCharged: '0',
  },
  {
    userId: 'user_002',
    loginId: 'dohyun',
    password: MOCK_PASSWORD,
    nickname: '초코송이',
    walletAddress: '0x2222222222222222222222222222222222222222',
    role: 'USER',
    // 🔴 주소 없는 회원. 내 정보에서 주소 행이 통째로 빠지는 것을 이 계정으로 확인한다.
    address: null,
    // 🔴 미선택 회원. 구단 칸이 비어 있는 화면을 이 계정으로 본다.
    supportedTeam: null,
    email: 'dohyun@example.com',
    phone: '010-2222-2222',
    pointBalance: '0',
    withdrawableBalance: '0',
    mileageBalance: '0',
    // 🔴 오늘 한도를 다 썼다. 버튼이 잠기고 "내일 0시에 초기화" 안내가 뜨는 계정이다.
    dailyCharged: '100000',
  },
  /*
    실제 MetaMask 로 "일치" 를 볼 수 있는 유일한 계정.

    위 계정들의 주소는 자릿수를 채운 가짜라 브라우저에 어떤 지갑을 열어도 늘 불일치가 된다.
    그래서 지갑이 맞았을 때의 화면(카드 흰 면 · 주소 표시 · 충전 버튼 활성)을 확인할 방법이
    없었다.

    ⚠️ **주소는 각자 자기 것으로 바꿔서 쓴다.** 여기 박힌 값은 다른 사람 지갑이라 그 사람
    말고는 여전히 불일치로 뜬다. 목업 전용이고 서버·체인 어디에도 나가지 않는다.
  */
  {
    userId: 'user_003',
    loginId: 'wallet',
    password: MOCK_PASSWORD,
    nickname: '지갑연결테스트',
    // 소문자로 둔다. 서버가 소문자로 저장하고 MetaMask 는 체크섬 표기로 준다.
    walletAddress: '0x8c5536fed2981732808d91554c7ff09a1f159d0c',
    role: 'USER',
    address: '서울특별시 강남구 테헤란로 212',
    supportedTeam: '한화',
    email: 'wallet@example.com',
    phone: '010-3333-3333',
    pointBalance: '50000',
    /*
      🔴 **일부러 어긋나게 뒀다.** 선지급(S15P21A503-356) 이후의 상태를 미리 보는 계정이다 —
      베팅에는 50,000 을 쓸 수 있는데 인출은 30,000 까지만 된다. 이 계정으로 인출 폼에
      40,000 을 넣으면 화면이 막아야 한다.
    */
    withdrawableBalance: '30000',
    mileageBalance: '3000',
    /*
      🔴 **잔여가 40,000 인 계정이다.** `+10만` 을 눌러도 40,000 에서 잘리는 것을 확인하는
      자리다 (S15P21A503-666 검증 1). 지갑 일치까지 볼 수 있는 유일한 계정이라 여기에 뒀다.
    */
    dailyCharged: '60000',
  },
  {
    userId: 'admin_001',
    loginId: 'admin',
    password: MOCK_PASSWORD,
    nickname: '운영자',
    walletAddress: '0x9999999999999999999999999999999999999999',
    role: 'ADMIN',
    address: '서울특별시 강남구 역삼로 1',
    supportedTeam: null,
    email: 'admin@example.com',
    phone: '010-9999-9999',
    pointBalance: '0',
    withdrawableBalance: '0',
    mileageBalance: '0',
    // 🔴 **서버가 한도 칸을 안 주는 배포**를 흉내 낸다 (완료 기준 3). 화면이 깨지지 않고
    // 정적 상한(100,000)만 적용되어야 한다.
    dailyCharged: null,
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
    supportedTeam: user.supportedTeam,
    email: user.email,
    phone: user.phone,
    pointBalance: user.pointBalance,
    mileageBalance: user.mileageBalance,
    profileImageCid: user.profileImageCid ?? null,
  }
}

/**
 * 목업의 일일 충전 한도.
 *
 * ⚠️ **백엔드 기본값(1조 — 사실상 무제한, S15P21A503-908)과 일부러 다르다.** 기본값을
 * 따라가면 한도 갈래 화면(부분 잔여 안내 · 소진 박스)에 목업으로 닿을 수 없다 — 아래
 * 씨앗들(`dailyCharged` 0 · 60000 · 100000)이 그 세 갈래를 하나씩 보여주는 용도라 옛
 * 한도를 유지한다.
 */
const MOCK_DAILY_CHARGE_LIMIT = '100000'

/**
 * 다음 **KST 자정**의 ISO 8601 시각.
 *
 * 서버가 `kstDayStart` 로 경계를 잡으므로 목업도 같은 경계를 만든다. 브라우저 시간대와
 * 무관하게 계산해야 해서 UTC 밀리초에 +9시간을 더해 날짜를 자른다.
 */
function nextKstMidnight(): string {
  const KST_OFFSET_MS = 9 * 60 * 60 * 1000
  const DAY_MS = 24 * 60 * 60 * 1000
  const kstNow = Date.now() + KST_OFFSET_MS
  const nextKstDayStart = Math.floor(kstNow / DAY_MS) * DAY_MS + DAY_MS

  return new Date(nextKstDayStart - KST_OFFSET_MS).toISOString()
}

/**
 * 잔액 자원의 응답 모양 (S15P21A503-434).
 *
 * 씨앗은 `withdrawableBalance` 라는 이름으로 들고 있지만 그것은 **목업 내부 저장 이름**이고,
 * 밖으로 나갈 때는 서버가 쓰는 `availableForWithdraw` 가 된다. 목업도 실제 파서를 거쳐야
 * 연동 시점에 검증 안 된 채로 붙는 일이 없다.
 *
 * 서버는 열 칸을 주지만 파서가 보는 것만 만든다 — 두 잔액과 일일 충전 한도 네 칸이다.
 * 🔴 **`dailyCharged` 가 `null` 인 씨앗은 그 네 칸을 통째로 뺀다** (S15P21A503-666).
 */
function toWireBalance(user: MockUser): unknown {
  const balance = {
    availableForBet: user.pointBalance,
    availableForWithdraw: user.withdrawableBalance,
  }
  if (user.dailyCharged === null) return balance

  const limit = BigInt(MOCK_DAILY_CHARGE_LIMIT)
  const charged = BigInt(user.dailyCharged)
  // 서버도 음수를 내리지 않는다. 한도를 낮춘 직후에는 쓴 금액이 한도를 넘을 수 있다.
  const remaining = charged >= limit ? 0n : limit - charged

  return {
    ...balance,
    dailyChargeLimit: MOCK_DAILY_CHARGE_LIMIT,
    dailyCharged: user.dailyCharged,
    dailyChargeRemaining: remaining.toString(),
    dailyChargeResetAt: nextKstMidnight(),
  }
}

function findByField(field: AvailabilityField, value: string): MockUser | undefined {
  return MOCK_USERS.find((user) => user[field] === value)
}

/**
 * 사용 금지어 씨앗 (S15P21A503-884).
 *
 * 🔴 **BE 규칙을 재현하는 것이 아니다. 화면 분기를 눈으로 보기 위한 씨앗이다.**
 * 실제 판정은 `be/src/common/moderation/restricted-name.ts` 가 접두사 9개 + 완전일치 3개 +
 * 욕설 사전으로 한다. 그 목록을 여기로 옮기면 **정본이 둘이 되고**, 둘이 어긋나는 날
 * "목업에서는 되는데 실서버에서 안 되는" 값이 생긴다. 판정은 서버 일이다.
 *
 * 목업이 이것을 아예 안 하면 `.env` 가 `mock` 인 채로는 `IMPERSONATION`·`PROFANITY` 분기를
 * **화면에서 한 번도 볼 수 없다.** 그래서 최소한만 둔다.
 *
 * ⚠️ `tlqkf` 는 한글 자판을 안 바꾸고 친 영타(`시발`)다. BE 보완 패턴에 **실제로 있는 값**
 * 이라 실서버에서도 같은 판정이 나오고, FE 소스에 한국어 욕설을 적지 않아도 된다.
 */
const MOCK_NAME_VIOLATIONS: Record<string, AvailabilityReason> = {
  admin: 'IMPERSONATION',
  관리자: 'IMPERSONATION',
  운영자: 'IMPERSONATION',
  tlqkf: 'PROFANITY',
}

/** 목업 토큰 형식. 실제 서버는 JWT 를 주지만 뒤에서 사용자를 찾는다는 점은 같다. */
const TOKEN_PREFIX = 'mock-access-token'

function toAccessToken(user: MockUser): string {
  return `${TOKEN_PREFIX}.${user.userId}`
}

/**
 * 토큰으로 사용자를 찾는다.
 *
 * 예전에는 로그인할 때 인메모리 필드에 적어 두고 그것만 봤다. 그러면 새로고침에 모듈이
 * 다시 만들어져 **토큰이 멀쩡해도 세션이 항상 끊겼다.** 실제 서버는 Authorization 헤더의
 * 토큰을 읽어 사용자를 찾으므로, 목업도 같은 경로를 흉내 낸다.
 */
/**
 * 현재 토큰이 가리키는 유저.
 *
 * **잔액 원장(`mockPointLedger`)이 이 함수로 대상을 찾는다** — 목업 포인트 잔액의 정본이
 * `MOCK_USERS[].pointBalance` 하나이기 때문이다 (S15P21A503-384).
 */
export function findMockUserByAccessToken(): MockUser | undefined {
  const token = getAccessToken()
  if (token === null) return undefined

  const [prefix, userId] = token.split('.')
  if (prefix !== TOKEN_PREFIX || userId === undefined) return undefined

  return MOCK_USERS.find((user) => user.userId === userId)
}

export class MockAuthAdapter implements AuthAdapter {
  /**
   * ⚠️ **사용 금지어를 중복보다 먼저 본다** — 서버 `AuthService.checkAvailability` 와 같은
   * 순서다. 씨앗에 `loginId: 'admin'` · `nickname: '운영자'` 유저가 있어서, 순서를 뒤집으면
   * 목업만 `DUPLICATED` 를 내고 실서버는 `IMPERSONATION` 을 내는 차이가 생긴다.
   */
  async checkAvailability(
    field: AvailabilityField,
    value: string,
    signal?: AbortSignal,
  ): Promise<AvailabilityResult> {
    await Promise.resolve()
    if (signal?.aborted) throw new DOMException('요청이 취소되었습니다.', 'AbortError')

    const violation = MOCK_NAME_VIOLATIONS[value.toLowerCase()]
    if (violation !== undefined) return parseAvailability({ available: false, reason: violation })

    return findByField(field, value) === undefined
      ? parseAvailability({ available: true, reason: null })
      : parseAvailability({ available: false, reason: 'DUPLICATED' })
  }

  /**
   * 실제 서버(S15P21A503-168)의 모양을 그대로 흉내 낸다.
   *
   * 논스는 `<random>.<exp>.<mac>` 이고 만료는 5분이다. 목업이 1년짜리 만료를 주면
   * 만료와 얽힌 문제를 개발 중에 한 번도 못 만난다.
   *
   * 저장하지 않는다 — 실제 서버도 저장소가 없고, 논스 자체가 발급 근거를 들고 다닌다.
   */
  async requestWalletNonce(walletAddress: string): Promise<WalletNonce> {
    await Promise.resolve()

    const address = walletAddress.toLowerCase()
    const expiresAtMs = Date.now() + NONCE_TTL_MS
    const expiresAt = new Date(expiresAtMs).toISOString()
    const exp = Math.floor(expiresAtMs / 1000)
    // 목업은 HMAC 을 만들지 않는다. 자리만 실제와 같게 채운다.
    const nonce = `${address.slice(2, 20)}.${exp}.mockmac`

    return parseWalletNonce({
      // 실제 서버가 완성된 문구를 내려준다. 프론트가 조립하지 않는다 —
      // 프론트가 만들면 아무 문구나 서명받을 수 있어 재사용 공격을 막지 못한다.
      nonce,
      message: `예측 서비스 지갑 소유권 확인\n주소: ${address}\n논스: ${nonce}\n만료: ${expiresAt}`,
      expiresAt,
    })
  }

  async signUp(request: SignUpRequest): Promise<AuthUser> {
    await Promise.resolve()

    if (findByField('loginId', request.loginId)) {
      throw new ApiError(
        AUTH_ERROR_CODES.USER_LOGIN_ID_DUPLICATED,
        409,
        '이미 사용 중인 아이디입니다.',
      )
    }
    if (findByField('nickname', request.nickname)) {
      throw new ApiError(
        AUTH_ERROR_CODES.USER_NICKNAME_DUPLICATED,
        409,
        '이미 사용 중인 닉네임입니다.',
      )
    }

    const address = request.walletAddress.toLowerCase()
    if (MOCK_USERS.some((user) => user.walletAddress === address)) {
      throw new ApiError(
        AUTH_ERROR_CODES.WALLET_ALREADY_BOUND,
        409,
        '이미 다른 계정에 연결된 지갑입니다.',
      )
    }
    /*
      동의 버전(`agreedTermsVersion`·`agreedPrivacyVersion`)을 **검사하지 않는다**
      (S15P21A503-726). 실서버는 `@IsIn` 으로 현재 버전 하나만 받고 구버전·누락을 400 으로
      막는데(S15P21A503-722), 목업에 그 관문을 흉내 내면 상수를 두 벌 들게 된다.

      🔴 **그래서 "동의를 안 보내도 가입되는" 경로는 목업에서만 성립한다.** 실서버 연동
      확인이 따로 필요하다.
    */

    // 목업은 서명에서 주소를 복구하지 않는다. 논스가 만료됐는지만 본다 —
    // 실제 서버도 저장소 없이 논스 안의 exp 로 판단하므로 "이미 쓴 논스"라는 개념이 없다.
    if (isNonceExpired(request.nonce)) {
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
      email: request.email,
      phone: request.phone,
      // 화면이 더는 주소를 받지 않는다 (S15P21A503-652). 서버도 키가 없으면 NULL 로 넣는다.
      address: null,
      // 키가 없으면 미선택이다 — 서버도 같다 (S15P21A503-619).
      supportedTeam: request.supportedTeam ?? null,
      // 가입 시 재화를 지급하지 않는다.
      pointBalance: '0',
      withdrawableBalance: '0',
      mileageBalance: '0',
      dailyCharged: '0',
    }
    MOCK_USERS.push(created)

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

    // 토큰만 돌려준다. 보관은 호출자(AuthProvider)의 몫이고, 이후 판정은 그 토큰으로 한다.
    return parseLogInResult({ user: toWireUser(user), accessToken: toAccessToken(user) })
  }

  /**
   * 실제 서버는 Bearer 토큰이 없거나 올바르지 않으면 401 을 준다 (S15P21A503-170).
   * 목업이 조용히 성공하면 "로그아웃이 실패해도 로컬은 지운다" 경로를 개발 중에 못 만난다.
   *
   * 서버 쪽 무효화(users.tokenVersion 증가)는 흉내 내지 않는다. 목업에 저장소가 없다.
   */
  async logOut(): Promise<void> {
    await Promise.resolve()
    if (findMockUserByAccessToken() === undefined) {
      throw new ApiError('UNAUTHORIZED', 401, '로그인이 필요합니다.')
    }
  }

  async getSession(signal?: AbortSignal): Promise<AuthUser | null> {
    await Promise.resolve()
    if (signal?.aborted) throw new DOMException('요청이 취소되었습니다.', 'AbortError')

    const user = findMockUserByAccessToken()
    return user ? parseAuthUser(toWireUser(user)) : null
  }

  // `userId` 는 포트가 요구해서 받을 뿐 쓰지 않는다. 목업에는 계정 구분이 없다 (S15P21A503-415).
  async getMyProfile(_userId: string, signal?: AbortSignal): Promise<MyProfile> {
    await Promise.resolve()
    if (signal?.aborted) throw new DOMException('요청이 취소되었습니다.', 'AbortError')

    const user = findMockUserByAccessToken()
    if (!user) throw new ApiError('UNAUTHORIZED', 401)

    return parseMyProfile(toWireProfile(user))
  }

  /**
   * 프로필 사진 설정·해제 (S15P21A503-830).
   *
   * 🔴 **남의 CID 를 막는 검사를 목업도 한다.** 실서버가 반드시 해야 하는 검사이고
   * (`fe/docs/api/user-profile-image.md` §2-4), 목업이 아무 값이나 받아 주면 **화면의
   * 실패 분기를 한 번도 못 본다.** 다만 목업에는 `nft_mints` 가 없으므로 "이 사용자가
   * 발행한 카드의 CID 인가" 를 흉내 낼 수 없다 — 형식만 본다.
   */
  async setProfileImage(_userId: string, imageCid: string | null): Promise<MyProfile> {
    await Promise.resolve()

    const user = findMockUserByAccessToken()
    if (!user) throw new ApiError('UNAUTHORIZED', 401)

    if (imageCid !== null && !/^[a-z0-9]{10,}$/.test(imageCid)) {
      throw new ApiError('INVALID_REQUEST', 400, '이 카드의 이미지가 아니에요.')
    }

    user.profileImageCid = imageCid
    return parseMyProfile(toWireProfile(user))
  }

  /**
   * 내 정보 수정 (S15P21A503-730). **보낸 칸만 바꾼다** — 실서버의 PATCH 와 같다.
   *
   * 🔴 **닉네임 중복 409 를 재현한다.** 이것이 화면에서 확인해야 하는 실패 경로인데
   * (완료 기준 4), 목업이 성공만 돌려주면 그 화면을 한 번도 못 본다. `-647` 에서 목업에
   * 없는 조합 때문에 완료 기준 하나를 코드 검수로만 닫았던 것과 같은 자리다.
   *
   * ⚠️ **빈 문자열·미변경 400 은 흉내 내지 않는다.** 화면이 그 요청을 만들지 않게 막는
   * 것이 이 티켓의 설계이고(항목별 편집), 목업에 관문을 또 두면 규칙이 두 곳이 된다.
   */
  async updateMyProfile(_userId: string, request: UpdateMyProfileRequest): Promise<MyProfile> {
    await Promise.resolve()

    const user = findMockUserByAccessToken()
    if (!user) throw new ApiError('UNAUTHORIZED', 401)

    // 자기 것을 그대로 다시 보내는 것은 통과한다 — 실서버와 같다.
    if (request.nickname !== undefined && request.nickname !== user.nickname) {
      if (findByField('nickname', request.nickname)) {
        throw new ApiError(
          AUTH_ERROR_CODES.USER_NICKNAME_DUPLICATED,
          409,
          '이미 사용 중인 닉네임입니다.',
        )
      }
      user.nickname = request.nickname
    }

    // `null` 이 "지움" 이라 `undefined` 와 갈라야 한다. `??` 를 쓰면 null 이 무시된다.
    if (request.supportedTeam !== undefined) user.supportedTeam = request.supportedTeam
    if (request.email !== undefined) user.email = request.email
    if (request.phone !== undefined) user.phone = request.phone

    return parseMyProfile(toWireProfile(user))
  }

  // 프로필과 같은 이유로 `userId` 를 쓰지 않는다 — 목업은 토큰으로 사용자를 찾는다.
  async getMyBalance(_userId: string, signal?: AbortSignal): Promise<MyBalance> {
    await Promise.resolve()
    if (signal?.aborted) throw new DOMException('요청이 취소되었습니다.', 'AbortError')

    const user = findMockUserByAccessToken()
    if (!user) throw new ApiError('UNAUTHORIZED', 401)

    return parseMyBalance(toWireBalance(user))
  }
}

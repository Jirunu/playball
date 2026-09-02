import { HttpStatus, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { randomBytes } from 'node:crypto';
import type { Env } from '../../common/config/env.schema';
import { AppException } from '../../common/errors/app.exception';
import { ERROR_CODES } from '../../common/errors/codes';
import { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../common/prisma/prisma.service';
import type { AuthenticatedUser } from '../../common/auth/authenticated-user';
import { parseAccessTokenClaims, type AccessTokenClaims } from './access-token';
import type { AvailabilityField } from './dto/availability.query.dto';
import type { LogInRequestDto } from './dto/log-in.request.dto';
import type { LogInResponseDto } from './dto/log-in.response.dto';
import type { SignUpRequestDto } from './dto/sign-up.request.dto';
import type { SignUpResponseDto } from './dto/sign-up.response.dto';
import { hashPassword, verifyPassword } from './password';
import {
  issueWalletChallenge,
  verifyWalletChallenge,
  type WalletChallenge,
} from './wallet-challenge';

/**
 * UNIQUE 위반이 어느 컬럼에서 났는지 가려낸다.
 *
 * **`meta.target` 을 읽지 않는다.** 그 필드는 이 조합에 존재하지 않는다 — 드라이버 어댑터
 * (`@prisma/adapter-pg`)를 쓰면 Prisma 가 Postgres 오류를 그대로 감싸서 넘긴다.
 * 실제로 확인한 모양은 이렇다.
 *
 * ```jsonc
 * { "modelName": "User",
 *   "driverAdapterError": { "cause": {
 *     "originalCode": "23505",
 *     "originalMessage": "duplicate key value violates unique constraint \"users_loginId_key\"",
 *     "constraint": { "fields": ["\"loginId\""] } } } }   // 따옴표가 값 안에 들어 있다
 * ```
 *
 * 구조를 경로로 파고들면 어댑터를 바꾸거나 Prisma 를 올릴 때 조용히 null 이 되고, 그러면
 * 중복 안내가 전부 뭉뚱그린 CONFLICT 로 퇴화한다 — **에러 경로라 아무도 눈치채지 못한다.**
 * 그래서 meta 전체를 문자열로 눌러 컬럼 이름이 들어 있는지만 본다. `target` 이 있는 형태
 * (`['loginId']` · `'users_loginId_key'`)도 같은 방법으로 걸린다.
 *
 * 세 이름이 서로의 부분 문자열이 아니고 `modelName` 같은 다른 값과도 겹치지 않아
 * 오탐이 나지 않는다.
 *
 * 순서는 프론트 목업의 분기 순서(아이디 → 닉네임 → 지갑)와 같다. 한 요청이 두 제약을 동시에
 * 어겨도 유저에게는 한 번에 하나씩 안내하는 편이 낫다.
 */
function duplicatedField(
  meta: Record<string, unknown> | undefined,
): 'loginId' | 'nickname' | 'walletAddress' | null {
  const haystack = JSON.stringify(meta ?? {});

  if (haystack.includes('loginId')) return 'loginId';
  if (haystack.includes('nickname')) return 'nickname';
  if (haystack.includes('walletAddress')) return 'walletAddress';

  return null;
}

const DUPLICATE_ERRORS = {
  loginId: [
    ERROR_CODES.USER_LOGIN_ID_DUPLICATED,
    '이미 사용 중인 아이디입니다.',
  ],
  nickname: [
    ERROR_CODES.USER_NICKNAME_DUPLICATED,
    '이미 사용 중인 닉네임입니다.',
  ],
  walletAddress: [
    ERROR_CODES.WALLET_ALREADY_BOUND,
    '이미 다른 계정에 연결된 지갑입니다.',
  ],
} as const;

const CHALLENGE_ERRORS = {
  NONCE_EXPIRED: [
    ERROR_CODES.NONCE_EXPIRED,
    '논스가 만료되었거나 올바르지 않습니다.',
  ],
  SIGNATURE_INVALID: [
    ERROR_CODES.SIGNATURE_INVALID,
    '지갑 서명을 확인할 수 없습니다.',
  ],
} as const;

/**
 * 아이디가 없을 때도 **같은 시간을 쓰기 위한** 더미 해시 (S15P21A503-170).
 *
 * 비밀번호 검증은 일부러 느리다(scrypt N=16384, 수십 ms). 유저를 못 찾았다고 그냥 던지면
 * 응답이 눈에 띄게 빨라지고, **에러 문구가 같아도 응답 시간이 "이 아이디는 존재한다" 를
 * 알려 준다.** 그러면 실존 계정만 골라 무차별 대입할 수 있다.
 *
 * 평문을 무작위로 뽑는다 — 상수 문자열이면 그 값으로 로그인을 시도했을 때만 결과가
 * 달라지는 이상한 경로가 생긴다. 어차피 결과는 버리므로 무엇인지 알 필요가 없다.
 *
 * 모듈 로드 시 한 번만 계산한다. 요청마다 만들면 그 비용이 다시 시간 차이가 된다.
 */
const DUMMY_PASSWORD_HASH = hashPassword(randomBytes(32).toString('base64'));

/**
 * 로그인 실패 안내.
 *
 * **아이디가 없는 경우와 비밀번호가 틀린 경우가 글자 하나까지 같아야 한다.** 다르면
 * 위의 타이밍 방어가 무의미해진다. 프론트 목업(`mockAuthAdapter.ts`)도 같은 문구다.
 */
const INVALID_CREDENTIALS = '아이디 또는 비밀번호를 확인해 주세요.';

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    // ConfigModule 이 isGlobal 이라 auth.module.ts 에 import 를 더할 필요가 없다.
    private readonly config: ConfigService<Env, true>,
    // 시크릿과 만료는 auth.module.ts 의 JwtModule.registerAsync 가 이미 넣어 두었다.
    // 여기서 다시 읽지 않는다 — 두 곳에서 읽으면 한쪽만 바뀐다.
    private readonly jwt: JwtService,
  ) {}

  /**
   * 해당 값으로 가입한 사람이 이미 있는지 본다.
   *
   * **값을 정규화하지 않는다.** 소문자로 바꾸거나 공백을 다듬으면 가입 시 DB UNIQUE 판정과
   * 기준이 달라진다 — "이미 사용 중" 이라고 답했는데 가입은 성공하는 불일치가 생긴다.
   * Postgres 의 UNIQUE 는 대소문자를 구분하므로 여기서도 그대로 비교한다.
   *
   * 확인과 가입 사이에 다른 사람이 같은 값으로 가입할 수 있다. 그래서 이 응답은 **참고값**이고
   * 최종 판정은 가입(169)의 DB UNIQUE 제약이 한다.
   */
  async isAvailable(field: AvailabilityField, value: string): Promise<boolean> {
    // findFirst 에 where 를 동적으로 넘기지 않고 분기한다.
    // { [field]: value } 로 만들면 Prisma 가 타입을 좁히지 못해 any 가 섞인다.
    const found =
      field === 'loginId'
        ? await this.prisma.user.findUnique({
            where: { loginId: value },
            select: { id: true },
          })
        : await this.prisma.user.findUnique({
            where: { nickname: value },
            select: { id: true },
          });

    return found === null;
  }

  /**
   * 지갑 소유권 챌린지를 발급한다 (Slice 0.1.3).
   *
   * **DB 를 만지지 않는다.** 저장소 없는 stateless 논스라 발급 기록을 남기지 않는다 —
   * 논스 자체가 HMAC 으로 발급 근거를 들고 다닌다. 자세한 설계는 `wallet-challenge.ts` 에 있다.
   *
   * 이 주소로 이미 가입한 사람이 있는지 **여기서 보지 않는다.** 소유권 증명과 중복 판정은
   * 다른 문제이고, 발급 단계에서 "이미 가입된 지갑" 을 알려주면 지갑 주소로 가입 여부를
   * 캐낼 수 있다. 그 판정은 가입(169)이 DB UNIQUE 로 한다.
   */
  issueWalletNonce(walletAddress: string): WalletChallenge {
    return issueWalletChallenge(
      this.config.get('WALLET_CHALLENGE_SECRET', { infer: true }),
      walletAddress,
    );
  }

  /**
   * 계정을 만들고 지갑을 바인딩한다 (Slice 0.1.4).
   *
   * **검증이 먼저고 생성이 나중이다.** 서명이 틀리면 DB 를 한 번도 만지지 않는다 —
   * "검증 실패 시 계정이 생성되지 않는다" 가 티켓의 완료 기준이다.
   *
   * **트랜잭션을 쓰지 않는다.** 쓰기가 `user.create` 한 번뿐이고 단일 statement 는 그
   * 자체로 원자적이다. 감쌀 두 번째 쓰기가 생기면 그때 넣는다.
   *
   * 지갑 주소는 소문자로 저장한다. EIP-55 대소문자는 체크섬일 뿐이고, 섞인 채로 저장하면
   * 같은 주소가 UNIQUE 를 두 번 통과해 **두 계정이 같은 지갑을 갖게 된다.**
   *
   * 여기서 만든 계정의 `walletAddress` 를 바꾸는 경로는 없다. ERD 가 요구한 "교체 금지" 를
   * UPDATE 를 노출하지 않는 것으로 지킨다.
   */
  async signUp(request: SignUpRequestDto): Promise<SignUpResponseDto> {
    const verdict = verifyWalletChallenge(
      this.config.get('WALLET_CHALLENGE_SECRET', { infer: true }),
      request.walletAddress,
      request.nonce,
      request.walletSignature,
    );

    if (!verdict.ok) {
      const [code, message] = CHALLENGE_ERRORS[verdict.reason];
      throw new AppException(code, HttpStatus.BAD_REQUEST, message);
    }

    try {
      const user = await this.prisma.user.create({
        data: {
          loginId: request.loginId,
          // 평문은 여기서 끝난다. 저장·로그·응답 어디에도 남기지 않는다.
          passwordHash: hashPassword(request.password),
          nickname: request.nickname,
          walletAddress: request.walletAddress.toLowerCase(),
          address: request.address,
          email: request.email,
          phone: request.phone,
          // role · pointBalance · mileageBalance 는 스키마 기본값(USER · 0 · 0)에 맡긴다.
          // 요청에서 받지 않으므로 아무나 ADMIN 으로 가입할 수 없다.
        },
        select: {
          id: true,
          nickname: true,
          walletAddress: true,
          role: true,
        },
      });

      // 펼치지 않고 하나씩 옮긴다. `...user` 로 쓰면 DTO 에 없는 `id` 가 응답에 섞여
      // 문서에 없는 필드가 나간다 (BigInt 라 인터셉터가 문자열로 바꿔 조용히 통과한다).
      return {
        userId: user.id.toString(),
        nickname: user.nickname,
        walletAddress: user.walletAddress,
        role: user.role,
      };
    } catch (cause) {
      throw this.toSignUpError(cause);
    }
  }

  /**
   * 중복 판정은 **DB UNIQUE 가 한다.** 167 의 `availability` 로 미리 물어봤더라도 그 사이에
   * 다른 사람이 같은 값으로 가입할 수 있어, 미리 조회하는 것으로는 경합을 막지 못한다.
   *
   * 그래서 조회 없이 넣어 보고 걸리면 사유를 가른다 — 정상 가입 경로에 추가 쿼리가 없다.
   */
  private toSignUpError(cause: unknown): unknown {
    if (
      !(cause instanceof Prisma.PrismaClientKnownRequestError) ||
      cause.code !== 'P2002'
    ) {
      return cause;
    }

    const field = duplicatedField(cause.meta);
    if (field === null) {
      // 아직 없는 UNIQUE 제약이 늘어났을 때를 위한 자리다. 무엇인지 못 가려도
      // 500 보다는 409 가 사실에 가깝다.
      return new AppException(
        ERROR_CODES.CONFLICT,
        HttpStatus.CONFLICT,
        '이미 사용 중인 값이 있습니다.',
      );
    }

    const [code, message] = DUPLICATE_ERRORS[field];
    return new AppException(code, HttpStatus.CONFLICT, message);
  }

  /**
   * 아이디·비밀번호로 인증하고 액세스 토큰을 발급한다 (Slice 0.1.5).
   *
   * ## 실패는 한 가지로만 답한다
   *
   * ```
   * 아이디가 없다      → 더미 해시로 verifyPassword 를 한 번 돌리고 → UNAUTHORIZED
   * 비밀번호가 틀리다  →                                            → UNAUTHORIZED
   * ```
   *
   * **코드·메시지·상태가 완전히 같아야 하고, 걸리는 시간도 같아야 한다.**
   * 둘 중 하나라도 다르면 아이디 존재 여부가 새어 나간다 ({@link DUMMY_PASSWORD_HASH}).
   *
   * > 완전한 방어는 아니다 — 167 의 `availability` 가 이미 같은 정보를 공개로 알려 준다.
   * > 그래도 로그인 창구가 한 번 더 새게 둘 이유는 없다.
   *
   * ## 토큰에 `tokenVersion` 을 싣는다
   *
   * 로그아웃({@link logOut})이 DB 의 값을 올리면 이 토큰의 값과 달라진다. 그 대조로
   * 발급된 토큰을 무효화한다 — 스테이트리스 JWT 에 회수 수단을 만드는 유일한 방법이다.
   * **대조 자체는 인증 가드(S15P21A503-171)가 한다.**
   */
  async logIn(request: LogInRequestDto): Promise<LogInResponseDto> {
    const user = await this.prisma.user.findUnique({
      where: { loginId: request.loginId },
      select: {
        id: true,
        passwordHash: true,
        tokenVersion: true,
        nickname: true,
        walletAddress: true,
        role: true,
      },
    });

    if (user === null) {
      // 결과를 쓰지 않는다. 시간을 쓰는 것이 목적이다.
      verifyPassword(request.password, DUMMY_PASSWORD_HASH);
      throw this.invalidCredentials();
    }

    if (!verifyPassword(request.password, user.passwordHash)) {
      throw this.invalidCredentials();
    }

    const claims: AccessTokenClaims = {
      sub: user.id.toString(),
      tokenVersion: user.tokenVersion,
    };

    return {
      // 펼치지 않고 하나씩 옮긴다. `...user` 로 쓰면 passwordHash 가 응답에 섞인다.
      user: {
        userId: user.id.toString(),
        nickname: user.nickname,
        walletAddress: user.walletAddress,
        role: user.role,
      },
      accessToken: await this.jwt.signAsync(claims),
    };
  }

  /**
   * 로그아웃 — `users.tokenVersion` 을 1 올린다 (Slice 0.1.7).
   *
   * **이 계정으로 발급된 토큰이 전부 무효가 된다.** 기기 단위로 끊을 수 없다는 뜻이고,
   * 프론트가 "모든 기기에서 로그아웃됩니다" 를 안내한다(S15P21A503-111).
   *
   * ## 이미 무효가 된 토큰으로는 로그아웃되지 않는다
   *
   * `where` 에 `tokenVersion` 을 함께 넣어, **토큰의 값이 DB 의 현재 값과 같을 때만** 올린다.
   * 죽은 토큰이면 맞는 행이 없어 `P2025` 가 나고 401 이 된다.
   *
   * 이게 없으면 죽은 토큰으로 **정상 사용자를 계속 튕겨낼 수 있다.**
   *
   * ```
   * 1. 유저 로그인 → 토큰 v0. 유출됨
   * 2. 유저 로그아웃 → DB v1. 유출된 v0 은 죽음
   * 3. 유저 재로그인 → 토큰 v1
   * 4. 공격자가 죽은 v0 으로 로그아웃 → DB v2 → 유저의 v1 이 죽는다   ← 강제 로그아웃
   * 5. 만료(7일)까지 4를 반복할 수 있다
   * ```
   *
   * **무효화 수단을 죽은 토큰이 발동시킬 수 있으면 안 된다.** 조건을 `where` 에 실어
   * 한 문장으로 처리하므로 추가 조회가 없고, 읽고-쓰기 사이에 끼어들 틈도 없다.
   *
   * > 171 의 가드가 붙으면 죽은 토큰은 여기 도달하기 전에 걸린다. 그래도 이 조건을 두는 것은
   * > 무효화의 정확성이 **가드가 있는지에 달려 있지 않게** 하기 위해서다.
   *
   * @param claims 토큰에서 꺼낸 것. **요청 바디로 받지 않는다** — 받으면 아무나
   *   남의 계정을 로그아웃시킬 수 있다
   */
  async logOut(claims: AccessTokenClaims): Promise<void> {
    try {
      await this.prisma.user.update({
        where: { id: BigInt(claims.sub), tokenVersion: claims.tokenVersion },
        data: { tokenVersion: { increment: 1 } },
      });
    } catch (cause) {
      // 맞는 행이 없다 = 유저가 사라졌거나(관리자 삭제) 이미 무효가 된 토큰이다.
      // 둘을 구분해 알려 주지 않는다 — 어느 쪽이든 "이 토큰으로는 안 된다" 가 답이다.
      if (
        cause instanceof Prisma.PrismaClientKnownRequestError &&
        cause.code === 'P2025'
      ) {
        throw this.unauthenticated();
      }
      throw cause;
    }
  }

  /**
   * 액세스 토큰의 서명·만료·모양을 확인하고 클레임을 돌려준다.
   *
   * ## ⚠️ `tokenVersion` 을 DB 와 대조하지 **않는다**
   *
   * 여기서 하는 것은 "우리가 발급했고 아직 안 만료됐다" 까지다. 로그아웃으로 무효가 된
   * 토큰도 이 함수는 통과시킨다. **대조는 인증 가드(S15P21A503-171)의 몫**이고,
   * 그때 유저 행을 읽어 클레임의 값과 비교한다.
   *
   * 로그아웃은 그 대조가 없어도 안전하다 — 무효한 토큰으로 하는 로그아웃은
   * 자기 자신을 한 번 더 무효화하는 것뿐이다.
   *
   * ## 만료만 사유를 나눈다 (S15P21A503-171)
   *
   * 서명 불일치·모양 불일치는 `UNAUTHORIZED` 하나로 뭉뚱그린다 — 나눠 알려 주면
   * 공격자에게 어디까지 맞았는지 알려주는 셈이다(`wallet-challenge.ts` 와 같은 판단).
   *
   * **만료는 예외다.** `exp` 는 토큰 페이로드에 평문으로 들어 있어 **토큰을 가진 사람이
   * 이미 읽을 수 있는 값**이라, 알려 준다고 새로 새는 정보가 없다. 그리고 프론트가
   * "로그인이 만료되었습니다" 와 "로그인이 필요합니다" 를 나눠 안내한다.
   */
  async verifyAccessToken(token: string): Promise<AccessTokenClaims> {
    let payload: unknown;
    try {
      // 제네릭은 object 로 제약돼 있어 unknown 을 못 넣는다. 가장 느슨한 object 로 받고
      // 실제 모양 판정은 parseAccessTokenClaims 에 맡긴다.
      payload = await this.jwt.verifyAsync<Record<string, unknown>>(token);
    } catch (cause) {
      // jsonwebtoken 의 TokenExpiredError 다. **클래스를 import 하지 않고 이름으로 본다** —
      // jsonwebtoken 은 @nestjs/jwt 의 전이 의존성이라 be 가 직접 import 할 대상이 아니다.
      if (cause instanceof Error && cause.name === 'TokenExpiredError') {
        throw this.sessionExpired();
      }
      throw this.unauthenticated();
    }

    const claims = parseAccessTokenClaims(payload);
    if (claims === null) throw this.unauthenticated();

    return claims;
  }

  /**
   * 토큰 하나로 **요청에 실을 사용자**를 만든다 (S15P21A503-171).
   *
   * 전역 인증 가드(`JwtAuthGuard`)가 요청마다 이것을 부른다.
   *
   * ```
   * 1. verifyAccessToken        서명 · 만료 · 모양
   * 2. users 조회               ← 요청당 DB 1회
   * 3. tokenVersion 대조        어긋나면 세션이 끝난 것이다
   * 4. 컨텍스트 4필드 + tokenVersion 반환
   * ```
   *
   * **3번이 170 의 무효화가 실제로 작동하는 지점이다.** 로그아웃이 DB 값을 올려 두면
   * 그 전에 발급된 토큰은 전부 여기서 걸린다.
   *
   * ## 컨텍스트를 토큰이 아니라 DB 에서 만드는 이유
   *
   * 어차피 3번 때문에 유저 행을 읽는다. **같은 조회에서 닉네임·지갑·역할을 함께 꺼내면
   * 비용이 같으면서 항상 최신값**이다. 토큰에 박아 두면 닉네임을 바꿔도 만료(7일)까지
   * 옛 값이 따라다닌다.
   */
  async authenticate(token: string): Promise<AuthenticatedUser> {
    const claims = await this.verifyAccessToken(token);

    const user = await this.prisma.user.findUnique({
      where: { id: BigInt(claims.sub) },
      select: {
        id: true,
        nickname: true,
        walletAddress: true,
        role: true,
        tokenVersion: true,
      },
    });

    // 토큰은 멀쩡한데 유저가 사라졌다(관리자 삭제 등). 만료가 아니므로 UNAUTHORIZED 다.
    if (user === null) throw this.unauthenticated();

    // 로그아웃 이후에 발급된 토큰이 아니다 = 이미 끝난 세션이다.
    if (user.tokenVersion !== claims.tokenVersion) throw this.sessionExpired();

    return {
      userId: user.id.toString(),
      nickname: user.nickname,
      walletAddress: user.walletAddress,
      role: user.role,
      tokenVersion: user.tokenVersion,
    };
  }

  /** 로그인 실패. 사유를 가리지 않는 것이 요점이다 ({@link INVALID_CREDENTIALS}). */
  private invalidCredentials(): AppException {
    return new AppException(
      ERROR_CODES.UNAUTHORIZED,
      HttpStatus.UNAUTHORIZED,
      INVALID_CREDENTIALS,
    );
  }

  /** 토큰이 없거나 믿을 수 없다. 로그인 실패와 달리 "다시 로그인해라" 를 안내한다. */
  private unauthenticated(): AppException {
    return new AppException(
      ERROR_CODES.UNAUTHORIZED,
      HttpStatus.UNAUTHORIZED,
      '로그인이 필요합니다.',
    );
  }

  /**
   * **세션이 끝났다** — 만료됐거나 로그아웃으로 무효가 됐다 (S15P21A503-171).
   *
   * 상태는 위와 똑같은 401 이고 코드만 다르다. 유저에게는 둘 다 "다시 로그인해야 한다" 로
   * 같은 사건이지만, **한 번 로그인했던 사람**과 **애초에 토큰이 없던 사람**은
   * 안내 문구가 달라야 한다.
   */
  private sessionExpired(): AppException {
    return new AppException(
      ERROR_CODES.TOKEN_EXPIRED,
      HttpStatus.UNAUTHORIZED,
      '로그인이 만료되었습니다. 다시 로그인해 주세요.',
    );
  }
}

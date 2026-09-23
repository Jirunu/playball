/**
 * @file auth.service.ts
 * @description 사용자 인증, 회원가입, 세션 관리 및 보안 토큰 처리를 담당하는 핵심 서비스.
 * scrypt 비밀번호 해싱, 지갑 서명 검증, 타이밍 공격 방지, JWT 발급/검증 및 토큰 버전 기반 무효화를 수행한다.
 */

import { HttpStatus, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { randomBytes } from 'node:crypto';
import type { Env } from '../../common/config/env.schema';
import { AppException } from '../../common/errors/app.exception';
import { ERROR_CODES } from '../../common/errors/codes';
import {
  assertNameAllowed,
  findNameViolation,
} from '../../common/moderation/restricted-name';
import { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../common/prisma/prisma.service';
import type { AuthenticatedUser } from '../../common/auth/authenticated-user';
import { parseAccessTokenClaims, type AccessTokenClaims } from './access-token';
import type { AvailabilityField } from './dto/availability.query.dto';
import type { AvailabilityResponseDto } from './dto/availability.response.dto';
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
 * Prisma P2002 에러 메타데이터에서 중복이 발생한 UNIQUE 컬럼을 식별한다.
 * 드라이버 어댑터 환경에 따른 메타데이터 구조 변동에 견고하도록 문자열 매칭 방식을 사용한다.
 *
 * @param meta Prisma 에러 메타데이터 객체
 * @returns 중복된 필드명 ('loginId' | 'nickname' | 'walletAddress') 또는 식별 실패 시 null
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
 * 존재하지 않는 아이디로 로그인 시도시 타이밍 공격(Timing Attack)을 방어하기 위한 더미 비밀번호 해시.
 * 계정 유무에 따른 응답 지연 시간 차이를 제거하여 계정 열거(Enumeration)를 방지한다.
 */
/**
 * 🔴 **모듈 최상위 상수가 아니라 지연 계산이다** (S15P21A503-482).
 *
 * 예전에는 `const DUMMY_PASSWORD_HASH = hashPassword(...)` 였다. 해싱이 비동기가 되면서
 * 그 자리에 둘 수 없고, 둘 이유도 없다 — 모듈 로드를 33ms 막을 뿐이었다.
 *
 * **프로미스를 캐시한다.** 첫 "없는 계정" 로그인만 한 번 더 계산하고 그 뒤로는 없다.
 * 이 방어가 노리는 것은 *"있는 계정 vs 없는 계정"* 의 시간 차이지 *"첫 요청 vs 나중 요청"*
 * 이 아니므로, 지연 계산이 계정 열거 방어를 약화시키지 않는다.
 */
let dummyPasswordHash: Promise<string> | null = null;

function getDummyPasswordHash(): Promise<string> {
  dummyPasswordHash ??= hashPassword(randomBytes(32).toString('base64'));
  return dummyPasswordHash;
}

/**
 * 로그인 실패 표준 안내 문구. 계정 존재 여부를 노출하지 않기 위해 동일한 문구를 사용한다.
 */
const INVALID_CREDENTIALS = '아이디 또는 비밀번호를 확인해 주세요.';

/**
 * 사용자 인증 비즈니스 로직 서비스.
 */
@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService<Env, true>,
    private readonly jwt: JwtService,
  ) {}

  /**
   * 아이디 또는 닉네임의 사용 가능 여부를 확인한다.
   *
   * 🔴 **"중복인가" 만 보지 않는다** (S15P21A503-861). 사용 금지어도 `available: false` 다.
   * 성격이 다른 세 거절이라 **`reason` 으로 갈라 내보낸다** (S15P21A503-883) — 화면이
   * 셋을 "이미 사용 중" 한 문구로 그리면, 접두사에 걸린 사용자가 `admin1`·`admin2` 를
   * 끝없이 시도한다.
   *
   * 금지어를 **DB 조회보다 먼저** 본다. 어차피 거절할 값이라 질의를 돌릴 이유가 없다.
   *
   * @param field 확인할 대상 필드 ('loginId' | 'nickname')
   * @param value 확인할 값 (대소문자 보존)
   * @returns 사용 가능 여부와 거절 사유. 사용 가능하면 `reason` 이 `null`
   */
  async checkAvailability(
    field: AvailabilityField,
    value: string,
  ): Promise<AvailabilityResponseDto> {
    const violation = findNameViolation(value);
    if (violation !== null) return { available: false, reason: violation };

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

    return found === null
      ? { available: true, reason: null }
      : { available: false, reason: 'DUPLICATED' };
  }

  /**
   * 지갑 소유권 증명을 위한 챌린지 논스를 생성하여 발급한다.
   * Stateless HMAC 서명 기반으로 동작하며 DB 조회를 수반하지 않는다.
   *
   * @param walletAddress 대상 지갑 주소
   * @returns 챌린지 논스 및 서명 대상 메시지
   */
  issueWalletNonce(walletAddress: string): WalletChallenge {
    return issueWalletChallenge(
      this.config.get('WALLET_CHALLENGE_SECRET', { infer: true }),
      walletAddress,
    );
  }

  /**
   * 회원가입을 처리하고 계정을 생성한다.
   * 지갑 서명 유효성을 선검증한 후 원자적으로 사용자를 생성한다.
   *
   * 이용약관·개인정보 수집이용 동의를 `user_consents` 에 **같은 트랜잭션으로** 남긴다
   * (S15P21A503-722). 동의 누락·구버전은 여기 닿기 전에 DTO 가 400 으로 막는다.
   *
   * @param request 회원가입 요청 DTO
   * @returns 생성된 사용자 기본 정보
   * @throws {AppException} 400 사용 금지어, 논스 만료 또는 서명 불일치
   * @throws {AppException} 409 아이디/닉네임/지갑 주소 중복
   */
  async signUp(request: SignUpRequestDto): Promise<SignUpResponseDto> {
    /*
      🔴 **서명 검증보다 먼저 본다** (S15P21A503-861). 입력 모양 거절이라 암호 연산을 돌릴
      이유가 없고, 새는 정보도 없다 — 어떤 이름이 막히는지는 공개 엔드포인트인
      `GET /auth/availability` 가 이미 알려 준다.

      DTO 데코레이터로 두지 않은 이유는 댓글 클린봇과 같다. 길이 위반과 달리 **사용자가
      무엇을 고쳐야 할지 모르는 거절**이라 `VALIDATION_FAILED` 와 코드가 갈려야 한다.
    */
    assertNameAllowed('아이디', request.loginId);
    assertNameAllowed('닉네임', request.nickname);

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
          passwordHash: await hashPassword(request.password),
          nickname: request.nickname,
          // 안 보냈으면 undefined 라 Prisma 가 칸을 생략한다 → NULL (S15P21A503-619).
          supportedTeam: request.supportedTeam,
          walletAddress: request.walletAddress.toLowerCase(),
          address: request.address,
          email: request.email,
          phone: request.phone,
          // 🔴 **중첩 create 는 user INSERT 와 같은 트랜잭션이다** (S15P21A503-722).
          // `$transaction` 을 따로 열지 않는다 — 열면 P2002 처리 경로가 둘로 갈린다.
          //
          // 동의를 못 받았으면 여기 오기 전에 DTO 가 400 으로 막는다. 그래서 "사용자는
          // 생겼는데 동의 줄이 없다" 는 상태가 구조적으로 만들어지지 않는다.
          //
          // `agreedAt` 은 채우지 않는다 — `@default(now())` 로 **DB 시계**가 찍는다.
          consents: {
            create: [
              {
                type: 'TERMS_OF_SERVICE',
                version: request.agreedTermsVersion,
              },
              {
                type: 'PRIVACY_COLLECTION',
                version: request.agreedPrivacyVersion,
              },
            ],
          },
        },
        select: {
          id: true,
          nickname: true,
          walletAddress: true,
          role: true,
        },
      });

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
   * 회원가입 도중 발생한 예외를 분석하여 비즈니스 예외(409 Conflict)로 변환한다.
   *
   * @param cause 원본 발생 예외
   * @returns 정제된 AppException 또는 원본 예외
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
   * 아이디 및 비밀번호를 검증하고 JWT 액세스 토큰을 발급한다.
   * 계정 부존재 시에도 더미 해시 검증을 수행하여 일관된 응답 시간을 유지한다.
   *
   * @param request 로그인 요청 DTO
   * @returns 인증된 사용자 정보 및 JWT 토큰
   * @throws {AppException} 401 아이디 부존재 또는 비밀번호 불일치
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
      // 🔴 **`await` 를 빠뜨리면 안 된다** (S15P21A503-482). 안 기다리면 해싱 비용이
      // 응답 시간에 반영되지 않아 계정 열거 방어가 그대로 무력해진다 — 없는 계정만
      // 즉시 돌아온다.
      await verifyPassword(request.password, await getDummyPasswordHash());
      throw this.invalidCredentials();
    }

    if (!(await verifyPassword(request.password, user.passwordHash))) {
      throw this.invalidCredentials();
    }

    const claims: AccessTokenClaims = {
      sub: user.id.toString(),
      tokenVersion: user.tokenVersion,
    };

    return {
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
   * 사용자의 tokenVersion을 증가시켜 발급된 모든 액세스 토큰을 무효화한다.
   * 토큰에 기록된 tokenVersion과 DB의 현재 값이 일치하는 경우에만 증가시켜 만료 토큰의 악용을 방지한다.
   *
   * @param claims 검증된 액세스 토큰의 클레임 객체
   * @throws {AppException} 401 유효하지 않은 사용자이거나 이미 무효화된 토큰인 경우
   */
  async logOut(claims: AccessTokenClaims): Promise<void> {
    try {
      await this.prisma.user.update({
        where: { id: BigInt(claims.sub), tokenVersion: claims.tokenVersion },
        data: { tokenVersion: { increment: 1 } },
      });
    } catch (cause) {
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
   * 액세스 토큰의 서명, 만료 여부 및 페이로드 규격을 검증한다.
   *
   * @param token JWT 액세스 토큰 문자열
   * @returns 파싱된 토큰 클레임
   * @throws {AppException} 401 만료되었거나 서명이 유효하지 않은 토큰
   */
  async verifyAccessToken(token: string): Promise<AccessTokenClaims> {
    let payload: unknown;
    try {
      payload = await this.jwt.verifyAsync<Record<string, unknown>>(token);
    } catch (cause) {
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
   * 토큰을 검증하고 DB의 최신 사용자 상태 및 tokenVersion 일치 여부를 대조하여 인증 사용자를 반환한다.
   *
   * @param token JWT 액세스 토큰 문자열
   * @returns 인증된 사용자 컨텍스트
   * @throws {AppException} 401 토큰 무효, 사용자 부존재, 또는 로그아웃으로 인한 무효화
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

    if (user === null) throw this.unauthenticated();

    if (user.tokenVersion !== claims.tokenVersion) throw this.sessionExpired();

    return {
      userId: user.id.toString(),
      nickname: user.nickname,
      walletAddress: user.walletAddress,
      role: user.role,
      tokenVersion: user.tokenVersion,
    };
  }

  /**
   * 로그인 실패 예외를 생성한다.
   *
   * 🔴 **아이디 부존재와 비밀번호 불일치가 이 팩토리 하나를 공유해야 한다.** 나누면 응답만
   * 보고 계정 존재 여부를 알 수 있다 — `DUMMY_PASSWORD_HASH` 로 응답 시간까지 맞춘 것이
   * 무의미해진다.
   */
  private invalidCredentials(): AppException {
    return new AppException(
      ERROR_CODES.INVALID_CREDENTIALS,
      HttpStatus.UNAUTHORIZED,
      INVALID_CREDENTIALS,
    );
  }

  /**
   * 미인증 예외를 생성한다.
   */
  private unauthenticated(): AppException {
    return new AppException(
      ERROR_CODES.UNAUTHORIZED,
      HttpStatus.UNAUTHORIZED,
      '로그인이 필요합니다.',
    );
  }

  /**
   * 세션 만료 예외를 생성한다.
   */
  private sessionExpired(): AppException {
    return new AppException(
      ERROR_CODES.TOKEN_EXPIRED,
      HttpStatus.UNAUTHORIZED,
      '로그인이 만료되었습니다. 다시 로그인해 주세요.',
    );
  }
}

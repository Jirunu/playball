/**
 * @file auth.controller.ts
 * @description 사용자 인증 및 계정 관리 API 컨트롤러.
 * 중복 확인, 지갑 챌린지 발급, 회원가입, 로그인, 로그아웃, 세션 조회 엔드포인트를 제공한다.
 */

import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Post,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { readThrottleEnv } from '../../common/config/env.schema';
import type { AuthenticatedUser } from '../../common/auth/authenticated-user';
import { CurrentUser } from '../../common/auth/current-user.decorator';
import { Public } from '../../common/auth/public.decorator';
import {
  ApiEmptyEnvelope,
  ApiEnvelope,
  ApiErrorEnvelope,
} from '../../common/swagger/envelope';
import { AuthService } from './auth.service';
import { AuthUserDto } from './dto/auth-user.dto';
import { AvailabilityQueryDto } from './dto/availability.query.dto';
import { AvailabilityResponseDto } from './dto/availability.response.dto';
import { LogInRequestDto } from './dto/log-in.request.dto';
import { LogInResponseDto } from './dto/log-in.response.dto';
import { SignUpRequestDto } from './dto/sign-up.request.dto';
import { SignUpResponseDto } from './dto/sign-up.response.dto';
import { WalletNonceRequestDto } from './dto/wallet-nonce.request.dto';
import { WalletNonceResponseDto } from './dto/wallet-nonce.response.dto';

/**
 * 인증 경로 상한 (S15P21A503-483).
 *
 * 기본 묶음을 **덮어쓴다** — 묶음을 새로 만들면 그것이 전 라우트에 적용된다
 * (`app.module.ts` 의 `ThrottlerModule` 주석).
 */
const AUTH_THROTTLE = (() => {
  const env = readThrottleEnv();
  return {
    default: { limit: env.THROTTLE_AUTH_LIMIT, ttl: env.THROTTLE_AUTH_TTL_MS },
  };
})();

/**
 * 사용자 인증 및 회원 관리 컨트롤러.
 */
@ApiTags('auth')
@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  /**
   * 가입 전 아이디·닉네임 사용 가능 여부 확인.
   * 중복 여부와 무관하게 200 응답을 반환하며 body의 available·reason 으로 결과를 전달한다.
   *
   * @param query 중복 확인할 대상 필드 및 값
   * @returns 사용 가능 여부와 거절 사유
   */
  @Public()
  @Get('availability')
  @ApiOperation({
    summary: '아이디·닉네임 사용 가능 여부 확인',
    description:
      '가입 전 참고용이다. 확인과 가입 사이에 다른 사람이 같은 값으로 가입할 수 있으므로, ' +
      '최종 판정은 가입 API 의 DB UNIQUE 제약이 담당한다.\n\n' +
      '🔴 **중복만 보는 것이 아니다.** 사용 금지어(운영 주체 사칭어·욕설)도 ' +
      '`available: false` 이고, 어느 쪽인지는 `reason` 이 가른다 (S15P21A503-883).\n\n' +
      '| `reason` | 뜻 | 사용자가 할 일 |\n' +
      '|---|---|---|\n' +
      '| `DUPLICATED` | 이미 쓰는 사람이 있다 | 다른 값 |\n' +
      '| `IMPERSONATION` | 운영 주체로 오해할 수 있다 (`admin09`·`관리자`) | 다른 계열의 값 |\n' +
      '| `PROFANITY` | 쓸 수 없는 표현이 있다 | 다른 계열의 값 |\n\n' +
      '⚠️ **세 사유를 한 문구로 그리면 안 된다.** 뒤의 둘을 "이미 사용 중" 으로 안내하면 ' +
      '사용자가 숫자만 바꿔 계속 시도한다 — 사칭어는 접두사 일치라 `admin1`·`admin2` 도 ' +
      '함께 막힌다.\n\n' +
      '같은 판정이 가입 API 에서는 400 `USER_NAME_NOT_ALLOWED` 로 온다. 이 경로는 입력 중 ' +
      '확인용이라 200 이다.',
  })
  @ApiEnvelope(AvailabilityResponseDto, {
    description:
      '조회 성공. 중복이거나 사용 금지어면 200 이고 available 이 false · reason 이 사유다',
  })
  @ApiErrorEnvelope(400, 'field 가 허용값이 아니거나 value 가 비었다')
  checkAvailability(
    @Query() query: AvailabilityQueryDto,
  ): Promise<AvailabilityResponseDto> {
    return this.authService.checkAvailability(query.field, query.value);
  }

  /**
   * 지갑 소유권 증명 챌린지 논스 발급.
   * Stateless HMAC 기반 논스와 서명 요청 메시지를 생성하여 반환한다.
   *
   * @param body 발급 대상 지갑 주소
   * @returns 논스, 서명용 메시지, 만료 시각
   */
  @Public()
  @Post('wallet-nonce')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: '지갑 소유권 챌린지 발급',
    description:
      '저장소 없는 stateless 논스를 발급한다. 만료는 5분이고, 만료 시각은 논스 안에 서명돼 ' +
      '들어간다. 저장소가 없어 일회용을 강제하지는 않는다 — 같은 지갑의 중복 가입은 ' +
      '`users.walletAddress` UNIQUE 제약이 막는다.',
  })
  @ApiEnvelope(WalletNonceResponseDto, {
    description: '발급 성공. `message` 를 그대로 지갑에 서명 요청한다',
  })
  @ApiErrorEnvelope(400, 'walletAddress 가 이더리움 주소 형식이 아니다')
  issueWalletNonce(
    @Body() body: WalletNonceRequestDto,
  ): WalletNonceResponseDto {
    return this.authService.issueWalletNonce(body.walletAddress);
  }

  /**
   * 회원가입 (계정 생성 및 지갑 주소 바인딩).
   * 지갑 서명을 검증하여 소유권을 확인한 후 계정을 생성한다. 바인딩된 지갑 주소는 변경할 수 없다.
   *
   * @param body 회원가입 정보 및 서명 데이터
   * @returns 가입 완료된 사용자 정보
   */
  @Public()
  // 🔴 scrypt 33ms + 트랜잭션 DB 쓰기다 (S15P21A503-483).
  @Throttle(AUTH_THROTTLE)
  @Post('sign-up')
  @ApiOperation({
    summary: '회원가입',
    description:
      '지갑 서명을 검증한 뒤 계정을 만든다. **검증에 실패하면 계정이 생성되지 않는다.** ' +
      '지갑 주소는 소문자로 정규화해 저장하며 가입 후 교체할 수 없다.',
  })
  @ApiEnvelope(SignUpResponseDto, {
    status: 201,
    description: '가입 성공. 액세스 토큰은 로그인 API 가 발급한다',
  })
  @ApiErrorEnvelope(
    400,
    '입력값이 올바르지 않거나(VALIDATION_FAILED), 아이디·닉네임에 사용 금지어가 있거나' +
      '(USER_NAME_NOT_ALLOWED), 논스가 만료·위조되었거나(NONCE_EXPIRED), ' +
      '서명자가 요청한 주소와 다르다(SIGNATURE_INVALID)',
  )
  @ApiErrorEnvelope(
    409,
    '아이디·닉네임·지갑 주소가 이미 사용 중이다 ' +
      '(USER_LOGIN_ID_DUPLICATED · USER_NICKNAME_DUPLICATED · WALLET_ALREADY_BOUND)',
  )
  signUp(@Body() body: SignUpRequestDto): Promise<SignUpResponseDto> {
    return this.authService.signUp(body);
  }

  /**
   * 사용자 로그인 (아이디·비밀번호 인증 및 JWT 액세스 토큰 발급).
   * 보안상 아이디 부존재와 비밀번호 불일치를 구분하지 않고 동일하게 401 INVALID_CREDENTIALS로 응답한다.
   *
   * @param body 로그인 요청 바디 (아이디, 비밀번호)
   * @returns 사용자 프로필 및 액세스 토큰
   */
  @Public()
  // 🔴 **없는 계정으로도 scrypt 가 돈다** — 계정 열거 방어가 그렇게 설계돼 있다
  // (`auth.service.ts` 의 더미 해시). 그래서 공격자는 유효한 계정을 알 필요조차 없고,
  // 이 상한이 그 경로를 막는 유일한 장치다 (S15P21A503-483).
  @Throttle(AUTH_THROTTLE)
  @Post('log-in')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: '로그인',
    description:
      '아이디·비밀번호를 확인하고 액세스 토큰을 발급한다. 만료는 7일이고 갱신 수단이 없다 — ' +
      '만료되면 다시 로그인한다. 로그아웃하면 만료 전이라도 무효가 된다.',
  })
  @ApiEnvelope(LogInResponseDto, {
    description:
      '로그인 성공. `accessToken` 을 이후 요청의 Bearer 토큰으로 쓴다',
  })
  @ApiErrorEnvelope(
    400,
    'loginId 또는 password 가 비어 있다 (VALIDATION_FAILED)',
  )
  @ApiErrorEnvelope(
    401,
    '아이디가 없거나 비밀번호가 틀리다 (INVALID_CREDENTIALS). ' +
      '**두 경우를 구분해 알려 주지 않는다** — 아이디 존재 여부가 새어 나간다.\n\n' +
      '미인증(`UNAUTHORIZED`)·만료(`TOKEN_EXPIRED`)와 **코드가 갈려 있다**(S15P21A503-514). ' +
      '뒤의 둘은 세션이 끝났다는 뜻이라 화면이 로그인 상태를 내려야 하지만, ' +
      '로그인 실패는 기존 세션과 무관하다',
  )
  logIn(@Body() body: LogInRequestDto): Promise<LogInResponseDto> {
    return this.authService.logIn(body);
  }

  /**
   * 사용자 로그아웃.
   * `users.tokenVersion`을 1 증가시켜 해당 계정의 모든 발급 토큰을 즉시 무효화한다.
   *
   * @param user 현재 인증된 사용자 컨텍스트
   */
  @Post('log-out')
  @HttpCode(HttpStatus.OK)
  @ApiBearerAuth()
  @ApiOperation({
    summary: '로그아웃',
    description:
      '`users.tokenVersion` 을 1 올린다. **무효화 범위가 계정 전체라 모든 기기의 세션이 함께 끊긴다.** ' +
      '기기 단위로 끊으려면 폐기 목록 테이블이 필요한데 두지 않기로 했다.',
  })
  @ApiEmptyEnvelope('로그아웃 성공. `data` 는 `null` 이다 — 돌려줄 것이 없다')
  @ApiErrorEnvelope(
    401,
    'Bearer 토큰이 없거나 위조됐다(UNAUTHORIZED). ' +
      '만료됐거나 이미 로그아웃된 토큰이면 TOKEN_EXPIRED 다',
  )
  async logOut(@CurrentUser() user: AuthenticatedUser): Promise<void> {
    await this.authService.logOut({
      sub: user.userId,
      tokenVersion: user.tokenVersion,
    });
  }

  /**
   * 세션 유효성 조회.
   * 현재 전송된 토큰의 유효성을 확인하고 인증된 사용자 프로필을 반환한다.
   * 비로그인(토큰 부존재/무효) 시 401을 반환하며, 가드가 검증한 컨텍스트를 재사용하여 추가 DB 조회를 방지한다.
   *
   * @param user 현재 인증된 사용자 컨텍스트
   * @returns 사용자 기본 프로필 정보
   */
  @Get('session')
  @ApiBearerAuth()
  @ApiOperation({
    summary: '세션 조회',
    description:
      '토큰이 유효하면 현재 로그인한 사용자를 돌려준다. **비로그인은 401 이다** — ' +
      '프론트가 그것을 "로그인 안 됨" 정상 상태로 해석한다.',
  })
  @ApiEnvelope(AuthUserDto, {
    description: '토큰이 유효하다. 가입·로그인 응답과 같은 네 필드다',
  })
  @ApiErrorEnvelope(
    401,
    '토큰이 없거나 위조됐다(UNAUTHORIZED). 만료됐거나 로그아웃된 토큰이면 TOKEN_EXPIRED 다',
  )
  session(@CurrentUser() user: AuthenticatedUser): AuthUserDto {
    // 펼치지 않고 하나씩 옮긴다. `...user` 로 쓰면 DTO 에 없는 tokenVersion 이 응답에 샌다.
    return {
      userId: user.userId,
      nickname: user.nickname,
      walletAddress: user.walletAddress,
      role: user.role,
    };
  }
}

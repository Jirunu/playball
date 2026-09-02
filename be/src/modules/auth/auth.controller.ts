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

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  /**
   * 가입 전 아이디·닉네임 사용 가능 여부 확인 (Slice 0.1.1).
   *
   * 중복이어도 에러가 아니다. 200 에 `available: false` 로 답한다 —
   * 프론트는 이 값으로 화면 문구를 고른다.
   *
   * 인자 검증은 전역 ValidationPipe 가 한다(ADR-0004). 여기서 다시 검사하지 않는다.
   */
  @Public()
  @Get('availability')
  @ApiOperation({
    summary: '아이디·닉네임 사용 가능 여부 확인',
    description:
      '가입 전 참고용이다. 확인과 가입 사이에 다른 사람이 같은 값으로 가입할 수 있으므로, ' +
      '최종 판정은 가입 API 의 DB UNIQUE 제약이 담당한다.',
  })
  @ApiEnvelope(AvailabilityResponseDto, {
    description: '조회 성공. 중복이어도 200 이고 available 이 false 다',
  })
  @ApiErrorEnvelope(400, 'field 가 허용값이 아니거나 value 가 비었다')
  async checkAvailability(
    @Query() query: AvailabilityQueryDto,
  ): Promise<AvailabilityResponseDto> {
    const available = await this.authService.isAvailable(
      query.field,
      query.value,
    );

    return { available };
  }

  /**
   * 지갑 소유권 챌린지 발급 (Slice 0.1.3).
   *
   * 가입 시 지갑 주소를 자기 것이라고 주장하는 것만으로는 믿을 수 없다. 그 주소의 개인키로만
   * 만들 수 있는 서명을 받아야 하고, **서명 대상 문구는 서버가 완성해서 내려준다.**
   * 프론트가 조립하면 아무 문구나 서명받을 수 있어 재사용 공격을 막지 못한다.
   *
   * 발급한 논스를 저장하지 않는다 — 논스 자체가 HMAC 으로 발급 근거를 들고 다닌다.
   * 서명 검증은 가입(169)이 한다.
   */
  @Public()
  @Post('wallet-nonce')
  // 아무것도 만들지 않으므로 201 이 아니다. 저장소를 쓰지 않는 것이 이 설계의 요점이라
  // "리소스가 생성됐다" 는 거짓말이 된다.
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
   * 회원가입 — 계정 생성과 지갑 바인딩을 한 요청으로 처리한다 (Slice 0.1.4).
   *
   * `wallet-nonce` 로 받은 문구에 지갑으로 서명한 값을 함께 보낸다. 서버는 **서명에서 주소를
   * 복구해** 요청의 `walletAddress` 와 대조한다 — 주소만 보내는 것으로는 소유를 증명할 수 없다.
   *
   * 여기서 맺어진 지갑은 **바꿀 수 없다.** 교체 엔드포인트를 두지 않는 것이 그 강제 수단이다.
   *
   * 응답에 토큰이 없다. 가입과 로그인은 다른 단계이고 토큰 발급은 로그인(170)이 한다.
   */
  @Public()
  @Post('sign-up')
  // 여기는 @HttpCode 를 붙이지 않는다. 실제로 유저를 만들므로 Nest 의 POST 기본값 201 이 맞다.
  // 아무것도 만들지 않는 wallet-nonce 가 200 으로 낮춘 것과 대비된다.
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
    '입력값이 올바르지 않거나(VALIDATION_FAILED), 논스가 만료·위조되었거나(NONCE_EXPIRED), ' +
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
   * 로그인 (Slice 0.1.5).
   *
   * 토큰을 **응답 바디로** 내려준다. 리프레시 토큰을 두지 않기로 확정되어 httpOnly 쿠키가
   * 필요 없어졌고, 프론트가 이 값을 보관했다가 `Authorization: Bearer` 로 다시 보낸다.
   *
   * 실패는 아이디가 없든 비밀번호가 틀리든 **똑같은 401** 이다 (`auth.service.ts` 참고).
   */
  @Public()
  @Post('log-in')
  // 토큰을 "발급" 하지만 저장되는 리소스가 생기지 않는다. wallet-nonce 와 같은 판단이다.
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
    '아이디가 없거나 비밀번호가 틀리다 (UNAUTHORIZED). ' +
      '**두 경우를 구분해 알려 주지 않는다** — 아이디 존재 여부가 새어 나간다',
  )
  logIn(@Body() body: LogInRequestDto): Promise<LogInResponseDto> {
    return this.authService.logIn(body);
  }

  /**
   * 로그아웃 (Slice 0.1.7).
   *
   * `users.tokenVersion` 을 1 올려 **이 계정의 모든 토큰을 무효화한다.** 스테이트리스 JWT 라
   * 서버가 발급한 토큰을 회수할 다른 방법이 없다 — 클라이언트가 지우는 것만으로는
   * 복사해 둔 토큰을 막지 못한다.
   *
   * **`@Public()` 이 없으므로 인증이 필요하다.** 헤더 파싱·토큰 검증·`tokenVersion` 대조는
   * 전역 가드(`JwtAuthGuard`)가 이미 끝냈고, 여기서는 그 결과만 받는다.
   *
   * > 170 은 그 가드가 없어서 이 자리에서 헤더를 직접 읽었다. 171 이 그 임시 코드를 지웠다.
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
   * 세션 조회 — "내 토큰이 아직 유효한가" (Slice 0.1.6).
   *
   * 프론트가 **앱을 켤 때마다** 부른다. `localStorage` 에 남아 있는 토큰으로 이것을 호출해
   * 전역 인증 상태를 만든다(`fe/.../AuthProvider.tsx`, S15P21A503-127).
   *
   * ## 비로그인은 200 이 아니라 401 이다
   *
   * 프론트가 **401 을 오류가 아니라 "비로그인" 으로 해석하고**, 저장된 토큰을 지운다
   * (`authApi.getSession`). 200 에 `null` 을 내려주면 그 흐름이 성립하지 않는다.
   *
   * ## DB 를 만지지 않는다
   *
   * 가드가 이미 유저 행을 읽어 컨텍스트를 채웠다. 여기서 다시 조회하면 **같은 요청에서
   * DB 를 두 번 읽는다.** 그대로 옮겨 담기만 한다.
   *
   * ## `/me` 가 아닌 이유
   *
   * API 컨벤션은 *"내 것 조회는 `/me` 하위로 통일"* 이라고 하지만, 같은 문서가
   * **인증 엔드포인트는 원문에 조항이 없어 정할 근거가 없다**고 명시한다
   * (`docs/api_convention.md` §1). 프론트가 이미 이 경로로 확정했고,
   * `/me` 는 잔액·연락처를 주는 Slice 0.1.8 의 것이다 — 성격이 다르다.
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

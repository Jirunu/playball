import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Post,
  Query,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { ApiEnvelope, ApiErrorEnvelope } from '../../common/swagger/envelope';
import { AuthService } from './auth.service';
import { AvailabilityQueryDto } from './dto/availability.query.dto';
import { AvailabilityResponseDto } from './dto/availability.response.dto';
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
}

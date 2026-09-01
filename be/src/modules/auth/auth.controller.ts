import { Controller, Get, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { ApiEnvelope, ApiErrorEnvelope } from '../../common/swagger/envelope';
import { AuthService } from './auth.service';
import { AvailabilityQueryDto } from './dto/availability.query.dto';
import { AvailabilityResponseDto } from './dto/availability.response.dto';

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
}

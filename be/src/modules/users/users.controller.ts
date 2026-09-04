/**
 * @file users.controller.ts
 * @description 사용자 프로필 및 계정 관련 API 컨트롤러.
 * 현재 인증된 사용자의 마이페이지 프로필 상세 정보를 조회하는 /me 엔드포인트를 제공한다.
 */

import { Controller, Get } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AuthenticatedUser } from '../../common/auth/authenticated-user';
import { CurrentUser } from '../../common/auth/current-user.decorator';
import { ApiEnvelope, ApiErrorEnvelope } from '../../common/swagger/envelope';
import { MyProfileResponseDto } from './dto/my-profile.response.dto';
import { UsersService } from './users.service';

/**
 * 사용자 정보 조회 컨트롤러.
 * 모든 요청은 인증된 사용자 컨텍스트(@CurrentUser)를 기반으로 본인 정보를 조회한다.
 */
@ApiTags('users')
@Controller('me')
export class UsersController {
  constructor(private readonly usersService: UsersService) {}

  /**
   * 로그인한 본인의 상세 프로필 정보를 조회한다.
   *
   * @param user 현재 인증된 사용자 컨텍스트
   * @returns 사용자 프로필 및 포인트/마일리지 잔액 DTO
   */
  @Get()
  @ApiBearerAuth()
  @ApiOperation({
    summary: '내 정보 조회',
    description:
      '로그인한 사용자의 회원정보·바인딩 지갑·잔액 2종을 돌려준다. **지갑 주소는 소문자이고 ' +
      '잔액은 문자열이다.** 신규 회원의 잔액은 둘 다 `"0"` 이다 — 가입은 포인트·마일리지를 ' +
      '지급하지 않는다.',
  })
  @ApiEnvelope(MyProfileResponseDto, {
    description: '조회 성공. 아홉 필드가 모두 실린다',
  })
  @ApiErrorEnvelope(
    401,
    '토큰이 없거나 위조됐다(UNAUTHORIZED). 만료됐거나 로그아웃된 토큰이면 TOKEN_EXPIRED 다',
  )
  getMyProfile(
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<MyProfileResponseDto> {
    return this.usersService.getMyProfile(user.userId);
  }
}

/**
 * @file users.controller.ts
 * @description 사용자 프로필 및 계정 관련 API 컨트롤러.
 * 현재 인증된 사용자의 마이페이지 프로필 상세 정보를 조회하는 /me 엔드포인트를 제공한다.
 */

import { Controller, Get, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AuthenticatedUser } from '../../common/auth/authenticated-user';
import { CurrentUser } from '../../common/auth/current-user.decorator';
import { ApiEnvelope, ApiErrorEnvelope } from '../../common/swagger/envelope';
import { ListMyMileageGrantsQueryDto } from './dto/list-my-mileage-grants.query.dto';
import { MyBalanceResponseDto } from './dto/my-balance.response.dto';
import { MyMileageGrantsPageDto } from './dto/my-mileage-grants.response.dto';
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

  /**
   * 잔액만 조회한다 (S15P21A503-356).
   *
   * @param user 현재 인증된 사용자 컨텍스트
   * @returns 잔액 네 칸 · 파생 두 값 · 한도 세 값
   */
  @Get('balance')
  @ApiBearerAuth()
  @ApiOperation({
    summary: '내 잔액 조회',
    description:
      '**폴링 대상 엔드포인트다.** 충전 확정을 기다리는 동안 잔액만 다시 읽을 수 있게 ' +
      '`GET /me` 와 분리했다 — 그쪽은 이메일·전화번호·주소를 함께 돌려주므로 몇 초마다 ' +
      '개인정보를 다시 내보내게 된다.\n\n' +
      '🔴 **`availableForBet` 과 `availableForWithdraw` 는 다른 값일 수 있다.** ' +
      'Soft(미확정 충전)로는 베팅 접수·예약만 되고 인출은 되지 않는다 — 체인에 없는 토큰은 ' +
      '소각할 수 없다.\n\n' +
      '`pointBalance` 는 `availableForBet` 과 같은 값이다. `GET /me` 와의 호환을 위해 ' +
      '두 이름을 함께 준다.\n\n' +
      '**금액은 전부 문자열, 건수 둘만 숫자다.**',
  })
  @ApiEnvelope(MyBalanceResponseDto, {
    description: '조회 성공. 열 필드가 모두 실린다',
  })
  @ApiErrorEnvelope(401, '토큰이 없거나 위조·만료됐다')
  getMyBalance(
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<MyBalanceResponseDto> {
    return this.usersService.getMyBalance(user.userId);
  }

  /**
   * 내 마일리지 적립 내역을 조회한다 (S15P21A503-205, 완료 기준 ③).
   *
   * @param user 현재 인증된 사용자 컨텍스트
   * @param query 페이지 조건
   * @returns 적립 내역 페이지
   */
  @Get('mileage-grants')
  @ApiBearerAuth()
  @ApiOperation({
    summary: '내 마일리지 적립 내역',
    description:
      '마일리지가 **쌓인** 기록을 적립 최신순으로 돌려준다. 베팅 한 건에 한 줄이고 ' +
      '(`betId` UNIQUE) 되돌리는 경로가 없어 취소·정정 줄이 없다.\n\n' +
      '**금액은 적립 시점 스냅샷이다** — 적립률이 바뀌어도 지난 줄은 따라 변하지 않는다.\n\n' +
      '⚠️ **차감 내역은 여기 없다.** 마일리지 차감 원장을 두지 않기로 했다(ADR-0008). ' +
      '그래서 **이 목록의 합은 잔액과 같지 않다** — 응모로 나간 만큼이 빠져 있다. 나간 쪽은 ' +
      '`GET /me/entries` 가 수량과 단가로 보여준다.\n\n' +
      '**잔액이 응답에 없다.** 정본은 `GET /me` 의 `mileageBalance` 다.',
  })
  @ApiEnvelope(MyMileageGrantsPageDto, {
    description: '적립 최신순. 0건이면 `totalPages` 도 0 이다',
  })
  @ApiErrorEnvelope(400, '`page` 나 `size` 가 범위 밖이다(VALIDATION_FAILED)')
  @ApiErrorEnvelope(401, '토큰이 없거나 만료됐다')
  listMyMileageGrants(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: ListMyMileageGrantsQueryDto,
  ): Promise<MyMileageGrantsPageDto> {
    return this.usersService.listMyMileageGrants(user.userId, query);
  }
}

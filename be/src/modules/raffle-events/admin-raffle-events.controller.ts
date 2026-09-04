/**
 * @file 관리자 응모 이벤트 컨트롤러
 * @description 관리자 전용 응모 이벤트 등록 엔드포인트를 노출한다.
 */

import { Body, Controller, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { AdminGuard } from '../../common/auth/admin.guard';
import type { AuthenticatedUser } from '../../common/auth/authenticated-user';
import { CurrentUser } from '../../common/auth/current-user.decorator';
import { ApiEnvelope, ApiErrorEnvelope } from '../../common/swagger/envelope';
import { CreateRaffleEventRequestDto } from './dto/create-raffle-event.request.dto';
import { CreateRaffleEventResponseDto } from './dto/create-raffle-event.response.dto';
import { RaffleEventsService } from './raffle-events.service';

/**
 * 관리자 응모 이벤트 컨트롤러.
 * 모든 엔드포인트는 AdminGuard 인가를 필요로 한다.
 */
@ApiTags('admin-raffle-events')
@Controller('admin/raffle-events')
@UseGuards(AdminGuard)
@ApiBearerAuth()
export class AdminRaffleEventsController {
  constructor(private readonly raffleEventsService: RaffleEventsService) {}

  /**
   * 응모 이벤트를 상품과 함께 생성한다.
   *
   * @param user 현재 인증된 관리자 사용자
   * @param request 이벤트 생성 요청 DTO
   * @returns 생성된 이벤트와 상품
   */
  @Post()
  @ApiOperation({
    summary: '응모 이벤트 등록',
    description:
      '이벤트와 상품을 한 트랜잭션으로 만든다. **체인을 거치지 않으므로** 베팅 이벤트와 ' +
      '달리 접수증이 아니라 완성된 이벤트가 즉시 응답에 실린다. ' +
      '생성 직후 상태는 항상 `OPEN` 이고, 마감은 저장하지 않고 조회 시점에 판정한다.',
  })
  @ApiEnvelope(CreateRaffleEventResponseDto, {
    status: 201,
    description: '생성 성공. 이벤트와 상품이 모두 만들어졌다',
  })
  @ApiErrorEnvelope(
    400,
    '입력값이 올바르지 않다(VALIDATION_FAILED). `details` 에 필드별 사유가 실린다 — ' +
      '마감이 과거이거나, 시작이 마감보다 뒤인 경우를 포함한다',
  )
  @ApiErrorEnvelope(401, '토큰이 없거나 만료됐다')
  @ApiErrorEnvelope(403, '관리자가 아니다(FORBIDDEN)')
  createEvent(
    @CurrentUser() user: AuthenticatedUser,
    @Body() request: CreateRaffleEventRequestDto,
  ): Promise<CreateRaffleEventResponseDto> {
    return this.raffleEventsService.createEvent(user.userId, request);
  }
}

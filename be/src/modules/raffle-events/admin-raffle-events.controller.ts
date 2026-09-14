/**
 * @file 관리자 응모 이벤트 컨트롤러
 * @description 관리자 전용 응모 이벤트 등록 엔드포인트를 노출한다.
 */

import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { AdminGuard } from '../../common/auth/admin.guard';
import type { AuthenticatedUser } from '../../common/auth/authenticated-user';
import { CurrentUser } from '../../common/auth/current-user.decorator';
import { ApiEnvelope, ApiErrorEnvelope } from '../../common/swagger/envelope';
import { CreateRaffleEventRequestDto } from './dto/create-raffle-event.request.dto';
import { CreateRaffleEventResponseDto } from './dto/create-raffle-event.response.dto';
import { DrawRaffleEventResponseDto } from './dto/draw-raffle-event.response.dto';
import {
  RaffleEventIdParamDto,
  toRaffleEventId,
} from './dto/raffle-event-id.param.dto';
import { RaffleDrawService } from './raffle-draw.service';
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
  constructor(
    private readonly raffleEventsService: RaffleEventsService,
    private readonly raffleDrawService: RaffleDrawService,
  ) {}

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

  /**
   * 마감된 응모 이벤트의 가중 추첨을 실행한다.
   *
   * @param params 대상 이벤트 ID
   * @returns 추첨 결과와 당첨자 명단, 감사 로그
   */
  @Post(':id/draw')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: '응모 추첨 실행',
    description:
      '마감된 응모 이벤트에 대해 가중 추첨을 실행하고 당첨자를 선발한다.\n\n' +
      '- **명단 고정 판정은 `closesAt` 이다**: 마감 잡이 없어 `CLOSED` 는 저장되지 않는 ' +
      '파생값이므로 `closesAt <= now` 를 직접 비교한다. 마감 전이면 409 CONFLICT 를 던진다.\n' +
      '- **1인 1당첨**: 당첨된 사용자의 잔여 엔트리는 다음 당첨자 선발 풀에서 제외된다.\n' +
      '- **감사 로그 기록**: 채번된 난수 시드(`randomValue`), 계산식(`formula`), ' +
      '추첨 일시(`drawnAt`)가 영구 기록되어 사후 재현 검증이 가능하다.\n' +
      '- **단일 트랜잭션**: 상태 전이(`OPEN` → `DRAWN`)와 당첨자 저장이 하나의 트랜잭션으로 커밋된다.',
  })
  @ApiEnvelope(DrawRaffleEventResponseDto, {
    status: 200,
    description: '추첨 성공. 당첨자 선발 및 상태 전이가 확정됐다',
  })
  @ApiErrorEnvelope(
    400,
    '이벤트 ID 형식이 올바르지 않다(VALIDATION_FAILED) — 앞자리 0 이 없는 양의 정수여야 한다',
  )
  @ApiErrorEnvelope(401, '토큰이 없거나 만료됐다')
  @ApiErrorEnvelope(403, '관리자가 아니다(FORBIDDEN)')
  @ApiErrorEnvelope(404, '이벤트를 찾을 수 없다(NOT_FOUND)')
  @ApiErrorEnvelope(
    409,
    '추첨할 수 없는 상태다 — `RAFFLE_NOT_CLOSED` 아직 마감 전 · ' +
      '`RAFFLE_ALREADY_DRAWN` 이미 추첨 완료이거나 다른 요청이 진행 중이다',
  )
  drawEvent(
    @Param() params: RaffleEventIdParamDto,
  ): Promise<DrawRaffleEventResponseDto> {
    return this.raffleDrawService.draw(toRaffleEventId(params.id));
  }
}

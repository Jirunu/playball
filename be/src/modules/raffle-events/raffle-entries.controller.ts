/**
 * @file 응모 투입 컨트롤러
 * @description 로그인한 사용자가 마일리지를 넣어 응모하는 엔드포인트를 노출한다.
 */

import { Body, Controller, Param, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AuthenticatedUser } from '../../common/auth/authenticated-user';
import { CurrentUser } from '../../common/auth/current-user.decorator';
import { ApiEnvelope, ApiErrorEnvelope } from '../../common/swagger/envelope';
import { CreateRaffleEntryRequestDto } from './dto/create-raffle-entry.request.dto';
import { CreateRaffleEntryResponseDto } from './dto/create-raffle-entry.response.dto';
import {
  RaffleEventIdParamDto,
  toRaffleEventId,
} from './dto/raffle-event-id.param.dto';
import { RaffleEntriesService } from './raffle-entries.service';

/**
 * 응모 투입 컨트롤러.
 *
 * `@Public()` 도 `@OptionalAuth()` 도 붙이지 않는다 — 기본이 잠금이라 그것이 곧 인증 요구다.
 */
@ApiTags('raffle-entries')
@Controller('raffle-events')
@ApiBearerAuth()
export class RaffleEntriesController {
  constructor(private readonly raffleEntriesService: RaffleEntriesService) {}

  /**
   * 마일리지를 투입해 응모한다.
   *
   * @param user 투입하는 사용자
   * @param params 대상 이벤트 ID
   * @param request 멱등키와 투입 수량
   * @returns 만들어진 엔트리와 차감 직후 잔액
   */
  @Post(':id/entries')
  @ApiOperation({
    summary: '응모 투입',
    description:
      '마일리지를 차감하고 엔트리를 적립한다. **차감과 적립이 한 트랜잭션이라 응답 시점에 ' +
      '이미 확정돼 있다** — 충전과 달리 응답의 잔액이 곧 최신 잔액이다.\n\n' +
      '**같은 `requestId` 로 다시 보내면 이중 차감 없이 앞선 결과를 그대로 돌려준다.** ' +
      '네트워크가 끊겨 응답을 못 받았을 때 그대로 재시도하면 된다. ' +
      '새 투입에는 새 `requestId` 를 만들어야 한다 — 같은 이벤트에 여러 번 넣을 수 있다.\n\n' +
      '투입 가능 여부는 저장된 상태가 아니라 `opensAt`·`closesAt` 으로 판정한다.',
  })
  @ApiEnvelope(CreateRaffleEntryResponseDto, {
    status: 201,
    description: '투입 성공. 차감이 확정됐다',
  })
  @ApiErrorEnvelope(
    400,
    '`requestId` 가 UUID 가 아니거나 `quantity` 가 1 미만이다(VALIDATION_FAILED)',
  )
  @ApiErrorEnvelope(401, '토큰이 없거나 만료됐다')
  @ApiErrorEnvelope(
    409,
    '투입할 수 없는 상태다. **원인마다 코드가 다르다**(S15P21A503-514) — ' +
      '`RAFFLE_NOT_OPENED` 시작 전 · `RAFFLE_CLOSED` 마감 후 · ' +
      '`RAFFLE_ALREADY_DRAWN` 추첨 완료 · ' +
      '`RAFFLE_REQUEST_ID_REUSED` 그 `requestId` 가 **다른 내용의 요청**에 이미 쓰였다 · ' +
      '`RAFFLE_ENTRY_IN_PROGRESS` 같은 요청이 동시에 두 번 들어왔다. ' +
      '**마지막 하나만 재시도가 의미 있다** — 잠시 뒤 같은 `requestId` 로 다시 보내면 ' +
      '앞선 엔트리가 그대로 돌아온다',
  )
  @ApiErrorEnvelope(422, '마일리지가 부족하다(UNPROCESSABLE_ENTITY)')
  @ApiErrorEnvelope(404, '그런 이벤트가 없다(NOT_FOUND)')
  createEntry(
    @CurrentUser() user: AuthenticatedUser,
    @Param() params: RaffleEventIdParamDto,
    @Body() request: CreateRaffleEntryRequestDto,
  ): Promise<CreateRaffleEntryResponseDto> {
    return this.raffleEntriesService.createEntry(
      user,
      toRaffleEventId(params.id),
      request,
    );
  }
}

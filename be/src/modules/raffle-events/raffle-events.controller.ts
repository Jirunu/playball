/**
 * @file 응모 이벤트 조회 컨트롤러
 * @description 누구나 볼 수 있는 응모 이벤트 목록·상세 엔드포인트를 노출한다.
 * 로그인한 조회자에게만 개인 엔트리와 마일리지 잔액을 얹는다.
 */

import { Controller, Get, Param, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AuthenticatedUser } from '../../common/auth/authenticated-user';
import { MaybeCurrentUser } from '../../common/auth/maybe-current-user.decorator';
import { OptionalAuth } from '../../common/auth/optional-auth.decorator';
import { ApiEnvelope, ApiErrorEnvelope } from '../../common/swagger/envelope';
import { ListRaffleEventsQueryDto } from './dto/list-raffle-events.query.dto';
import { RaffleEventDetailDto } from './dto/raffle-event-detail.response.dto';
import {
  RaffleEventIdParamDto,
  toRaffleEventId,
} from './dto/raffle-event-id.param.dto';
import { RaffleEventResultResponseDto } from './dto/raffle-event-result.response.dto';
import { RaffleEventsPageDto } from './dto/raffle-events-page.response.dto';
import { RaffleEventsService } from './raffle-events.service';

/**
 * 응모 이벤트 조회 컨트롤러.
 *
 * 클래스 단위 `@OptionalAuth()` 로 비로그인 조회를 허용하되, 토큰이 실려 오면 검증한다.
 * 잘못된 토큰은 익명이 아니라 401 이다.
 */
@ApiTags('raffle-events')
@Controller('raffle-events')
@OptionalAuth()
export class RaffleEventsController {
  constructor(private readonly raffleEventsService: RaffleEventsService) {}

  /**
   * 응모 이벤트 목록을 조회한다.
   *
   * @param user 조회자. 비로그인이면 null
   * @param query 페이지네이션 및 상태 필터
   * @returns 이벤트 목록과 페이지 정보
   */
  @Get()
  @ApiOperation({
    summary: '응모 이벤트 목록 조회',
    description:
      '**로그인 없이 부를 수 있다.** 전 상태 이벤트를 최신순으로 돌려준다. ' +
      '`status` 는 저장값이 아니라 조회 시점의 판정값이다 — `closesAt` 이 지난 `OPEN` 은 ' +
      '`CLOSED` 로 나온다.\n\n' +
      '`myEntries` 와 `myMileageBalance` 는 **로그인했을 때만 채워지고 비로그인이면 `null`** 이다. ' +
      '토큰을 실어 보냈는데 만료·위조면 익명 처리가 아니라 **401** 이다 — 세션이 끊긴 것을 ' +
      '개인 필드가 빈 화면으로 알리면 원인이 드러나지 않는다.',
  })
  @ApiEnvelope(RaffleEventsPageDto, {
    description: '조회 성공. 최신순, 페이지 정보는 `data` 안에 있다',
  })
  @ApiErrorEnvelope(
    400,
    '`page` · `size` · `status` 가 규칙을 벗어났다(VALIDATION_FAILED). ' +
      '정의되지 않은 파라미터를 보낸 경우도 포함한다',
  )
  @ApiErrorEnvelope(401, '토큰을 실어 보냈는데 만료됐거나 위조됐다')
  listEvents(
    @MaybeCurrentUser() user: AuthenticatedUser | null,
    @Query() query: ListRaffleEventsQueryDto,
  ): Promise<RaffleEventsPageDto> {
    return this.raffleEventsService.listEvents(user, query);
  }

  /**
   * 응모 이벤트 단건을 조회한다.
   *
   * @param user 조회자. 비로그인이면 null
   * @param params 이벤트 ID 경로 파라미터
   * @returns 이벤트 상세
   */
  @Get(':id')
  @ApiOperation({
    summary: '응모 이벤트 상세 조회',
    description:
      '**로그인 없이 부를 수 있다.** 목록 항목과 같은 모양을 돌려준다 — 상세에만 있는 ' +
      '필드가 없어 프론트가 타입을 둘로 들지 않아도 된다.',
  })
  @ApiEnvelope(RaffleEventDetailDto, { description: '조회 성공' })
  @ApiErrorEnvelope(
    400,
    '`id` 가 앞자리 0 없는 양의 정수가 아니다(VALIDATION_FAILED)',
  )
  @ApiErrorEnvelope(401, '토큰을 실어 보냈는데 만료됐거나 위조됐다')
  @ApiErrorEnvelope(404, '그런 이벤트가 없다(NOT_FOUND)')
  getEvent(
    @MaybeCurrentUser() user: AuthenticatedUser | null,
    @Param() params: RaffleEventIdParamDto,
  ): Promise<RaffleEventDetailDto> {
    return this.raffleEventsService.getEvent(user, toRaffleEventId(params.id));
  }

  /**
   * 종료된 응모 이벤트의 추첨 결과를 조회한다.
   *
   * @param user 조회자. 비로그인이면 null
   * @param params 이벤트 ID 경로 파라미터
   * @returns 추첨 결과와 당첨자 명단, 감사 로그, 개인 당첨 결과
   */
  @Get(':id/result')
  @ApiOperation({
    summary: '응모 이벤트 추첨 결과 조회',
    description:
      '**로그인 없이 부를 수 있다.** 종료된 이벤트의 공개 당첨자 명단(닉네임)과 ' +
      '사후 재현 검증을 위한 감사 로그(`randomValue`, `formula`, `drawnAt`)를 돌려준다.\n\n' +
      '- **추첨 전에는 결과를 제공하지 않는다**: `status !== DRAWN` 이면 409 `RAFFLE_NOT_DRAWN` 을 던진다.\n' +
      '- **내 당첨 결과(`myResult`)**: 로그인한 경우 본인의 참여 여부(`isEntered`), ' +
      '투입 수량(`myEntries`), 당첨 여부(`isWinner`)가 실리며, 당첨자에게만 당첨 확정 상품 정보(`prize`)가 노출된다. ' +
      '낙첨자와 미참여자에게는 `prize` 가 `null` 이며, 비로그인은 `myResult` 자체가 `null` 이다.',
  })
  @ApiEnvelope(RaffleEventResultResponseDto, {
    description: '추첨 결과 조회 성공',
  })
  @ApiErrorEnvelope(
    400,
    '`id` 가 앞자리 0 없는 양의 정수가 아니다(VALIDATION_FAILED)',
  )
  @ApiErrorEnvelope(401, '토큰을 실어 보냈는데 만료됐거나 위조됐다')
  @ApiErrorEnvelope(404, '그런 이벤트가 없다(NOT_FOUND)')
  @ApiErrorEnvelope(409, '아직 추첨이 진행되지 않은 이벤트다(RAFFLE_NOT_DRAWN)')
  getEventResult(
    @MaybeCurrentUser() user: AuthenticatedUser | null,
    @Param() params: RaffleEventIdParamDto,
  ): Promise<RaffleEventResultResponseDto> {
    return this.raffleEventsService.getEventResult(
      user,
      toRaffleEventId(params.id),
    );
  }
}

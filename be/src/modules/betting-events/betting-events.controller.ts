/**
 * @file betting-events.controller.ts
 * @description 일반 사용자용 베팅 이벤트 조회 API 컨트롤러.
 * 로그인 없이 목록·상세를 조회할 수 있고, 로그인한 조회자에게는 항목마다 참여 여부를 얹는다.
 */

import { Controller, Get, Param, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AuthenticatedUser } from '../../common/auth/authenticated-user';
import { MaybeCurrentUser } from '../../common/auth/maybe-current-user.decorator';
import { OptionalAuth } from '../../common/auth/optional-auth.decorator';
import { ApiEnvelope, ApiErrorEnvelope } from '../../common/swagger/envelope';
import { BettingEventsService } from './betting-events.service';
import { BettingEventDetailDto } from './dto/betting-event-detail.response.dto';
import { BettingEventIdParamDto } from './dto/betting-event-id.param.dto';
import { BettingEventsPageDto } from './dto/betting-events-page.response.dto';
import { ListBettingEventsQueryDto } from './dto/list-betting-events.query.dto';

/**
 * 일반 사용자용 베팅 이벤트 조회 컨트롤러.
 *
 * 클래스 단위 `@OptionalAuth()` 로 비로그인 조회를 허용하되, 토큰이 실려 오면 검증한다.
 * 잘못된 토큰은 익명이 아니라 401 이다 (S15P21A503-554).
 *
 * ## `@Public()` 에서 갈아탄 이유
 *
 * 공개는 **헤더를 아예 읽지 않아** 로그인한 사용자도 익명으로 처리된다. 목록에 "내가 걸었나"
 * (`myBetPlaced`)를 실으려면 누가 부르는지 알아야 하므로 그 모드로는 만들 수 없다.
 *
 * **예외를 두지 않는다.** 상세는 아직 개인 필드가 없어 토큰을 볼 이유가 없지만, 메서드에
 * `@Public()` 을 남겼다가 S15P21A503-570(상세에 미정산 예상 수령액)에서 다시 지우는 왕복이
 * 된다. 그 티켓을 바로 이어서 하기로 해 과도기가 짧다는 전제로 한 번에 바꾼다 —
 * 응모 이벤트(`RaffleEventsController`)와 같은 배선이다.
 */
@ApiTags('betting-events')
@Controller('betting-events')
@OptionalAuth()
export class BettingEventsController {
  constructor(private readonly bettingEventsService: BettingEventsService) {}

  /**
   * 베팅 이벤트 목록 페이지네이션 조회.
   *
   * @param user 조회자. 비로그인이면 null 이고 개인 필드가 채워지지 않는다
   * @param query 페이지, 크기 및 상태 필터 조건
   * @returns 이벤트 페이지네이션 응답 객체
   */
  @Get()
  @ApiOperation({
    summary: '이벤트 목록 조회 (공개)',
    description:
      '**로그인 없이 부를 수 있다.** 전 상태 이벤트를 최신순으로 돌려준다. ' +
      '`GET /api/v1/admin/betting-events` 와 필드가 같되 **관리자 응답에만 있는 칸이 하나 ' +
      '있다** — 아직 반영되지 않은 확정·취소 요청(`pendingFinalization`)이다. 취소는 마감 ' +
      '전에도 가능해서, 체인에 박히지도 않은 관리자의 의도가 공개 목록에 실리면 확정되지 ' +
      '않은 사실로 사용자의 판단이 바뀐다. ' +
      '`status` 는 저장값이 아니라 조회 시점의 판정값이다 — 화면 마감(`closesAt − ' +
      'CLOSE_MARGIN_SECONDS`)이 지난 `OPEN` 은 `CLOSED` 로 나온다. ' +
      '참가 가능한 것만 보려면 `?status=OPEN` 을 쓴다.\n\n' +
      '`myBetPlaced` 는 **로그인했을 때만 채워지고 비로그인이면 `null`** 이다. ' +
      '토큰을 실어 보냈는데 만료·위조면 익명 처리가 아니라 **401** 이다 — 세션이 끊긴 것을 ' +
      '개인 필드가 빈 화면으로 알리면 원인이 드러나지 않는다.',
  })
  @ApiEnvelope(BettingEventsPageDto, {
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
    @Query() query: ListBettingEventsQueryDto,
  ): Promise<BettingEventsPageDto> {
    return this.bettingEventsService.listEvents(user, query);
  }

  /**
   * 공개 베팅 이벤트 상세 조회.
   *
   * 라우트 순서상 목록(`@Get()`) 뒤에 둔다 — 앞에 두면 `:id` 가 다른 경로까지 삼킨다.
   *
   * @param params 이벤트 ID 경로 파라미터
   * @returns 이벤트 상세 및 선택지별 풀 파생값
   */
  @Get(':id')
  @ApiOperation({
    summary: '이벤트 상세 조회 (공개)',
    description:
      '**로그인 없이 부를 수 있다.** 목록 항목의 필드에 **선택지별 풀 · 풀 비율 · ' +
      '현재 풀 기준 배당률**을 더해서 돌려준다.\n\n' +
      '풀은 접수(`QUEUED`)와 확정(`CONFIRMED`) 베팅의 합이라 **확정치가 아니라 추정치**다 — ' +
      '접수 건 중 일부가 체인에서 거절되면 줄어든다.\n\n' +
      '⚠️ `oddsBp` 에는 **요청자의 베팅이 반영돼 있지 않다.** 걸면 그 금액이 풀에 들어가 ' +
      '배당이 내려간다. **금액을 넣었을 때의 예상 수령액은 이 응답으로 계산할 수 없다** — ' +
      '베팅 창이 쓸 견적은 별도 API 로 낸다.\n\n' +
      '`status` 는 목록과 같은 조회 시점 판정값이다.\n\n' +
      '**개인 필드는 없다** — 누가 보든 같은 값이다. 그래도 토큰이 실려 오면 검증하므로 ' +
      '**만료·위조 토큰은 401** 이다 (S15P21A503-554). 컨트롤러에 예외를 두지 않는 쪽을 ' +
      '택했고, S15P21A503-570 이 이 응답에 미정산 예상 수령액을 싣는다.',
  })
  @ApiEnvelope(BettingEventDetailDto, { description: '조회 성공' })
  @ApiErrorEnvelope(
    400,
    '`id` 가 앞자리 0 이 없는 양의 정수 문자열이 아니다(VALIDATION_FAILED).',
  )
  @ApiErrorEnvelope(401, '토큰을 실어 보냈는데 만료됐거나 위조됐다')
  @ApiErrorEnvelope(
    404,
    '그 `id` 의 이벤트가 없다(NOT_FOUND). `BIGINT` 범위를 넘는 `id` 도 같은 응답이다 — ' +
      '가리킬 수 있는 경기가 아예 없다는 결론이 같다.',
  )
  getEvent(
    @Param() params: BettingEventIdParamDto,
  ): Promise<BettingEventDetailDto> {
    return this.bettingEventsService.getEvent(params.id);
  }
}

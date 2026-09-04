/**
 * @file betting-events.controller.ts
 * @description 일반 사용자용 공개 베팅 이벤트 조회 API 컨트롤러.
 * 인증 없이 전체 이벤트 목록 조회 및 상태별 필터링을 제공한다.
 */

import { Controller, Get, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Public } from '../../common/auth/public.decorator';
import { ApiEnvelope, ApiErrorEnvelope } from '../../common/swagger/envelope';
import { BettingEventsService } from './betting-events.service';
import { BettingEventsPageDto } from './dto/betting-events-page.response.dto';
import { ListBettingEventsQueryDto } from './dto/list-betting-events.query.dto';

/**
 * 일반 사용자용 공개 베팅 이벤트 컨트롤러.
 * 클래스 단위 @Public() 데코레이터가 적용되어 비인증 또는 만료 토큰 사용자도 정상 조회가 가능하다.
 */
@ApiTags('betting-events')
@Controller('betting-events')
@Public()
export class BettingEventsController {
  constructor(private readonly bettingEventsService: BettingEventsService) {}

  /**
   * 공개 베팅 이벤트 목록 페이지네이션 조회.
   *
   * @param query 페이지, 크기 및 상태 필터 조건
   * @returns 이벤트 페이지네이션 응답 객체
   */
  @Get()
  @ApiOperation({
    summary: '이벤트 목록 조회 (공개)',
    description:
      '**로그인 없이 부를 수 있다.** 전 상태 이벤트를 최신순으로 돌려주며, 응답은 ' +
      '`GET /api/v1/admin/betting-events` 와 완전히 같다. ' +
      '`status` 는 저장값이 아니라 조회 시점의 판정값이다 — 화면 마감(`closesAt − ' +
      'CLOSE_MARGIN_SECONDS`)이 지난 `OPEN` 은 `CLOSED` 로 나온다. ' +
      '참가 가능한 것만 보려면 `?status=OPEN` 을 쓴다.',
  })
  @ApiEnvelope(BettingEventsPageDto, {
    description: '조회 성공. 최신순, 페이지 정보는 `data` 안에 있다',
  })
  @ApiErrorEnvelope(
    400,
    '`page` · `size` · `status` 가 규칙을 벗어났다(VALIDATION_FAILED). ' +
      '정의되지 않은 파라미터를 보낸 경우도 포함한다',
  )
  listEvents(
    @Query() query: ListBettingEventsQueryDto,
  ): Promise<BettingEventsPageDto> {
    return this.bettingEventsService.listEvents(query);
  }
}

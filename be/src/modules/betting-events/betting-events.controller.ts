/**
 * @file betting-events.controller.ts
 * @description 일반 사용자용 공개 베팅 이벤트 조회 API 컨트롤러.
 * 인증 없이 전체 이벤트 목록 조회 및 상태별 필터링을 제공한다.
 */

import { Controller, Get, Param, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Public } from '../../common/auth/public.decorator';
import { ApiEnvelope, ApiErrorEnvelope } from '../../common/swagger/envelope';
import { BettingEventsService } from './betting-events.service';
import { BettingEventDetailDto } from './dto/betting-event-detail.response.dto';
import { BettingEventIdParamDto } from './dto/betting-event-id.param.dto';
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
      '**로그인 없이 부를 수 있다.** 전 상태 이벤트를 최신순으로 돌려준다. ' +
      '`GET /api/v1/admin/betting-events` 와 필드가 같되 **관리자 응답에만 있는 칸이 하나 ' +
      '있다** — 아직 반영되지 않은 확정·취소 요청(`pendingFinalization`)이다. 취소는 마감 ' +
      '전에도 가능해서, 체인에 박히지도 않은 관리자의 의도가 공개 목록에 실리면 확정되지 ' +
      '않은 사실로 사용자의 판단이 바뀐다. ' +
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
      '`status` 는 목록과 같은 조회 시점 판정값이다.',
  })
  @ApiEnvelope(BettingEventDetailDto, { description: '조회 성공' })
  @ApiErrorEnvelope(
    400,
    '`id` 가 앞자리 0 이 없는 양의 정수 문자열이 아니다(VALIDATION_FAILED).',
  )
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

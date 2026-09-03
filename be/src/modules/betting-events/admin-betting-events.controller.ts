import { Body, Controller, Get, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { AdminGuard } from '../../common/auth/admin.guard';
import type { AuthenticatedUser } from '../../common/auth/authenticated-user';
import { CurrentUser } from '../../common/auth/current-user.decorator';
import { ApiEnvelope, ApiErrorEnvelope } from '../../common/swagger/envelope';
import { BettingEventsService } from './betting-events.service';
import { CreateBettingEventRequestDto } from './dto/create-betting-event.request.dto';
import { CreateBettingEventResponseDto } from './dto/create-betting-event.response.dto';
import { StalePendingEventsQueryDto } from './dto/stale-pending-events.query.dto';
import { StalePendingEventsResponseDto } from './dto/stale-pending-events.response.dto';

@ApiTags('admin-betting-events')
// 전역 프리픽스와 합쳐져 `/api/v1/admin/betting-events` 가 된다.
// 관리자 API 를 `/admin` 세그먼트로 분리하는 것은 API 컨벤션 §1 이 정했고,
// 프론트도 같은 경로 상수를 쓴다(`adminBettingEventsApi.ts`).
@Controller('admin/betting-events')
// 인증은 전역 가드가, **인가는 여기서** 한다. 이 컨트롤러의 모든 라우트가 관리자 전용이다.
@UseGuards(AdminGuard)
@ApiBearerAuth()
export class AdminBettingEventsController {
  constructor(private readonly bettingEventsService: BettingEventsService) {}

  /**
   * 이벤트 생성 (Slice 1.1.1 · 1.1.3).
   *
   * 표시용 메타를 대기소에 저장하고 온체인 생성을 요청한 뒤 **즉시 응답한다.**
   * 목록 반영은 인덱서가 로그를 읽어 결합하는 시점이다.
   */
  @Post()
  @ApiOperation({
    summary: '이벤트 생성',
    description:
      '메타데이터 해시를 계산해 온체인 생성을 요청하고 표시용 메타를 대기소에 저장한다. ' +
      '**응답에 이벤트 번호가 없다** — 번호는 채굴 시점에 정해지고 이 API 는 기다리지 않는다. ' +
      '화면은 `txHash` 를 보여주고, 목록 반영은 인덱서가 결합한 뒤에 일어난다.',
  })
  @ApiEnvelope(CreateBettingEventResponseDto, {
    status: 201,
    description: '전송 접수. 체결 여부는 이 응답이 보장하지 않는다',
  })
  @ApiErrorEnvelope(
    400,
    '입력값이 올바르지 않다(VALIDATION_FAILED). `details` 에 필드별 사유가 실린다 — ' +
      '마감이 과거이거나, 경기 시작이 마감보다 앞이거나, 최대 베팅액이 최소보다 작은 경우를 포함한다',
  )
  @ApiErrorEnvelope(401, '토큰이 없거나 만료됐다')
  @ApiErrorEnvelope(403, '관리자가 아니다(FORBIDDEN)')
  @ApiErrorEnvelope(
    409,
    '같은 내용의 이벤트가 이미 등록돼 있다(EVENT_METADATA_DUPLICATED). ' +
      '해시가 제목·설명·라벨·경기 시작 시각을 덮으므로 넷이 모두 같을 때만 걸린다',
  )
  @ApiErrorEnvelope(
    422,
    '체인이 거절했다(EVENT_CHAIN_REJECTED). 대기 줄은 지워지므로 고쳐서 다시 시도할 수 있다',
  )
  @ApiErrorEnvelope(
    502,
    '체인에 보내지 못했다(CHAIN_SEND_FAILED). 갔는지 알 수 없어 대기 줄은 남으며, ' +
      '결합되지 않으면 장기 잔류 목록에 나타난다',
  )
  createEvent(
    @CurrentUser() user: AuthenticatedUser,
    @Body() request: CreateBettingEventRequestDto,
  ): Promise<CreateBettingEventResponseDto> {
    return this.bettingEventsService.createEvent(user.userId, request);
  }

  /**
   * 장기 잔류 대기 건 조회.
   *
   * 인덱서는 이상 상황에 **예외를 던지지 않는다** — 던지면 이벤트 하나가 인덱서 전체를
   * 세우기 때문이다(S15P21A503-178). 그래서 실패가 서버 로그의 `warn` 한 줄로만 남는데,
   * 공통적으로 대기 줄이 짝 없이 남는다. 이 목록이 그것을 드러낸다.
   */
  @Get('pending')
  @ApiOperation({
    summary: '장기 잔류 대기 건 조회',
    description:
      '대기소에 있는데 `betting_events` 에 짝이 없는 줄을 돌려준다. ' +
      '**정상 운영이면 비어 있어야 한다** — 비어 있지 않다면 트랜잭션 실패·해시 불일치·' +
      '선택지 개수 불일치·인덱서 정지 중 하나다.',
  })
  @ApiEnvelope(StalePendingEventsResponseDto, {
    description: '조회 성공. 오래된 순으로 정렬된다',
  })
  @ApiErrorEnvelope(400, '`staleMinutes` 가 정수 범위(1~10080)를 벗어났다')
  @ApiErrorEnvelope(401, '토큰이 없거나 만료됐다')
  @ApiErrorEnvelope(403, '관리자가 아니다(FORBIDDEN)')
  listStalePending(
    @Query() query: StalePendingEventsQueryDto,
  ): Promise<StalePendingEventsResponseDto> {
    return this.bettingEventsService.listStalePending(query.staleMinutes);
  }
}

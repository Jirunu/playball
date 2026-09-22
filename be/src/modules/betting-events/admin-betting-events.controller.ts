/**
 * @file admin-betting-events.controller.ts
 * @description 관리자 전용 베팅 이벤트 관리 API 컨트롤러.
 * 이벤트 온체인 등록 생성, 이벤트 목록 조회 및 장기 미체결 대기 이벤트 조회를 제공한다.
 */

import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { AdminGuard } from '../../common/auth/admin.guard';
import type { AuthenticatedUser } from '../../common/auth/authenticated-user';
import { CurrentUser } from '../../common/auth/current-user.decorator';
import { ApiEnvelope, ApiErrorEnvelope } from '../../common/swagger/envelope';
import { BettingEventsService } from './betting-events.service';
import { AdminBettingEventsPageDto } from './dto/admin-betting-events-page.response.dto';
import { BettingEventIdParamDto } from './dto/betting-event-id.param.dto';
import { ChainTxReceiptDto } from './dto/chain-tx-receipt.response.dto';
import { CreateBettingEventRequestDto } from './dto/create-betting-event.request.dto';
import { CreateBettingEventResponseDto } from './dto/create-betting-event.response.dto';
import { ListBettingEventsQueryDto } from './dto/list-betting-events.query.dto';
import { SettleBettingEventRequestDto } from './dto/settle-betting-event.request.dto';
import { StalePendingEventsQueryDto } from './dto/stale-pending-events.query.dto';
import { StalePendingEventsResponseDto } from './dto/stale-pending-events.response.dto';

/**
 * 관리자 베팅 이벤트 컨트롤러.
 * 모든 엔드포인트는 AdminGuard 인가를 필요로 한다.
 */
@ApiTags('admin-betting-events')
@Controller('admin/betting-events')
@UseGuards(AdminGuard)
@ApiBearerAuth()
export class AdminBettingEventsController {
  constructor(private readonly bettingEventsService: BettingEventsService) {}

  /**
   * 베팅 이벤트 생성.
   * 메타데이터를 대기소(Pending Event)에 선저장하고 온체인 생성 트랜잭션을 전송한다.
   *
   * @param user 현재 인증된 관리자 사용자
   * @param request 이벤트 생성 요청 DTO
   * @returns 온체인 트랜잭션 전송 결과
   */
  @Post()
  // **202 다.** 이 API 는 아무 리소스도 만들지 않는다 — 이벤트 번호는 채굴 시점에 체인이
  // 정하고, 인덱서가 `metadataHash` 로 결합해야 비로소 `betting_events` 행이 생긴다.
  // 응답 시점에 클라이언트가 가리킬 것이 없으므로 201(Created)이 아니라 202(Accepted)다
  // (S15P21A503-191 에서 정정. 확정·취소와 성질이 같은데 코드가 갈라지는 것을 막는다).
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({
    summary: '이벤트 생성',
    description:
      '메타데이터 해시를 계산해 온체인 생성을 요청하고 표시용 메타를 대기소에 저장한다. ' +
      '**응답에 이벤트 번호가 없다** — 번호는 채굴 시점에 정해지고 이 API 는 기다리지 않는다. ' +
      '화면은 `txHash` 를 보여주고, 목록 반영은 인덱서가 결합한 뒤에 일어난다.',
  })
  @ApiEnvelope(CreateBettingEventResponseDto, {
    status: 202,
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
   * 관리자용 이벤트 목록 페이지네이션 조회.
   *
   * @param user 현재 인증된 관리자 사용자
   * @param query 페이지, 크기 및 상태 필터 조건
   * @returns 이벤트 페이지네이션 응답 객체
   */
  @Get()
  @ApiOperation({
    summary: '이벤트 목록 조회',
    description:
      '전 상태 이벤트를 등록 최신순으로 돌려준다. **`status` 는 저장값이 아니라 조회 시점의 판정값**이다 — ' +
      '**온체인 마감(`closesAt`)** 이 지난 `OPEN` 은 `CLOSED` 로 나온다. ' +
      '마감 잡이 폴링 주기만큼 늦게 도는 구간에서 이미 끝난 이벤트가 열려 보이는 것을 막는다. ' +
      '**생성 반영 대기 건은 여기 없다** — `GET /admin/betting-events/pending` 이 따로 있다.\n\n' +
      '🔴 **판정 기준이 공개 목록과 다른 유일한 칸이다**(S15P21A503-789). 공개 목록은 화면 마감' +
      '(`closesAt` − `CLOSE_MARGIN_SECONDS`)으로 판정하지만 여기는 온체인 마감을 쓴다. ' +
      '`status` 필터와 `sort=closesAt` 정렬도 같은 기준을 쓴다.\n\n' +
      '⚠️ 그래서 **`displayClosesAt` 이 지났는데 `status` 가 아직 `OPEN` 인 구간이 있다.** 모순이 ' +
      '아니라 *"베팅은 닫혔고 확정은 아직"* 이라는 뜻이다 — 베팅 접수는 `displayClosesAt` 에 닫힌다.\n\n' +
      '🔴 **다만 그 기준은 저장값이 `OPEN` 인 동안에만 산다**(S15P21A503-806). 릴레이어 마감 잡이 ' +
      '화면 마감에 저장된 `status` 를 `CLOSED` 로 바꾸고 나면 조회 시점 판정이 손댈 것이 없다 — ' +
      '파생은 열린 것을 닫기만 한다. 그 조기 `CLOSED` 는 같은 틱의 잔여 베팅 드레인을 여는 방아쇠라 ' +
      '없앨 수 없다.\n\n' +
      '**그래서 「결과 확정」을 눌러도 되는지는 `settleable` 이 답한다.** `status` 로 그 판정을 하면 ' +
      '마감 `CLOSE_MARGIN_SECONDS` 초 전부터 버튼이 뜨는데 확정 요청은 409 `EVENT_NOT_CLOSED` 로 ' +
      '거절되는 구간이 생긴다. **여유 구간의 `status: "CLOSED"` + `settleable: false` 는 정상 ' +
      '조합이다.**\n\n' +
      '🔴 **마감이 지나도 경기 시작(`startsAt`) 전이면 `settleable` 은 `false` 다**' +
      '(S15P21A503-781). `closesAt = startsAt − 30분` 이라 **그 30분 동안 `status` 는 ' +
      '`CLOSED` 인데 확정은 아직**이다. 확정 요청을 보내면 409 `EVENT_NOT_STARTED` 다.\n\n' +
      '**확정·취소 요청은 `pendingFinalization` 으로 실린다**(S15P21A503-325). 요청이 나갔지만 ' +
      '인덱서가 아직 반영하지 않은 구간을 구분하기 위한 칸이고, 상태가 `SETTLED`·`CANCELLED` 가 ' +
      '되면 `null` 이 된다. **공개 목록에는 이 칸이 없다.**\n\n' +
      '`myBetPlaced` 는 **공개 목록과 같은 칸**이며 값도 조회자(= 이 관리자) 기준이다 ' +
      '(S15P21A503-554). 두 경로가 같은 페이지 조회를 공유하는 설계라 한쪽에만 칸을 ' +
      '만들려면 DTO 상속을 쪼개야 해서, 의도적으로 다른 칸은 `pendingFinalization` 하나로 ' +
      '유지했다.\n\n' +
      '**정렬 기본값은 `sort=createdAt`(등록 최신순)이고 공개 목록과 다르다**(S15P21A503-584). ' +
      '공개 목록은 사용자가 *"지금 들어갈까"* 를 정하는 자리라 마감 임박순이지만, 여기서는 ' +
      '방금 만든 이벤트가 제대로 올라왔는지 확인하는 일이 잦다. **`sort=closesAt` 을 명시하면 ' +
      '공개 목록과 같은 순서**(참여 가능한 것 먼저 → 마감 임박순)를 볼 수 있다.\n\n' +
      '**필터 `status` · `q` · `from` · `to` · `mine` · `stadium` 도 공개 목록과 같다**' +
      '(S15P21A503-583 · -634 · -635). 같은 페이지 조회를 공유하므로 공개 목록에 붙은 필터가 ' +
      '여기에도 함께 붙는다 — 의도한 동작이다. `q` 는 제목 부분 일치(대소문자 무시), ' +
      '`from`·`to` 는 **KST 달력 날짜**(`YYYY-MM-DD`)로 **`startsAt`(경기 시작)** 범위를 ' +
      '양끝 포함해 거른다.\n\n' +
      '⚠️ `mine` 이 뜻하는 "나" 는 **이 관리자 본인**이다. 관리자가 건 이벤트를 거르는 것이지 ' +
      '누군가 참여한 이벤트를 찾는 조건이 아니다. 이 경로는 로그인이 필수라 공개 목록과 달리 ' +
      '비로그인 400 갈래가 없다.\n\n' +
      '🔴 **`stadium` 을 걸면 이 화면에서 만든 이벤트가 통째로 사라진다.** 구장은 수집된 ' +
      '경기에 딸린 값이라 **관리자가 손으로 만든 이벤트에는 아예 없고**, 구장 조건은 연결된 ' +
      '경기가 있는 이벤트만 본다. 공개 목록에도 같은 일이 일어나지만 **수동 생성분을 만드는 ' +
      '곳이 여기라 여기서 먼저 눈에 띈다.** 구장이 비어 있는 과거 경기가 빠지는 것도 ' +
      '같다(S15P21A503-555). 버그가 아니라 의도된 누락이다.',
  })
  @ApiEnvelope(AdminBettingEventsPageDto, {
    description: '조회 성공. 등록 최신순, 페이지 정보는 `data` 안에 있다',
  })
  @ApiErrorEnvelope(
    400,
    '`page` · `size` · `status` · `q` · `stadium` 이 규칙을 벗어났다(VALIDATION_FAILED). ' +
      '`from`·`to` 가 `YYYY-MM-DD` 가 아니거나, 달력에 없는 날짜이거나, `from > to` 인 ' +
      '경우도 같다. 정의되지 않은 파라미터를 보낸 경우도 포함한다 — 오타를 조용히 삼키지 않는다',
  )
  @ApiErrorEnvelope(401, '토큰이 없거나 만료됐다')
  @ApiErrorEnvelope(403, '관리자가 아니다(FORBIDDEN)')
  listEvents(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: ListBettingEventsQueryDto,
  ): Promise<AdminBettingEventsPageDto> {
    return this.bettingEventsService.listEventsForAdmin(user, query);
  }

  /**
   * 온체인 로그와 결합되지 않고 장기 잔류 중인 대기 이벤트 목록 조회.
   *
   * @param query 장기 지연 기준 시간 조건
   * @returns 대기 이벤트 목록
   */
  @Get('pending')
  @ApiOperation({
    summary: '장기 잔류 대기 건 조회',
    description:
      '대기소에 있는데 `betting_events` 에 짝이 없는 줄을 돌려준다. ' +
      '**정상 운영이면 비어 있어야 한다** — 비어 있지 않다면 트랜잭션 실패·해시 불일치·' +
      '선택지 개수 불일치·인덱서 정지 중 하나다.\n\n' +
      '⚠️ **한 번에 200건까지만 싣는다** (S15P21A503-469). 잘리면 `truncated` 가 `true` 다 — ' +
      '그때는 한 건씩 볼 단계가 아니라 릴레이어·체인 쪽 원인을 찾을 단계다.',
  })
  @ApiEnvelope(StalePendingEventsResponseDto, {
    description: '조회 성공. 오래된 순으로 정렬되며 최대 200건이다',
  })
  @ApiErrorEnvelope(400, '`staleMinutes` 가 정수 범위(1~10080)를 벗어났다')
  @ApiErrorEnvelope(401, '토큰이 없거나 만료됐다')
  @ApiErrorEnvelope(403, '관리자가 아니다(FORBIDDEN)')
  listStalePending(
    @Query() query: StalePendingEventsQueryDto,
  ): Promise<StalePendingEventsResponseDto> {
    return this.bettingEventsService.listStalePending(query.staleMinutes);
  }

  /**
   * 경기 결과 확정 요청 (S15P21A503-191).
   *
   * @param params 대상 이벤트 ID
   * @param request 승리 선택지 번호
   * @returns 온체인 트랜잭션 접수증
   */
  @Post(':id/settlement')
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({
    summary: '결과 확정',
    description:
      '승리 선택지를 온체인에 확정 요청한다. **응답은 접수증이고 이 시점에 DB 는 바뀌지 않는다** — ' +
      '`SETTLED` 전이와 배당 산출은 인덱서가 `EventSettled` 로그를 받은 뒤에 한다.\n\n' +
      '**시각 가드가 둘이다** (S15P21A503-781).\n\n' +
      '① **온체인 마감(`closesAt`)** — 목록·상세가 보여주는 화면 마감' +
      '(`closesAt − CLOSE_MARGIN_SECONDS`)이 아니다. 그 사이 구간에서는 화면에 `CLOSED` 로 ' +
      '보여도 아직 확정할 수 없다(`EVENT_NOT_CLOSED`).\n\n' +
      '② **경기 시작(`startsAt`)** — `closesAt = startsAt − 30분` 이라 ①만으로는 **결과가 ' +
      '나오기 30분 전부터** 승리 선택지를 박을 수 있었다. 온체인 `Event` 에 `startsAt` 이 ' +
      '없어 컨트랙트는 이 구간을 막지 못한다(`EVENT_NOT_STARTED`).\n\n' +
      '두 구간이 겹치면 ①이 먼저 답한다. **취소에는 두 가드가 모두 없다.**\n\n' +
      '전송에 성공하면 **요청 사실이 서버에 남아 관리자 목록의 `pendingFinalization` 으로 ' +
      '나온다**(S15P21A503-325). 새로고침해도 사라지지 않으므로 같은 요청을 두 번 보낼 ' +
      '이유가 없다. **두 번 보내도 서버가 막지는 않지만**, 앞선 트랜잭션이 먼저 실행되므로 ' +
      '두 번째는 되돌려지고 기록도 첫 요청이 그대로 남는다.',
  })
  @ApiEnvelope(ChainTxReceiptDto, {
    status: 202,
    description: '전송 접수. 체결 여부는 이 응답이 보장하지 않는다',
  })
  @ApiErrorEnvelope(
    400,
    '`id` 형식이 틀렸거나 `winningOptionIndex` 가 0 이상의 정수가 아니다(VALIDATION_FAILED)',
  )
  @ApiErrorEnvelope(401, '토큰이 없거나 만료됐다')
  @ApiErrorEnvelope(403, '관리자가 아니다(FORBIDDEN)')
  @ApiErrorEnvelope(404, '그런 경기가 없다(NOT_FOUND)')
  @ApiErrorEnvelope(
    409,
    '이미 정산·취소된 경기다(EVENT_ALREADY_FINALIZED) · 아직 온체인 마감 전이다(EVENT_NOT_CLOSED) · ' +
      '**경기가 시작하지 않았다**(EVENT_NOT_STARTED) · ' +
      '**체인이 거절했다**(EVENT_CHAIN_REJECTED) — 어느 쪽이든 목록을 새로고침하면 된다',
  )
  @ApiErrorEnvelope(422, '그 경기에 없는 선택지다(EVENT_INVALID_OPTION)')
  @ApiErrorEnvelope(
    502,
    '체인에 보내지 못했다(CHAIN_SEND_FAILED). 갔는지 알 수 없으므로 목록으로 결과를 확인한다',
  )
  settleEvent(
    @Param() params: BettingEventIdParamDto,
    @Body() request: SettleBettingEventRequestDto,
  ): Promise<ChainTxReceiptDto> {
    return this.bettingEventsService.settleEvent(
      params.id,
      request.winningOptionIndex,
    );
  }

  /**
   * 경기 취소 요청 (S15P21A503-191).
   *
   * @param params 대상 이벤트 ID
   * @returns 온체인 트랜잭션 접수증
   */
  @Post(':id/cancellation')
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({
    summary: '경기 취소',
    description:
      '경기를 온체인에 취소 요청한다. **응답은 접수증이고 이 시점에 DB 는 바뀌지 않는다** — ' +
      '`CANCELLED` 전이와 환불액 산출은 인덱서가 `EventCancelled` 로그를 받은 뒤에 한다.\n\n' +
      '**마감 전에도 취소할 수 있다.** 경기 연기·우천 취소는 마감 전에 결정되는 일이라 ' +
      '컨트랙트도 이 경우를 허용한다. 아직 체인에 못 간 대기 베팅은 체인이 거절하고 ' +
      '인덱서가 예약을 푼다.\n\n' +
      '**확정된 베팅의 원금 환불은 이 API 가 하지 않는다** — 수령 경로(Slice 1.7)이고 ' +
      '아직 열려 있지 않다.\n\n' +
      '확정과 마찬가지로 전송에 성공하면 요청 사실이 남아 관리자 목록의 ' +
      '`pendingFinalization` 으로 나온다(S15P21A503-325).',
  })
  @ApiEnvelope(ChainTxReceiptDto, {
    status: 202,
    description: '전송 접수. 체결 여부는 이 응답이 보장하지 않는다',
  })
  @ApiErrorEnvelope(400, '`id` 형식이 틀렸다(VALIDATION_FAILED)')
  @ApiErrorEnvelope(401, '토큰이 없거나 만료됐다')
  @ApiErrorEnvelope(403, '관리자가 아니다(FORBIDDEN)')
  @ApiErrorEnvelope(404, '그런 경기가 없다(NOT_FOUND)')
  @ApiErrorEnvelope(
    409,
    '이미 정산·취소된 경기다(EVENT_ALREADY_FINALIZED) · ' +
      '**체인이 거절했다**(EVENT_CHAIN_REJECTED) — 어느 쪽이든 목록을 새로고침하면 된다',
  )
  @ApiErrorEnvelope(
    502,
    '체인에 보내지 못했다(CHAIN_SEND_FAILED). 갔는지 알 수 없으므로 목록으로 결과를 확인한다',
  )
  cancelEvent(
    @Param() params: BettingEventIdParamDto,
  ): Promise<ChainTxReceiptDto> {
    return this.bettingEventsService.cancelEvent(params.id);
  }
}

/**
 * @file admin-kbo-games.controller.ts
 * @description 관리자 전용 KBO 경기 조회 · 베팅 이벤트 생성 · 일정 수집 API 컨트롤러.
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
import { AdminKboGamesService } from './admin-kbo-games.service';
import { AdminKboGamesResponseDto } from './dto/admin-kbo-games.response.dto';
import { CollectScheduleBodyDto } from './dto/collect-schedule.body.dto';
import { CollectScheduleResponseDto } from './dto/collect-schedule.response.dto';
import { CreateGameBettingEventResponseDto } from './dto/create-game-betting-event.response.dto';
import { KboGameIdParamDto } from './dto/kbo-game-id.param.dto';
import { ListKboGamesQueryDto } from './dto/list-kbo-games.query.dto';

/**
 * 관리자 경기 컨트롤러 (S15P21A503-862).
 *
 * **`KboGamesModule` 의 첫 컨트롤러다.** 이 모듈은 그동안 백그라운드 잡만 담고 있었다.
 * 경로가 `betting-events` 가 아니라 여기인 것은 취향이 아니라 강제다 — depcruise
 * `no-cross-module-import` 가 두 모듈 사이를 막고, 생성 절차를 쥔 `EventCreationWorker` 가
 * 이 모듈에 있다.
 */
@ApiTags('admin-kbo-games')
@Controller('admin/kbo-games')
@UseGuards(AdminGuard)
@ApiBearerAuth()
export class AdminKboGamesController {
  constructor(private readonly adminKboGames: AdminKboGamesService) {}

  /**
   * 그날 경기 목록 조회 — 생성 가능 여부와 불가 사유를 함께 싣는다.
   *
   * @param query 조회 날짜
   * @returns 시작 시각 오름차순 경기 목록
   */
  @Get()
  @ApiOperation({
    summary: '경기 목록 조회',
    description:
      '그날 경기를 **전부** 돌려준다. 경기마다 `creatable` 과, 만들 수 없으면 `reason` 이 실린다.\n\n' +
      '**만들 수 없는 경기도 담는다** — 왜 못 만드는지 보이는 것이 이 목록의 목적이다. ' +
      '취소된 경기를 빼면 *"경기가 왜 안 보이지"* 가 되는데, 그것이 이 API 가 없애려는 상황이다.\n\n' +
      '🔴 **`reason` 은 생성 요청이 거절될 때의 `details.reason` 과 같은 값이다** — ' +
      '두 경로가 판정 하나(`event-creation.rules.ts`)를 공유한다.\n\n' +
      '⚠️ **오늘이 아닌 날짜는 대개 빈 목록이다.** 일정 수집 잡이 하루치만 받아서 ' +
      '`kbo_games` 에 줄 자체가 없다. 임의 날짜를 채우는 것은 S15P21A503-863 의 수동 수집 ' +
      'API 이고, 채우더라도 미래 날짜는 전부 `TOO_EARLY` 로 나온다.\n\n' +
      '**페이지네이션이 없다.** KBO 는 하루 5경기 안팎이다.',
  })
  @ApiEnvelope(AdminKboGamesResponseDto, {
    description: '조회 성공. 시작 시각 오름차순이다',
  })
  @ApiErrorEnvelope(
    400,
    '`date` 가 `YYYY-MM-DD` 가 아니거나 달력에 없는 날짜다(VALIDATION_FAILED). ' +
      '정의되지 않은 파라미터를 보낸 경우도 포함한다 — 오타를 조용히 삼키지 않는다',
  )
  @ApiErrorEnvelope(401, '토큰이 없거나 만료됐다')
  @ApiErrorEnvelope(403, '관리자가 아니다(FORBIDDEN)')
  listGames(
    @Query() query: ListKboGamesQueryDto,
  ): Promise<AdminKboGamesResponseDto> {
    return this.adminKboGames.listGames(query);
  }

  /**
   * 경기 일정 수동 수집 (S15P21A503-863).
   *
   * **고정 경로를 파라미터 경로보다 앞에 둔다.** 조각 수가 달라(`collections` 1개 ·
   * `:gameId/betting-event` 2개) 실제로 충돌하지는 않지만, 뒤에 두면 읽는 사람이 매번
   * *"`collections` 가 `gameId` 로 잡히나"* 를 확인하게 된다.
   *
   * @param body 수집할 날짜
   * @returns 실제로 본 날짜와 저장·건너뜀 수
   */
  @Post('collections')
  // **200 이다.** 아래 생성(202)과 다르다 — 저쪽은 체인이 채굴해야 끝나서 응답 시점에 결과가
  // 없지만, 이쪽은 돌려줄 때 이미 `kbo_games` 에 다 들어가 있다.
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: '경기 일정 수동 수집',
    description:
      '자동 수집 잡(S15P21A503-490)과 **같은 절차**를 태운다 — AI 에서 하루치 일정을 받아 ' +
      '`kbo_games` 에 upsert 한다. 재시도·경고·저장 규칙이 전부 같다.\n\n' +
      '**면제되는 것은 06시 시각 게이트 하나뿐이다.** 자동 잡은 KST 06시에 하루 한 번 ' +
      '오늘치만 받으므로, 그 전에 테이블이 비어 있으면 채울 방법이 서버 재기동뿐이었다.\n\n' +
      '**멱등이다.** 같은 날짜로 여러 번 불러도 행이 늘지 않는다 — 유니크 키가 ' +
      '`(gameDate, awayTeam, homeTeam)` 이라 두 번째부터는 전부 갱신이다.\n\n' +
      '⚠️ **줄을 채울 뿐, 베팅 이벤트를 만들 수 있게 되지는 않는다.** 미래 날짜를 채우면 ' +
      '`GET /admin/kbo-games` 에 **보이기는 하되** 전부 `TOO_EARLY` 로 막힌다.\n\n' +
      '⚠️ **AI 가 느리면 오래 걸린다.** 한 호출 35초에 재시도가 최대 3회라 최악이 2분 가까이 ' +
      '되는데, 게이트웨이가 먼저 끊어 504 를 줄 수 있다. **그때도 서버는 수집을 끝까지 하므로** ' +
      '목록을 다시 조회해 결과를 확인한다.',
  })
  @ApiEnvelope(CollectScheduleResponseDto, {
    description: '수집 완료. 응답 시점에 이미 저장돼 있다',
  })
  @ApiErrorEnvelope(
    400,
    '`date` 가 `YYYY-MM-DD` 가 아니거나 달력에 없는 날짜다(VALIDATION_FAILED). ' +
      '정의되지 않은 칸을 보낸 경우도 포함한다',
  )
  @ApiErrorEnvelope(401, '토큰이 없거나 만료됐다')
  @ApiErrorEnvelope(403, '관리자가 아니다(FORBIDDEN)')
  @ApiErrorEnvelope(
    502,
    'AI 서버에서 일정을 받지 못했다(AI_UNAVAILABLE). **재시도 가능하다** — ' +
      '이미 지수 백오프로 세 번 시도한 뒤다',
  )
  collectSchedule(
    @Body() body: CollectScheduleBodyDto,
  ): Promise<CollectScheduleResponseDto> {
    return this.adminKboGames.collectSchedule(body);
  }

  /**
   * 경기를 지목해 베팅 이벤트 생성 (S15P21A503-862).
   *
   * @param params 대상 경기 ID
   * @param user 요청한 관리자
   * @returns 온체인 트랜잭션 접수증
   */
  @Post(':gameId/betting-event')
  // **202 다.** 자동 생성 워커와 같은 경로를 태우므로 성질도 같다 — 이벤트 번호는 채굴
  // 시점에 체인이 정하고, 인덱서가 `metadataHash` 로 결합해야 `betting_events` 행이 생긴다.
  // 응답 시점에 가리킬 리소스가 없으므로 201 이 아니다 (`admin-betting-events.controller.ts`
  // 의 생성과 같은 판단).
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({
    summary: '경기 지목 이벤트 생성',
    description:
      '자동 생성 워커(S15P21A503-491)와 **같은 절차**를 태운다 — 사전 정보가 없으면 먼저 ' +
      '수집하고, 대기 줄에 `gameId` 를 적고, 온체인 생성을 전송한다.\n\n' +
      '🔴 **`gameId` 가 붙는다는 것이 이 API 의 존재 이유다.** 관리자 화면의 수동 생성' +
      '(`POST /admin/betting-events`)은 그 칸이 비어서 **AI 사전 정보·챗봇·결과 요약이 ' +
      '하나도 안 붙는다.** QA 가 확인해야 하는 것이 정확히 그 기능들이다.\n\n' +
      '**면제되는 것은 생성 리드타임(경기 시작 6시간 전) 하나뿐이다.** 나머지 워커 조건' +
      '(`SCHEDULED` · 마감 전 · 이벤트 없음 · 대기 줄 없음)은 그대로 검사한다.\n\n' +
      '⚠️ **대신 오늘 경기만 만들 수 있다**(`TOO_EARLY`). 하루 앞서 만들면 사전 정보를 ' +
      '선발·라인업 기사가 뜨기 전에 수집해 **빈약한 내용이 그대로 굳는다** — 사전 정보는 ' +
      '경기당 한 번뿐이라 다음 날 정오 잡이 그 경기를 건너뛴다. 되돌릴 수 없다.\n\n' +
      '**응답에 이벤트 번호가 없다.** 번호는 채굴 시점에 정해지고 이 API 는 기다리지 않는다. ' +
      '결합이 안 되면 `metadataHash` 로 `GET /admin/betting-events/pending` 을 뒤진다.',
  })
  @ApiEnvelope(CreateGameBettingEventResponseDto, {
    status: 202,
    description: '전송 접수. 체결 여부는 이 응답이 보장하지 않는다',
  })
  @ApiErrorEnvelope(400, '`gameId` 형식이 틀렸다(VALIDATION_FAILED)')
  @ApiErrorEnvelope(401, '토큰이 없거나 만료됐다')
  @ApiErrorEnvelope(403, '관리자가 아니다(FORBIDDEN)')
  @ApiErrorEnvelope(404, '그런 경기가 없다(NOT_FOUND)')
  @ApiErrorEnvelope(
    409,
    '지금은 만들 수 없는 경기다(GAME_EVENT_NOT_CREATABLE). **사유는 `details.reason` 에 있고 ' +
      '목록의 `reason` 과 같은 값이다** — `NOT_SCHEDULED` · `TOO_EARLY` · `CLOSE_PASSED` · ' +
      '`EVENT_EXISTS` · `PENDING_EXISTS`. 요청과 워커 틱이 겹쳐 대기 줄이 먼저 생긴 경우도 ' +
      '`PENDING_EXISTS` 로 온다',
  )
  @ApiErrorEnvelope(
    422,
    '체인이 거절했다(EVENT_CHAIN_REJECTED). 대기 줄은 지워지므로 다시 시도할 수 있다',
  )
  @ApiErrorEnvelope(
    502,
    '체인에 보내지 못했다(CHAIN_SEND_FAILED). 갔는지 알 수 없어 대기 줄은 남으며, ' +
      '결합되지 않으면 장기 잔류 목록에 나타난다',
  )
  createEvent(
    @Param() params: KboGameIdParamDto,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<CreateGameBettingEventResponseDto> {
    return this.adminKboGames.createEvent(params.gameId, user.userId);
  }
}

/**
 * @file betting-event-relay.controller.ts
 * @description 이벤트에 연결된 KBO 경기의 실시간 중계 조회 API 컨트롤러.
 *
 * ## 🔴 `BettingEventsController` 에 라우트를 더하지 않은 이유
 *
 * 그 컨트롤러는 **클래스 단위 `@Public()`** 이고, 전역 가드가 공개 여부를
 * `getAllAndOverride([handler, class])` 로 읽는다. `Public` 은 `SetMetadata(key, true)`
 * 하나뿐이라 **`@Public(false)` 같은 해제 수단이 없다** — 그 클래스 안에서는 개별 라우트가
 * 인증을 되찾을 방법이 없고, 라우트를 더하는 순간 **공개가 된다.**
 *
 * 중계는 로그인을 요구하므로(`docs/ai_api_contract.md` §2) 클래스를 나눈다. 기존 컨트롤러의
 * `@Public()` 을 메서드로 흩뿌리는 방법도 있지만, 그러면 **이미 공개인 세 라우트의 공개
 * 여부를 다시 결정하는 일**이 된다. `-182`(사전 정보·챗봇)도 같은 이유로 별도 컨트롤러를
 * 쓴다.
 *
 * 경로 충돌은 없다 — `GET :id` 와 `GET :id/relay` 는 세그먼트 수가 다르다.
 */

import { Controller, Get, Param } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { ApiEnvelope, ApiErrorEnvelope } from '../../common/swagger/envelope';
import { BettingEventRelayService } from './betting-event-relay.service';
import { BettingEventRelayDto } from './dto/betting-event-relay.response.dto';
import { BettingEventIdParamDto } from './dto/betting-event-id.param.dto';

@ApiTags('betting-events')
@ApiBearerAuth()
@Controller('betting-events')
export class BettingEventRelayController {
  constructor(private readonly relayService: BettingEventRelayService) {}

  @Get(':id/relay')
  @ApiOperation({
    summary: '실시간 중계 조회',
    description:
      '**로그인이 필요하다.** 경기 상세 화면 자체는 공개지만 중계 영역은 아니다 — ' +
      '3초 폴링이라 남용 표면이 가장 크고, 지금 레이트리밋 수단이 없어 공개로 열면 ' +
      '제한할 방법이 전혀 없는 채로 여는 것이 된다. 로그인을 걸면 호출이 계정에 귀속된다.\n\n' +
      '⚠️ **프론트는 비로그인 방문자에게 이 API 를 부르지 않는다.** 401 이 그대로 세션 만료 ' +
      '신호가 되어 `dropSession()` 으로 가고(`client.ts`), 우회 플래그는 S15P21A503-517 이 ' +
      '없앴다. 비로그인이면 중계 대신 로그인 유도를 보여준다.\n\n' +
      '**폴링은 3초 간격을 권한다.** 서버 캐시 TTL 이 3초라 더 짧게 불러도 같은 값이 온다.\n\n' +
      '**경기 시작 전에도 200 이다** — 중계가 아직 없어도 스코어보드(팀·구장·선발)는 채워 ' +
      '준다. 그때 이닝은 1회초이고 중계 배열은 비어 있다.\n\n' +
      '⚠️ 이 응답의 `status` 는 네이버가 주는 **경기** 상태라 이벤트의 `status` 와 ' +
      '**다른 축이다.** 섞어 읽지 않는다.\n\n' +
      '**프론트는 네이버 경기 번호를 몰라도 된다** — 서버가 `eventId` 로부터 경기일·양 팀을 ' +
      '찾아 네이버 일정에서 경기를 집어낸다. 응답의 `gameId` 는 참고용이다.',
  })
  @ApiEnvelope(BettingEventRelayDto, {
    description: '조회 성공. 경기 전이면 중계 유래 필드가 비어 있다',
  })
  @ApiErrorEnvelope(
    400,
    '`id` 가 앞자리 0 이 없는 양의 정수 문자열이 아니다(VALIDATION_FAILED).',
  )
  @ApiErrorEnvelope(
    401,
    '로그인이 필요하다(UNAUTHORIZED) 또는 토큰이 만료됐다(TOKEN_EXPIRED).',
  )
  @ApiErrorEnvelope(
    404,
    '그 `id` 의 이벤트가 없다(NOT_FOUND). ' +
      '또는 이벤트에 경기가 연결돼 있지 않거나 네이버 일정에서 그 경기를 찾지 못했다' +
      '(RELAY_NOT_AVAILABLE) — **화면은 상세를 그대로 두고 중계 영역만 접는다.**',
  )
  @ApiErrorEnvelope(
    502,
    '네이버 호출에 실패했다(RELAY_UPSTREAM_FAILED). **재시도 가능하다** — ' +
      '다음 폴링에서 저절로 회복된다.',
  )
  getRelay(
    @Param() params: BettingEventIdParamDto,
  ): Promise<BettingEventRelayDto> {
    return this.relayService.getRelay(params.id);
  }
}

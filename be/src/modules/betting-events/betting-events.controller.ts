/**
 * @file betting-events.controller.ts
 * @description 일반 사용자용 베팅 이벤트 조회 API 컨트롤러.
 * 로그인 없이 목록·상세를 조회할 수 있고, 로그인한 조회자에게는 목록에 참여 여부를,
 * 상세에 본인의 베팅과 예상 수령액을 얹는다.
 */

import { Controller, Get, Param, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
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
 * **예외를 두지 않았다.** -554 시점의 상세는 개인 필드가 없어 토큰을 볼 이유가 없었지만,
 * 메서드에 `@Public()` 을 남겼다가 S15P21A503-570 에서 다시 지우는 왕복이 되므로 한 번에
 * 바꿨다 — 응모 이벤트(`RaffleEventsController`)와 같은 배선이다. **그 전제대로 -570 이 상세에
 * `myBet` 을 실었고, 지금은 두 라우트 모두 조회자를 쓴다.**
 *
 * ## `@ApiBearerAuth()` 가 `@OptionalAuth()` 와 함께 붙어 있는 이유 (S15P21A503-634)
 *
 * **모순이 아니다. 지우지 마라.** 이것은 *"토큰이 필요하다"* 가 아니라 **문서에 대고
 * "이 요청은 토큰을 받을 수 있다"** 고 말하는 데코레이터다. 인증 강제는 가드가 하고,
 * 가드는 그대로 `@OptionalAuth()` 라 **비로그인 200 은 바뀌지 않는다.**
 *
 * 없으면 **Swagger UI 가 이 경로에만 `Authorization` 헤더를 안 싣는다.** `main.ts` 의
 * `DocumentBuilder` 는 `.addBearerAuth()` 로 수단을 정의만 하고 전역 요구사항을 걸지 않아,
 * 토큰은 이 데코레이터가 붙은 오퍼레이션에만 실린다. 그래서 -634 전까지 **Authorize 를 채워도
 * 이 목록의 `myBetPlaced` 와 상세의 `myBet` 이 늘 `null` 로 보였다** — 조용히 비어서 아무도
 * 몰랐다. `mine` 필터가 그 구간을 400 으로 바꾸면서 드러났다.
 */
@ApiTags('betting-events')
@ApiBearerAuth()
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
      '**로그인 없이 부를 수 있다.** 전 상태 이벤트를 **마감 임박순**으로 돌려준다. ' +
      '`GET /api/v1/admin/betting-events` 와 필드가 같되 **관리자 응답에만 있는 칸이 하나 ' +
      '있다** — 아직 반영되지 않은 확정·취소 요청(`pendingFinalization`)이다. 취소는 마감 ' +
      '전에도 가능해서, 체인에 박히지도 않은 관리자의 의도가 공개 목록에 실리면 확정되지 ' +
      '않은 사실로 사용자의 판단이 바뀐다. ' +
      '`status` 는 저장값이 아니라 조회 시점의 판정값이다 — 화면 마감(`closesAt − ' +
      'CLOSE_MARGIN_SECONDS`)이 지난 `OPEN` 은 `CLOSED` 로 나온다. ' +
      '참가 가능한 것만 보려면 `?status=OPEN` 을 쓴다.\n\n' +
      '**정렬 기본값은 `sort=closesAt`** 이다 (S15P21A503-584). 단순 마감 오름차순이 아니라 ' +
      '**참여 가능한 것이 먼저** 오고(마감 임박순) 그다음 나머지가 마감 내림차순(최근에 끝난 것 ' +
      '먼저)으로 붙는다. 전 상태를 마감 오름차순으로 세우면 가장 오래전에 끝난 경기가 1번째로 ' +
      '오기 때문이다. 마감 시각이 같으면 **참여자가 많은 쪽**이 위다 — KBO 는 같은 시각에 ' +
      '여러 경기가 시작해 마감이 정확히 같은 경우가 흔하다. ' +
      '그 참여자 수는 **카드의 `participantCount` 와 같은 값**이다 (확정된 베팅만 센다). ' +
      '⚠️ 다만 마감이 같은 묶음이 쪽 경계에 걸치면 **그 너머까지 당겨 오지는 않는다** — ' +
      '한 쪽 안에서 보이는 순서는 정확하되, 어느 카드가 그 쪽에 오는지는 마감과 `id` 가 정한다. ' +
      '`sort=createdAt` 을 주면 등록 최신순이다 — 관리자 목록의 기본값과 같아진다.\n\n' +
      '⚠️ 정렬이 보는 값은 **`closesAt`(마감)** 이고, `from`·`to` 가 거르는 값은 ' +
      '**`startsAt`(경기 시작)** 이다. 둘은 30분 차이가 난다.\n\n' +
      '**필터 `status` · `q` · `from` · `to` 는 전부 선택이고 서로 AND 로 묶인다** ' +
      '(S15P21A503-583). `q` 는 제목 부분 일치이고 대소문자를 가리지 않는다. ' +
      '`from`·`to` 는 **KST 달력 날짜**(`YYYY-MM-DD`)이고 각각 단독으로 쓸 수 있으며, ' +
      '`from` 00:00:00 ~ `to` 23:59:59.999 KST 로 **양끝을 포함**한다.\n\n' +
      '⚠️ 날짜가 거르는 값은 `closesAt` 이 아니라 **`startsAt`(경기 시작)** 이다. ' +
      '카드에 날짜로 찍히는 값이 `startsAt` 이라 그쪽으로 걸러야 한다 — `closesAt` 으로 ' +
      '거르면 마감과 경기가 날짜 경계를 넘는 이벤트에서 "9월 14일로 검색했는데 09.15 ' +
      '카드가 나온다" 가 된다.\n\n' +
      '`myBetPlaced` 는 **로그인했을 때만 채워지고 비로그인이면 `null`** 이다. ' +
      '토큰을 실어 보냈는데 만료·위조면 익명 처리가 아니라 **401** 이다 — 세션이 끊긴 것을 ' +
      '개인 필드가 빈 화면으로 알리면 원인이 드러나지 않는다.\n\n' +
      '**`mine` 은 조회자 본인의 참여 여부로 거른다** (S15P21A503-634). `placed` 는 건 것만, ' +
      '`unplaced` 는 안 건 것만이고 위 넷과 함께 AND 로 묶인다. 판정은 `myBetPlaced` 와 ' +
      '**같은 기준**이라(접수·확정만 "걸었다") 도장이 찍힌 카드가 `unplaced` 에 섞이지 않는다. ' +
      '거절된 베팅만 있는 이벤트는 다시 걸 수 있으므로 `unplaced` 쪽이다.\n\n' +
      '⚠️ **비로그인 요청에 `mine` 이 오면 400** 이다. 화면은 비로그인일 때 이 컨트롤을 ' +
      '그리지 않으면 되고, 그래도 온 요청은 버그라 드러나는 편이 낫다. ' +
      '401 이 아닌 이유는 **인증 실패가 아니라 입력 오류**여서다 — 401 은 세션 종료를 뜻해 ' +
      '프론트가 로그인 상태를 내린다.\n\n' +
      '**`stadium` 은 경기가 열리는 구장으로 거른다** (S15P21A503-635). 위 조건들과 함께 ' +
      'AND 로 묶인다. **부분 일치이고 대소문자를 가리지 않으며 공백을 무시한다** — `잠실` 로 ' +
      '`잠실야구장` 이, `kt` 로 `수원KT위즈파크` 가, `잠실 야구장` 으로도 `잠실야구장` 이 ' +
      '걸린다(순서도 안 가린다). 저장값의 띄어쓰기에 규칙이 없어서다 — `잠실야구장`(붙임) · ' +
      '`한화생명 볼파크`(공백) · `광주-기아 챔피언스필드`(하이픈).\n\n' +
      '⚠️ 공백 무시는 **한 방향뿐**이다. 저장값에 있는 공백을 빼고 붙여 친 `한화생명볼파크` ' +
      '는 0건이다 — `한화` 나 `볼파크` 로 치면 걸린다.\n\n' +
      '`대전` · `문학` 은 **별칭으로 잇는다.** 정식명이 `한화생명 볼파크` · ' +
      '`인천SSG랜더스필드` 라 그 지역명이 값에 남아 있지 않아서다. 나머지 일곱 구장은 ' +
      '축약명이 정식명 안에 그대로 있다 — **드롭다운을 만든다면 축약명 아홉 개**(`잠실` · ' +
      '`고척` · `수원` · `창원` · `대전` · `대구` · `사직` · `광주` · `문학`)**를 값으로 ' +
      '쓰면 전부 걸린다.** 축약명은 수집 원본이라 정식명이 개명돼도 화면을 안 고쳐도 된다.\n\n' +
      '⚠️ **두 가지가 구장 조건에서 빠진다.** ① 구장이 비어 있는 과거 경기 — AI 가 이 칸을 ' +
      '주기 전에 쌓인 행이고 소급해 채우지 않는다(S15P21A503-555). ② **연결된 경기가 없는 ' +
      '이벤트 전부** — 관리자가 손으로 만든 이벤트에는 구장 정보 자체가 없어 어떤 구장에도 ' +
      '넣을 근거가 없다. 둘 다 "틀린 결과" 가 아니라 **"덜 나오는 결과"** 라 막지 않는다.',
  })
  @ApiEnvelope(BettingEventsPageDto, {
    description:
      '조회 성공. 마감 임박순(참여 가능한 것 먼저), 페이지 정보는 `data` 안에 있다',
  })
  @ApiErrorEnvelope(
    400,
    '`page` · `size` · `status` · `q` · `stadium` 이 규칙을 벗어났다(VALIDATION_FAILED). ' +
      '`from`·`to` 가 `YYYY-MM-DD` 가 아니거나, 달력에 없는 날짜이거나, `from > to` 인 ' +
      '경우도 같다. **비로그인 요청에 `mine` 을 실은 경우**도 같다. ' +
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
   * @param user 조회자. 비로그인이면 null 이고 `myBet` 이 채워지지 않는다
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
      '`myBet` 은 **로그인했을 때만 채워지고 비로그인이면 `null`** 이다 ' +
      '(S15P21A503-570). 안에 든 `estimatedPayout` 은 **현재 풀 기준 추정값**이라 ' +
      '마감까지 변한다 — 확정 표기와 섞어 쓰지 않는다. 접수(`QUEUED`) 구간에는 같은 응답의 ' +
      '`options[].oddsBp` 와 어긋난다(그 배당률에는 아직 체인에 없는 내 돈이 반영되지 ' +
      '않았다). 체인 조회가 실패해도 **상세는 200** 이고 `estimatedPayout` 만 `null` 이다. ' +
      '나머지 칸은 누가 보든 같다.\n\n' +
      '토큰을 실어 보냈는데 만료·위조면 익명 처리가 아니라 **401** 이다 ' +
      '(S15P21A503-554) — 세션이 끊긴 것을 개인 필드가 빈 화면으로 알리면 원인이 ' +
      '드러나지 않는다.',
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
    @MaybeCurrentUser() user: AuthenticatedUser | null,
    @Param() params: BettingEventIdParamDto,
  ): Promise<BettingEventDetailDto> {
    return this.bettingEventsService.getEvent(params.id, user);
  }
}

/**
 * @file betting-event-ai.controller.ts
 * @description 경기 상세 화면의 AI 영역 — 사전 정보 조회와 질의응답 API 컨트롤러.
 *
 * ## 🔴 `BettingEventsController` 에 라우트를 더하지 않은 이유
 *
 * 그 컨트롤러는 **클래스 단위 `@Public()`** 이고, 전역 가드가 공개 여부를
 * `getAllAndOverride([handler, class])` 로 읽는다. `Public` 은 `SetMetadata(key, true)`
 * 하나뿐이라 **`@Public(false)` 같은 해제 수단이 없다** — 라우트를 더하는 순간 **공개가 된다.**
 * 중계(`betting-event-relay.controller.ts`)가 같은 이유로 클래스를 나눴고 이 컨트롤러도 그렇다.
 *
 * 경로 충돌은 없다 — `GET :id` 와 `GET :id/pregame-brief` 는 세그먼트 수가 다르다.
 *
 * ## 라우트 넷을 한 클래스에 두는 이유
 *
 * 하는 일(DB 읽기 / AI 호출)은 다르지만 **인가 범위가 같고 넷 다 경기 상세 화면의 AI 영역**
 * 이다. 중계가 클래스 하나에 라우트 하나인 것은 중계가 하나였기 때문이지 규칙이 아니다.
 *
 * ⚠️ **`ai-availability` 만 부르는 쪽이 다르다** (S15P21A503-814). 나머지 셋은 경기 상세
 * 화면이 부르지만 그것은 **전역 챗봇 도크**가 부른다 — *AI 영역을 그릴지 정하는 값*이라
 * 여기 둔다. 도크도 비로그인에게는 뜨지 않아 **인가 범위는 셋과 같다** (관리자 제외는
 * S15P21A503-908 이 되돌려, 로그인했으면 역할과 무관하게 뜬다).
 */

import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { readThrottleEnv } from '../../common/config/env.schema';
import { CurrentUser } from '../../common/auth/current-user.decorator';
import type { AuthenticatedUser } from '../../common/auth/authenticated-user';
import { ApiEnvelope, ApiErrorEnvelope } from '../../common/swagger/envelope';
import { BettingEventAiService } from './betting-event-ai.service';
import { AiAnswerDto } from './dto/ai-answer.response.dto';
import { AiAvailabilityDto } from './dto/ai-availability.response.dto';
import { AiQuestionRequestDto } from './dto/ai-question.request.dto';
import { BettingEventIdParamDto } from './dto/betting-event-id.param.dto';
import { PregameBriefDto } from './dto/pregame-brief.response.dto';
import { ResultSummaryDto } from './dto/result-summary.response.dto';

/**
 * AI 질의 상한 (S15P21A503-483). 기본 묶음을 **덮어쓴다** — 묶음을 새로 만들면 그것이
 * 전 라우트에 적용된다(`app.module.ts` 의 `ThrottlerModule` 주석).
 */
const AI_THROTTLE = (() => {
  const env = readThrottleEnv();
  return {
    default: { limit: env.THROTTLE_AI_LIMIT, ttl: env.THROTTLE_AI_TTL_MS },
  };
})();

@ApiTags('betting-events')
@ApiBearerAuth()
@Controller('betting-events')
export class BettingEventAiController {
  constructor(private readonly aiService: BettingEventAiService) {}

  @Get(':id/ai-availability')
  @ApiOperation({
    summary: '이벤트의 경기 연결 여부 조회',
    description:
      '**로그인이 필요하다.** 같은 AI 영역의 나머지 셋과 같은 규칙이다 — 이 값을 부르는 ' +
      '전역 챗봇 도크 자체가 비로그인에게는 그려지지 않는다.\n\n' +
      '**이 경로가 따로 있는 이유는 비용이다** (S15P21A503-814). 같은 사실이 ' +
      '`GET /betting-events/{id}` 응답의 `game` 에도 있지만, 그 경로는 풀 집계에 선택지마다의 ' +
      '`eth_call` 까지 태우는 **가장 무거운 읽기**다. 여기서는 PK 조회 하나와 ' +
      '`kbo_games.betting_event_id` 유니크 인덱스 하나만 탄다 — **배당 RPC 도 풀 집계도 ' +
      '타지 않는다.**\n\n' +
      '**누가 부르나** — 챗봇 도크가 경기 상세 경로에 들어갈 때 이벤트당 한 번 부른다. ' +
      '도크는 `App.tsx` 에 전역으로 걸려 있어 상세 화면이 받아 온 `game` 에 닿지 못한다 ' +
      '(S15P21A503-799).\n\n' +
      '🔴 **화면 모드가 아니라 사실을 준다.** 응답은 `hasGame` 이고 `mode: "free" | "fixed"` ' +
      '가 아니다 — 어느 창을 열지는 화면이 정한다 (S15P21A503-733 과 같은 이유).\n\n' +
      '⚠️ **경기가 안 붙은 이벤트는 404 가 아니라 `hasGame: false` 로 200 이다.** 그것이 이 ' +
      '경로가 답하려는 질문 자체다 — 같은 경우를 404 로 합치는 `.../pregame-brief` 와 다르다.',
  })
  @ApiEnvelope(AiAvailabilityDto, { description: '조회 성공' })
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
    '그 `id` 의 이벤트가 없다(NOT_FOUND). `BIGINT` 범위를 넘는 `id` 도 같은 응답이다 — ' +
      '상세 조회와 같은 판단이다.',
  )
  getAiAvailability(
    @Param() params: BettingEventIdParamDto,
  ): Promise<AiAvailabilityDto> {
    return this.aiService.getAiAvailability(params.id);
  }

  @Get(':id/pregame-brief')
  @ApiOperation({
    summary: '경기 사전 정보 조회',
    description:
      '**로그인이 필요하다.** 경기 상세 화면 자체는 공개지만 AI 영역은 아니다 — 경기당 한 번 ' +
      '만들어 둔 완성 브리핑이 무인증 GET 하나로 나가는 형태가 되고, 지금 레이트리밋 수단이 ' +
      '없어 공개로 열면 제한할 방법이 전혀 없는 채로 여는 것이 된다.\n\n' +
      '⚠️ **프론트는 비로그인 방문자에게 이 API 를 부르지 않는다.** 401 이 그대로 세션 만료 ' +
      '신호가 되어 `dropSession()` 으로 간다(`client.ts`). 비로그인이면 사전 정보 대신 ' +
      '로그인 유도를 보여준다.\n\n' +
      '**이 API 는 만들지 않고 읽기만 한다.** 정오 수집 잡(S15P21A503-504)이 미리 채워 두므로 ' +
      '응답이 빠른 대신 **아직 안 만들어진 구간이 존재한다**(404).\n\n' +
      '`generatedAt` 은 요청 시각이 아니라 **정보를 만든 시각**이다 — 화면은 ' +
      '**"N시간 전 기준"** 으로 쓴다.\n\n' +
      '⚠️ 이 응답의 `winRate` 는 **승률**(`.533`)이다. 같은 화면 중계 응답의 `winRate`(승리 ' +
      '확률 0~100)와 **뜻이 다르다.**',
  })
  @ApiEnvelope(PregameBriefDto, { description: '조회 성공' })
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
      '또는 이벤트에 경기가 연결돼 있지 않거나 사전 정보가 아직 채워지지 않았다' +
      '(PREGAME_BRIEF_NOT_READY) — **화면은 상세를 그대로 두고 사전 정보 영역만 접는다.** ' +
      '이 둘을 구분하지 않는 것은 의도다. 상세 응답의 `game` 이 이미 앞의 경우를 알려준다.',
  )
  getPregameBrief(
    @Param() params: BettingEventIdParamDto,
  ): Promise<PregameBriefDto> {
    return this.aiService.getPregameBrief(params.id);
  }

  @Get(':id/result-summary')
  @ApiOperation({
    summary: '경기 종료 후 요약 조회',
    description:
      '**로그인이 필요하다.** 사전 정보와 같은 이유다 — AI 산출물을 한 규칙으로 묶는다. ' +
      '**그래서 상세 응답의 필드가 아니라 별도 경로다** — 상세 조회는 공개라 필드로 얹으면 ' +
      'AI 산출물만 따로 막을 수단이 없다.\n\n' +
      '**이 API 는 만들지 않고 읽기만 한다.** 수집 워커(S15P21A503-494)가 **경기 다음 날 ' +
      '자정에** 어제 끝난 경기를 일괄로 찾아 미리 채워 둔다.\n\n' +
      '**언제 부르나** — `game !== null` 일 때 부른다. 그 값은 상세 응답에 있다.\n\n' +
      '⚠️ **정산 여부를 보지 않는다** (2026-09-11 트리거 변경). 요약은 예측·정산과 무관한 ' +
      '사실 정보라 `status !== "SETTLED"` 인 이벤트에도 붙는다. 대신 경기가 끝난 **다음 날 ' +
      '자정 전까지는 아직 없어** 404 다.\n\n' +
      '`summary` 는 **3~5문장 한 문단**이고 구조가 없다 — 화면은 문단 그대로 쓴다. ' +
      '`generatedAt` 은 요청 시각이 아니라 **요약을 만든 시각**이다.\n\n' +
      '⚠️ 응답의 식별자가 `eventId` 다. 사전 정보가 `gameId` 를 싣는 것과 **키가 다르다** — ' +
      '사전 정보는 경기마다 하나이고 요약은 이벤트마다 하나다.',
  })
  @ApiEnvelope(ResultSummaryDto, { description: '조회 성공' })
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
      '또는 경기가 아직 안 끝났거나 · 경기가 연결돼 있지 않거나 · 자정 생성이 아직 안 ' +
      '돌았다(RESULT_SUMMARY_NOT_READY) — **화면은 상세를 그대로 두고 요약 영역만 접는다.** ' +
      '셋을 구분하지 않는 것은 의도다. 상세 응답의 `game` 이 그중 하나를 이미 알려준다.\n\n' +
      '**생성에 실패한 요약은 저장되지 않으므로** 안내 문구가 `summary` 에 실려 나가는 대신 ' +
      '이 응답이 나간다. ⚠️ 그리고 **재시도하지 않으므로**(S15P21A503-494) 생성에 실패한 ' +
      '경기는 계속 이 응답이다.',
  )
  getResultSummary(
    @Param() params: BettingEventIdParamDto,
  ): Promise<ResultSummaryDto> {
    return this.aiService.getResultSummary(params.id);
  }

  @Post(':id/ai-questions')
  // 🔴 **비용 축이 다르다** (S15P21A503-483). 이 경로는 인증이 필요하지만, 상한을 두는
  // 이유는 CPU 가 아니라 **외부 LLM API 요금**이다 — 느려지는 것이 아니라 청구서가
  // 커진다. 그래서 다른 경로보다 좁게 잡는다(`THROTTLE_AI_LIMIT`).
  //
  // ⚠️ 세는 기준은 **IP** 다. 레이트리밋 가드가 인증보다 앞에 있어 `req.user` 가 아직
  // 없기 때문이다(`app.module.ts` 의 가드 순서 주석). 같은 회선을 쓰는 사람들이 한도를
  // 나눠 쓰므로, 시연처럼 여러 명이 한 공인 IP 를 쓰는 자리에서는 값을 올려야 한다.
  @Throttle(AI_THROTTLE)
  // POST 의 Nest 기본값은 201 인데 **이 경로는 아무것도 만들지 않는다** — 대화도 세션도
  // 저장하지 않는다. `api_convention` §6 이 201 을 리소스 생성으로 못 박아 두었고,
  // 저장하지 않는 POST 는 `auth/log-in` 처럼 200 이다.
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: '경기 정보 질의응답',
    description:
      '**로그인이 필요하다.** 질문 수만큼 LLM 호출이 일어나므로 호출이 계정에 귀속돼야 한다.\n\n' +
      '🔴 **경기가 연결된 이벤트에서만 답한다** (S15P21A503-800). 관리자가 손으로 만든 ' +
      '이벤트는 **409** 로 거절한다 — AI 가 답의 근거로 쓰는 사전요약이 `kbo_games.id` 로 ' +
      '찾아지는데(S15P21A503-719) 찾을 경기가 없으면 **이 이벤트와 무관한 경기 정보**가 ' +
      '그럴듯하게 나가기 때문이다. 화면은 애초에 부르지 않는다 — 챗봇 도크가 ' +
      '`GET :id/ai-availability` 로 먼저 갈라 고정 질문 창을 연다(S15P21A503-799).\n\n' +
      '**요청 본문은 `question` 하나다** (S15P21A503-674). 대화 맥락을 잇는 키는 **서버가 ' +
      '만든다** — 로그인한 사용자와 이 경기(경로의 `id`)로 정해지므로 클라이언트가 보낼 값이 ' +
      '없다. ⚠️ `sessionId` 를 실어 보내면 정의되지 않은 필드라 **400** 이다.\n\n' +
      '**단발이고 서버에 아무것도 저장하지 않는다.** 같은 화면에서 이어 물으면 AI 가 그 대화의 ' +
      '최근 6턴을 맥락으로 쓴다. ⚠️ **새로고침해도 이어진다** — 키가 고정이라 초기화 수단이 ' +
      'AI 의 유휴 세션 TTL 뿐이고 BE 에는 없다. 같은 사용자의 탭 두 개도 한 대화를 공유한다. ' +
      '반대로 **다른 경기로 가면 맥락이 이어지지 않는다** — 화면마다 키가 다르다.\n\n' +
      '⚠️ **응답이 느리다.** 일반적으로 5초 안팎이고 서버 타임아웃은 15초다 ' +
      '(`AI_TIMEOUT_MS`). 화면은 로딩 상태를 반드시 보여준다.\n\n' +
      '**승패 예측·확률 단정·추천은 절대 생성되지 않는다.** 유도성 질문에는 정형 회피 응답이 ' +
      '나가고 `isGuardrailTriggered` 가 `true` 가 된다 — 화면은 그 값으로 "답을 못 한 것"과 ' +
      '"답하지 않기로 한 것"을 구분할 수 있다.\n\n' +
      '**질문은 1~50자다**(S15P21A503-860). 넘으면 **400** 이고 AI 를 부르지 않는다 — 화면도 ' +
      '같은 값에서 입력을 막으므로(S15P21A503-859) 이 400 은 화면을 거치지 않은 요청에 닿는다. ' +
      '**부적절한 표현은 길이와 다르다** — 400 이 아니라 **200 + 안내 문구**로 나간다' +
      '(`isGuardrailTriggered: true`).',
  })
  @ApiEnvelope(AiAnswerDto, {
    description: '응답 성공. `answer` 는 항상 채워져 있다',
  })
  @ApiErrorEnvelope(
    400,
    '`id` 형식이 틀렸거나 `question` 이 길이 규칙(1~50자)을 벗어났다(VALIDATION_FAILED). ' +
      '**정의되지 않은 필드를 보낸 경우도 포함한다** — `sessionId` 가 여기 해당한다.',
  )
  @ApiErrorEnvelope(
    401,
    '로그인이 필요하다(UNAUTHORIZED) 또는 토큰이 만료됐다(TOKEN_EXPIRED).',
  )
  @ApiErrorEnvelope(404, '그 `id` 의 이벤트가 없다(NOT_FOUND).')
  @ApiErrorEnvelope(
    409,
    '그 이벤트에 경기가 연결돼 있지 않다(AI_QUESTION_NOT_AVAILABLE). **AI 를 부르지 않는다.** ' +
      '⚠️ **재시도해도 달라지지 않는다** — 수동 생성 이벤트에는 경기가 영영 붙지 않으므로 ' +
      '화면은 재시도 버튼을 띄우지 않는다. 같은 조건에 404 를 주는 `.../pregame-brief` · ' +
      '`.../result-summary` · `.../relay` 와 **상태 코드가 다르다** — 그 셋은 GET 이라 ' +
      '404 가 "달라는 산출물이 없다"로 성립하지만, 이 경로는 읽어 주는 것이 없는 POST 라 ' +
      '"그 이벤트 상태에서는 할 수 없다"는 거절이다.',
  )
  @ApiErrorEnvelope(
    502,
    'AI 서버 호출에 실패했다(AI_UNAVAILABLE). **재시도 가능하다** — 화면은 재시도 버튼을 띄운다.',
  )
  askQuestion(
    @Param() params: BettingEventIdParamDto,
    @CurrentUser() user: AuthenticatedUser,
    @Body() body: AiQuestionRequestDto,
  ): Promise<AiAnswerDto> {
    return this.aiService.askQuestion(params.id, user.userId, body);
  }
}

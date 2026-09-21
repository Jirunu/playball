/**
 * @file chatbot.controller.ts
 * @description 경기 상세 **밖** 화면의 챗봇 — 고정 질문 목록과 답변 컨트롤러.
 *
 * ## 이 경로가 따로 있는 이유
 *
 * 자유 질의응답(`POST /betting-events/{id}/ai-questions`)은 **경기 상세에서만** 된다. 전역
 * 질의 경로는 열지 않기로 정리됐고(`S15P21A503-683`), 다른 화면에서는 AI 를 부르지 않고
 * **서버가 서빙하는 고정 질문**만 받는다 (`fe/docs/chatbot-screen-modes.md` §2).
 *
 * ⚠️ 그래서 **이 모듈은 AI 를 부르지 않는다.** 이름이 챗봇이지만 LLM 이 관여하지 않는다.
 *
 * ## 컨트롤러를 쪼개지 않는다
 *
 * `betting-events` 가 AI 라우트를 별도 클래스로 뺀 것은 그쪽 컨트롤러가 **클래스 단위
 * `@Public()`** 이고 해제 수단이 없어서였다(`betting-event-ai.controller.ts` 머리말).
 * 이 모듈에는 공개 라우트가 없어 쪼갤 이유가 없다.
 */

import { Controller, Get, Header, Param } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AuthenticatedUser } from '../../common/auth/authenticated-user';
import { CurrentUser } from '../../common/auth/current-user.decorator';
import { ApiEnvelope, ApiErrorEnvelope } from '../../common/swagger/envelope';
import { ChatbotService } from './chatbot.service';
import { ChatbotAnswerDto } from './dto/chatbot-answer.response.dto';
import { ChatbotQuestionsDto } from './dto/chatbot-questions.response.dto';
import { QuestionIdParamDto } from './dto/question-id.param.dto';

@ApiTags('chatbot')
@ApiBearerAuth()
@Controller('chatbot')
export class ChatbotController {
  constructor(private readonly chatbotService: ChatbotService) {}

  @Get('questions')
  @ApiOperation({
    summary: '챗봇 고정 질문 목록',
    description:
      '**로그인이 필요하다.** 질문 자체는 공개해도 되는 값이지만, 답변 쪽에 개인 데이터가 ' +
      '실려 로그인이 필요하다 — 목록만 공개로 열면 화면이 목록은 받고 답변에서 401 을 ' +
      '만나는데, 그 401 을 `client.ts` 가 **세션 만료로 해석해 `dropSession()`** 까지 간다 ' +
      '(S15P21A503-602). 두 경로의 인가를 같게 두는 편이 안전하다.\n\n' +
      '⚠️ **경기 상세 밖 화면에서 쓴다.** 경기 기록 질문은 자유 질의응답' +
      '(`POST /betting-events/{id}/ai-questions`)이 받는다. 겹치는 영역을 두지 않았다.\n\n' +
      '**배열 순서가 곧 표시 순서다** — 화면은 받은 순서대로 그린다.\n\n' +
      '⚠️ **개수를 가정하지 않는다.** 지금은 넷이다 — 내 베팅·열린 경기·응모 가능·내 응모. ' +
      '이용 안내 둘(충전·마일리지)은 **신규 사용자용이라 재방문자에게 자리만 차지한다**는 ' +
      '판단으로 뺐고(S15P21A503-740), 내 응모는 **맨 뒤에** 붙었다(S15P21A503-804).',
  })
  @ApiEnvelope(ChatbotQuestionsDto, { description: '조회 성공' })
  @ApiErrorEnvelope(
    401,
    '로그인이 필요하다(UNAUTHORIZED) 또는 토큰이 만료됐다(TOKEN_EXPIRED).',
  )
  listQuestions(): ChatbotQuestionsDto {
    return this.chatbotService.listQuestions();
  }

  @Get('questions/:id')
  // 🔴 **개인 데이터가 실린다** (`fe/docs/chatbot-screen-modes.md` §4-2). 같은 URL 이
  // 사용자마다 다른 답을 주는데 구분되는 것은 `Authorization` 헤더뿐이라, 캐시가 URL 만
  // 보고 저장하면 남의 답이 나갈 수 있는 모양이다.
  //
  // ⚠️ **오늘 실제로 새는 경로는 없다 — 보험이다.** nginx 가 `/api/v1/` 을 프록시하지만
  // `proxy_cache` 가 없고(명시하지 않으면 캐시하지 않는다) BE 앞에 CDN 도 없다. 값어치는
  // 앞단이 생기는 날 아무도 이 사실을 기억하지 않아도 된다는 데 있다.
  @Header('Cache-Control', 'private, no-store')
  @ApiOperation({
    summary: '챗봇 고정 질문 답변',
    description:
      '**로그인이 필요하다.**\n\n' +
      '**문장이 완성된 채로 온다.** 화면은 말풍선에 그대로 넣는다 — 숫자 포맷까지 서버가 ' +
      '끝낸다.\n\n' +
      '🔴 **`links` 는 배열이고 개수를 가정하면 안 된다** (S15P21A503-676). *"내가 건 베팅 ' +
      '어떻게 됐어?"* · *"내가 응모한 거 어떻게 됐어?"* 는 1개지만 *"지금 열린 경기 뭐 있어?"* · ' +
      '*"응모할 수 있는 거 있어?"* 는 **항목마다 버튼 하나**가 붙어 최대 6개다 — 마감 임박순 ' +
      '5개에, 더 있으면 목록 화면 버튼이 하나 더 붙는다. `-675` 때는 이 자리가 `link` 단수였다.\n\n' +
      '**여전히 목록형 응답은 아니다**(§4-2) — 버튼이 싣는 것은 `label` 과 `to` 뿐이고 ' +
      '풀·배당률·마감시각은 나가지 않는다. 늘어난 것은 개수이지 한 항목의 정보가 아니다.\n\n' +
      '⚠️ `Cache-Control: private, no-store` 로 나간다 — 개인 데이터가 실리는 경로다.\n\n' +
      '**AI 를 부르지 않는다.** 이름이 챗봇이지만 LLM 이 관여하지 않아 빠르고, ' +
      '`isGuardrailTriggered` 같은 필드도 없다.',
  })
  @ApiEnvelope(ChatbotAnswerDto, {
    description: '조회 성공. `answer` 는 항상 채워져 있다',
  })
  @ApiErrorEnvelope(
    400,
    '`id` 가 고정 질문 목록에 없는 값이다(VALIDATION_FAILED). ' +
      '**404 가 아닌 것은 의도다** — 질문은 소스 상수라 있다가 없어지는 상태가 없다.',
  )
  @ApiErrorEnvelope(
    401,
    '로그인이 필요하다(UNAUTHORIZED) 또는 토큰이 만료됐다(TOKEN_EXPIRED).',
  )
  // `userId` 를 서비스가 받는다 — 같은 URL 이 사용자마다 다른 답을 주는 경로다.
  getAnswer(
    @Param() params: QuestionIdParamDto,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<ChatbotAnswerDto> {
    return this.chatbotService.getAnswer(params.id, BigInt(user.userId));
  }
}

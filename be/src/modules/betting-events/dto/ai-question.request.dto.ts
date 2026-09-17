/**
 * @file ai-question.request.dto.ts
 * @description 경기 정보 질의응답 요청 DTO.
 */

import { ApiProperty } from '@nestjs/swagger';
import { IsString, Length } from 'class-validator';

/**
 * 질의응답 요청 (S15P21A503-182).
 *
 * ## AI 의 검증 규칙을 여기에 복제하지 않는다
 *
 * AI 는 300자(`guardrails/input_filter.py` 의 `MAX_QUESTION_LENGTH`)를 넘는 질문에
 * **200 + 안내 문구 + `isGuardrailTriggered: true`** 로 답한다. 그 값을 BE 에도 적으면
 * ① 두 곳이 어긋날 자리가 생기고 ② 사용자가 받는 것이 그 친절한 안내 대신
 * `VALIDATION_FAILED` 400 이 된다.
 *
 * 그래서 여기 1000자는 **사양이 아니라 남용 방어**다. 300~1000자 구간은 AI 가 가드레일
 * 응답으로 답하게 둔다.
 *
 * 여기 없는 필드는 전역 `ValidationPipe` 의 `forbidNonWhitelisted` 가 400 으로 막는다 —
 * `gameId` 를 보내도 무시되지 않고 거절된다(경로에 이미 있다).
 *
 * ## `sessionId` 가 여기 없다 (S15P21A503-674)
 *
 * 대화 맥락을 잇는 키는 **서버가 `사용자 번호:이벤트 번호` 로 만든다.** 클라이언트가 보낼
 * 값이 없으므로 필드를 두지 않았고, 위 규칙에 따라 **보내면 400 이다.** 그 키를 만드는 자리와
 * 이유는 `betting-event-ai.service.ts` 의 `askQuestion` 에 있다.
 */
export class AiQuestionRequestDto {
  @ApiProperty({
    description: '사용자가 입력한 질문. 빈 문자열은 부를 이유가 없어 400 이다.',
    example: '두산 선발 누구야?',
    minLength: 1,
    maxLength: 1000,
  })
  @IsString()
  @Length(1, 1000, { message: 'question 은 1~1000자여야 합니다.' })
  question!: string;
}

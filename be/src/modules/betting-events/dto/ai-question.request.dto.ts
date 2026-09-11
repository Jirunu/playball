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

  @ApiProperty({
    description:
      '**대화창 하나를 가리키는 이름표다. 어디서 발급받는 값이 아니라 클라이언트가 직접 ' +
      '지어내는 값이다** — 아무 문자열이나 넣으면 된다(`crypto.randomUUID()` 를 권한다). ' +
      '이 값을 받는 API 도 따로 없다.\n\n' +
      '같은 값을 계속 보내면 AI 가 그 대화의 최근 6턴을 맥락으로 쓰고, **값을 바꾸면 그것이 ' +
      '곧 맥락 초기화**다. 프론트는 대화창을 열 때 한 번 만들어 두고 새로고침하면 새로 만든다.\n\n' +
      '서버는 이 값을 저장하지 않는다. 다만 AI 로 넘길 때 **사용자 번호를 앞에 붙인다** — ' +
      'AI 의 세션 저장소가 키 문자열만 보고 맥락을 꺼내 주어, 그대로 넘기면 남의 키를 찍어 ' +
      '그 사람의 대화 맥락을 볼 수 있기 때문이다.',
    example: 'a3f2c1e0-4b5d-4c8e-9f01-2a3b4c5d6e7f',
    minLength: 1,
    maxLength: 100,
  })
  @IsString()
  @Length(1, 100, { message: 'sessionId 는 1~100자여야 합니다.' })
  sessionId!: string;
}

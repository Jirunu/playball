/**
 * @file chatbot-answer.response.dto.ts
 * @description 챗봇 고정 질문 답변 응답 DTO.
 */

import { ApiProperty } from '@nestjs/swagger';

/** 답변 아래에 붙는 이동 버튼. */
export class ChatbotLinkDto {
  @ApiProperty({
    description: '버튼에 그대로 쓰는 문구.',
    example: '충전하러 가기',
  })
  label!: string;

  @ApiProperty({
    description:
      '이동할 **프론트 라우트 경로**. 화면은 이 값으로 라우터 이동을 건다.\n\n' +
      '⚠️ **서버가 프론트 경로를 들고 있다.** 라우트를 바꾸면 이 값도 함께 바꿔야 한다 — ' +
      '서버는 그 변경을 알 방법이 없다.',
    example: '/charge',
  })
  to!: string;
}

/**
 * 고정 질문 하나의 답변.
 *
 * **문장이 완성된 채로 온다.** 화면은 말풍선에 그대로 넣는다 — 숫자 포맷까지 서버가 끝낸다
 * (`S15P21A503-676`). 목록형 응답은 만들지 않는다.
 */
export class ChatbotAnswerDto {
  @ApiProperty({
    description: '답변 문장. **항상 채워져 있다.**',
    example:
      '포인트는 충전 화면에서 채울 수 있어요. 충전한 포인트로 경기 예측에 참여할 수 있어요.',
  })
  answer!: string;

  @ApiProperty({
    description:
      '이동 버튼. **없을 수 있다** — 답을 들은 사람이 다음에 갈 곳이 있을 때만 붙는다. ' +
      '화면은 값이 없으면 버튼을 그리지 않는다.',
    required: false,
    type: ChatbotLinkDto,
  })
  link?: ChatbotLinkDto;
}

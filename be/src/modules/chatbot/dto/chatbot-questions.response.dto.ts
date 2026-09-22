/**
 * @file chatbot-questions.response.dto.ts
 * @description 챗봇 고정 질문 목록 응답 DTO.
 */

import { ApiProperty } from '@nestjs/swagger';

/** 고정 질문 한 줄. **답변은 실리지 않는다** — 목록은 라벨만 준다. */
export class ChatbotQuestionDto {
  @ApiProperty({
    description:
      '질문 식별자. 답변 조회 경로에 그대로 끼운다 ' +
      '(`GET /chatbot/questions/{id}`). **kebab-case** 이고 목록 밖의 값은 400 이다.',
    example: 'my-bets',
  })
  id!: string;

  @ApiProperty({
    description:
      '버튼에 그대로 쓰는 문구. **사용자가 묻는 말이라 반말이다** — 답변은 존댓말이다.',
    example: '내가 건 베팅 어떻게 됐어?',
  })
  label!: string;
}

/** 고정 질문 목록. **배열 순서가 곧 화면 표시 순서**다. */
export class ChatbotQuestionsDto {
  @ApiProperty({
    description:
      '고정 질문 목록. **순서를 서버가 정한다** — 화면은 받은 순서대로 그린다.\n\n' +
      '⚠️ **개수가 바뀐다.** `-675` 는 이용 안내 둘로 시작했고 `-676` 이 실데이터 질문 셋을 ' +
      '더해 다섯이 됐다가, `-740` 이 안내 둘을 빼 셋이 됐고, `-804` 가 *"내가 응모한 거 ' +
      '어떻게 됐어?"* 를 맨 뒤에 붙여 **지금은 넷**이다. 화면은 개수를 가정하지 않는다.',
    type: [ChatbotQuestionDto],
  })
  questions!: ChatbotQuestionDto[];
}

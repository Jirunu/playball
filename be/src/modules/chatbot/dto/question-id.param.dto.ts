/**
 * @file question-id.param.dto.ts
 * @description 챗봇 고정 질문 답변 조회의 경로 파라미터 DTO.
 */

import { ApiProperty } from '@nestjs/swagger';
import { IsIn } from 'class-validator';
import { CHATBOT_QUESTION_IDS } from '../chatbot.questions';

/**
 * 고정 질문 답변 조회의 경로 파라미터 (S15P21A503-675).
 *
 * ## 목록 밖의 id 는 404 가 아니라 **400** 이다
 *
 * 질문은 테이블이 아니라 소스 상수라 **없어지는 일이 없다.** 404 는 *"있다가 없어졌다"* 로
 * 읽히는데 여기서는 그런 상태가 존재하지 않는다 — 목록에 없는 값은 애초에 형식이 틀린 것이다.
 * 전역 `ValidationPipe` 가 `VALIDATION_FAILED` 400 으로 돌려보낸다.
 *
 * ## 허용 목록을 손으로 적지 않는다
 *
 * `CHATBOT_QUESTION_IDS` 가 질문 테이블에서 파생된다. 따로 적으면 질문을 더할 때 한쪽만
 * 고쳐 **목록에는 뜨는데 누르면 400 인** 질문이 생긴다.
 */
export class QuestionIdParamDto {
  @ApiProperty({
    description:
      '질문 ID. 목록 응답의 `id` 를 그대로 쓴다. **목록에 없는 값은 400 이다.**',
    enum: CHATBOT_QUESTION_IDS,
    example: 'charge-howto',
  })
  @IsIn(CHATBOT_QUESTION_IDS, {
    message: 'id 는 고정 질문 목록에 있는 값이어야 합니다.',
  })
  id!: string;
}

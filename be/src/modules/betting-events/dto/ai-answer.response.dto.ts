/**
 * @file ai-answer.response.dto.ts
 * @description 경기 정보 질의응답 응답 DTO.
 */

import { ApiProperty } from '@nestjs/swagger';
import type { AiAnswer } from '../../../clients/ai/ai.port';

/** 질의응답 응답. **서버에 아무것도 저장되지 않는다.** */
export class AiAnswerDto {
  @ApiProperty({
    description: '답변. **항상 채워져 있다** — 빈 문자열이 오는 경우가 없다.',
    example: '오늘 두산 선발투수는 벤자민입니다.',
  })
  answer!: string;

  @ApiProperty({
    description:
      '`true` 면 가드레일이 걸려 **정형 응답**이 나갔다는 뜻이다. 세 경우가 있다 — ' +
      '① 유도성 질문(`"누가 이길 것 같아?"`) ② 입력 검증 거부(욕설·과도한 길이) ' +
      '③ 생성된 답변에서 금지 표현 감지.\n\n' +
      '화면은 이 값으로 **"AI 가 답을 못 한 것"과 "답하지 않기로 한 것"을 구분**할 수 있다. ' +
      '승패 예측·확률 단정·추천 차단은 전부 AI 안에서 끝나고 BE 는 문자열을 옮기기만 한다.',
    example: false,
  })
  isGuardrailTriggered!: boolean;
}

/** 포트 타입과 필드가 1:1 이라 그대로 옮긴다. */
export function toAiAnswerDto(answer: AiAnswer): AiAnswerDto {
  return { ...answer };
}

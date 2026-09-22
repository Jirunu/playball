/**
 * @file ai-question.request.dto.ts
 * @description 경기 정보 질의응답 요청 DTO.
 */

import { ApiProperty } from '@nestjs/swagger';
import { IsString, Length } from 'class-validator';

/**
 * 질의응답 요청 (S15P21A503-182).
 *
 * ## 50자는 사양이고, 혼자 움직이지 않는다 (S15P21A503-860)
 *
 * 처음에는 여기에 1000자를 두고 **AI 의 검증 규칙을 복제하지 않는다**는 원칙을 세웠었다
 * (S15P21A503-182). AI 가 `guardrails/input_filter.py` 의 `MAX_QUESTION_LENGTH` 를 넘는
 * 질문에 **200 + 안내 문구 + `isGuardrailTriggered: true`** 로 답하니, 그 구간은 400 대신
 * 친절한 안내로 답하게 두자는 것이었다. 그래서 1000자는 사양이 아니라 남용 방어였다.
 *
 * **그 결정이 뒤집혔다.** 길게 다 쓰고 보낸 뒤에야 거부당하는 것보다 애초에 못 넘기는 쪽이
 * 낫다는 판단이고, 그래서 **50자는 남용 방어가 아니라 사양**이다.
 *
 * ⚠️ **같은 값을 드는 자리가 셋이다** — 여기, AI 의 `MAX_QUESTION_LENGTH`, 화면의
 * `QUESTION_MAX_LENGTH`(S15P21A503-859). 하나만 움직이면 그 사이 구간이 생긴다. 여기가
 * 더 크면 AI 까지 갔다가 200 으로 돌아오고, 여기가 더 작으면 AI 가 답할 수 있는 질문을
 * 400 으로 끊는다.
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
    maxLength: 50,
  })
  @IsString()
  @Length(1, 50, { message: 'question 은 1~50자여야 합니다.' })
  question!: string;
}

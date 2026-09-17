/**
 * @file comment-event-id.param.dto.ts
 * @description 댓글 목록·작성 경로의 이벤트 ID 파라미터 DTO.
 */

import { ApiProperty } from '@nestjs/swagger';
import { Matches } from 'class-validator';

/**
 * `betting-events/{eventId}/comments` 의 경로 파라미터 (S15P21A503-723).
 *
 * `BettingEventIdParamDto` 와 같은 규칙이고 이름만 다르다 — **모듈 간 import 가 막혀 있어**
 * (`.dependency-cruiser.cjs` 의 `no-cross-module-import`) 재사용할 수 없다.
 * `DEFAULT_SIZE` · `MAX_SIZE` 를 모듈마다 따로 선언하는 것과 같은 이유다.
 *
 * 형식 검사를 여기서 끝낸다 — `BigInt('abc')` 는 `SyntaxError` 를 던지고, 그것이 서비스까지
 * 흘러가면 **잘못된 입력이 500 으로 나간다**(`codes.ts` 의 `BigInt('seed-1')` 기록).
 */
export class CommentEventIdParamDto {
  @ApiProperty({
    description:
      '댓글을 달 베팅 이벤트 ID. **앞자리 0 이 없는 양의 정수 문자열**이다.',
    example: '12',
  })
  @Matches(/^[1-9]\d*$/, {
    message: 'eventId 는 앞자리 0 이 없는 양의 정수여야 합니다.',
  })
  eventId!: string;
}

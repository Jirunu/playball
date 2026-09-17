/**
 * @file comment-id.param.dto.ts
 * @description 댓글 삭제 경로의 댓글 ID 파라미터 DTO.
 */

import { ApiProperty } from '@nestjs/swagger';
import { Matches } from 'class-validator';

/**
 * `DELETE /comments/{commentId}` 의 경로 파라미터 (S15P21A503-723).
 *
 * **삭제가 이벤트 하위가 아니라 최상위인 이유**는 댓글 id 가 전역 유일해서다 — 경로에
 * `eventId` 를 끼워도 검증에 쓰이지 않는 장식이 된다. 베팅·수령이 `/betting-events/{id}/bets`
 * 가 아니라 최상위로 나간 것과 같은 판단이다 (`api_convention` §1).
 */
export class CommentIdParamDto {
  @ApiProperty({
    description: '삭제할 댓글 ID. **앞자리 0 이 없는 양의 정수 문자열**이다.',
    example: '1025',
  })
  @Matches(/^[1-9]\d*$/, {
    message: 'commentId 는 앞자리 0 이 없는 양의 정수여야 합니다.',
  })
  commentId!: string;
}

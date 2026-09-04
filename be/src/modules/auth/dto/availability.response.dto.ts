/**
 * @file availability.response.dto.ts
 * @description 가입 필드 중복 확인 응답 DTO.
 */

import { ApiProperty } from '@nestjs/swagger';

/**
 * 가입 필드 중복 확인 응답 DTO.
 */
export class AvailabilityResponseDto {
  @ApiProperty({
    description:
      '사용 가능하면 true. 최종 중복 판정은 가입 시 DB UNIQUE 제약이 담당한다 — ' +
      '확인과 가입 사이에 다른 사람이 같은 값으로 가입할 수 있기 때문이다.',
    example: true,
  })
  available!: boolean;
}

/**
 * @file health.response.dto.ts
 * @description 헬스체크 성공 응답 DTO.
 */

import { ApiProperty } from '@nestjs/swagger';

/**
 * 헬스체크 성공 응답 DTO.
 */
export class HealthResponseDto {
  @ApiProperty({
    description: 'DB 연결 확인 결과. 실패하면 이 응답이 아니라 5xx 가 나간다.',
    example: 'ok',
  })
  db!: 'ok';
}

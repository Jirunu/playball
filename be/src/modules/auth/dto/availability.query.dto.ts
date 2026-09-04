/**
 * @file availability.query.dto.ts
 * @description 가입 필드 중복 확인 요청 쿼리 DTO.
 * 로그인 ID 및 닉네임의 사용 가능 여부를 검증한다.
 */

import { ApiProperty } from '@nestjs/swagger';
import { IsIn, IsNotEmpty, IsString } from 'class-validator';

/**
 * 중복 확인 허용 필드 목록.
 */
export const AVAILABILITY_FIELDS = ['loginId', 'nickname'] as const;
export type AvailabilityField = (typeof AVAILABILITY_FIELDS)[number];

/**
 * 중복 확인 요청 쿼리 DTO.
 */
export class AvailabilityQueryDto {
  @ApiProperty({
    description: '중복을 확인할 필드',
    enum: AVAILABILITY_FIELDS,
    example: 'loginId',
  })
  @IsIn([...AVAILABILITY_FIELDS])
  field!: AvailabilityField;

  @ApiProperty({
    description:
      '확인할 값. 대소문자를 구분한다 — 가입 시 DB UNIQUE 판정과 같은 기준이어야 한다.',
    example: 'user01',
  })
  @IsString()
  @IsNotEmpty()
  value!: string;
}

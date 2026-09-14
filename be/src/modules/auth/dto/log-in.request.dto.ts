/**
 * @file log-in.request.dto.ts
 * @description 사용자 로그인 요청 DTO.
 * 로그인 ID 및 비밀번호 입력을 검증한다.
 */

import { ApiProperty } from '@nestjs/swagger';
import { IsNotEmpty, IsString } from 'class-validator';

/**
 * 로그인 요청 DTO.
 * 비밀번호 복잡도 규칙은 향후 정책 변경 시 기존 계정 로그인 차단을 방지하기 위해 가입 시점에만 적용하며,
 * 로그인 요청에서는 비어 있지 않은 문자열 여부만 검증한다.
 */
export class LogInRequestDto {
  @ApiProperty({
    description: '로그인 아이디. 대소문자를 구분한다',
    example: 'user01',
  })
  @IsString()
  @IsNotEmpty()
  loginId!: string;

  @ApiProperty({
    description:
      '평문 비밀번호. **길이·복잡도를 검사하지 않는다** — 규칙을 강화해도 기존 계정이 로그인할 수 있어야 한다.',
    example: 'password1234!',
  })
  @IsString()
  @IsNotEmpty()
  password!: string;
}

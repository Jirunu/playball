/**
 * @file log-in.response.dto.ts
 * @description 사용자 로그인 응답 DTO.
 * 로그인 성공 시 사용자 기본 정보와 JWT 액세스 토큰을 반환한다.
 */

import { ApiProperty } from '@nestjs/swagger';
import { AuthUserDto } from './auth-user.dto';

/**
 * 로그인 성공 응답 DTO.
 * JWT 액세스 토큰은 응답 바디로 전달되며, 클라이언트는 Authorization Bearer 헤더로 전달한다.
 */
export class LogInResponseDto {
  @ApiProperty({
    type: AuthUserDto,
    description: '로그인한 사용자. 가입 응답과 같은 네 필드다',
  })
  user!: AuthUserDto;

  @ApiProperty({
    description:
      'JWT 액세스 토큰. 만료 7일이며 갱신 수단이 없다 — 만료되면 다시 로그인한다. ' +
      '**로그아웃하면 만료 전이라도 무효가 된다**(모든 기기 공통).',
    example:
      'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiI3In0.c2lnbmF0dXJl',
  })
  accessToken!: string;
}

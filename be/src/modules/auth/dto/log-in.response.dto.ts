import { ApiProperty } from '@nestjs/swagger';
import { AuthUserDto } from './auth-user.dto';

/**
 * 로그인 결과 (Slice 0.1.5).
 *
 * 프론트의 `parseLogInResult` 가 요구하는 모양 그대로다 —
 * `{ user: AuthUser, accessToken: string }` (`fe/src/features/auth/api/authApi.ts`).
 *
 * **토큰을 쿠키가 아니라 응답 바디로 내려준다.** 리프레시 토큰을 두지 않기로 확정되어
 * httpOnly 쿠키가 필요 없어졌고, 프론트는 이 값을 저장했다가 `Authorization: Bearer` 로
 * 다시 보낸다(`fe/src/app/api/client.ts`).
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

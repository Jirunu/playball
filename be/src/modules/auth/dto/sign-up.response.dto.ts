import { ApiProperty } from '@nestjs/swagger';

/**
 * 가입 결과.
 *
 * 프론트의 `parseAuthUser` 가 요구하는 네 필드다(`fe/src/features/auth/api/authApi.ts`).
 * **액세스 토큰은 없다** — `authApi.signUp` 의 반환 타입이 `AuthUser` 이고 `LogInResult` 가
 * 아니다. 가입 직후 로그인 화면으로 보내는 흐름이고, 토큰 발급은 로그인(170)이 한다.
 *
 * 비밀번호 해시·이메일·전화번호는 담지 않는다. 가입 응답이 알려 줄 이유가 없다.
 */
export class SignUpResponseDto {
  @ApiProperty({
    description:
      '생성된 유저 ID. **문자열이다** — BIGINT 라 JSON number 로 내보내면 정밀도를 잃는다.',
    example: '7',
  })
  userId!: string;

  @ApiProperty({ description: '표시 이름', example: '유저06' })
  nickname!: string;

  @ApiProperty({
    description: '바인딩된 지갑 주소. **항상 소문자로 저장·반환한다.**',
    example: '0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266',
  })
  walletAddress!: string;

  @ApiProperty({
    description: '권한. 가입은 항상 USER 다 — 요청으로 지정할 수 없다.',
    enum: ['USER', 'ADMIN'],
    example: 'USER',
  })
  role!: string;
}

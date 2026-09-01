import { ApiProperty } from '@nestjs/swagger';

/**
 * 프론트가 "로그인한 사용자" 로 아는 네 필드.
 *
 * 원본은 `fe/src/features/auth/model/types.ts` 의 `AuthUser` 이고, 실제로 응답을 검사하는
 * 것은 `fe/src/features/auth/api/authApi.ts` 의 `parseAuthUser` 다. **넷 중 하나라도
 * 빠지거나 타입이 다르면 프론트가 `TypeError` 로 던진다.**
 *
 * ## 왜 클래스로 뽑았나 (S15P21A503-170)
 *
 * 가입 응답과 로그인 응답이 **같은 네 필드**를 돌려준다. 프론트도 같은 파서 하나로 읽는다.
 * 두 벌로 두면 한쪽만 고쳐졌을 때 파서가 한쪽에서만 깨지고, 그 사실은 그 화면을 열어 봐야 안다.
 *
 * 로그인(170)이 두 번째 사용처가 되면서 뽑았다. 가입 응답(`SignUpResponseDto`)이 이것을
 * 상속한다 — 필드는 그대로이고 이름과 문서만 자기 것을 갖는다.
 */
export class AuthUserDto {
  @ApiProperty({
    description:
      '유저 ID. **문자열이다** — BIGINT 라 JSON number 로 내보내면 정밀도를 잃는다.',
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
    description: '권한',
    enum: ['USER', 'ADMIN'],
    example: 'USER',
  })
  role!: string;
}

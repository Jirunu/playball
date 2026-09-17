/**
 * @file auth-user.dto.ts
 * @description 인증된 사용자 기본 정보 DTO.
 * 회원가입 및 로그인 응답에서 공통으로 사용되는 사용자 프로필 기본 정보를 정의한다.
 */

import { ApiProperty } from '@nestjs/swagger';
import { USER_ROLES } from '@app/shared';

/**
 * 인증 성공 시 반환되는 사용자 기본 정보 DTO.
 * 프론트엔드 인증 파서(`parseAuthUser`)와 필드 구성 및 타입이 엄격히 일치해야 한다.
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
    enum: USER_ROLES,
    example: 'USER',
  })
  role!: string;
}

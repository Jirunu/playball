import { ApiProperty } from '@nestjs/swagger';
import { IsNotEmpty, IsString } from 'class-validator';

/**
 * 로그인 요청 (Slice 0.1.5).
 *
 * 필드는 프론트의 `LogInRequest` 그대로다 (`fe/src/features/auth/model/types.ts`).
 *
 * ## ⚠️ 가입(`SignUpRequestDto`)의 비밀번호 규칙을 여기 복사하지 않는다
 *
 * 가입은 8자·영문·숫자를 요구한다. **로그인에 같은 규칙을 걸면 안 된다.**
 * 규칙을 나중에 강화하는 순간(예: 특수문자 필수) 그 전에 가입한 사람들이 전부
 * **비밀번호가 맞는데도 400 으로 막힌다.** 검증에 걸려 해시 비교까지 가지도 못한다.
 *
 * 로그인이 물어야 하는 것은 "규칙에 맞는 값인가" 가 아니라 "저장된 해시와 맞는가" 뿐이다.
 * 그래서 비어 있지 않은 문자열까지만 본다.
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

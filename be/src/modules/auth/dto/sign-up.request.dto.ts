import { ApiProperty } from '@nestjs/swagger';
import {
  IsEmail,
  IsEthereumAddress,
  IsNotEmpty,
  IsString,
  Length,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';

/**
 * 회원가입 요청 (Slice 0.1.4).
 *
 * 필드 이름과 개수는 프론트가 이미 확정했다 — `fe/src/features/auth/model/types.ts` 의
 * `SignUpRequest` 그대로다. 여기 없는 필드는 전역 `ValidationPipe` 의
 * `forbidNonWhitelisted` 가 400 으로 막는다.
 *
 * **`role` 을 받지 않는 것이 그 규칙의 첫 수혜다.** 받았다면 아무나 `ADMIN` 으로 가입한다.
 * `pointBalance`·`mileageBalance` 도 마찬가지로 받지 않는다 — 스키마 기본값 0 이다.
 *
 * 길이 제한은 **화면이 아니라 DB 컬럼**을 기준으로 잡았다. 프론트 검증을 믿고 생략하면
 * 컬럼을 넘는 값이 들어와 Prisma 가 던지고, 그건 유저에게 500 으로 보인다.
 */
export class SignUpRequestDto {
  @ApiProperty({
    description: '로그인 아이디. 대소문자를 구분한다',
    example: 'user06',
  })
  @IsString()
  @Length(1, 50)
  loginId!: string;

  @ApiProperty({
    description:
      '평문 비밀번호. **서버는 scrypt 해시만 저장한다.** 8자 이상이며 영문과 숫자를 각각 하나 이상 포함한다.',
    example: 'password1234!',
  })
  @IsString()
  // 상한을 두지 않는다. scrypt 는 입력 길이와 무관하게 64바이트를 내놓고,
  // 저장 문자열은 항상 약 145자라 VarChar(255) 안에 들어온다.
  @MinLength(8)
  @Matches(/[A-Za-z]/, { message: 'password must contain a letter' })
  @Matches(/[0-9]/, { message: 'password must contain a number' })
  password!: string;

  @ApiProperty({ description: '표시 이름', example: '유저06' })
  @IsString()
  @Length(1, 50)
  nickname!: string;

  @ApiProperty({ description: '주소', example: '서울특별시 송파구 올림픽로 6' })
  @IsString()
  @Length(1, 255)
  address!: string;

  @ApiProperty({
    description: '이메일. 연락처 성격이라 인증하지 않고 UNIQUE 도 아니다',
    example: 'user06@example.com',
  })
  @IsEmail()
  @MaxLength(100)
  email!: string;

  @ApiProperty({ description: '전화번호', example: '010-1111-0006' })
  @IsString()
  @Length(1, 20)
  phone!: string;

  @ApiProperty({
    description:
      '바인딩할 지갑 주소. 대소문자가 섞여 있어도 되고 서버가 소문자로 맞춰 저장한다. ' +
      '**가입 후에는 바꿀 수 없다.**',
    example: '0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266',
  })
  @IsEthereumAddress()
  walletAddress!: string;

  @ApiProperty({
    description:
      '`POST /auth/wallet-nonce` 로 발급받은 논스를 그대로. 서버가 저장하지 않으므로 이 값 자체가 발급 근거다.',
    example:
      'Zm9vYmFyYmF6cXV1eA.1767225600.qmY3xk1Hs0Q9c7VJr2bN4tLpWgKdXe8ZaSfMuOiTyRc',
  })
  // 형식(`<random>.<exp>.<mac>`)을 여기서 검사하지 않는다. 논스 형식을 아는 곳을
  // wallet-challenge.ts 한 곳으로 유지하기 위해서다 — 두 곳이 되면 한쪽만 바뀐다.
  @IsString()
  @IsNotEmpty()
  nonce!: string;

  @ApiProperty({
    description:
      '논스 응답의 `message` 에 대한 개인 서명. 서버가 서명자 주소를 복구해 walletAddress 와 대조한다.',
    example: '0x' + 'a'.repeat(130),
  })
  // 길이·형식 판정은 ethers 의 verifyMessage 가 한다. 여기서 정규식을 겹치면
  // "서명이 틀렸다" 는 판정이 두 곳에서 나와 에러 코드가 갈린다.
  @IsString()
  @IsNotEmpty()
  walletSignature!: string;
}

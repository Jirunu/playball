/**
 * @file sign-up.request.dto.ts
 * @description 사용자 회원가입 요청 DTO.
 * 기본 회원 정보 및 지갑 소유권 서명 검증 입력을 정의한다.
 */

import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { CONSENT_VERSIONS, KBO_TEAMS } from '@app/shared';
import {
  IsEmail,
  IsEthereumAddress,
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  Length,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';

/**
 * `@IsIn` 과 Swagger `enum` 이 **같은 목록**을 보게 묶어 둔다. 둘이 갈라지면 문서가
 * 허용한다고 말하는 값이 400 이 되거나 그 반대가 된다.
 */
const KBO_TEAM_CODES = KBO_TEAMS.map((team) => team.code);

/**
 * 회원가입 요청 DTO.
 * 권한(`role`) 및 잔액 필드는 임의 조작 방지를 위해 요청 바디에서 제외되며 스키마 기본값이 적용된다.
 */
export class SignUpRequestDto {
  /*
    사용 금지어 검사는 **여기가 아니라 서비스에 있다** (S15P21A503-861,
    `common/moderation/restricted-name.ts`). 데코레이터로 두면 `VALIDATION_FAILED` 로
    뭉개지는데, 길이 위반과 달리 **사용자가 무엇을 고쳐야 할지 모르는 거절**이라 화면이
    다르게 대응해야 한다 — 댓글 클린봇이 코드를 가른 이유와 같다.
  */
  @ApiProperty({
    description:
      '로그인 아이디. 대소문자를 구분한다. ' +
      '운영 주체 사칭어(`admin*`)·욕설이면 **400 `USER_NAME_NOT_ALLOWED`** 다',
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

  @ApiProperty({
    description:
      '표시 이름. `loginId` 와 같은 사용 금지어 규칙을 받는다 — ' +
      '걸리면 **400 `USER_NAME_NOT_ALLOWED`** 다',
    example: '유저06',
  })
  @IsString()
  @Length(1, 50)
  nickname!: string;

  /*
    🔴 **이 `@IsIn` 이 구단 오타를 막는 유일한 지점이다** (S15P21A503-619).

    `schema.prisma` 의 `supportedTeam` 주석대로 teams 테이블을 두지 않기로 해서 **FK 도
    CHECK 도 없다** — DB 는 `'엘지'` 든 `'LG트윈스'` 든 그대로 받는다. 그렇게 저장되면
    화면이 코드를 못 찾아 **아무것도 못 그리는데 오류는 나지 않는다.**

    타입을 `KboTeamCode` 로 좁히지 않는다. 좁히면 *"데코레이터를 지워도 타입이 막아 주겠지"*
    라는 착각이 생기는데, 런타임에 실제로 막는 것은 `@IsIn` 하나뿐이다.

    ⚠️ 빈 문자열은 400 이다 — 목록에 없어서 `@IsIn` 에 걸린다. `address` 와 같은 규칙이다.
    `null` 은 201 이고 미선택으로 저장된다 — 가입 시점에는 지울 값이 없어 "안 보냄" 과
    뜻이 같기 때문이다. `PATCH`(S15P21A503-665)는 `null` 이 "지운다" 라 사정이 다르다.
  */
  @ApiPropertyOptional({
    description:
      '응원 구단 코드. 보내지 않아도 된다 — 보내지 않으면 미선택(NULL)이다',
    enum: KBO_TEAM_CODES,
    example: 'LG',
  })
  @IsOptional()
  @IsIn(KBO_TEAM_CODES, {
    message: 'supportedTeam must be one of KBO team codes',
  })
  supportedTeam?: string;

  /*
    🔴 **주소만 선택 입력이다** (S15P21A503-651). 가입 화면이 주소를 묻지 않기로 했다.
    이메일·전화번호는 계속 필수다 — 정책상 빠진 것은 주소뿐이다.

    🔴 **키를 빼고 보내야 한다. 빈 문자열은 400 이다** — `@Length(1, 255)` 를 그대로 두었기
    때문이다. 보낸 경우의 검사를 느슨하게 만들 이유가 없어서 남겼다.

    받지 않으면 `undefined` 로 서비스에 닿고, Prisma 가 INSERT 에서 그 칸을 생략해 NULL 이
    들어간다(컬럼이 nullable 이다). 나중에 채우는 경로는 `PATCH /users/{userId}` 다
    (S15P21A503-621).
  */
  @ApiPropertyOptional({
    description: '주소. 보내지 않아도 된다 — 보내면 그대로 저장한다',
    example: '서울특별시 송파구 올림픽로 6',
  })
  @IsOptional()
  @IsString()
  @Length(1, 255)
  address?: string;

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

  /*
    🔴 **동의를 불리언이 아니라 "동의한 버전" 으로 받는다** (S15P21A503-722).

    불리언이면 서버가 현재 버전을 찍게 되는데, 그러면 *"FE 가 구버전 약관을 띄운 채 동의를
    받았다"* 가 **신버전 동의로 기록된다.** 배포가 어긋난 순간부터 조용히 틀린 기록이 쌓이고,
    그 기록은 나중에 되짚어도 틀렸다는 것을 알 수 없다. 버전을 받으면 그 경우가 400 이다.

    `@IsIn` 에 **현재 버전 하나만** 넣는다. 구버전 동의를 받아 줄 이유가 없다 — 지금 띄운
    약관이 정본이고, 구버전이 올라온다는 것은 FE 가 낡았다는 뜻이다.

    ⚠️ 이 목록은 `KBO_TEAM_CODES` 와 마찬가지로 **클래스 로드 시점에 굳는다.**
    `CONSENT_VERSIONS` 를 올리면 서버를 다시 띄워야 반영된다.

    ⚠️ 배열(`consents: [{type, version}]`)로 받지 않는다. 필수 항목이 2개로 고정인데
    `@ValidateNested` + 누락 항목 검사를 서비스에 따로 두는 것은 과하다. 항목이 늘면
    필드가 는다.
  */
  @ApiProperty({
    description:
      '동의한 **이용약관** 버전. 현재 버전만 허용한다 — 구버전을 보내면 400 이다.',
    enum: [CONSENT_VERSIONS.TERMS_OF_SERVICE],
    example: CONSENT_VERSIONS.TERMS_OF_SERVICE,
  })
  @IsIn([CONSENT_VERSIONS.TERMS_OF_SERVICE], {
    message: 'agreedTermsVersion must be the current terms version',
  })
  agreedTermsVersion!: string;

  @ApiProperty({
    description:
      '동의한 **개인정보 수집·이용** 버전. 현재 버전만 허용한다 — 구버전을 보내면 400 이다.',
    enum: [CONSENT_VERSIONS.PRIVACY_COLLECTION],
    example: CONSENT_VERSIONS.PRIVACY_COLLECTION,
  })
  @IsIn([CONSENT_VERSIONS.PRIVACY_COLLECTION], {
    message: 'agreedPrivacyVersion must be the current privacy policy version',
  })
  agreedPrivacyVersion!: string;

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

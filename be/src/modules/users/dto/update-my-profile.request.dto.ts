/**
 * @file update-my-profile.request.dto.ts
 * @description 내 정보 수정 요청 DTO (S15P21A503-621).
 * 연락처 성격의 네 필드만 받으며, 보낸 필드만 바꾸는 부분 수정 계약을 정의한다.
 */

import { ApiPropertyOptional } from '@nestjs/swagger';
import { KBO_TEAMS } from '@app/shared';
import {
  IsEmail,
  IsIn,
  IsOptional,
  IsString,
  Length,
  MaxLength,
} from 'class-validator';

/**
 * 내 정보 수정 요청 DTO.
 *
 * ## 다섯 칸뿐이다 — 나머지는 **받지 않는 것**이 방어다
 *
 * `walletAddress` · `loginId` · `role` · 잔액 네 칸은 여기에 없다. 전역
 * `ValidationPipe` 가 `whitelist` + `forbidNonWhitelisted` 로 서 있어
 * (`bootstrap.ts`), **DTO 에 없는 키가 오면 그 자체로 400** 이다. 서비스에 별도
 * 방어 코드를 두지 않는 이유가 그것이다 — 일어날 수 없는 상황에 예외 처리를 넣으면
 * 진짜 방어선이 어디인지 흐려진다.
 *
 * 🔴 **그래서 이 방어는 전역 설정 한 줄에 매달려 있다.** `forbidNonWhitelisted` 가
 * 꺼지면 조용히 뚫린다. `be/test/profile-update.e2e-spec.ts` 가 지갑 주소를 실어
 * 보내 400 이 나오는 것을 고정한다.
 *
 * ## 규칙이 가입 DTO 와 두 벌이다
 *
 * 길이 상한은 `schema.prisma` 의 `VarChar` 에서 온 값이라
 * `modules/auth/dto/sign-up.request.dto.ts` 와 같아야 한다. 숫자 네 개를 위해 상수
 * 모듈을 만들지 않는 대신 양쪽에 서로를 가리키는 주석을 둔다 —
 * **컬럼 길이를 바꾸려면 스키마 · 가입 · 수정 셋을 함께 고친다.**
 */
/**
 * `@IsIn` 과 Swagger `enum` 이 **같은 목록**을 보게 묶어 둔다.
 *
 * ⚠️ `modules/auth/dto/sign-up.request.dto.ts` 에 같은 상수가 있다. 공용 자리로
 * 올리지 않은 것은 `depcruise` 가 `modules/` 간 import 를 막기 때문이고, 지금은
 * 양쪽 두 줄이라 공용 모듈을 만드는 비용이 더 크다 — **구단 목록이 바뀌면
 * `@app/shared` 한 곳만 고치면 되므로** 갈라질 값이 아니다.
 */
const KBO_TEAM_CODES = KBO_TEAMS.map((team) => team.code);

export class UpdateMyProfileRequestDto {
  @ApiPropertyOptional({
    description:
      '표시 이름. **UNIQUE 라 다른 사람이 쓰는 값이면 409 다.** 자기 것을 그대로 다시 보내는 것은 통과한다. ' +
      '가입과 같은 사용 금지어 규칙을 받는다 — 걸리면 **400 `USER_NAME_NOT_ALLOWED`** 다 ' +
      '(S15P21A503-861). 입구만 지키면 가입 뒤에 바꿔 버리면 그만이라 이 경로에도 같은 문이 선다.',
    example: '유저06',
  })
  @IsOptional()
  @IsString()
  // `VarChar(50)`. 가입 DTO 의 `nickname` 과 같은 규칙이다.
  @Length(1, 50)
  nickname?: string;

  /*
    🔴 **이 칸만 `null` 이 유효한 값이다** (S15P21A503-665).

    나머지 네 칸은 `NOT NULL` 이라 "안 보냄" 만 뜻이 있는데, 구단은 **지울 수 있어야** 한다.
    `@IsOptional()` 이 `undefined` 와 `null` 을 둘 다 통과시키는 것이 다른 칸에서는 무해한
    부작용이지만 여기서는 **기능**이다. 가르는 일은 Prisma 가 한다 — `undefined` 인 칸은
    UPDATE 에서 생략하고 `null` 은 명시적으로 쓴다.

    ⚠️ 빈 문자열은 400 이다. 목록에 없어서 `@IsIn` 에 걸린다 — **지움은 `null` 로만**
    가능해야 한다. 둘이 같아지면 화면이 빈 폼을 제출했을 때 구단이 조용히 지워진다.

    `@IsIn` 이 필요한 이유는 가입(S15P21A503-619)과 같다. DB 에 FK 도 CHECK 도 없어서
    **입구가 유일한 방어선**이고, 수정 경로에도 같은 문이 서야 한다.
  */
  @ApiPropertyOptional({
    description:
      '응원 구단 코드. 보내지 않으면 그대로 두고, `null` 을 보내면 **지운다**',
    enum: KBO_TEAM_CODES,
    nullable: true,
    example: 'LG',
  })
  @IsOptional()
  @IsIn(KBO_TEAM_CODES, {
    message: 'supportedTeam must be one of KBO team codes',
  })
  supportedTeam?: string | null;

  @ApiPropertyOptional({
    description: '배송지. 경품 발송이 이 값을 쓴다.',
    example: '서울특별시 강남구 테헤란로 212',
  })
  @IsOptional()
  @IsString()
  // `VarChar(255)`. 가입 DTO 의 `address` 와 같은 규칙이다.
  @Length(1, 255)
  address?: string;

  @ApiPropertyOptional({
    description:
      '연락처 이메일. **인증하지 않으며 UNIQUE 도 아니다** — 중복돼도 통과한다.',
    example: 'user06@example.com',
  })
  @IsOptional()
  @IsEmail()
  // `VarChar(100)`. 가입 DTO 의 `email` 과 같은 규칙이다.
  @MaxLength(100)
  email?: string;

  @ApiPropertyOptional({
    description:
      '연락처 전화번호. **형식을 검사하지 않는다** — 가입(`SignUpRequestDto`)이 길이만 보므로 맞췄다. 여기서만 정규식을 걸면 가입은 통과하는데 수정은 막히는 값이 생긴다.',
    example: '010-1234-5678',
  })
  @IsOptional()
  @IsString()
  // `VarChar(20)`. 가입 DTO 의 `phone` 과 같은 규칙이다.
  @Length(1, 20)
  phone?: string;

  /*
    프로필 사진으로 쓸 **카드 이미지의 CID** (S15P21A503-832).

    위 `supportedTeam` 과 **같은 규칙이다** — `undefined` 는 "안 바꿈", `null` 은 "해제".
    `@IsOptional()` 이 둘 다 통과시키고 가르는 일은 Prisma 가 한다.

    🔴 **형식만 보는 문이다. "내 카드인가" 는 여기서 못 막는다** — 그 판정에는 DB 가
    필요하고, 서비스가 환불과의 경합까지 함께 다룬다(`users.service.ts` 의
    `updateWithOwnedImage`). 없는 CID 를 보내면 **422** 이지 400 이 아니다.

    ⚠️ 가입 DTO 에는 이 칸이 없다. 가입 시점에는 카드가 있을 수 없다.
  */
  @ApiPropertyOptional({
    description:
      '프로필 사진으로 쓸 **카드 이미지의 CID**. 보내지 않으면 그대로 두고, `null` 을 ' +
      '보내면 **해제한다**. 🔴 **URL 이 아니다** — 열람 URL 조립은 화면 몫이다. ' +
      '**그 사용자가 발행한 카드의 CID 여야 한다** (아니면 422).',
    nullable: true,
    example: 'bafkreibm6jg3ux5qumhcn2b3flc3tyu6dmlb4xa7u5bf44yegnrjhc4yeq',
  })
  @IsOptional()
  @IsString()
  // `VarChar(100)`. `nft_mints.imageCid` 와 같은 폭이라 그쪽이 바뀌면 함께 고친다.
  @Length(1, 100)
  profileImageCid?: string | null;
}

/**
 * @file my-profile.response.dto.ts
 * @description 사용자 마이페이지 프로필 상세 조회 응답 DTO.
 * 기본 계정 정보, 지갑 주소, 배송지/연락처 및 포인트/마일리지 잔액 정보를 제공한다.
 */

import { ApiProperty } from '@nestjs/swagger';
import { KBO_TEAMS, USER_ROLES } from '@app/shared';

/**
 * 마이페이지 내 프로필 조회 응답 DTO.
 * 프론트엔드 파서(`parseMyProfile`) 규격과 엄격히 일치해야 하며, 포인트 및 마일리지는 BigInt 정밀도 보존을 위해 문자열로 직렬화된다.
 */
export class MyProfileResponseDto {
  @ApiProperty({
    description:
      '유저 ID. **문자열이다** — BIGINT 라 JSON number 로 내보내면 정밀도를 잃는다.',
    example: '7',
  })
  userId!: string;

  @ApiProperty({ description: '표시 이름', example: '유저06' })
  nickname!: string;

  @ApiProperty({
    description:
      '가입 때 바인딩된 지갑 주소. **항상 소문자이며 교체할 수 없다** — 변경 엔드포인트를 두지 않는 것이 그 강제 수단이다.',
    example: '0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266',
  })
  walletAddress!: string;

  @ApiProperty({
    description: '권한',
    enum: USER_ROLES,
    example: 'USER',
  })
  role!: string;

  @ApiProperty({
    description:
      '응원 구단 코드. **고르지 않았으면 `null` 이다** — 빈 문자열로 내리지 않는다. ' +
      '구단 **이름은 싣지 않는다** — `@app/shared` 의 `KBO_TEAMS` 가 정본이라 ' +
      '서버가 되풀이하면 같은 값의 사본이 런타임에 둘이 된다 (S15P21A503-620).',
    // 바로 위 `role` 과 같은 선택이다 — 타입은 넓게, 유효값은 Swagger 로 알린다.
    // `schema.prisma` 의 `supportedTeam` 주석대로 DB 에 FK 도 CHECK 도 없어서,
    // `KboTeamCode` 로 좁히면 **DB 가 실제로 낼 수 있는 값을 거짓으로 말하게 된다.**
    enum: KBO_TEAMS.map((team) => team.code),
    nullable: true,
    example: 'LG',
  })
  supportedTeam!: string | null;

  /*
    🔴 **`address` 만 `null` 일 수 있다** (S15P21A503-651). 가입 단계에서 주소를 받지 않기로
    해서, 그 뒤에 가입한 회원은 이 칸이 비어 있다. 이전 가입자·시드는 값이 그대로다.
    `email` · `phone` 은 계속 필수라 항상 문자열이다.

    ⚠️ 받는 쪽은 **빈 문자열이 아니라 `null`** 을 감당해야 한다. 프론트 `parseMyProfile` 은
    `typeof … !== 'string'` 이면 던지도록 돼 있어, 그대로 두면 주소 미입력 회원의
    마이페이지가 빈 값이 아니라 오류 화면이 된다 (S15P21A503-652 에서 함께 고친다).
  */
  @ApiProperty({
    description:
      '배송지. 인증 절차 없이 입력받은 값 그대로다. **미입력이면 `null` 이다** — ' +
      '가입 때 받지 않으므로 `PATCH /users/{userId}` 로 채우기 전까지 비어 있다.',
    example: '서울특별시 강남구 테헤란로 212',
    nullable: true,
  })
  address!: string | null;

  @ApiProperty({
    description: '연락처 이메일. **인증하지 않으며 UNIQUE 도 아니다.**',
    example: 'user06@example.com',
  })
  email!: string;

  @ApiProperty({ description: '연락처 전화번호', example: '010-1234-5678' })
  phone!: string;

  @ApiProperty({
    description:
      '포인트 잔액. **문자열이다** — BIGINT 이고 프론트도 문자열로만 받는다. ' +
      '가용 베팅액이다 — 잔액 네 칸에서 파생한다(S15P21A503-355). 신규 회원은 `"0"` 이다.',
    example: '12000',
  })
  pointBalance!: string;

  @ApiProperty({
    description:
      '마일리지 잔액. 포인트와 같은 이유로 문자열이다. 신규 회원은 `"0"` 이다.',
    example: '1200',
  })
  mileageBalance!: string;

  /*
    🔴 **URL 이 아니라 CID 다** (S15P21A503-832). 게이트웨이 주소를 실어 보내면 그것을
    바꿀 때 **이미 화면에 박힌 값들이 전부 죽는다.**

    화면은 이 CID 로 `GET /api/v1/nft-images/{cid}` 를 만들어 `<img src>` 에 넣고, 서버가
    302 로 게이트웨이에 넘긴다 (S15P21A503-854, `modules/nft/nft-images.controller.ts`).
    그래서 게이트웨이를 바꿔도 이 응답도 저장된 값도 손댈 것이 없다.

    ⚠️ 이 칸이 가리키는 카드가 **나중에 사라질 수 있다.** 환불(S15P21A503-762)이
    `nft_mints.imageCid` 를 비우면서 이 칸도 함께 비우므로 정상 경로에서는 갈라지지
    않지만, 받는 쪽은 게이트웨이 404 를 감당해야 한다(FE 는 기본 동그라미로 되돌린다).
  */
  @ApiProperty({
    description:
      '프로필 사진으로 쓰는 **카드 이미지의 CID**. **안 쓰면 `null` 이다** — ' +
      '발행한 카드가 없거나, 골랐다가 해제했거나, 발행이 되돌려진 경우다. ' +
      '🔴 **URL 이 아니다.** 이미지를 보여 줄 때는 이 CID 로 ' +
      '`GET /api/v1/nft-images/{cid}` 를 부른다.',
    nullable: true,
    example: 'bafkreibm6jg3ux5qumhcn2b3flc3tyu6dmlb4xa7u5bf44yegnrjhc4yeq',
  })
  profileImageCid!: string | null;
}

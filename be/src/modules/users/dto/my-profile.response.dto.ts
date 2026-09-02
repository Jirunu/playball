import { ApiProperty } from '@nestjs/swagger';

/**
 * 마이페이지가 보여주는 내 정보 (S15P21A503-172, Slice 0.1.8).
 *
 * ## 이 아홉 필드는 협의 대상이 아니다
 *
 * 프론트가 먼저 확정해 머지했다. 실제로 응답을 검사하는 것은
 * `fe/src/features/auth/api/authApi.ts` 의 `parseMyProfile` 이고, **아홉 중 하나라도
 * 빠지거나 타입이 다르면 `TypeError` 로 던져 마이페이지가 통째로 뜨지 않는다.**
 *
 * 특히 `pointBalance`·`mileageBalance` 를 `typeof value === 'string'` 으로 검사한다 —
 * 숫자로 내보내면 화면이 죽는다. 티켓의 완료 기준 *"잔액과 금액은 문자열로 직렬화한다"*
 * 가 이 검사와 같은 것을 말한다.
 *
 * ## 왜 `AuthUserDto` 를 상속하지 않나
 *
 * 앞의 네 필드가 `modules/auth/dto/auth-user.dto.ts` 와 같다. 그런데 상속하면
 * `modules/users/` 가 `modules/auth/` 를 import 하게 되고, **`no-cross-module-import`
 * 규칙에 걸린다**(`be/.dependency-cruiser.cjs`).
 *
 * 겹침을 없애려면 공통 DTO 를 `common/` 으로 내려야 하는데 지금은 하지 않는다 —
 * 쓰는 곳이 둘뿐이라, 셋째가 생길 때 옮기는 편이 근거가 분명하다. 그때까지는
 * **두 벌을 함께 고쳐야 한다는 것**이 이 주석의 요점이다.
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
    enum: ['USER', 'ADMIN'],
    example: 'USER',
  })
  role!: string;

  @ApiProperty({
    description: '배송지. 인증 절차 없이 가입 때 입력받은 값 그대로다.',
    example: '서울특별시 강남구 테헤란로 212',
  })
  address!: string;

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
      '표시용 선반영 값이며 원본은 체인의 `balanceOf` 다. 신규 회원은 `"0"` 이다.',
    example: '12000',
  })
  pointBalance!: string;

  @ApiProperty({
    description:
      '마일리지 잔액. 포인트와 같은 이유로 문자열이다. 신규 회원은 `"0"` 이다.',
    example: '1200',
  })
  mileageBalance!: string;
}

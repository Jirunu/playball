import { ApiProperty } from '@nestjs/swagger';

/**
 * EIP-712 서명 도메인. **컨트랙트의 `EIP712Domain` 과 글자 하나까지 같아야 한다.**
 */
export class ClaimSigningDomainDto {
  @ApiProperty({
    description: '컨트랙트의 도메인 이름',
    example: 'PredictionMarket',
  })
  name!: string;

  @ApiProperty({ description: '컨트랙트의 도메인 버전', example: '1' })
  version!: string;

  @ApiProperty({ description: '체인 ID', example: 31337 })
  chainId!: number;

  @ApiProperty({
    description:
      'PredictionMarket 컨트랙트 주소. **프론트가 따로 설정할 필요가 없다** — 이 값을 그대로 쓴다. ' +
      'mock 어댑터로 도는 로컬에서는 자리표시자 주소가 내려온다(체인이 없어 대조할 대상도 없다).',
    example: '0x0000000000000000000000000000000000000196',
  })
  verifyingContract!: string;
}

/**
 * 서명할 값. 필드 이름·순서가 컨트랙트의 `_CLAIM_TYPEHASH` 와 일대일로 맞는다.
 */
export class ClaimSigningMessageDto {
  @ApiProperty({
    description:
      '**온체인 이벤트 번호**(`chainEventId`). 요청에 넣은 DB 기본키와 다른 값이다 — ' +
      '체인은 우리 DB 를 모르고 자기 순서대로 번호를 매긴다. 서명에 들어가는 것은 이쪽이다.',
    example: '7',
  })
  eventId!: string;

  @ApiProperty({
    description:
      '수령하는 지갑. **토큰 주인의 바인딩 지갑이며 요청으로 받지 않는다.** 소문자다.',
    example: '0xabcdef0123456789abcdef0123456789abcdef01',
  })
  bettor!: string;

  @ApiProperty({
    description:
      '서명 재사용을 막는 논스. **서버가 발급한다.** 베팅과 같은 비트맵을 쓰며 순차일 필요가 없다. ' +
      '**접수 요청에 이 값을 그대로 되돌려 보내야 한다.**',
    example: '17320508075688772935',
  })
  nonce!: string;

  @ApiProperty({
    description:
      '서명 만료 시각. **유닉스 초 정수다** — ISO 문자열이 아니다. 지금부터 10분 뒤로 정해진다. ' +
      '**베팅과 달리 경기 마감을 상한으로 두지 않는다** — 이미 마감·정산된 경기라 그 값이 과거다.',
    example: 1767225600,
  })
  deadline!: number;
}

/**
 * 수령 서명 재료 발급 응답 (S15P21A503-196).
 *
 * ## 지갑에 그대로 넘길 수 있는 모양이다
 *
 * `eth_signTypedData_v4` 의 인자 규격 그대로다. 프론트가 조립하거나 값을 채워 넣을 곳이 없다.
 *
 * ## 이 응답은 아무것도 확정하지 않는다
 *
 * DB 에 저장되는 것이 없다. 받아 두고 서명하지 않아도 남는 것이 없다. 발급 시점의 검사는
 * **헛서명을 막기 위한 빠른 실패**이고, 진짜 판정은 접수와 체인이 한다.
 *
 * ## 금액이 없는 것에 주의
 *
 * `Claim` 구조체에 금액 필드가 없다 — 지급액은 컨트랙트가 풀에서 계산한다. 화면에 보여줄
 * 예상 수령액은 `GET /users/{userId}/claims` 의 `payoutAmount` 에서 얻는다.
 */
export class CreateClaimIntentResponseDto {
  @ApiProperty({
    description: '서명할 주 타입. 항상 `Claim` 이다.',
    example: 'Claim',
  })
  primaryType!: string;

  @ApiProperty({ type: ClaimSigningDomainDto })
  domain!: ClaimSigningDomainDto;

  @ApiProperty({
    description:
      'EIP-712 타입 정의. **`EIP712Domain` 이 포함돼 있다** — `eth_signTypedData_v4` 가 요구한다. ' +
      'ethers 의 `signTypedData` 를 쓴다면 그 항목만 빼야 한다(주 타입 추론이 모호해진다).',
    example: {
      EIP712Domain: [
        { name: 'name', type: 'string' },
        { name: 'version', type: 'string' },
        { name: 'chainId', type: 'uint256' },
        { name: 'verifyingContract', type: 'address' },
      ],
      Claim: [
        { name: 'eventId', type: 'uint256' },
        { name: 'bettor', type: 'address' },
        { name: 'nonce', type: 'uint256' },
        { name: 'deadline', type: 'uint64' },
      ],
    },
  })
  types!: Record<string, Array<{ name: string; type: string }>>;

  @ApiProperty({ type: ClaimSigningMessageDto })
  message!: ClaimSigningMessageDto;
}

import { ApiProperty } from '@nestjs/swagger';

/**
 * EIP-712 서명 도메인. **컨트랙트의 `EIP712Domain` 과 글자 하나까지 같아야 한다.**
 */
export class BetSigningDomainDto {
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
    example: '0x0000000000000000000000000000000000000185',
  })
  verifyingContract!: string;
}

/**
 * 서명할 값. 필드 이름·순서가 컨트랙트의 `_BET_TYPEHASH` 와 일대일로 맞는다.
 */
export class BetSigningMessageDto {
  @ApiProperty({
    description:
      '**온체인 이벤트 번호**(`chainEventId`). 요청에 넣은 DB 기본키와 다른 값이다 — ' +
      '체인은 우리 DB 를 모르고 자기 순서대로 번호를 매긴다. 서명에 들어가는 것은 이쪽이다.',
    example: '7',
  })
  eventId!: string;

  @ApiProperty({
    description:
      '베팅하는 지갑. **토큰 주인의 바인딩 지갑이며 요청으로 받지 않는다** — 남의 지갑으로 ' +
      '서명 재료를 받을 수 없다. 소문자다.',
    example: '0xabcdef0123456789abcdef0123456789abcdef01',
  })
  bettor!: string;

  @ApiProperty({ description: '선택지 번호. 요청값과 같다', example: 0 })
  optionIndex!: number;

  @ApiProperty({ description: '베팅 금액. 요청값과 같다', example: '10000' })
  amount!: string;

  @ApiProperty({
    description:
      '서명 재사용을 막는 논스. **서버가 발급한다.** 임의 uint64 를 10진 문자열로 준다 — ' +
      '컨트랙트가 비트맵으로 사용 여부만 판정하므로 순차일 필요가 없다. ' +
      '**접수 요청에 이 값을 그대로 되돌려 보내야 한다** (표기를 바꾸면 확정·거절 결과를 되짚지 못한다).',
    example: '17320508075688772935',
  })
  nonce!: string;

  @ApiProperty({
    description:
      '서명 만료 시각. **유닉스 초 정수다** — ISO 문자열이 아니다. 이 값 자체가 서명 대상이라 ' +
      '표기를 바꾸면 서명이 깨진다. `min(지금 + 10분, 온체인 마감)` 으로 정해진다.',
    example: 1767225600,
  })
  deadline!: number;
}

/**
 * 서명 재료 발급 응답 (S15P21A503-185).
 *
 * ## 지갑에 그대로 넘길 수 있는 모양이다
 *
 * `eth_signTypedData_v4` 의 인자 규격 그대로다. 프론트가 조립하거나 값을 채워 넣을 곳이 없다.
 *
 * ```js
 * const payload = await requestBetIntent(...)          // 이 응답
 * const signature = await provider.request({
 *   method: 'eth_signTypedData_v4',
 *   params: [address, JSON.stringify(payload)],
 * })
 * ```
 *
 * ## 이 응답은 아무것도 확정하지 않는다
 *
 * DB 에 저장되는 것이 없다. 받아 두고 서명하지 않아도 남는 것이 없고, 논스는 접수 시점에
 * 처음 기록된다. 발급 시점의 검사(마감·선택지·금액·중복·잔액)는 **헛서명을 막기 위한
 * 빠른 실패**이고, 진짜 판정은 접수와 체인이 한다.
 */
export class CreateBetIntentResponseDto {
  @ApiProperty({
    description: '서명할 주 타입. 항상 `Bet` 이다.',
    example: 'Bet',
  })
  primaryType!: string;

  @ApiProperty({ type: BetSigningDomainDto })
  domain!: BetSigningDomainDto;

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
      Bet: [
        { name: 'eventId', type: 'uint256' },
        { name: 'bettor', type: 'address' },
        { name: 'optionIndex', type: 'uint8' },
        { name: 'amount', type: 'uint256' },
        { name: 'nonce', type: 'uint256' },
        { name: 'deadline', type: 'uint64' },
      ],
    },
  })
  types!: Record<string, Array<{ name: string; type: string }>>;

  @ApiProperty({ type: BetSigningMessageDto })
  message!: BetSigningMessageDto;
}

import { ApiProperty } from '@nestjs/swagger';

/**
 * EIP-712 서명 도메인. **컨트랙트의 `EIP712Domain` 과 글자 하나까지 같아야 한다.**
 */
export class WithdrawSigningDomainDto {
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
    example: '0x0000000000000000000000000000000000000199',
  })
  verifyingContract!: string;
}

/**
 * 서명할 값. 필드 이름·순서가 컨트랙트의 `_WITHDRAW_TYPEHASH` 와 일대일로 맞는다.
 */
export class WithdrawSigningMessageDto {
  @ApiProperty({
    description:
      '인출하는 지갑. **토큰 주인의 바인딩 지갑이며 요청으로 받지 않는다.** 소문자다.\n\n' +
      '필드 이름이 `bettor` 가 아니라 `account` 인 것은 컨트랙트 `withdrawFor` 의 파라미터 ' +
      '이름이 그것이기 때문이다 — 이름이 달라지면 타입 문자열이 달라져 서명이 전부 거부된다.',
    example: '0xabcdef0123456789abcdef0123456789abcdef01',
  })
  account!: string;

  @ApiProperty({
    description:
      '소각할 포인트. 요청에 실어 보낸 값 그대로다. **접수 요청에도 같은 값을 보내야 한다** — ' +
      '서명 대상이라 다르면 서명자 복원이 깨진다.',
    example: '5000',
  })
  amount!: string;

  @ApiProperty({
    description:
      '서명 재사용을 막는 논스. **서버가 발급한다.** 베팅·수령과 같은 비트맵을 쓰며 순차일 ' +
      '필요가 없다. **접수 요청에 이 값을 그대로 되돌려 보내야 한다.**',
    example: '17320508075688772935',
  })
  nonce!: string;

  @ApiProperty({
    description:
      '서명 만료 시각. **유닉스 초 정수다** — ISO 문자열이 아니다. 지금부터 10분 뒤로 정해진다.',
    example: 1767225600,
  })
  deadline!: number;
}

/**
 * 인출 서명 재료 발급 응답 (S15P21A503-199).
 *
 * ## 지갑에 그대로 넘길 수 있는 모양이다
 *
 * `eth_signTypedData_v4` 의 인자 규격 그대로다. 프론트가 조립하거나 값을 채워 넣을 곳이 없다.
 *
 * ## 이 응답은 아무것도 확정하지 않는다
 *
 * DB 에 저장되는 것이 없고 **잔액도 예약도 아직 그대로다.** 예약은 접수
 * (`POST /point-transactions/withdrawals`) 시점에 일어난다. 발급 시점의 잔액 검사는
 * **헛서명을 막기 위한 빠른 실패**이고, 진짜 판정은 접수의 조건부 갱신이 한다.
 */
export class CreateWithdrawalIntentResponseDto {
  @ApiProperty({
    description: '서명할 주 타입. 항상 `Withdraw` 다.',
    example: 'Withdraw',
  })
  primaryType!: string;

  @ApiProperty({ type: WithdrawSigningDomainDto })
  domain!: WithdrawSigningDomainDto;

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
      Withdraw: [
        { name: 'account', type: 'address' },
        { name: 'amount', type: 'uint256' },
        { name: 'nonce', type: 'uint256' },
        { name: 'deadline', type: 'uint64' },
      ],
    },
  })
  types!: Record<string, Array<{ name: string; type: string }>>;

  @ApiProperty({ type: WithdrawSigningMessageDto })
  message!: WithdrawSigningMessageDto;
}

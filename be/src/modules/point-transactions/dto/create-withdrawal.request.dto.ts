import { ApiProperty } from '@nestjs/swagger';
import { IsInt, Matches, Max, Min } from 'class-validator';

/**
 * 인출 접수 요청 (Slice 1.8.1).
 *
 * ## `POST /point-transactions/withdrawals/intents` 가 준 값을 **그대로** 되돌려 보낸다
 *
 * `amount` · `nonce` · `deadline` 셋 다 서명 대상에 들어간 값이라 **한 글자라도 달라지면
 * 서명이 깨진다.** 다시 만들거나 표기를 바꾸지 않는다.
 *
 * ## 금액이 있다 — 수령 접수와 다른 점
 *
 * 서버는 이 값으로 서명자를 복원하고, **같은 값을 그대로** 체인에 보낸다. 둘이 갈라질 수
 * 없게 한 곳에서만 읽는다.
 */
export class CreateWithdrawalRequestDto {
  @ApiProperty({
    description:
      '인출할 포인트. 서명 재료 발급에 쓴 값과 **같아야 한다** — 서명 대상이라 다르면 400 이다.',
    example: '5000',
  })
  @Matches(/^[1-9][0-9]*$/, {
    message: 'amount 는 앞자리 0 이 없는 양의 정수여야 합니다.',
  })
  amount!: string;

  @ApiProperty({
    description:
      '서명 재료 발급 응답의 `message.nonce` **그대로**. 앞자리 0 도 `0x` 표기도 안 된다.\n\n' +
      '⚠️ **인출마다 새 값이어야 한다.** 수령은 이벤트당 한 번이라 컨트랙트가 별도 표식을 ' +
      '들고 있지만, 인출에는 그 상한이 없어 재사용을 막는 것이 이 논스뿐이다. 같은 값을 다시 ' +
      '보내면 체인이 `NonceAlreadyUsed` 로 되돌린다.',
    example: '17320508075688772935',
  })
  // 78자는 2^256-1 의 10진 자릿수다. 컨트랙트가 uint256 으로 받는다.
  @Matches(/^[1-9]\d{0,77}$/, {
    message: 'nonce 는 앞자리 0 이 없는 78자 이하의 10진 정수여야 합니다.',
  })
  nonce!: string;

  @ApiProperty({
    description:
      '서명 만료 시각. **유닉스 초 정수다**(ISO 문자열이 아니다) — 이 값 자체가 서명 대상이라 ' +
      '표기를 바꾸면 서명이 깨진다. 발급받은 값을 그대로 보낸다.',
    example: 1767225600,
  })
  @IsInt()
  @Min(1)
  // 컨트랙트의 deadline 이 uint64 다. Number.MAX_SAFE_INTEGER 를 넘기면 초->밀리초 환산에서
  // 정밀도를 잃는다.
  @Max(Number.MAX_SAFE_INTEGER)
  deadline!: number;

  @ApiProperty({
    description:
      '사용자가 만든 EIP-712 `Withdraw` 서명. `0x` + 130자 hex 다. ' +
      '서버가 서명자를 되뽑아 바인딩 지갑과 대조하고, 컨트랙트가 같은 계산을 한 번 더 한다.',
    example: '0x' + 'a'.repeat(130),
  })
  @Matches(/^0x[0-9a-fA-F]{130}$/, {
    message: 'signature 는 0x + 130자 hex 여야 합니다.',
  })
  signature!: string;
}

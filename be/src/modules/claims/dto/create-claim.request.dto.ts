import { ApiProperty } from '@nestjs/swagger';
import { IsInt, Matches, Max, Min } from 'class-validator';

/**
 * 수령 접수 요청 (Slice 1.7.1).
 *
 * ## `POST /claims/intents` 가 준 값을 **그대로** 되돌려 보낸다
 *
 * `nonce` · `deadline` 은 서명 대상에 들어간 값이라 **한 글자라도 달라지면 서명이 깨진다.**
 * 다시 만들거나 표기를 바꾸지 않는다.
 *
 * ## 금액이 없다
 *
 * 지급액은 컨트랙트가 풀에서 계산한다 — 사용자가 서명할 수 있는 값이 아니다. 베팅 접수에
 * `amount` 가 있었던 것은 그것이 사용자가 정하는 값이고, 빼면 릴레이어가 금액을 고쳐 걸 수
 * 있었기 때문이다. 수령에는 그 위험이 없다.
 */
export class CreateClaimRequestDto {
  @ApiProperty({
    description:
      '수령할 경기의 **DB 기본키**. 서명 재료를 받을 때 쓴 값과 같아야 한다.',
    example: '12',
  })
  @Matches(/^[1-9]\d*$/, {
    message: 'eventId 는 앞자리 0 이 없는 양의 정수여야 합니다.',
  })
  eventId!: string;

  @ApiProperty({
    description:
      '서명 재료 발급 응답의 `message.nonce` **그대로**. 앞자리 0 도 `0x` 표기도 안 된다.\n\n' +
      '⚠️ **베팅 논스와 같은 비트맵을 쓴다** — 계정별로 하나이고 흐름별로 나뉘지 않는다. ' +
      '다만 이 값은 DB 에 저장하지 않는다(베팅 논스 자리를 덮으면 확정·거절 조회가 깨진다).',
    example: '17320508075688772935',
  })
  // 78자는 2^256−1 의 10진 자릿수다. 컨트랙트가 uint256 으로 받는다.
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
  // 컨트랙트의 deadline 이 uint64 다. Number.MAX_SAFE_INTEGER 를 넘기면 초→밀리초 환산에서
  // 정밀도를 잃는다.
  @Max(Number.MAX_SAFE_INTEGER)
  deadline!: number;

  @ApiProperty({
    description:
      '사용자가 만든 EIP-712 `Claim` 서명. `0x` + 130자 hex 다. ' +
      '서버가 서명자를 되뽑아 바인딩 지갑과 대조하고, 컨트랙트가 같은 계산을 한 번 더 한다.',
    example: '0x' + 'a'.repeat(130),
  })
  @Matches(/^0x[0-9a-fA-F]{130}$/, {
    message: 'signature 는 0x + 130자 hex 여야 합니다.',
  })
  signature!: string;
}

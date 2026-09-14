import { ApiProperty } from '@nestjs/swagger';
import { IsInt, Matches, Max, Min } from 'class-validator';

/**
 * 베팅 접수 요청 (Slice 1.4.1~1.4.3).
 *
 * ## `POST /bets/intents` 가 준 값을 **그대로** 되돌려 보낸다
 *
 * `nonce` · `deadline` 은 서명 대상에 들어간 값이라 **한 글자라도 달라지면 서명이 깨진다.**
 * 다시 만들거나 형식을 바꾸지 않는다. 서버는 받은 값으로 서명을 검증한 뒤 그대로 저장하고,
 * 릴레이어가 그 값을 체인에 싣는다.
 *
 * ## 지갑 주소를 받지 않는다
 *
 * 서명자는 토큰 주인의 바인딩 지갑이어야 한다. 주소를 요청으로 받으면 매번 소유권을
 * 확인해야 하는데, 아예 받지 않으면 그 검사가 필요 없어진다(충전 API 와 같은 판단).
 *
 * 여기 없는 필드는 전역 `ValidationPipe` 의 `forbidNonWhitelisted` 가 400 으로 막는다.
 */
export class CreateBetRequestDto {
  @ApiProperty({
    description:
      '베팅할 이벤트의 **DB 기본키**. 서명 재료를 받을 때 쓴 값과 같아야 한다. ' +
      '**온체인 이벤트 번호가 아니다** — 서명 안의 `eventId` 와 다른 값이며, 서버가 대조한다.',
    example: '12',
  })
  @Matches(/^[1-9]\d*$/, {
    message: 'eventId 는 앞자리 0 이 없는 양의 정수여야 합니다.',
  })
  eventId!: string;

  @ApiProperty({
    description: '선택지 번호(0부터). 서명한 값과 같아야 한다.',
    example: 0,
    minimum: 0,
  })
  @IsInt()
  @Min(0)
  @Max(255)
  optionIndex!: number;

  @ApiProperty({
    description: '베팅 금액. 정수 문자열이며 서명한 값과 같아야 한다.',
    example: '10000',
  })
  @Matches(/^[1-9]\d*$/, {
    message: 'amount 는 앞자리 0 이 없는 양의 정수여야 합니다.',
  })
  amount!: string;

  @ApiProperty({
    description:
      '서명 재료 발급 응답의 `message.nonce` **그대로**. 앞자리 0 도 `0x` 표기도 안 된다.\n\n' +
      '**표기가 어긋나면 에러가 나지 않고 조용히 망가진다.** 인덱서는 체인 로그의 논스를 ' +
      '10진 문자열로 정규화해 이 값과 대조하는데, 못 찾으면 경고만 남기고 넘어간다 — ' +
      '확정도 거절도 되지 않고 **예약이 영원히 풀리지 않는다** — 그 금액만큼 가용액이 묶인다.',
    example: '17320508075688772935',
  })
  // 78자는 2^256−1 의 10진 자릿수이자 `bets.nonce` 컬럼 폭이다. 넘치면 저장 시점에 던지므로
  // 여기서 400 으로 돌려준다. 앞자리 0 을 막는 것은 인덱서의 정규형과 맞추기 위해서다.
  @Matches(/^[1-9]\d{0,77}$/, {
    message: 'nonce 는 앞자리 0 이 없는 78자 이하의 10진 정수여야 합니다.',
  })
  nonce!: string;

  @ApiProperty({
    description:
      '서명 만료 시각. **유닉스 초 정수다**(ISO 문자열이 아니다) — 이 값 자체가 서명 대상이라 ' +
      '표기를 바꾸면 서명이 깨진다. 발급받은 값을 그대로 보낸다.\n\n' +
      '너무 임박하면 배치에 실리기 전에 만료 처리되므로 거절한다.',
    example: 1767225600,
  })
  @IsInt()
  @Min(1)
  // 컨트랙트의 deadline 이 uint64 다. 자바스크립트가 정수로 다룰 수 있는 상한
  // (Number.MAX_SAFE_INTEGER)을 넘기면 초→밀리초 환산에서 정밀도를 잃는다.
  @Max(Number.MAX_SAFE_INTEGER)
  deadline!: number;

  @ApiProperty({
    description:
      '사용자가 만든 EIP-712 서명. `0x` + 130자 hex 다. ' +
      '서버가 서명자를 되뽑아 바인딩 지갑과 대조하고, 컨트랙트가 같은 계산을 한 번 더 한다.',
    example: '0x' + 'a'.repeat(130),
  })
  @Matches(/^0x[0-9a-fA-F]{130}$/, {
    message: 'signature 는 0x + 130자 hex 여야 합니다.',
  })
  signature!: string;
}

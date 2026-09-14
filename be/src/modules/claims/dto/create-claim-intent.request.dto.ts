import { ApiProperty } from '@nestjs/swagger';
import { Matches } from 'class-validator';

/**
 * 수령 서명 재료 발급 요청 (Slice 1.7.1).
 *
 * ## 대상이 `eventId` 하나뿐인 이유
 *
 * `bets` 에 `UNIQUE(eventId, walletAddress)` 가 걸려 있어 **한 사람은 한 경기에 베팅이
 * 하나뿐**이다. 경기만 정하면 내 수령 건이 유일하게 정해지므로 베팅 ID 를 받을 필요가 없다.
 *
 * ## 지갑 주소를 받지 않는다
 *
 * 서명자는 토큰 주인의 바인딩 지갑이어야 한다. 주소를 요청으로 받으면 매번 소유권을
 * 확인해야 하는데, 아예 받지 않으면 그 검사가 필요 없어진다(베팅·충전 API 와 같은 판단).
 *
 * 여기 없는 필드는 전역 `ValidationPipe` 의 `forbidNonWhitelisted` 가 400 으로 막는다.
 */
export class CreateClaimIntentRequestDto {
  @ApiProperty({
    description:
      '수령할 경기의 **DB 기본키**. **온체인 이벤트 번호가 아니다** — ' +
      '서명 안의 `eventId` 는 서버가 온체인 번호로 바꿔 넣는다.',
    example: '12',
  })
  @Matches(/^[1-9]\d*$/, {
    message: 'eventId 는 앞자리 0 이 없는 양의 정수여야 합니다.',
  })
  eventId!: string;
}

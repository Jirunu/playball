import { ApiProperty } from '@nestjs/swagger';
import { Matches } from 'class-validator';

/**
 * 수령 단건 조회 경로 파라미터 (S15P21A503-196).
 *
 * 경로에 오는 것은 **경기의 DB 기본키**다. `bets` 에 `UNIQUE(eventId, walletAddress)` 가 걸려
 * 있어 로그인 사용자와 이 값 하나로 수령 건이 유일하게 정해진다.
 */
export class ClaimEventIdParamDto {
  @ApiProperty({
    description: '경기의 DB 기본키. 앞자리 0 이 없는 양의 정수 문자열',
    example: '12',
  })
  @Matches(/^[1-9]\d*$/, {
    message: 'eventId 는 앞자리 0 이 없는 양의 정수여야 합니다.',
  })
  eventId!: string;
}

/**
 * @file kbo-game-id.param.dto.ts
 * @description 경기 단건 경로 파라미터 DTO.
 */

import { ApiProperty } from '@nestjs/swagger';
import { Matches } from 'class-validator';

/**
 * 경기 지목 경로 파라미터 (S15P21A503-862).
 *
 * `betting-event-id.param.dto.ts` 와 같은 규칙이다 — `kbo_games.id` 가 `BIGINT` 라 문자열로
 * 받아 서비스에서 `BigInt` 로 바꾼다. `BigInt('abc')` 가 서비스까지 흘러가면 **잘못된 입력이
 * 500 으로 나가므로** 형식 검사를 여기서 끝낸다.
 */
export class KboGameIdParamDto {
  @ApiProperty({
    description:
      '경기 ID. 목록 응답의 `gameId` 를 그대로 쓴다. ' +
      '**앞자리 0 이 없는 양의 정수 문자열**이다.',
    example: '31',
  })
  @Matches(/^[1-9]\d*$/, {
    message: 'gameId 는 앞자리 0 이 없는 양의 정수여야 합니다.',
  })
  gameId!: string;
}

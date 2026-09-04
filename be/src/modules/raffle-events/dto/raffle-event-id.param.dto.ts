/**
 * @file 응모 이벤트 단건 조회 경로 파라미터 DTO
 * @description 이벤트 ID 의 형식을 검증한다.
 */

import { ApiProperty } from '@nestjs/swagger';
import { Matches } from 'class-validator';

/**
 * 응모 이벤트 단건 조회의 경로 파라미터.
 *
 * ## `ParseIntPipe` 를 쓰지 않는다
 *
 * `raffle_events.id` 는 `BIGINT` 라 `number` 로 받으면 정밀도를 잃는다. 문자열로 받아
 * 서비스에서 `BigInt` 로 바꾼다 — 응답에서 `id` 를 문자열로 내보내는 것과 같은 이유다.
 *
 * ## 형식 검사를 여기서 끝낸다
 *
 * `BigInt('abc')` 는 `SyntaxError` 를 던지는데, 그것이 서비스까지 흘러가면 **잘못된 입력이
 * 500 으로 나간다.** 전역 `ValidationPipe` 가 여기서 걸러 `VALIDATION_FAILED` 400 을 만든다.
 *
 * 앞자리 0(`007`)과 `0` 자체도 막는다. 시퀀스가 1부터라 `0` 은 존재할 수 없고, 같은 줄을
 * 가리키는 표기가 여럿이면 로그에서 대조하기 어려워진다.
 */
export class RaffleEventIdParamDto {
  @ApiProperty({
    description: '응모 이벤트 ID. **앞자리 0 이 없는 양의 정수 문자열**이다.',
    example: '12',
  })
  @Matches(/^[1-9]\d*$/, {
    message: 'id 는 앞자리 0 이 없는 양의 정수여야 합니다.',
  })
  id!: string;
}

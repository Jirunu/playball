import { ApiProperty } from '@nestjs/swagger';
import { Matches } from 'class-validator';

/**
 * 충전 건 단건 조회의 경로 파라미터 (S15P21A503-277).
 *
 * ## `ParseIntPipe` 를 쓰지 않는다
 *
 * `point_transactions.id` 는 `BIGINT` 라 `number` 로 받으면 정밀도를 잃는다. 문자열로 받아
 * 서비스에서 `BigInt` 로 바꾼다 — 응답에서 `id` 를 문자열로 내보내는 것과 같은 이유다
 * (`CreateChargeResponseDto.id`).
 *
 * ## 형식 검사를 여기서 끝낸다
 *
 * `BigInt('abc')` 는 `SyntaxError` 를 던지는데, 그것이 서비스까지 흘러가면 **잘못된 입력이
 * 500 으로 나간다.** 전역 `ValidationPipe` 가 여기서 걸러 `VALIDATION_FAILED` 400 을 만든다.
 *
 * 앞자리 0(`007`)과 `0` 자체도 막는다. 시퀀스가 1부터 시작하므로 `0` 은 존재할 수 없고,
 * 같은 줄을 가리키는 표기가 여럿이면 로그에서 대조하기 어려워진다.
 */
export class ChargeIdParamDto {
  @ApiProperty({
    description:
      '충전 원장 줄의 ID. `POST /point-transactions/charges` 응답의 `id` 를 그대로 쓴다. ' +
      '**앞자리 0 이 없는 양의 정수 문자열**이다.',
    example: '42',
  })
  @Matches(/^[1-9]\d*$/, {
    message: 'id 는 앞자리 0 이 없는 양의 정수여야 합니다.',
  })
  id!: string;
}

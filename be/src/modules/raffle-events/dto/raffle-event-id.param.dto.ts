/**
 * @file 응모 이벤트 단건 조회 경로 파라미터 DTO
 * @description 이벤트 ID 의 형식을 검증한다.
 */

import { HttpStatus } from '@nestjs/common';
import { ApiProperty } from '@nestjs/swagger';
import { Matches } from 'class-validator';
import { MAX_BIGINT } from '../../../common/bigint-range';
import { AppException } from '../../../common/errors/app.exception';
import { ERROR_CODES } from '../../../common/errors/codes';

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
    description:
      '응모 이벤트 ID. **앞자리 0 이 없는 양의 정수 문자열**이다. ' +
      '컬럼이 담을 수 없는 값(`BIGINT` 초과)은 **가리킬 수 있는 이벤트가 없다는 뜻이라 404 다**.',
    example: '12',
  })
  @Matches(/^[1-9]\d*$/, {
    message: 'id 는 앞자리 0 이 없는 양의 정수여야 합니다.',
  })
  id!: string;
}

/**
 * 경로의 응모 이벤트 ID 를 **컬럼이 담을 수 있는 값으로만** 통과시킨다 (S15P21A503-469).
 *
 * ## 왜 위 `@Matches` 로는 부족한가
 *
 * 정규식은 *형식*만 본다. `99999999999999999999` 는 형식이 멀쩡해서 통과하고 `BigInt`
 * 변환도 성공하는데, 그대로 조회에 넣으면 **PostgreSQL `BIGINT` 범위를 벗어나 드라이버가
 * 던져 500 이 나간다** (`common/bigint-range.ts` 가 이 구멍을 위해 있는 상수다).
 * **자릿수로는 정확히 막을 수 없다** — 19자리 `9223372036854775808` 도 넘친다.
 *
 * ## 404 인 이유
 *
 * 400 이 아니다. 담을 수 없는 값은 **가리킬 수 있는 줄이 아예 없다**는 뜻이라 조회 실패와
 * 결론이 같다. `bigint-range.ts` 의 응답 코드 표가 정한 것이고, 선례 넷이 그렇게 한다
 * (`betting-events.service.ts` · `bets.service.ts` · `claims.service.ts` ·
 * `withdrawals.service.ts`). **응모 모듈만 이 가드가 없었다.**
 *
 * 🔴 **메시지를 서비스의 404 와 똑같이 맞춘다.** 범위 초과로 인한 404 와 존재하지 않아서
 * 나는 404 가 다르게 보이면, 그 차이만으로 *"그 ID 대는 존재한다"* 를 알려 주게 된다.
 *
 * ## 여기 있는 이유
 *
 * 네 엔드포인트가 같은 검사를 한다 — `GET /{id}` · `GET /{id}/result` ·
 * `POST /{id}/entries` · `POST /admin/raffle-events/{id}/draw`. 컨트롤러마다 복제하는 대신
 * ID 규약이 적힌 이 파일에 함께 둔다. 세 컨트롤러가 이미 이 파일을 import 하고 있다.
 *
 * @param rawId 경로에서 받은 ID 문자열 (형식은 이미 검증됐다)
 * @returns 조회에 쓸 수 있는 `bigint`
 * @throws {AppException} 404 NOT_FOUND 컬럼 범위를 넘었을 때
 */
export function toRaffleEventId(rawId: string): bigint {
  const id = BigInt(rawId);

  if (id > MAX_BIGINT) {
    throw new AppException(
      ERROR_CODES.NOT_FOUND,
      HttpStatus.NOT_FOUND,
      '이벤트를 찾을 수 없습니다.',
    );
  }

  return id;
}

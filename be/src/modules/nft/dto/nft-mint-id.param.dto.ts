/**
 * @file 발행 행 경로 파라미터 DTO
 * @description 발행 행 ID 의 형식과 컬럼 범위를 검증한다.
 */

import { HttpStatus } from '@nestjs/common';
import { ApiProperty } from '@nestjs/swagger';
import { Matches } from 'class-validator';
import { USER_ID_PATTERN } from '../../../common/auth/self-only.guard';
import { MAX_BIGINT } from '../../../common/bigint-range';
import { AppException } from '../../../common/errors/app.exception';
import { ERROR_CODES } from '../../../common/errors/codes';

/**
 * 발행 행을 가리키는 경로 파라미터.
 *
 * ## 형식 검사를 여기서 끝낸다
 *
 * `BigInt('abc')` 는 `SyntaxError` 를 던진다. 그것이 서비스까지 흘러가면 **잘못된 입력이
 * 500 으로 나간다.** 전역 `ValidationPipe` 가 여기서 걸러 `VALIDATION_FAILED` 400 을 만든다.
 *
 * 앞자리 0(`007`)과 `0` 자체도 막는다 — 시퀀스가 1부터라 `0` 은 존재할 수 없고, 같은 줄을
 * 가리키는 표기가 여럿이면 로그에서 대조하기 어려워진다.
 */
export class NftMintIdParamDto {
  /**
   * 경로가 `/users/{userId}/nft-mints/{mintId}/…` 라서 이 칸이 필요하다.
   *
   * **값을 쓰지 않는다.** 조회 대상은 세션(`@CurrentUser()`)이 정하고, 본인 여부는
   * `SelfOnlyGuard` 가 파이프보다 **먼저** 판정한다. 그런데 전역 `ValidationPipe` 가
   * `forbidNonWhitelisted: true` 라, 선언하지 않으면 정상 요청이 *"허용되지 않은 속성"* 으로
   * 400 이 된다. 화이트리스트를 통과시키려고 두는 칸이다.
   */
  @ApiProperty({
    description: '조회 대상 사용자의 ID. 본인만 허용한다',
    example: '42',
  })
  @Matches(USER_ID_PATTERN, {
    message: 'userId 는 앞자리 0 이 없는 양의 정수여야 합니다.',
  })
  userId!: string;

  @ApiProperty({
    description: '발행 행의 ID. 앞자리 0 없는 양의 정수 문자열이다.',
    example: '7',
  })
  @Matches(/^[1-9]\d*$/, {
    message: 'mintId 는 앞자리 0 이 없는 양의 정수여야 합니다.',
  })
  mintId!: string;
}

/**
 * 경로의 발행 행 ID 를 **컬럼이 담을 수 있는 값으로만** 통과시킨다.
 *
 * ## 왜 위 `@Matches` 로는 부족한가
 *
 * 정규식은 *형식*만 본다. `99999999999999999999` 는 형식이 멀쩡해서 통과하고 `BigInt`
 * 변환도 성공하는데, 그대로 조회에 넣으면 **PostgreSQL `BIGINT` 범위를 벗어나 드라이버가
 * 던져 500 이 나간다.** 자릿수로는 정확히 막을 수 없다 — 19자리 `9223372036854775808` 도 넘친다.
 *
 * ## 400 이 아니라 404 인 이유
 *
 * 담을 수 없는 값은 **가리킬 수 있는 줄이 아예 없다**는 뜻이라 조회 실패와 결론이 같다.
 * `bigint-range.ts` 의 응답 코드 표가 정한 것이고 선례 다섯이 그렇게 한다.
 *
 * 🔴 **메시지를 서비스의 404 와 똑같이 맞춘다.** 범위 초과로 인한 404 와 존재하지 않아서
 * 나는 404 가 다르게 보이면, 그 차이만으로 *"그 ID 대는 존재한다"* 를 알려 주게 된다.
 *
 * @param rawId 경로에서 받은 발행 행 ID (형식은 이미 검증됐다)
 * @returns 조회에 쓸 수 있는 `bigint`
 * @throws {AppException} 404 NOT_FOUND 컬럼 범위를 넘었을 때
 */
export function toNftMintId(rawId: string): bigint {
  const id = BigInt(rawId);

  if (id > MAX_BIGINT) {
    throw new AppException(
      ERROR_CODES.NOT_FOUND,
      HttpStatus.NOT_FOUND,
      '볼 수 있는 생성 결과가 없습니다.',
    );
  }

  return id;
}

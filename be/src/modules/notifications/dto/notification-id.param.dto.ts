/**
 * @file notification-id.param.dto.ts
 * @description 알림 읽음 처리 경로의 파라미터 DTO와 컬럼 범위 가드.
 */

import { HttpStatus } from '@nestjs/common';
import { ApiProperty } from '@nestjs/swagger';
import { Matches } from 'class-validator';
import { USER_ID_PATTERN } from '../../../common/auth/self-only.guard';
import { MAX_BIGINT } from '../../../common/bigint-range';
import { AppException } from '../../../common/errors/app.exception';
import { ERROR_CODES } from '../../../common/errors/codes';

/**
 * `PATCH /users/{userId}/notifications/{notificationId}/read` 의 경로 파라미터
 * (S15P21A503-877).
 *
 * `NftMintIdParamDto` 와 같은 모양이다 — 같은 `/users/{userId}/…` 하위이고 같은 제약을 받는다.
 */
export class NotificationIdParamDto {
  /**
   * 경로가 `/users/{userId}/notifications/…` 라서 이 칸이 필요하다.
   *
   * **값을 쓰지 않는다.** 대상은 세션(`@CurrentUser()`)이 정하고 본인 여부는
   * `SelfOnlyGuard` 가 파이프보다 **먼저** 판정한다. 그런데 전역 `ValidationPipe` 가
   * `forbidNonWhitelisted: true` 라, 선언하지 않으면 정상 요청이 *"허용되지 않은 속성"* 으로
   * **400** 이 된다. 화이트리스트를 통과시키려고 두는 칸이다.
   *
   * 🔴 정규식을 손으로 쓰지 않고 가드의 `USER_ID_PATTERN` 을 가져온다 — 규칙이 두 벌이 되면
   * 한쪽만 고치는 사고가 난다. 실제 판정은 언제나 가드가 먼저 한다.
   */
  @ApiProperty({
    description: '대상 사용자의 ID. 본인만 허용한다',
    example: '42',
  })
  @Matches(USER_ID_PATTERN, {
    message: 'userId 는 앞자리 0 이 없는 양의 정수여야 합니다.',
  })
  userId!: string;

  @ApiProperty({
    description:
      '읽음으로 바꿀 알림 ID. **앞자리 0 이 없는 양의 정수 문자열**이다.',
    example: '1025',
  })
  @Matches(/^[1-9]\d*$/, {
    message: 'notificationId 는 앞자리 0 이 없는 양의 정수여야 합니다.',
  })
  notificationId!: string;
}

/**
 * 경로의 알림 ID 를 **컬럼이 담을 수 있는 값으로만** 통과시킨다.
 *
 * 위 `@Matches` 는 *형식*만 본다. `99999999999999999999` 는 형식이 멀쩡해서 통과하고
 * `BigInt` 변환도 성공하는데, 그대로 쿼리에 넣으면 **PostgreSQL `BIGINT` 범위를 벗어나
 * 드라이버가 던져 500 이 나간다.** 자릿수로는 정확히 막을 수 없다 — 19자리
 * `9999999999999999999` 도 넘친다 (`bigint-range.ts`).
 *
 * **400 이 아니라 404 인 이유**는 담을 수 없는 값이 곧 *"가리킬 수 있는 줄이 아예 없다"*
 * 라서다. 조회 실패와 결론이 같고, `bigint-range.ts` 의 응답 코드 표에서 경로 `id` 는 전부
 * 404 다.
 *
 * 🔴 **메시지를 서비스의 404 와 똑같이 맞춘다.** 범위 초과 404 와 없어서 나는 404 가 다르게
 * 보이면 그 차이만으로 *"그 ID 대는 존재한다"* 를 알려 주게 된다 — 이 엔드포인트가 남의
 * 알림과 없는 알림을 한 답으로 합친 이유가 그대로 여기에도 적용된다.
 *
 * @param rawId 경로에서 받은 알림 ID (형식은 이미 검증됐다)
 * @returns 조회에 쓸 수 있는 `bigint`
 * @throws {AppException} 404 NOT_FOUND 컬럼 범위를 넘었을 때
 */
export function toNotificationId(rawId: string): bigint {
  const id = BigInt(rawId);

  if (id > MAX_BIGINT) {
    throw new AppException(
      ERROR_CODES.NOT_FOUND,
      HttpStatus.NOT_FOUND,
      '알림을 찾을 수 없습니다.',
    );
  }

  return id;
}

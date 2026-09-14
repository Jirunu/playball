import { ApiProperty } from '@nestjs/swagger';
import { Matches } from 'class-validator';
import { USER_ID_PATTERN } from '../../../common/auth/self-only.guard';

/**
 * 인출 단건 조회 경로 파라미터 (S15P21A503-199).
 *
 * `BIGINT` 컬럼값이라 문자열로 받는다. 범위를 넘는 값은 **가리킬 수 있는 줄이 아예 없어서**
 * 서비스가 404 로 답한다 — 형식 검사를 통과해도 조회 결과와 결론이 같다.
 */
export class WithdrawalIdParamDto {
  /**
   * 경로가 `/users/{userId}/withdrawals/{id}` 라서 이 칸이 필요하다 (S15P21A503-409).
   *
   * **값을 쓰지 않는다.** 조회 대상은 세션(`@CurrentUser()`)이 정하고, 본인 여부는
   * `SelfOnlyGuard` 가 파이프보다 **먼저** 판정한다. 그런데 전역 `ValidationPipe` 가
   * `forbidNonWhitelisted: true` 라, 선언하지 않으면 정상 요청이 *"허용되지 않은 속성"* 으로
   * 400 이 된다. 그래서 **화이트리스트를 통과시키려고 두는 칸**이다.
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
    description: '인출 원장 줄의 ID. 앞자리 0 없는 양의 정수 문자열이다.',
    example: '42',
  })
  @Matches(/^[1-9]\d*$/, {
    message: 'id 는 앞자리 0 이 없는 양의 정수여야 합니다.',
  })
  id!: string;
}

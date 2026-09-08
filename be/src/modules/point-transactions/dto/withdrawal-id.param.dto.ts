import { ApiProperty } from '@nestjs/swagger';
import { Matches } from 'class-validator';

/**
 * 인출 단건 조회 경로 파라미터 (S15P21A503-199).
 *
 * `BIGINT` 컬럼값이라 문자열로 받는다. 범위를 넘는 값은 **가리킬 수 있는 줄이 아예 없어서**
 * 서비스가 404 로 답한다 — 형식 검사를 통과해도 조회 결과와 결론이 같다.
 */
export class WithdrawalIdParamDto {
  @ApiProperty({
    description: '인출 원장 줄의 ID. 앞자리 0 없는 양의 정수 문자열이다.',
    example: '42',
  })
  @Matches(/^[1-9]\d*$/, {
    message: 'id 는 앞자리 0 이 없는 양의 정수여야 합니다.',
  })
  id!: string;
}

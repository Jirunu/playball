import { ApiProperty } from '@nestjs/swagger';
import { IsIn, IsNotEmpty, IsString } from 'class-validator';

/**
 * 중복 확인 대상 필드.
 *
 * `users` 에서 UNIQUE 인 것은 `loginId` · `nickname` · `walletAddress` 셋이지만,
 * 지갑 주소는 가입 시 서명으로 증명하는 값이라 미리 물어볼 대상이 아니다.
 *
 * 같은 목록이 프론트의 `fe/src/features/auth/model/types.ts` 에도 있다.
 * 값이 둘뿐이고 늘어날 계획이 없어 공유 패키지로 빼지 않았다 — 어긋나면 400 이 나서 바로 드러난다.
 */
export const AVAILABILITY_FIELDS = ['loginId', 'nickname'] as const;
export type AvailabilityField = (typeof AVAILABILITY_FIELDS)[number];

/**
 * 이 클래스 하나가 **검증과 문서를 동시에** 만든다 (ADR-0004).
 *   - 전역 ValidationPipe 가 데코레이터를 읽어 검증한다 (틀리면 400)
 *   - Swagger 가 같은 데코레이터를 읽어 문서 스키마를 만든다
 *
 * 그래서 허용값을 여기 한 번만 쓴다. 두 벌이면 한쪽만 고쳐 어긋난다.
 */
export class AvailabilityQueryDto {
  @ApiProperty({
    description: '중복을 확인할 필드',
    enum: AVAILABILITY_FIELDS,
    example: 'loginId',
  })
  @IsIn([...AVAILABILITY_FIELDS])
  field!: AvailabilityField;

  @ApiProperty({
    description:
      '확인할 값. 대소문자를 구분한다 — 가입 시 DB UNIQUE 판정과 같은 기준이어야 한다.',
    example: 'user01',
  })
  @IsString()
  @IsNotEmpty()
  value!: string;
}

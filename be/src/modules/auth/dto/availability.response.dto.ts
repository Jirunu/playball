/**
 * @file availability.response.dto.ts
 * @description 가입 필드 중복 확인 응답 DTO.
 */

import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { NAME_VIOLATIONS } from '../../../common/moderation/restricted-name';

/**
 * 거절 사유 (S15P21A503-883).
 *
 * 중복은 여기서 더하고, 나머지 둘은 `restricted-name.ts` 의 판정이 그대로 올라온다 —
 * **목록을 손으로 옮겨 적지 않는다.** 사유가 늘면 저쪽 배열만 고치면 된다.
 */
export const AVAILABILITY_REASONS = ['DUPLICATED', ...NAME_VIOLATIONS] as const;
export type AvailabilityReason = (typeof AVAILABILITY_REASONS)[number];

/**
 * 가입 필드 중복 확인 응답 DTO.
 */
export class AvailabilityResponseDto {
  @ApiProperty({
    description:
      '사용 가능하면 true. 최종 중복 판정은 가입 시 DB UNIQUE 제약이 담당한다 — ' +
      '확인과 가입 사이에 다른 사람이 같은 값으로 가입할 수 있기 때문이다.',
    example: true,
  })
  available!: boolean;

  @ApiPropertyOptional({
    description:
      '거절 사유. `available: true` 면 `null` 이다.\n\n' +
      '- `DUPLICATED` — 이미 쓰는 사람이 있다\n' +
      '- `IMPERSONATION` — 운영 주체로 오해할 수 있는 이름이다 (`admin09` · `관리자`)\n' +
      '- `PROFANITY` — 쓸 수 없는 표현이 있다\n\n' +
      '🔴 **화면 문구를 사유별로 갈라야 한다.** 뒤의 두 사유를 "이미 사용 중" 으로 그리면 ' +
      '사용자가 `admin1` · `admin2` 를 계속 시도한다 — 접두사로 막히는 것이라 숫자를 ' +
      '바꿔도 끝나지 않는다.\n\n' +
      '⚠️ **통과일 때도 칸은 실린다.** 키가 아예 없으면 "거절 사유가 없다" 와 ' +
      '"이 배포는 아직 사유를 안 준다" 가 구분되지 않는다.',
    enum: AVAILABILITY_REASONS,
    example: 'IMPERSONATION',
    nullable: true,
  })
  reason!: AvailabilityReason | null;
}

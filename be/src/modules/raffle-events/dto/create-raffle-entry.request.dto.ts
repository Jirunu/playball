/**
 * @file 응모 투입 요청 DTO
 * @description 멱등키와 투입 엔트리 수의 형식을 검증한다.
 */

import { ApiProperty } from '@nestjs/swagger';
import { IsInt, IsUUID, Max, Min } from 'class-validator';

/**
 * 한 번에 넣을 수 있는 최대 엔트리 수 (S15P21A503-469, 감사 RAF-04).
 *
 * 🔴 **상한이 없으면 500 이 열린다.** `raffle_entries.quantity` 는 `Int`(int32)다.
 * 하한만 있던 시절에는 `3_000_000_000` 이 DTO 를 통과했고, 대부분은 뒤의
 * `mileageBalance >= cost` 가 0건을 돌려 422 로 안전하게 끝났다 — **그 검사를 통과하는
 * 경우가 문제다.** 단가가 1 이고 잔액이 30억이면 차감이 성공하고, 그다음 INSERT 가
 * 컬럼 범위를 넘어 던진다. 잘못된 입력에 5xx 가 나가는 것이다.
 *
 * 값은 `Int` 상한(21억)이 아니라 **도메인 값**으로 잡았다. 21억을 그대로 쓰면 Swagger 가
 * *"한 번에 21억 장 넣을 수 있다"* 고 말하게 되는데 그것은 사실이 아니다 — 어차피 잔액이
 * 먼저 막는다. 1만이면 프로토타입 규모에서 넉넉하고, 넘으면 400 이라 화면이 고칠 수 있다.
 */
export const MAX_ENTRY_QUANTITY = 10_000;

/**
 * 응모 투입 요청 DTO.
 */
export class CreateRaffleEntryRequestDto {
  @ApiProperty({
    description:
      '클라이언트가 만드는 멱등키(UUID). **네트워크 재시도에 같은 값을 다시 보낸다** — ' +
      '서버가 이 값으로 앞선 투입을 알아보고 이중 차감 없이 같은 결과를 돌려준다. ' +
      '새 투입이면 새 값을 만들어야 한다.',
    example: 'f47ac10b-58cc-4372-a567-0e02b2c3d479',
  })
  @IsUUID()
  requestId!: string;

  @ApiProperty({
    description:
      '이번에 넣을 엔트리 수. 차감액은 `이벤트의 entryPrice × 이 값` 이다. ' +
      '**한 번에 10,000 장까지** — 넘으면 400 이다.',
    example: 3,
    minimum: 1,
    maximum: MAX_ENTRY_QUANTITY,
  })
  @IsInt()
  @Min(1)
  @Max(MAX_ENTRY_QUANTITY)
  quantity!: number;
}

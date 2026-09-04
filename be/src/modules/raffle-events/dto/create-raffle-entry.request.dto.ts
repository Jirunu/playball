/**
 * @file 응모 투입 요청 DTO
 * @description 멱등키와 투입 엔트리 수의 형식을 검증한다.
 */

import { ApiProperty } from '@nestjs/swagger';
import { IsInt, IsUUID, Min } from 'class-validator';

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
      '이번에 넣을 엔트리 수. 차감액은 `이벤트의 entryPrice × 이 값` 이다.',
    example: 3,
    minimum: 1,
  })
  @IsInt()
  @Min(1)
  quantity!: number;
}

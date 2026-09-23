/**
 * @file create-game-betting-event.response.dto.ts
 * @description 관리자 경기 지목 이벤트 생성 응답 DTO — 온체인 트랜잭션 접수증.
 */

import { ApiProperty } from '@nestjs/swagger';

/**
 * 이벤트 생성 트랜잭션 접수증 (S15P21A503-862).
 *
 * ⚠️ `betting-events` 의 `CreateBettingEventResponseDto` 와 모양이 같지만 **공유하지 않는다.**
 * depcruise `no-cross-module-import` 가 모듈 간 import 를 막는다. 두 벌인 것은 감수한 비용이다.
 *
 * 저쪽과 다른 칸이 하나 있다 — **`metadataHash`** 를 싣는다. 이 경로는 값을 사람이 아니라
 * 코드가 만들어서(제목은 `"{원정} vs {홈}"`) 호출자가 해시를 미리 알 수 없는데, 결합이
 * 안 됐을 때 `GET /admin/betting-events/pending` 에서 이 값으로 찾아야 한다.
 */
export class CreateGameBettingEventResponseDto {
  @ApiProperty({
    description:
      '대기 줄의 키. 인덱서가 이 값으로 온체인 로그와 결합한다. ' +
      '**결합이 안 되면 이 값으로 장기 잔류 목록을 뒤진다.**',
    example: '0x' + 'b'.repeat(64),
  })
  metadataHash!: string;

  @ApiProperty({
    description: '트랜잭션을 보낸 체인 ID. 로컬 하드햇은 31337 이다.',
    example: 31337,
  })
  chainId!: number;

  @ApiProperty({
    description:
      '트랜잭션 해시. **영수증이 아니라 접수증이다** — 체결 여부는 인덱서가 로그로 확인한다.',
    example: '0x' + 'a'.repeat(64),
  })
  txHash!: string;

  @ApiProperty({
    description:
      '이 트랜잭션에 배정된 논스. 갇힌 트랜잭션을 되짚을 때 쓴다. **문자열이다.**',
    example: '0',
  })
  nonce!: string;
}

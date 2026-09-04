/**
 * @file create-betting-event.response.dto.ts
 * @description 관리자 베팅 이벤트 생성 응답 DTO.
 * 온체인 트랜잭션 제출 결과(체인 ID, 트랜잭션 해시, 트랜잭션 논스)를 반환한다.
 */

import { ApiProperty } from '@nestjs/swagger';

/**
 * 이벤트 생성 트랜잭션 제출 응답 DTO.
 * 백엔드가 비동기 트랜잭션 제출 후 즉시 반환하므로 온체인 이벤트 ID 대신 트랜잭션 접수증 정보를 제공한다.
 */
export class CreateBettingEventResponseDto {
  @ApiProperty({
    description: '트랜잭션을 보낸 체인 ID. 로컬 하드햇은 31337 이다.',
    example: 31337,
  })
  chainId!: number;

  @ApiProperty({
    description:
      '트랜잭션 해시. **영수증이 아니라 접수증이다** — 체결 여부는 인덱서가 로그로 확인한다. ' +
      '화면은 이 값을 보여주고 목록 반영에 시간이 걸린다는 것을 안내한다.',
    example: '0x' + 'a'.repeat(64),
  })
  txHash!: string;

  @ApiProperty({
    description:
      '이 트랜잭션에 배정된 논스. 갇힌 트랜잭션을 되짚을 때 쓴다. ' +
      '**문자열이다** — 프론트 파서가 `string` 으로 검증한다.',
    example: '0',
  })
  nonce!: string;
}

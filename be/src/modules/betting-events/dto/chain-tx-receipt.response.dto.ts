/**
 * @file chain-tx-receipt.response.dto.ts
 * @description 관리자 결과 확정·취소 요청의 온체인 트랜잭션 접수증 응답 DTO (S15P21A503-191).
 */

import { ApiProperty } from '@nestjs/swagger';

/**
 * 온체인 트랜잭션 접수증 (S15P21A503-191).
 *
 * ## 왜 이벤트 상태가 응답에 없나
 *
 * 이 API 는 체인에 트랜잭션을 던지고 **기다리지 않는다.** 응답 시점에는 채굴이 끝나지
 * 않았으므로 확정·취소가 성공했는지 알 수 없고, 체인이 되돌릴 수도 있다. 그래서 돌려줄 수
 * 있는 것은 접수증뿐이다 — 상태가 실제로 바뀌는 것은 인덱서가 `EventSettled` ·
 * `EventCancelled` 로그를 받은 뒤다.
 *
 * 화면은 이 `txHash` 를 보여주고, 목록에 `SETTLED`/`CANCELLED` 가 뜰 때까지 시간이 걸린다는
 * 것을 안내한다.
 *
 * ## 생성 응답과 필드가 같은데 왜 따로 두나
 *
 * `CreateBettingEventResponseDto` 와 모양이 같다. 그래도 그 클래스를 정산에 붙이지 않는 것은
 * **Swagger 문서에 `CreateBettingEventResponse` 라는 이름이 그대로 뜨기 때문**이다. 확정·취소
 * 응답을 "생성 응답" 이라고 읽게 만드는 값이 아니다. 셋을 하나로 합치는 것은 필요해지면
 * 그때 따로 한다.
 */
export class ChainTxReceiptDto {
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
      '이 트랜잭션에 배정된 논스. 갇힌 트랜잭션을 되짚을 때 쓴다. ' +
      '**문자열이다** — 프론트 파서가 `string` 으로 검증한다.',
    example: '7',
  })
  nonce!: string;
}

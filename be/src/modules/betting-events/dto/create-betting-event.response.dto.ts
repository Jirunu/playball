import { ApiProperty } from '@nestjs/swagger';

/**
 * 관리자 이벤트 생성 응답.
 *
 * **이벤트 번호가 없다.** 백엔드가 체인에 트랜잭션만 던지고 결과를 기다리지 않기 때문이다
 * (S15P21A503-153). 번호는 채굴 시점에 정해지고(`eventId = ++_eventCount`), 상태를 바꾸는
 * 함수의 반환값은 애초에 호출자에게 도달하지 않는다. 목록 반영은 인덱서가 로그를 읽어
 * 대기소와 결합한 뒤에 일어난다.
 *
 * 프론트가 이 세 필드를 그대로 검증한다 — `parseCreateResult`
 * (`fe/src/features/betting-events/api/adminBettingEventsApi.ts`).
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

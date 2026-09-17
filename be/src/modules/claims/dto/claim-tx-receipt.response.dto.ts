import { ApiProperty } from '@nestjs/swagger';

/**
 * 수령 접수증 (S15P21A503-196).
 *
 * ## 왜 수령 결과가 응답에 없나
 *
 * 이 API 는 체인에 트랜잭션을 던지고 **기다리지 않는다.** 응답 시점에는 채굴이 끝나지
 * 않았으므로 수령이 성공했는지 알 수 없고, 체인이 되돌릴 수도 있다. 그래서 돌려줄 수 있는
 * 것은 접수증뿐이다 — `bets.claimedAt` 이 찍히고 잔액이 느는 것은 인덱서가 온체인
 * `Claimed` / `Refunded` 로그를 받은 뒤다.
 *
 * 화면은 이 응답을 받으면 그 건이 `CLAIMING` 이 된 것으로 보고,
 * `GET /users/{userId}/claims/{eventId}` 를 3초 간격으로 물어 `CLAIMED` 로 바뀌기를 기다린다
 * (60초 상한. 상한에 닿아도 **실패로 단정하지 않는다**).
 *
 * ## 관리자 확정 응답과 필드가 같은데 왜 따로 두나
 *
 * `ChainTxReceiptDto`(betting-events 모듈)와 모양이 같다. 그래도 그 클래스를 가져오지 않는
 * 것은 **모듈 간 직접 import 를 `pnpm depcruise` 가 막기 때문**이고, 설령 옮길 수 있어도
 * Swagger 문서에 남의 도메인 이름이 그대로 뜬다. 그 DTO 주석이 이미 같은 판단을 적어 두었다.
 */
export class ClaimTxReceiptDto {
  @ApiProperty({
    description:
      '트랜잭션을 보낸 체인 ID. 로컬 하드햇은 31337 이다. ' +
      '🔴 **접수 시점에는 `null` 이다** (S15P21A503-693) — 아직 보내지 않았기 때문이다. ' +
      '전송 뒤 값은 수령 현황 조회로 확인한다.',
    nullable: true,
    example: 31337,
  })
  chainId!: number | null;

  @ApiProperty({
    description:
      '트랜잭션 해시. **영수증이 아니라 접수증이다** — 수령 성사 여부는 인덱서가 로그로 확인한다.\n\n' +
      '🔴 **접수 시점에는 `null` 이다** (S15P21A503-693). 전송을 워커가 배출하므로 요청이 ' +
      '끝나는 시점에는 트랜잭션이 아직 없다. 값이 채워지면 `bets.claimTxHash` 에도 기록되고, ' +
      '화면은 수령 현황 조회의 `claimStatus` 로 진행을 본다 — `ACCEPTED`(대기) → ' +
      '`CLAIMING`(전송됨) → `CLAIMED`(확정).',
    nullable: true,
    example: '0x' + 'a'.repeat(64),
  })
  txHash!: string | null;

  @ApiProperty({
    description:
      '이 트랜잭션에 배정된 **계정 논스**. 갇힌 트랜잭션을 되짚을 때 쓴다. ' +
      '⚠️ S15P21A503-693 이후 **접수 시점에는 요청에 실린 서명 논스를 그대로 돌려준다** — ' +
      '릴레이어 계정 논스는 아직 배정되지 않았기 때문이다. ' +
      '**문자열이다** — 프론트 파서가 `string` 으로 검증한다.',
    example: '7',
  })
  nonce!: string;
}

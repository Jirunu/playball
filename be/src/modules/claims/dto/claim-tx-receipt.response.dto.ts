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
    description: '트랜잭션을 보낸 체인 ID. 로컬 하드햇은 31337 이다.',
    example: 31337,
  })
  chainId!: number;

  @ApiProperty({
    description:
      '트랜잭션 해시. **영수증이 아니라 접수증이다** — 수령 성사 여부는 인덱서가 로그로 확인한다. ' +
      '이 값은 `bets.claimTxHash` 에도 기록되어, 확정이 오래 걸릴 때 체인에 직접 물어볼 단서가 된다.',
    example: '0x' + 'a'.repeat(64),
  })
  txHash!: string;

  @ApiProperty({
    description:
      '이 트랜잭션에 배정된 **계정 논스**. 갇힌 트랜잭션을 되짚을 때 쓴다. ' +
      '⚠️ 요청에 실은 서명 논스(비트맵 논스)와 다른 값이다 — 이쪽은 릴레이어 계정의 전송 순번이다. ' +
      '**문자열이다** — 프론트 파서가 `string` 으로 검증한다.',
    example: '7',
  })
  nonce!: string;
}

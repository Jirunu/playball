import { ApiProperty } from '@nestjs/swagger';
import { IsInt, Matches, Max, Min } from 'class-validator';

/**
 * 서명 재료 발급 요청 (S15P21A503-185).
 *
 * ## 왜 이 단계가 있나
 *
 * 서명 대상에는 **온체인 이벤트 번호**와 **마켓 컨트랙트 주소**가 들어간다
 * (`packages/shared/src/eip712.ts`). 프론트는 둘 다 알 수 없다 — 공개 이벤트 목록은 DB
 * 기본키만 내려주고(*"온체인 이벤트 번호가 아니라 이 값이 API 의 식별자다"*), `fe/.env` 의
 * 컨트랙트 주소 자리는 비어 있다.
 *
 * **틀린 값으로도 서명은 정상적으로 만들어진다.** 체인이 역산할 때 다른 주소가 나올 뿐이고,
 * 결과는 접수 성공 → 수십 초 뒤 온체인 거절 → 환불이다. 프론트에서는 원인이 보이지 않는다.
 * 그래서 **서버가 서명할 문서를 통째로 만들어 준다.**
 *
 * ## 여기서 아무것도 저장하지 않는다
 *
 * 논스가 영속화되는 지점은 접수 트랜잭션 하나뿐이다. 발급용 저장소를 두면 *"발급됐지만
 * 쓰이지 않은 논스"* 를 청소해야 하고, 차감과 논스 저장이 서로 다른 트랜잭션으로 갈라진다.
 */
export class CreateBetIntentRequestDto {
  @ApiProperty({
    description:
      '베팅할 이벤트의 **DB 기본키**. 공개 이벤트 목록 응답의 `id` 를 그대로 쓴다. ' +
      '**온체인 이벤트 번호가 아니다** — 그 값은 서버가 채워 응답의 `message.eventId` 에 넣는다. ' +
      '앞자리 0 이 없는 양의 정수 문자열이다.',
    example: '12',
  })
  @Matches(/^[1-9]\d*$/, {
    message: 'eventId 는 앞자리 0 이 없는 양의 정수여야 합니다.',
  })
  eventId!: string;

  @ApiProperty({
    description:
      '선택지 번호(0부터). 이벤트의 `options[].optionIndex` 중 하나여야 한다. ' +
      '상한은 이벤트마다 다르므로 여기서는 하한만 본다 — 실재 여부는 서버가 `betting_options` 로 확인한다.',
    example: 0,
    minimum: 0,
  })
  @IsInt()
  @Min(0)
  // 컨트랙트의 optionIndex 가 uint8 이다. 넘는 값은 서명 인코딩 단계에서 던지므로
  // 여기서 막는다 — 실제 상한(optionCount)은 서버가 DB 로 다시 좁힌다.
  @Max(255)
  optionIndex!: number;

  @ApiProperty({
    description:
      '베팅 금액. **정수 문자열이다** — 포인트 토큰은 decimals 0 이라 값이 곧 포인트 수이고, ' +
      'number 로 다루면 정밀도를 잃는다. 허용 범위는 이벤트가 정한 `minBet`~`maxBet` 이다.',
    example: '10000',
  })
  @Matches(/^[1-9]\d*$/, {
    message: 'amount 는 앞자리 0 이 없는 양의 정수여야 합니다.',
  })
  amount!: string;
}

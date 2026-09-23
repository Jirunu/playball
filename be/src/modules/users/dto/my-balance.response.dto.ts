/**
 * @file my-balance.response.dto.ts
 * @description 잔액 전용 조회 응답 DTO (S15P21A503-356).
 * Soft/Hard 두 칸과 예약, 그리고 그 넷에서 파생한 가용 베팅액·가용 인출액을 함께 내려준다.
 */

import { ApiProperty } from '@nestjs/swagger';

/**
 * `GET /api/v1/users/{userId}/balance` 응답.
 *
 * ## 왜 잔액이 열 개인가 — 두 개면 안 되는 이유
 *
 * **가용 베팅액과 가용 인출액이 다른 숫자가 되는 것이 이 설계의 핵심이다.**
 * 인출은 체인에 실재하는 토큰만 소각할 수 있고(Hard), 베팅 접수는 DB 가 먼저 받아 두었다가
 * 나중에 전송한다(Soft 도 된다). 그래서 *"1700 있는데 왜 1000 밖에 인출이 안 되지"* 라는
 * 질문이 생기고, **화면이 그것을 설명할 수 있어야** 한다. 파생값 둘만 주면 설명할 근거가
 * 없으므로 출처인 네 칸도 함께 준다.
 *
 * ```text
 * 가용 베팅액 = (softBalance − softReserved) + (hardBalance − hardReserved)
 * 가용 인출액 =                                hardBalance − hardReserved
 * ```
 *
 * 🔴 **`*Reserved` 는 더하는 값이 아니라 빼는 값이다.** Soft 1000 중 300 을 예약하면
 * 총액은 여전히 1000 이다. 1300 이 아니다.
 *
 * ## 왜 `GET /users/{userId}` 에 얹지 않고 주소를 따로 두는가 — **폴링**
 *
 * 충전 확정을 기다리는 동안 화면은 잔액을 주기적으로 다시 읽는다. 그런데 `GET /users/{userId}` 는
 * 이메일·전화번호·주소를 함께 돌려주므로, **개인정보를 몇 초마다 다시 실어 보내게 된다.**
 * 잔액은 이제 필드가 열 개짜리 독립된 자원이라 자기 주소를 갖는 것이 맞다.
 * `GET /users/{userId}/bets` · `GET /users/{userId}/claims` · `GET /users/{userId}/entries` 가 이미 그 모양이다.
 *
 * ⚠️ **정본은 하나다.** `GET /users/{userId}` 의 `pointBalance` 와 이 응답의 값은 **같은 서비스
 * 계산**에서 나온다. 두 곳이 각자 계산하면 갈라진다.
 *
 * ## 금액은 전부 문자열이다
 *
 * `BIGINT` 컬럼이고 API 경계는 최소 단위 문자열로 통일한다(`api_convention.md` §5).
 * **건수 둘만 숫자다** — 그쪽은 사람이 세는 값이고 범위가 작다.
 */
export class MyBalanceResponseDto {
  @ApiProperty({
    description:
      '가용 베팅액. **`availableForBet` 과 같은 값이다** — `GET /users/{userId}` 와 베팅 접수 응답이 ' +
      '쓰는 기존 필드명을 유지해 프론트 호환을 지킨다. 새 화면은 `availableForBet` 을 쓴다.',
    example: '1700',
  })
  pointBalance!: string;

  @ApiProperty({
    description:
      '미확정 총액. 결제 검증은 끝났지만 체인 최종 확정 전인 포인트다. **예약분을 포함한다.** ' +
      '베팅 접수·예약에만 쓸 수 있고 인출·온체인 전송에는 쓸 수 없다.',
    example: '1000',
  })
  softBalance!: string;

  @ApiProperty({
    description:
      '확정 총액. 체인 최종 확정을 확인한 포인트이며 체인 `balanceOf` 의 DB 투영이다. ' +
      '**예약분을 포함한다.** 베팅 온체인 전송과 인출에 쓸 수 있다.',
    example: '1000',
  })
  hardBalance!: string;

  @ApiProperty({
    description:
      'Soft 에서 잠긴 금액. 충전 확정을 기다리며 접수된 베팅이 잡아 둔 것이다. ' +
      '**별도 잔액이 아니다** — `softBalance` 안에 포함된다. 빼는 값이지 더하는 값이 아니다.',
    example: '300',
  })
  softReserved!: string;

  @ApiProperty({
    description:
      'Hard 에서 잠긴 금액. 전송을 기다리는 베팅과 접수된 인출이 함께 나눠 쓴다. ' +
      '**별도 잔액이 아니다** — `hardBalance` 안에 포함된다.',
    example: '0',
  })
  hardReserved!: string;

  @ApiProperty({
    description:
      '지금 걸 수 있는 금액. `(soft − softReserved) + (hard − hardReserved)`. ' +
      '`pointBalance` 와 같은 값이다.',
    example: '1700',
  })
  availableForBet!: string;

  @ApiProperty({
    description:
      '지금 인출할 수 있는 금액. `hard − hardReserved`. **Soft 는 포함되지 않는다** — ' +
      '체인에 없는 토큰은 소각할 수 없다. 그래서 이 값이 `availableForBet` 보다 작을 수 있다.',
    example: '1000',
  })
  availableForWithdraw!: string;

  @ApiProperty({
    description:
      '이 사용자의 Soft 총액 상한(`SOFT_BALANCE_MAX_PER_USER`). ' +
      '`softBalance + 충전액` 이 이 값을 넘으면 **결제는 승인됐어도 포인트가 지급되지 않는다.** ' +
      '화면이 충전 전에 막는 근거로 쓴다.',
    example: '1000000',
  })
  softLimit!: string;

  @ApiProperty({
    description:
      '지금 확정을 기다리는 충전 건수(`PAID`). **숫자다** — 금액이 아니라 개수다.',
    example: 1,
  })
  softPendingCount!: number;

  @ApiProperty({
    description:
      '미확정 충전 건수 상한(`SOFT_PENDING_MAX_COUNT`). `softPendingCount` 가 이 값에 ' +
      '닿으면 확정될 때까지 더 선지급받지 못한다 — 체인이 오래 죽어 있을 때 손실이 무한히 ' +
      '쌓이지 않게 하는 장치다.',
    example: 5,
  })
  softPendingLimit!: number;

  @ApiProperty({
    description:
      '하루(KST 달력일)에 충전할 수 있는 총액 상한(`DAILY_CHARGE_MAX_PER_USER`).\n\n' +
      '기본값이 1조라 **사실상 무제한**이다 — 일일 한도를 쓰지 않기로 한 결정이고 ' +
      '(S15P21A503-908), 화면은 이 값이 커도 동작이 달라지지 않아야 한다.\n\n' +
      '🔴 **`softLimit` 과 세는 대상이 다르다.** 저쪽은 *지금 미확정인 Soft* 라 민팅이 ' +
      '확정되면 풀리지만, 이쪽은 **확정돼도 자정까지 줄지 않는다.**',
    example: '1000000000000',
  })
  dailyChargeLimit!: string;

  @ApiProperty({
    description:
      '오늘(KST) 이미 지급된 충전의 합. **포인트를 실제로 받은 줄만** 센다 — 결제 거절이나 ' +
      '한도 초과로 실패한 충전은 들어가지 않는다.',
    example: '30000',
  })
  dailyCharged!: string;

  @ApiProperty({
    description:
      '오늘 더 충전할 수 있는 금액(`dailyChargeLimit − dailyCharged`, 최소 `0`).\n\n' +
      '🔴 **이 값으로 막는 것은 안내이고 최종 판정은 충전 요청이 한다.** 조회 직후 다른 ' +
      '탭에서 충전이 들어오면 이 값은 낡는다. 그래도 화면이 먼저 막아야 하는 이유는, ' +
      '서버가 거절하는 시점에는 **결제가 이미 승인된 뒤**라 환불이 필요한 실패가 되기 ' +
      '때문이다.',
    example: '999999970000',
  })
  dailyChargeRemaining!: string;

  @ApiProperty({
    description:
      '이 한도가 0 으로 돌아가는 시각 (다음 KST 자정, ISO 8601). ' +
      '`dailyChargeRemaining` 이 `0` 일 때 *"언제 다시 되는가"* 로 쓴다.',
    example: '2026-09-16T15:00:00.000Z',
  })
  dailyChargeResetAt!: string;
}

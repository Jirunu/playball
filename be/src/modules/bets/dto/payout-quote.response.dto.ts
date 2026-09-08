/**
 * @file payout-quote.response.dto.ts
 * @description 예상 수령액 견적 응답 DTO.
 * 금액을 풀에 더한 가정의 수령액·배당률과, 그 값을 읽은 블록을 함께 싣는다.
 */

import { ApiProperty } from '@nestjs/swagger';

/**
 * 견적 응답 (S15P21A503-319).
 *
 * ## 요청값 세 개를 되돌려주는 이유
 *
 * 이 엔드포인트는 **금액 한 글자마다** 불린다. 응답이 타자 속도보다 느리면 먼저 보낸 요청의
 * 응답이 나중에 도착해, 화면이 **방금 지운 금액의 견적**을 표시하게 된다. 프론트가 그 응답을
 * 버리려면 "이게 무엇에 대한 답인지" 가 응답 안에 있어야 한다.
 *
 * ## 확정값이 아니다
 *
 * 뒤에 들어오는 남의 베팅이 풀을 다시 바꾼다. 실제 지급액은 **마감 시점 풀**로 정해지므로,
 * 이 값은 *"지금 이 판이 그대로 굳는다면"* 의 답이다. `oddsBlockNumber` 가 그 "지금" 이
 * 언제였는지를 가리킨다.
 */
export class PayoutQuoteDto {
  @ApiProperty({
    description: '요청한 이벤트 ID. 늦게 도착한 응답을 버리기 위한 되울림이다.',
    example: '12',
  })
  eventId!: string;

  @ApiProperty({
    description: '요청한 선택지 번호.',
    example: 0,
  })
  optionIndex!: number;

  @ApiProperty({
    description: '요청한 금액.',
    example: '5000',
  })
  amount!: string;

  @ApiProperty({
    description:
      '견적을 낼 수 있었는지. `false` 면 아래 세 값이 모두 `null` 이다.\n\n' +
      '**경기 상태 때문에 `false` 가 되지는 않는다** — 마감·정산·취소는 409 로 답한다. ' +
      '여기서 `false` 인 경우는 **체인에 물어보지 못했을 때**(RPC 실패)와 ' +
      '**온체인 경기가 아닐 때**(시드 데이터), 그리고 서버 산식이 체인과 어긋났을 때다.',
    example: true,
  })
  available!: boolean;

  @ApiProperty({
    description:
      '적중 시 받는 금액. 표시 단위 정수 **문자열**이며 **원금을 포함한다** ' +
      '(5000 을 걸어 6650 이면 순이익은 1650).\n\n' +
      '⚠️ **확정값이 아니라 조회 시점 추정치다.** 뒤에 들어오는 남의 베팅이 풀을 바꾸면 ' +
      '이 값도 바뀐다. 실제 지급액은 마감 시점 풀로 정해진다.',
    type: String,
    nullable: true,
    example: '6650',
  })
  expectedPayout!: string | null;

  @ApiProperty({
    description:
      '이 금액을 건 뒤의 배당률. **기준점(basis point) 정수 문자열**로 `10000` 이 원금 그대로다.\n\n' +
      '상세 조회(`GET /betting-events/{id}`)의 `oddsBp` 와 **다른 값이다** — 그쪽은 요청자의 ' +
      '베팅이 반영되기 전 값이라 항상 이보다 높게 보인다.\n\n' +
      '아무도 걸지 않은 선택지에 처음 거는 경우 `9500`(원금 미만)이 정상이다. 수수료 5% 는 ' +
      '참여자가 나뿐이어도 빠진다.',
    type: String,
    nullable: true,
    example: '13300',
  })
  oddsBp!: string | null;

  @ApiProperty({
    description:
      '풀을 읽은 블록 번호. **이 견적이 "언제의 판" 인지를 가리킨다.**\n\n' +
      '`available` 이 `true` 일 때만 값이 있다. 견적을 못 낸 경우는 체인을 읽지 못했거나 ' +
      '아예 묻지 않은 경우뿐이라 실을 블록이 없다.',
    type: String,
    nullable: true,
    example: '1234',
  })
  oddsBlockNumber!: string | null;
}

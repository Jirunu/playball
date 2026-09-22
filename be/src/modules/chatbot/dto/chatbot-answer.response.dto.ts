/**
 * @file chatbot-answer.response.dto.ts
 * @description 챗봇 고정 질문 답변 응답 DTO.
 */

import { ApiProperty } from '@nestjs/swagger';
import { CHATBOT_LINK_KINDS, type ChatbotLinkKind } from '@app/shared';

/**
 * 답변 아래에 붙는 이동 버튼.
 *
 * **프론트 경로 문자열을 싣지 않는다** (S15P21A503-733). 어디로 가는지의 **종류**만 말하고
 * 경로 조합은 라우트 정본(`fe/src/app/routePaths.ts`)을 가진 화면이 한다.
 */
export class ChatbotLinkDto {
  @ApiProperty({
    description:
      '버튼에 그대로 쓰는 문구. **항목 버튼이면 이벤트 제목**이고, 길면 30자에서 잘려 ' +
      '`…` 로 끝난다 — 화면에서 다시 자르지 않아도 된다.',
    example: '경기 전체 보기',
  })
  label!: string;

  @ApiProperty({
    description:
      '이동 **대상의 종류**. 화면은 이 값을 switch 로 받아 자기 라우트 경로를 조합한다.\n\n' +
      '`eventDetail` · `raffleDetail` 은 `id` 와 함께 온다. 나머지 셋은 목록 화면이라 `id` 가 없다.\n\n' +
      '🔴 **모르는 값이 오면 그 버튼을 그리지 않는다.** 서버가 종류를 늘리고 화면이 아직 ' +
      '받지 않는 창에서도 말풍선이 통째로 깨지지 않게 한다.',
    enum: CHATBOT_LINK_KINDS,
    example: 'events',
  })
  kind!: ChatbotLinkKind;

  @ApiProperty({
    description:
      '이동 대상 식별자. **상세로 가는 종류에만 있다.**\n\n' +
      '⚠️ **문자열이다.** 내부 id 는 64비트라 JSON 수치로 실으면 큰 값에서 정밀도가 깎인다.',
    example: '58',
    required: false,
  })
  id?: string;
}

/**
 * 고정 질문 하나의 답변.
 *
 * **문장이 완성된 채로 온다.** 화면은 말풍선에 그대로 넣는다 — 숫자 포맷까지 서버가 끝낸다.
 * 경기·응모 객체를 카드로 나열하는 **목록형 응답은 만들지 않는다**(근거 문서 §4-2).
 * 늘어난 것은 버튼의 **개수**이지 버튼 하나가 싣는 정보가 아니다.
 */
export class ChatbotAnswerDto {
  @ApiProperty({
    description: '답변 문장. **항상 채워져 있다.**',
    example: '지금 참여할 수 있는 경기가 3개 있어요.',
  })
  answer!: string;

  @ApiProperty({
    description:
      '이동 버튼들. **순서대로 그린다.**\n\n' +
      '🔴 **개수를 가정하지 않는다** (S15P21A503-676). *"내가 건 베팅"* · *"내가 응모한 거"* 는 ' +
      '1개지만, *"지금 열린 경기"* · *"응모할 수 있는 거"* 는 **항목마다 하나씩** 붙어 최대 6개까지 ' +
      '나온다 (마감 임박순 5개 + 전체 보기). 첫 원소만 그리면 나머지를 조용히 버리게 된다.\n\n' +
      '**비어 있지는 않다** — 답을 들은 사람이 갈 곳은 항상 있다. 그래도 화면은 빈 배열에 ' +
      '버튼을 그리지 않는 것으로 다루면 된다.\n\n' +
      '⚠️ `-675` 는 이 자리가 `link` **단수**였다. 읽는 코드가 아직 없던 때에 ' +
      '`-676` 이 배열로 바꿨다.',
    type: [ChatbotLinkDto],
  })
  links!: ChatbotLinkDto[];
}

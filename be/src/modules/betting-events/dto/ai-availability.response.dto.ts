/**
 * @file ai-availability.response.dto.ts
 * @description 이벤트에 KBO 경기가 붙어 있는지만 싣는 응답 DTO (S15P21A503-814).
 *
 * ## 왜 칸 하나짜리 경로를 따로 여는가
 *
 * 챗봇 도크는 `App.tsx` 에 전역으로 걸려 있어 **경기 상세 화면이 받아 온 `game` 에 닿지
 * 못한다** (S15P21A503-799). 같은 사실을 얻으려면 `GET /betting-events/{id}` 를 한 번 더
 * 불러야 하는데, 그 경로는 풀 집계에 선택지마다의 `eth_call` 까지 태우는 **가장 무거운
 * 읽기**다. 불리언 하나를 얻으려고 그 경로를 타고 응답 본문을 통째로 버리게 된다.
 *
 * ## 🔴 화면 모드를 싣지 않는다
 *
 * `{ mode: 'free' | 'fixed' }` 가 아니라 `{ hasGame }` 이다. **어느 창을 열지는 화면이
 * 정한다** — S15P21A503-733 에서 서버가 FE 경로(`to`)를 들고 있다가 걷어낸 것과 같은
 * 이유다. 서버가 화면 갈래를 들면, 화면이 하나 늘 때마다 서버를 고쳐야 한다.
 */

import { ApiProperty } from '@nestjs/swagger';

/** 이벤트의 경기 연결 여부. */
export class AiAvailabilityDto {
  @ApiProperty({
    description:
      '이 이벤트에 KBO 경기가 연결돼 있는가. `GET /betting-events/{id}` 응답의 ' +
      '`game !== null` 과 **같은 값**이다.\n\n' +
      '`false` 는 **관리자가 손으로 만든 이벤트**라는 뜻이다 (S15P21A503-488). 그 이벤트에는 ' +
      '사전 정보 · 중계 · 사후 요약이 없고, 자유 질의응답을 해도 AI 가 근거로 쓸 경기가 없다.\n\n' +
      '⚠️ **`false` 는 오류가 아니라 답이다** — 200 으로 나간다. 같은 경우를 404 로 합치는 ' +
      '`GET .../pregame-brief` 와 다르다.',
    example: true,
  })
  hasGame!: boolean;
}

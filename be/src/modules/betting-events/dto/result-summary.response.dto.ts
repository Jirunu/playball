/**
 * @file result-summary.response.dto.ts
 * @description 끝난 경기의 AI 복기 응답 DTO (S15P21A503-492).
 *
 * ## 왜 상세 응답의 필드가 아니라 별도 경로인가
 *
 * **로그인을 걸기 위해서다.** 상세 조회(`GET /betting-events/{id}`)는 공개이고 앞으로도
 * 공개다 — 목록·상세·배당은 서비스의 본체라 비로그인에 열려 있어야 유입이 된다. 거기에
 * 필드로 얹으면 **AI 산출물만 막을 방법이 없다** (계약 §2-4).
 *
 * 경로를 나눠 얻은 것이 하나 더 있다 — **상세 응답이 무거워지지 않는다.** 요약은 끝난 경기의
 * 이벤트에만 있는데 상세는 모든 상태에서 불린다.
 *
 * ## 사전 정보와 매다는 키가 다르다
 *
 * 사전 정보는 경기마다 하나라 `gameId` 로 매달리고, 이 요약은 이벤트마다 하나라 `eventId`
 * 로 매달린다 (S15P21A503-486 · -494). 그래서 응답의 식별자도 `gameId` 가 아니라 `eventId` 다.
 */

import { ApiProperty } from '@nestjs/swagger';

/** 경기 종료 후 복기 응답. */
export class ResultSummaryDto {
  @ApiProperty({
    description:
      '`betting_events.id`. **문자열이다**(BigInt).\n\n' +
      '⚠️ 사전 정보 응답이 `gameId` 를 싣는 것과 **키가 다르다** — 요약은 경기가 아니라 ' +
      '이벤트마다 하나다.',
    example: '31',
  })
  eventId!: string;

  @ApiProperty({
    description:
      '요약을 만든 시각 (ISO 8601 UTC). **요청 시각이 아니다** — 생성 워커가 저장한 시점이다.',
    example: '2026-09-12T13:20:00.000Z',
  })
  generatedAt!: string;

  @ApiProperty({
    description:
      '**3~5문장 한 문단.** 구조가 없다 — 화면은 문단 그대로 쓴다.\n\n' +
      '지금 이 문단의 근거는 박스스코어 사실뿐이다(결승타 · 홈런 · 2루타 · 실책 · 병살타). ' +
      '뉴스 결합은 아직 미구현이라 경기 서사보다 기록 요약에 가깝다.\n\n' +
      '⚠️ **실패한 요약은 여기 실리지 않는다.** AI 가 안내 문구를 200 으로 흘리지 않고 502 로 ' +
      '바꿔 주고 워커가 그것을 저장하지 않으므로, *"요약을 생성할 수 없습니다"* 같은 문구 ' +
      '대신 404 `RESULT_SUMMARY_NOT_READY` 가 나간다. **워커는 재시도하지 않으므로** ' +
      '그 경기는 계속 404 다.',
    example:
      '잠실에서 열린 두산과 SSG 의 경기에서 SSG 는 1점을 기록하며 승리하였다. ' +
      '결승타는 4회초 최정의 적시타였고, 두산은 병살타 두 개로 흐름을 잇지 못했다.',
  })
  summary!: string;
}

/** 저장된 요약에 이벤트 ID · 생성 시각을 얹어 응답 모양으로 만든다. */
export function toResultSummaryDto(params: {
  eventId: bigint;
  generatedAt: Date;
  summary: string;
}): ResultSummaryDto {
  return {
    eventId: params.eventId.toString(),
    generatedAt: params.generatedAt.toISOString(),
    summary: params.summary,
  };
}

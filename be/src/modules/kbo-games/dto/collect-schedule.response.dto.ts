/**
 * @file collect-schedule.response.dto.ts
 * @description 관리자 수동 일정 수집 응답 DTO.
 */

import { ApiProperty } from '@nestjs/swagger';

/**
 * 수동 일정 수집 결과 (S15P21A503-863).
 *
 * `saved` · `skipped` 는 스케줄러가 로그에 남기는 값과 **같은 것**이다 — 수동 경로는 그것을
 * 로그 대신 응답으로 돌려준다.
 */
export class CollectScheduleResponseDto {
  @ApiProperty({
    description:
      '실제로 수집한 KST 달력 날짜.\n\n' +
      '🔴 **요청에서 `date` 를 생략하면 서버가 정하므로 이 칸이 필요하다.** ' +
      '`saved: 0 skipped: 0` 만으로는 *"휴식일이라 0건"* 과 *"생각한 날과 다른 날을 봤다"* 가 ' +
      '구별되지 않는다.',
    example: '2026-09-23',
  })
  date!: string;

  @ApiProperty({
    description:
      '새로 넣거나 갱신한 경기 수. **멱등이다** — 같은 날짜로 다시 불러도 행이 늘지 않고 ' +
      '같은 수가 다시 나온다(전부 갱신으로 처리된다).',
    example: 5,
  })
  saved!: number;

  @ApiProperty({
    description:
      '저장하지 않고 넘긴 경기 수. 모르는 상태값이거나, 시작 시각이 없는 신규 경기다. ' +
      '**0 이 아니면 서버 로그에 사유가 경고로 남아 있다.**',
    example: 0,
  })
  skipped!: number;
}

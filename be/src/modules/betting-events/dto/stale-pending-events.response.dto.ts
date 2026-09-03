import { ApiProperty } from '@nestjs/swagger';

/**
 * 결합되지 못한 대기 줄 하나.
 *
 * 이 화면의 목적은 **조용한 실패를 드러내는 것**이다. 생성 인덱서 핸들러는 이상 상황에
 * 예외를 던지지 않는다 — 던지면 인덱서 트랜잭션이 롤백되고 커서가 안 움직여서 이벤트
 * 하나가 인덱서 전체를 세우기 때문이다(S15P21A503-178). 그래서 아래 상황들이 전부
 * 서버 로그의 `warn` 한 줄로만 남는데, 공통적으로 **대기 줄이 짝 없이 남는다.**
 *
 * ```
 * 트랜잭션이 체인에서 실패했다      → 로그가 없어 짝이 안 온다
 * 표시 메타가 바꿔치기됐다          → 해시 불일치로 건너뜀
 * 선택지 개수가 로그와 다르다        → 건너뜀
 * 인덱서가 멈춰 있다                → 아무 일도 일어나지 않는다
 * ```
 */
export class StalePendingEventDto {
  @ApiProperty({
    description:
      '온체인 커밋 해시이자 대기 줄의 결합 키. 인덱서가 이 값으로 짝을 찾는다.',
    example: '0x' + '9'.repeat(64),
  })
  metadataHash!: string;

  @ApiProperty({ description: '이벤트 제목', example: '9/5 두산 vs LG' })
  title!: string;

  @ApiProperty({ description: '종목 대분류', example: 'KBO' })
  category!: string;

  @ApiProperty({
    description: '경기 시작 시각 (ISO 8601)',
    example: '2026-09-05T09:30:00.000Z',
  })
  startsAt!: string;

  @ApiProperty({
    description:
      '대기 줄이 만들어진 시각 (ISO 8601). 이 값으로 잔류 시간을 잰다.',
    example: '2026-09-02T08:41:12.482Z',
  })
  createdAt!: string;
}

export class StalePendingEventsResponseDto {
  @ApiProperty({
    description:
      '오래된 순. 페이지네이션을 두지 않는다 — 정상 운영이면 **비어 있어야 하는 목록**이라 ' +
      '길어지는 것 자체가 이상 신호다. 목록 규약(page·size)은 이벤트 목록 API 가 세운다.',
    type: [StalePendingEventDto],
  })
  items!: StalePendingEventDto[];
}

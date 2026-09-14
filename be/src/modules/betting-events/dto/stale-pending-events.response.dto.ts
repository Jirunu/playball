/**
 * @file stale-pending-events.response.dto.ts
 * @description 장기 미채굴 생성 대기 이벤트 응답 DTO.
 * 온체인 이벤트 로그와 결합되지 못하고 잔류 중인 Pending 이벤트 목록을 정의한다.
 */

import { ApiProperty } from '@nestjs/swagger';

/**
 * 인덱서 로그와 미결합 상태로 잔류 중인 단일 대기 이벤트 DTO.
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

  @ApiProperty({
    description:
      '전송된 체인 ID. 개발 및 다중 체인 환경에서 대기 트랜잭션의 체인을 식별한다.',
    example: 11155111,
    nullable: true,
  })
  chainId!: number | null;

  @ApiProperty({
    description:
      '생성 트랜잭션 해시. 체인 상의 처리 상태(채굴 중/실패/유실)를 추적할 때 사용하며, 전송 실패 시 null일 수 있다.',
    example: '0x' + 'a'.repeat(64),
    nullable: true,
  })
  txHash!: string | null;
}

/**
 * 장기 미체결 대기 이벤트 목록 응답 DTO.
 */
export class StalePendingEventsResponseDto {
  @ApiProperty({
    description:
      '오래된 순. 페이지네이션을 두지 않는다 — 정상 운영이면 **비어 있어야 하는 목록**이라 ' +
      '길어지는 것 자체가 이상 신호다. 목록 규약(page·size)은 이벤트 목록 API 가 세운다.\n\n' +
      '⚠️ **최대 200건까지만 싣는다** (S15P21A503-469). 더 있으면 `truncated` 가 `true` 다.',
    type: [StalePendingEventDto],
  })
  items!: StalePendingEventDto[];

  @ApiProperty({
    description:
      '**`items` 가 잘렸는지**. `true` 면 상한(200)에 걸려 일부만 실려 있다.\n\n' +
      '🔴 이 칸이 있는 이유는 **모른다는 사실을 감추지 않기 위해서다.** 이 목록은 ' +
      '*"체인에 못 올라간 건이 있는가"* 를 묻는 자리다. 조용히 잘린 200건을 보고 ' +
      '"다 봤다" 고 여기면 화면의 목적이 무너진다.\n\n' +
      '`true` 를 보면 개별 확인이 아니라 **원인 조사**로 넘어갈 때다 — 잔류가 200건이면 ' +
      '한 건씩 볼 일이 아니라 릴레이어·체인 쪽이 멈춘 것이다.',
    example: false,
  })
  truncated!: boolean;
}

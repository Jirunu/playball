/**
 * @file admin-kbo-games.response.dto.ts
 * @description 관리자 경기 목록 응답 DTO — 경기마다 생성 가능 여부와 불가 사유를 싣는다.
 */

import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { KBO_GAME_STATUSES } from '@app/shared';
import {
  CREATION_BLOCK_REASONS,
  type CreationBlockReason,
} from '../event-creation.rules';

/** 목록 한 줄 (S15P21A503-862). */
export class AdminKboGameItemDto {
  @ApiProperty({
    description:
      '경기 ID. 생성 요청의 경로 파라미터로 그대로 쓴다. **문자열이다**(BIGINT).',
    example: '31',
  })
  gameId!: string;

  @ApiProperty({
    description: 'KST 달력 날짜.',
    example: '2026-09-22',
  })
  gameDate!: string;

  @ApiProperty({
    description: '실제 시작 시각(ISO 8601). 마감은 이 시각의 30분 전이다.',
    example: '2026-09-22T09:30:00.000Z',
  })
  startsAt!: string;

  @ApiProperty({
    description: '원정 팀. **스크래퍼 값 그대로**라 축약명이다.',
    example: '두산',
  })
  awayTeam!: string;

  @ApiProperty({ description: '홈 팀.', example: '한화' })
  homeTeam!: string;

  @ApiPropertyOptional({
    description:
      '구장. **AI 가 정식명으로 바꿔 준다**(팀명과 다르다). ' +
      '이 칸이 생기기 전에 쌓인 경기는 `null` 이다.',
    example: '한화생명 볼파크',
    nullable: true,
  })
  stadium!: string | null;

  @ApiProperty({
    description: '경기 상태.',
    enum: KBO_GAME_STATUSES,
    example: 'SCHEDULED',
  })
  status!: string;

  @ApiPropertyOptional({
    description:
      '이미 붙어 있는 베팅 이벤트 ID. `null` 이면 아직 없다. ' +
      '**인덱서가 결합을 끝냈을 때만 채워진다** — 전송했는데 아직 결합 전이면 여기는 ' +
      '`null` 이고 `reason` 이 `PENDING_EXISTS` 로 나온다.',
    example: '12',
    nullable: true,
  })
  bettingEventId!: string | null;

  @ApiProperty({
    description: '지금 이 경기에 베팅 이벤트를 만들 수 있는가.',
    example: false,
  })
  creatable!: boolean;

  @ApiPropertyOptional({
    description:
      '못 만드는 이유. **`creatable: true` 면 이 칸이 없다.**\n\n' +
      '- `NOT_SCHEDULED`: 취소·종료된 경기\n' +
      '- `TOO_EARLY`: 내일 이후 경기 (하루 앞서 만들면 사전 정보가 빈약한 채 굳는다)\n' +
      '- `CLOSE_PASSED`: 마감(시작 30분 전)이 지났다. **어제 경기도 여기다**\n' +
      '- `EVENT_EXISTS`: 이미 이벤트가 붙어 있다\n' +
      '- `PENDING_EXISTS`: 전송했는데 인덱서가 아직 결합하지 않았다\n\n' +
      '🔴 **생성 요청이 거절될 때 `details.reason` 에 실리는 값과 같다** — 같은 판정 하나를 쓴다.',
    enum: CREATION_BLOCK_REASONS,
    example: 'PENDING_EXISTS',
  })
  reason?: CreationBlockReason;
}

/** 관리자 경기 목록 응답 (S15P21A503-862). */
export class AdminKboGamesResponseDto {
  @ApiProperty({
    description:
      '그날 경기 전부. **시작 시각 오름차순**이고 만들 수 없는 경기도 포함한다 — ' +
      '왜 못 만드는지 보이는 것이 이 목록의 목적이다.\n\n' +
      '**페이지네이션이 없다.** KBO 는 하루 5경기 안팎이다.',
    type: [AdminKboGameItemDto],
  })
  games!: AdminKboGameItemDto[];
}

/**
 * @file betting-events-page.response.dto.ts
 * @description 베팅 이벤트 목록 페이지네이션 응답 DTO.
 * 이벤트 항목 및 선택지 정보와 페이지 메타데이터를 정의한다.
 */

import { ApiProperty } from '@nestjs/swagger';
import { BETTING_EVENT_STATUSES, type BettingEventStatus } from '@app/shared';
import { ODDS_UNAVAILABLE } from './betting-event-detail.response.dto';

/**
 * 베팅 이벤트 선택지 항목 DTO.
 * 온체인 컨트랙트 매핑용으로 0부터 시작하는 0-indexed number 타입의 optionIndex를 가진다.
 */
export class BettingEventOptionDto {
  @ApiProperty({ description: '0부터 시작하는 온체인 선택지 번호', example: 0 })
  optionIndex!: number;

  @ApiProperty({ description: '표시용 라벨', example: '두산 베어스' })
  label!: string;

  @ApiProperty({
    description:
      '**현재 온체인 풀 기준** 배당률. 원금을 포함한 값이고, 기준점 정수 **문자열**로 ' +
      '`10000` 이 1.00배다(14250 = 1.425배). 화면은 `Number(oddsBp) / 10000` 으로 쓴다. ' +
      '상세 응답의 같은 이름 필드와 뜻·계산이 같으므로 파서를 공유할 수 있다.\n\n' +
      `**\`"${ODDS_UNAVAILABLE}"\` 은 센티널이다** — 0배가 아니라 "산정할 배당이 없다" 는 뜻이며, ` +
      '`oddsBlockNumber` 가 `null` 인 응답에서는 **조회 자체를 못 한 것**이다. ' +
      '두 경우 모두 화면은 "—" 로 표시한다.',
    example: '14250',
  })
  oddsBp!: string;
}

/**
 * 베팅 이벤트 단일 항목 DTO.
 * 프론트엔드 파서와 엄격히 일치해야 하며, 화면 마감(displayClosesAt)과 온체인 마감(closesAt)을 구분하여 제공한다.
 */
export class BettingEventItemDto {
  @ApiProperty({
    description:
      'DB 기본키. **문자열이다** — BigInt 라 자바스크립트 number 범위를 넘을 수 있다. ' +
      '온체인 이벤트 번호(`chainEventId`)가 아니라 이 값이 API 의 식별자다.',
    example: '12',
  })
  id!: string;

  @ApiProperty({ description: '이벤트 제목', example: '9/5 두산 vs LG' })
  title!: string;

  @ApiProperty({
    description:
      '설명. **당분간 항상 `null` 이다** — 관리자 생성 폼에 입력칸이 없다. ' +
      '필드를 빼지 않는 이유는 프론트가 `string | null` 로 이미 받고 있기 때문이다.',
    nullable: true,
    example: null,
  })
  description!: string | null;

  @ApiProperty({ description: '종목 대분류', example: 'KBO' })
  category!: string;

  @ApiProperty({
    type: [BettingEventOptionDto],
    description: '선택지. 번호 오름차순',
  })
  options!: BettingEventOptionDto[];

  @ApiProperty({
    description:
      '**저장된 값이 아니라 조회 시점에 판정한 값이다.** 화면 마감이 지난 `OPEN` 행은 ' +
      '`CLOSED` 로 나온다 — 마감 잡이 폴링 주기만큼 늦게 도는 구간을 메운다.',
    enum: BETTING_EVENT_STATUSES,
    example: 'OPEN',
  })
  status!: BettingEventStatus;

  @ApiProperty({
    description: '경기 시작 시각 (ISO 8601). 마감보다 뒤다.',
    example: '2026-09-05T09:30:00.000Z',
  })
  startsAt!: string;

  @ApiProperty({
    description: '온체인 마감. 컨트랙트가 이 시각으로 판단한다.',
    example: '2026-09-05T09:00:00.000Z',
  })
  closesAt!: string;

  @ApiProperty({
    description:
      '화면에 보여줄 마감 = `closesAt − CLOSE_MARGIN_SECONDS`. 막판 베팅이 체인에서 ' +
      '거절되는 것을 막는 여유 구간이다. **프론트가 계산하지 않는다** — 여유 값이 ' +
      '환경마다 다르고(로컬 15초 / Sepolia 60초) 기본값이 없어서, 프론트가 자기 상수를 ' +
      '들면 환경이 바뀔 때 에러 없이 조용히 어긋난다.',
    example: '2026-09-05T08:59:45.000Z',
  })
  displayClosesAt!: string;

  @ApiProperty({
    description: '최소 베팅액. 표시 단위 정수 **문자열**',
    example: '1000',
  })
  minBet!: string;

  @ApiProperty({ description: '최대 베팅액. 문자열', example: '100000' })
  maxBet!: string;

  @ApiProperty({
    description: '목록 정렬 기준. 최신순 고정이다',
    example: '2026-09-03T05:12:00.000Z',
  })
  createdAt!: string;
}

/**
 * 베팅 이벤트 페이지네이션 응답 DTO.
 * 공통 응답 봉투 규격에 맞추어 `data` 내부에 항목 목록과 페이지 메타데이터를 포함한다.
 */
export class BettingEventsPageDto {
  @ApiProperty({ type: [BettingEventItemDto], description: '최신순' })
  items!: BettingEventItemDto[];

  @ApiProperty({ description: '요청한 페이지. 1부터', example: 1 })
  page!: number;

  @ApiProperty({ description: '요청한 페이지 크기', example: 20 })
  size!: number;

  @ApiProperty({ description: '조건에 맞는 전체 건수', example: 137 })
  totalElements!: number;

  @ApiProperty({
    description:
      '`ceil(totalElements / size)`. **0건이면 0이다** — 1로 두면 화면이 ' +
      '"1페이지 중 1페이지" 라면서 목록은 비어 있는 상태가 된다.',
    example: 7,
  })
  totalPages!: number;

  @ApiProperty({
    description:
      '이 페이지의 `oddsBp` 를 읽은 온체인 블록 번호. 정수 **문자열**이다.\n\n' +
      '**한 페이지의 모든 선택지를 같은 블록에서 읽는다.** 선택지마다 다른 블록을 쓰면 ' +
      '그 사이 체결로 분자와 분모가 어긋나 어느 시점에도 존재한 적 없는 배당률이 나온다.\n\n' +
      '**`null` 은 체인에 물어보지 못했다는 뜻이다**(노드 장애 등). 이때 모든 `oddsBp` 가 ' +
      `\`"${ODDS_UNAVAILABLE}"\` 이지만 그것은 "배당이 없다" 가 아니라 "모른다" 다. ` +
      '나머지 필드는 DB 값이므로 정상이며, 배당 한 칸 때문에 목록 전체를 막지 않는다.',
    type: String,
    nullable: true,
    example: '1042',
  })
  oddsBlockNumber!: string | null;
}

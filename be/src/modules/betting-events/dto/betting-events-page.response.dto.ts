import { ApiProperty } from '@nestjs/swagger';
import { BETTING_EVENT_STATUSES, type BettingEventStatus } from '@app/shared';

/**
 * 선택지 하나.
 *
 * 식별자가 `id` 가 아니라 `optionIndex` 이고 **0부터**다. 체인에 기록되는 값이 이것이라
 * 베팅 API 가 이 번호로 선택지를 가리킨다. 1부터로 잘못 알면 한 칸 밀린 곳에 베팅된다.
 *
 * **`number` 로 내보낸다.** 프론트 파서가 `typeof option.optionIndex !== 'number'` 로
 * 검사한다(`adminBettingEventsApi.ts`). 다른 값들과 달리 문자열로 바꾸면 목록이 통째로 죽는다.
 */
export class BettingEventOptionDto {
  @ApiProperty({ description: '0부터 시작하는 온체인 선택지 번호', example: 0 })
  optionIndex!: number;

  @ApiProperty({ description: '표시용 라벨', example: '두산 베어스' })
  label!: string;
}

/**
 * 목록 항목 하나.
 *
 * ## 이 DTO 의 필드 이름과 타입은 프론트 파서와 1:1 이다
 *
 * `fe/src/features/betting-events/api/adminBettingEventsApi.ts` 의 `parseBettingEvent` 가
 * 필드를 하나씩 검사하고, **하나라도 어긋나면 `TypeError` 를 던져 목록 전체가 안 뜬다.**
 * 부분 실패가 아니라 전체 실패다. 서버는 200 을 냈으므로 서버 로그에도 아무것도 안 남는다.
 *
 * 필드를 **더하는 것은 안전하다** — 파서는 자기가 아는 키만 읽는다. 위험한 것은 이름 변경과 제거다.
 *
 * ## 시각이 세 개다
 *
 * ```
 * 이벤트 생성 ─── displayClosesAt ─── closesAt ─── startsAt
 *                  (화면 마감)       (온체인 마감)   (경기 시작)
 * ```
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
 * 페이지 한 장.
 *
 * 페이지 정보를 봉투의 형제 `meta` 로 두지 않고 `data` 안에 넣는다(`api_convention.md` §7).
 * `ResponseInterceptor` 가 `{ success, data }` 만 만들기 때문에 형제로 두려면 인터셉터를
 * 고쳐야 하는데, 안쪽에 두면 그럴 필요가 없다.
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
}

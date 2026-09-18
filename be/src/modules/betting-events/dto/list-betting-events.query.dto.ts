/**
 * @file list-betting-events.query.dto.ts
 * @description 베팅 이벤트 목록 조회 쿼리 파라미터 DTO.
 * 페이지 번호, 페이지 크기, 상태 · 키워드 · 경기일 범위 · 내 참여 여부 · 구장 필터링 조건을
 * 검증한다.
 */

import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { BETTING_EVENT_STATUSES, type BettingEventStatus } from '@app/shared';

/** 기본 페이지 번호 (1-indexed). */
export const DEFAULT_PAGE = 1;
/** 기본 페이지 크기. */
export const DEFAULT_SIZE = 20;
/** 페이지당 최대 조회 가능 건수. */
export const MAX_SIZE = 100;
/** 키워드 길이 상한. title 이 VarChar(200) 이라 그보다 긴 검색어는 어차피 0건이다. */
export const MAX_QUERY_LENGTH = 200;
/** 구장명 길이 상한. stadium 이 VarChar(50) 이라 그보다 긴 검색어는 어차피 0건이다. */
export const MAX_STADIUM_LENGTH = 50;

/**
 * 목록 정렬 키 (S15P21A503-584).
 *
 * `closesAt` 은 단순 오름차순이 아니라 **복합 정렬**이다 — 참여 가능한 것 먼저(마감 임박순),
 * 그다음 나머지(마감 내림차순). 단순 오름차순이면 가장 오래전에 끝난 경기가 1번째로 온다.
 */
export const EVENT_SORTS = ['closesAt', 'createdAt'] as const;
export type EventSort = (typeof EVENT_SORTS)[number];

/**
 * 달력 날짜 **모양**만 본다 (S15P21A503-583).
 *
 * ⚠️ `2026-02-31` 처럼 **없는 날짜는 여기서 못 거른다.** 실존 여부와 `from ≤ to` 는
 * 두 필드를 함께 봐야 하는 판정이라 서비스가 본다 (`buildStartsAtRange`).
 */
const CALENDAR_DATE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * 내 참여 여부 필터 값 (S15P21A503-634).
 *
 * `betPlaced=true|false` 같은 boolean 이 아니라 문자열 열거인 이유는 **쿼리스트링에 boolean
 * 이 없어서**다. `true`/`1`/`yes` 중 무엇을 참으로 볼지 변환 규칙을 따로 얹어야 하고, 값이
 * 셋으로 늘 때 타입을 바꿔야 한다. `status`·`sort` 와 같은 모양으로 둔다.
 *
 * ⚠️ **판정 기준은 여기가 아니라 서비스의 `PLACED_BET_STATUSES` 다.** 이 열거는 값 집합만
 * 정한다 — `placed` 가 무엇을 뜻하는지는 카드의 `myBetPlaced` 와 같은 상수가 정해야 한다.
 */
export const MINE_FILTERS = ['placed', 'unplaced'] as const;
export type MineFilter = (typeof MINE_FILTERS)[number];

/**
 * 이벤트 목록 조회 쿼리 DTO.
 *
 * `status` · `q` · `from` · `to` · `mine` · `stadium` 은 전부 선택이고 **서로 AND 로 묶인다.**
 *
 * 정렬 기본값은 **경로마다 다르다** — 공개 목록은 `closesAt`, 관리자 목록은 `createdAt` 이다
 * (S15P21A503-584). 그래서 여기에 `default` 를 적지 않는다. 적으면 DTO 가 값을 채워 버려
 * 호출자가 자기 기본값을 정할 수 없다.
 */
export class ListBettingEventsQueryDto {
  @ApiPropertyOptional({
    description: '1부터 시작한다. 0 이나 음수는 400 이다.',
    default: DEFAULT_PAGE,
    minimum: 1,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @ApiPropertyOptional({
    description: '한 페이지 건수.',
    default: DEFAULT_SIZE,
    minimum: 1,
    maximum: MAX_SIZE,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(MAX_SIZE)
  size?: number;

  @ApiPropertyOptional({
    description:
      '생략하면 전 상태를 돌려준다. **판정은 파생 상태 기준**이다 — 화면 마감이 지난 ' +
      '`OPEN` 행은 `CLOSED` 로 조회된다. 그래야 필터와 응답의 `status` 가 어긋나지 않는다. ' +
      '**관리자 목록에서는 그 기준이 온체인 마감(`closesAt`)이다**(S15P21A503-789).',
    enum: BETTING_EVENT_STATUSES,
  })
  @IsOptional()
  @IsIn(BETTING_EVENT_STATUSES)
  status?: BettingEventStatus;

  @ApiPropertyOptional({
    description:
      '**기본값은 경로마다 다르다** — 공개 목록은 `closesAt`, 관리자 목록은 `createdAt` 이다.\n\n' +
      '`closesAt` 은 단순 오름차순이 아니다. **참여 가능한 것이 먼저 오고**(마감 임박순), ' +
      '그다음 나머지가 마감 내림차순(최근에 끝난 것 먼저)으로 붙는다. 마감 시각이 같으면 ' +
      '**참여자가 많은 쪽**이 위다.',
    enum: EVENT_SORTS,
  })
  @IsOptional()
  @IsIn(EVENT_SORTS)
  sort?: EventSort;

  @ApiPropertyOptional({
    description:
      '제목(`title`) 부분 일치. **대소문자를 가리지 않는다.** 생략하면 걸지 않는다. ' +
      '설명·팀명은 보지 않는다 — 자동 생성 이벤트는 제목에 팀명이 들어 있다.',
    maxLength: MAX_QUERY_LENGTH,
    example: '한화',
  })
  @IsOptional()
  @IsString()
  @MaxLength(MAX_QUERY_LENGTH)
  q?: string;

  @ApiPropertyOptional({
    description:
      '경기 시작일 하한. **KST 달력 날짜**이고 그날 00:00:00 KST 부터 포함한다. ' +
      '`to` 없이 단독으로 쓸 수 있다.',
    example: '2026-09-14',
    format: 'date',
  })
  @IsOptional()
  @Matches(CALENDAR_DATE, { message: 'from must be formatted as YYYY-MM-DD' })
  from?: string;

  @ApiPropertyOptional({
    description:
      '경기 시작일 상한. **KST 달력 날짜**이고 그날 23:59:59.999 KST 까지 포함한다. ' +
      '`from` 없이 단독으로 쓸 수 있다.',
    example: '2026-09-14',
    format: 'date',
  })
  @IsOptional()
  @Matches(CALENDAR_DATE, { message: 'to must be formatted as YYYY-MM-DD' })
  to?: string;

  @ApiPropertyOptional({
    description:
      '**조회자 본인**의 참여 여부로 거른다 (S15P21A503-634). `placed` 는 건 것만, ' +
      '`unplaced` 는 안 건 것만이다. 생략하면 걸지 않는다.\n\n' +
      '판정은 카드의 `myBetPlaced` 와 **같은 기준**이다 — 접수(`QUEUED`)와 확정(`CONFIRMED`) ' +
      '만 "걸었다" 로 본다. 거절(`REJECTED`)만 있는 이벤트는 다시 걸 수 있으므로 ' +
      '`unplaced` 에 나오고, 그 카드의 `myBetPlaced` 도 `false` 다.\n\n' +
      '⚠️ **비로그인 요청에 이 값이 오면 400** 이다 (`VALIDATION_FAILED`). 조건을 조용히 ' +
      '무시하면 사용자가 건 줄 아는 조건이 안 걸리고, 빈 목록을 주면 "안 건 경기가 하나도 ' +
      '없다" 는 사실과 반대가 된다. 401 이 아닌 이유는 **인증 실패가 아니라 입력 오류**여서다 ' +
      '— 401 은 세션 종료를 뜻해 프론트가 로그인 상태를 내린다.',
    enum: MINE_FILTERS,
  })
  @IsOptional()
  @IsIn(MINE_FILTERS)
  mine?: MineFilter;

  @ApiPropertyOptional({
    description:
      '경기가 열리는 구장 (S15P21A503-635). **부분 일치이고 대소문자를 가리지 않는다** — ' +
      '`잠실` 로 `잠실야구장` 이, `kt` 로 `수원KT위즈파크` 가 걸린다.\n\n' +
      '**공백은 무시한다.** 입력을 공백으로 쪼개 조각을 **전부 포함**하는 구장만 남기므로 ' +
      '`잠실 야구장` 도 `잠실야구장` 에 걸리고 순서도 가리지 않는다(`야구장 잠실`). ' +
      '⚠️ 반대 방향은 안 된다 — 저장값에 있는 공백을 빼고 붙여 친 `한화생명볼파크` 는 ' +
      '0건이다. `한화` 나 `볼파크` 로 치면 걸린다.\n\n' +
      '`대전` · `문학` 은 **별칭으로 잇는다.** 구장 정식명이 `한화생명 볼파크` · ' +
      '`인천SSG랜더스필드` 라 그 지역명이 값에 남아 있지 않아서다. 나머지 일곱 구장은 ' +
      '축약명이 정식명 안에 그대로 있어 별칭이 필요 없다 — **축약명 아홉 개가 전부 걸린다.**\n\n' +
      '⚠️ **두 가지가 조건에서 빠진다.** ① 구장이 비어 있는 과거 경기 — AI 가 이 칸을 주기 ' +
      '전에 쌓인 행이고 소급해 채우지 않는다(S15P21A503-555). ② **연결된 경기가 없는 ' +
      '이벤트 전부** — 관리자가 손으로 만든 이벤트에는 구장 정보 자체가 없다. 둘 다 "틀린 ' +
      '결과" 가 아니라 "덜 나오는 결과" 다.',
    maxLength: MAX_STADIUM_LENGTH,
    example: '잠실',
  })
  @IsOptional()
  @IsString()
  @MaxLength(MAX_STADIUM_LENGTH)
  stadium?: string;
}

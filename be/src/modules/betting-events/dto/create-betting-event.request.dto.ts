/**
 * @file create-betting-event.request.dto.ts
 * @description 관리자 베팅 이벤트 생성 요청 DTO.
 * 온체인 컨트랙트 등록 및 메타데이터 해시 생성에 필요한 입력 필드의 형식과 제약 조건을 검증한다.
 */

import { ApiProperty } from '@nestjs/swagger';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsISO8601,
  IsString,
  Length,
  Matches,
} from 'class-validator';

/**
 * ISO 8601 시각 문자열의 명시적 UTC 오프셋(`Z` 또는 `±HH:MM`) 접미사 정규식.
 * 서버 실행 환경(로컬 시간대 vs UTC 컨테이너)에 따른 시간대 해석 편차와 메타데이터 해시 왜곡을 방지한다.
 */
const UTC_OFFSET_SUFFIX = /(?:Z|[+-]\d{2}:\d{2})$/;

/**
 * 베팅 이벤트 생성 요청 DTO.
 * 필드 간 관계 검증(시각 선후 관계, 최소/최대 베팅액 비교 등)은 서비스 계층(`assertConsistent`)에서 수행한다.
 */
export class CreateBettingEventRequestDto {
  @ApiProperty({
    description:
      '이벤트 제목. **메타데이터 해시에 들어가 생성 후 변경할 수 없다.**',
    example: '두산 vs LG',
  })
  @IsString()
  @Length(1, 200)
  title!: string;

  @ApiProperty({
    description:
      '종목 대분류. 온체인 메타데이터 해시 대상이 아닌 표시용 필드다.',
    example: 'KBO',
  })
  @IsString()
  @Length(1, 50)
  category!: string;

  @ApiProperty({
    description:
      '선택지 라벨. 배열 순서가 곧 optionIndex(0부터)이며 메타데이터 해시에 포함된다. ' +
      '**팀명은 축약명으로 넣는다** — 화면 구단색과 AI 의 팀 식별이 이 값을 열쇠로 쓰고, ' +
      '경기 수집 워커가 만드는 이벤트도 축약명이라 정식명을 섞으면 두 형식이 공존한다 (ADR-0013).',
    example: ['두산', 'LG'],
    type: [String],
  })
  @IsArray()
  @ArrayMinSize(2)
  @ArrayMaxSize(255)
  @IsString({ each: true })
  @Length(1, 100, { each: true })
  @ArrayUnique((label: string) => label.trim())
  labels!: string[];

  @ApiProperty({
    description:
      '경기 시작 시각. ISO 8601이며 UTC 오프셋(Z 또는 ±HH:MM)이 필수다.',
    example: '2026-09-05T18:30:00+09:00',
  })
  @IsISO8601()
  @Matches(UTC_OFFSET_SUFFIX, {
    message: 'startsAt must end with a UTC offset (Z or ±HH:MM)',
  })
  startsAt!: string;

  @ApiProperty({
    description:
      '온체인 참가 마감 시각. ISO 8601이며 UTC 오프셋(Z 또는 ±HH:MM)이 필수다.',
    example: '2026-09-05T18:00:00+09:00',
  })
  @IsISO8601()
  @Matches(UTC_OFFSET_SUFFIX, {
    message: 'closesAt must end with a UTC offset (Z or ±HH:MM)',
  })
  closesAt!: string;

  @ApiProperty({
    description:
      '최소 베팅액. 포인트 정밀도 보존을 위한 양의 정수 문자열이다. ' +
      '다만 인덱서가 쓰는 컬럼이 `BIGINT` 라 `9223372036854775807` 을 넘으면 400 이다(S15P21A503-311).',
    example: '1000',
  })
  @Matches(/^[1-9][0-9]*$/, {
    message: 'minBet must be a positive integer string',
  })
  minBet!: string;

  @ApiProperty({
    description:
      '최대 베팅액. minBet 이상의 양의 정수 문자열이다. ' +
      '다만 인덱서가 쓰는 컬럼이 `BIGINT` 라 `9223372036854775807` 을 넘으면 400 이다(S15P21A503-311).',
    example: '100000',
  })
  @Matches(/^[1-9][0-9]*$/, {
    message: 'maxBet must be a positive integer string',
  })
  maxBet!: string;
}

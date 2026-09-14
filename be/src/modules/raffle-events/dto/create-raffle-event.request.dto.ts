/**
 * @file 응모 이벤트 등록 요청 DTO
 * @description 관리자가 입력하는 이벤트 본문과 상품 정보의 형식·제약을 정의한다.
 * 필드 간 관계 검증(시각 선후)은 서비스 계층이 담당한다.
 */

import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsInt,
  IsISO8601,
  IsObject,
  IsOptional,
  IsString,
  Length,
  Matches,
  Max,
  Min,
  ValidateNested,
} from 'class-validator';

/**
 * 상품 하나의 최대 당첨 인원 (S15P21A503-469, 감사 RAF-04).
 *
 * 🔴 `raffle_prizes.quantity` 도 `Int`(int32)라 상한이 없으면 21억을 넘는 값이 INSERT 까지
 * 가서 500 이 된다. 투입 수량과 달리 잔액 같은 뒷단 제동이 **아예 없어서** 도달이 더 쉽다 —
 * 관리자가 오타 한 번 내면 그대로 닿는다.
 *
 * 값이 크면 `selectWinnersWithSeed` 의 라운드 수도 그만큼 늘어난다(후보 수 이하로 조기
 * 종료되긴 한다). 투입 수량과 같은 1만으로 맞춘다 — 다른 숫자를 쓸 근거가 없고, 둘이
 * 다르면 왜 다른지를 설명해야 한다.
 */
export const MAX_PRIZE_QUANTITY = 10_000;

/**
 * ISO 8601 시각 문자열의 명시적 UTC 오프셋(`Z` 또는 `±HH:MM`) 접미사 정규식.
 * 오프셋이 없으면 서버 실행 환경의 시간대에 따라 같은 문자열이 다른 시각으로 해석된다.
 */
const UTC_OFFSET_SUFFIX = /(?:Z|[+-]\d{2}:\d{2})$/;

/**
 * 응모 상품 등록 요청 DTO.
 * 프로토타입은 이벤트당 상품 한 줄만 두며 `quantity` 가 곧 당첨 인원이다.
 */
export class CreateRafflePrizeRequestDto {
  @ApiProperty({ description: '상품명', example: 'KBO 구단 굿즈 세트' })
  @IsString()
  @Length(1, 200)
  name!: string;

  @ApiProperty({
    description:
      '당첨 인원. 추첨이 이 수만큼 뽑는다. **10,000 명까지** — 넘으면 400 이다.',
    example: 3,
    minimum: 1,
    maximum: MAX_PRIZE_QUANTITY,
  })
  @IsInt()
  @Min(1)
  @Max(MAX_PRIZE_QUANTITY)
  quantity!: number;

  @ApiPropertyOptional({
    description: '상품 설명. 화면 상세에만 쓰이며 추첨 로직과 무관하다.',
    example: '구단 모자와 유니폼이 들어 있습니다.',
  })
  @IsOptional()
  @IsString()
  @Length(1, 1000)
  description?: string;

  @ApiPropertyOptional({
    description: '상품 이미지 URL',
    example: 'https://cdn.example.com/prizes/kbo-goods.png',
  })
  @IsOptional()
  @IsString()
  @Length(1, 500)
  imageUrl?: string;
}

/**
 * 응모 이벤트 등록 요청 DTO.
 * 체인을 거치지 않으므로 온체인 커밋용 필드가 없다.
 */
export class CreateRaffleEventRequestDto {
  @ApiProperty({
    description: '이벤트 제목',
    example: '9월 KBO 굿즈 응모',
  })
  @IsString()
  @Length(1, 200)
  title!: string;

  @ApiProperty({
    description:
      '응모 시작 시각. ISO 8601이며 UTC 오프셋(Z 또는 ±HH:MM)이 필수다.',
    example: '2026-09-05T00:00:00+09:00',
  })
  @IsISO8601()
  @Matches(UTC_OFFSET_SUFFIX, {
    message: 'opensAt must end with a UTC offset (Z or ±HH:MM)',
  })
  opensAt!: string;

  @ApiProperty({
    description:
      '응모 마감 시각. ISO 8601이며 UTC 오프셋(Z 또는 ±HH:MM)이 필수다.',
    example: '2026-09-12T00:00:00+09:00',
  })
  @IsISO8601()
  @Matches(UTC_OFFSET_SUFFIX, {
    message: 'closesAt must end with a UTC offset (Z or ±HH:MM)',
  })
  closesAt!: string;

  @ApiProperty({
    description:
      '1엔트리당 차감할 마일리지. 마일리지 정밀도 보존을 위한 양의 정수 문자열이다.',
    example: '100',
  })
  @Matches(/^[1-9][0-9]*$/, {
    message: 'entryPrice must be a positive integer string',
  })
  entryPrice!: string;

  @ApiProperty({
    type: CreateRafflePrizeRequestDto,
    description: '응모 상품. 이벤트와 함께 한 트랜잭션으로 만들어진다.',
  })
  // @ValidateNested 는 값이 없는 경우를 통과시킨다 — 안을 볼 대상이 없기 때문이다.
  // @IsObject 가 없으면 상품을 빼고 보낸 요청이 검증을 지나 서비스에서 터진다.
  @IsObject()
  @ValidateNested()
  @Type(() => CreateRafflePrizeRequestDto)
  prize!: CreateRafflePrizeRequestDto;
}

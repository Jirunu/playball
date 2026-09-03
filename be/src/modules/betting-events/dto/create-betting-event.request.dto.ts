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
 * 관리자 이벤트 생성 요청 (Slice 1.1.1).
 *
 * 필드 이름과 개수는 프론트가 이미 확정했다 — `fe/src/features/betting-events/model/types.ts`
 * 의 `CreateBettingEventRequest` 그대로다. 여기 없는 필드는 전역 `ValidationPipe` 의
 * `forbidNonWhitelisted` 가 400 으로 막는다. 프론트 매퍼가 `teamA`·`teamB` 를 떼어내고
 * 보내는 이유가 이것이다(선택지 자동 채움용 입력이라 백엔드에 컬럼이 없다).
 *
 * **`description` 을 받지 않는다.** 생성 폼에 입력칸이 없어 항상 비어 있고, 서버가 `null` 로
 * 채운다. 해시 함수가 `null` 을 빈 문자열로 정규화하므로 나중에 칸이 생겨도 계산 규칙은
 * 바뀌지 않는다.
 *
 * ## 여기서 하지 않는 검증
 *
 * **필드 사이의 관계**(마감 < 경기 시작, 최소 ≤ 최대, 마감이 미래인가)는 서비스가 본다.
 * class-validator 의 날짜 비교 데코레이터는 클래스가 **로드될 때** 기준 시각이 고정돼,
 * 서버가 오래 떠 있으면 과거 시각을 미래로 판정한다. 관계 규칙을 한 곳에 모아 두는 편이
 * 낫기도 하다 — `betting-events.service.ts` 의 `assertConsistent` 참고.
 */
export class CreateBettingEventRequestDto {
  @ApiProperty({
    description:
      '이벤트 제목. **메타데이터 해시에 들어가 생성 후 변경할 수 없다.**',
    example: '9/5 두산 베어스 vs LG 트윈스',
  })
  @IsString()
  @Length(1, 200)
  title!: string;

  @ApiProperty({
    description:
      '종목 대분류. 값 집합을 정한 문서가 없어 문자열로 받는다 — 지금은 프론트 상수가 `KBO` 하나다. ' +
      '**해시 대상이 아니다**(합의 가이드 D7). 표시용이며 온체인 규칙 중 이 값을 보는 것은 없다.',
    example: 'KBO',
  })
  @IsString()
  @Length(1, 50)
  category!: string;

  @ApiProperty({
    description:
      '선택지 라벨. **배열 순서가 곧 `optionIndex`(0부터)이고 해시에도 들어간다** — 순서를 바꾸면 다른 이벤트다. ' +
      '컨트랙트가 2개 미만을 거절하고 개수를 `uint8` 로 싣는다. **서로 달라야 한다.**',
    example: ['두산 베어스', 'LG 트윈스'],
    type: [String],
  })
  @IsArray()
  @ArrayMinSize(2)
  @ArrayMaxSize(255)
  @IsString({ each: true })
  @Length(1, 100, { each: true })
  // 같은 라벨이 둘이면 사용자가 선택지를 구분할 수 없고, **라벨은 해시에 들어가 생성 후
  // 고칠 수 없다.** 프론트 폼이 이미 막지만(`AdminEventCreate.tsx`) API 를 직접 부르면
  // 그대로 통과했다 — 화면 검증은 사용자 편의이고 규칙의 집행은 서버 몫이다.
  //
  // 비교 전에 trim 하는 것도 프론트와 맞춘 것이다. 그쪽이 `labels[0].trim() ===
  // labels[1].trim()` 로 보므로, 여기서 원문 그대로 비교하면 `'두산'` 과 `'두산 '` 이
  // 서버에서만 통과해 두 검증이 어긋난다.
  @ArrayUnique((label: string) => label.trim())
  labels!: string[];

  @ApiProperty({
    description:
      '경기 시작 시각. ISO 8601. **해시에 들어가 생성 후 변경할 수 없고, 마감보다 뒤다.**',
    example: '2026-09-05T18:30:00+09:00',
  })
  @IsISO8601()
  startsAt!: string;

  @ApiProperty({
    description:
      '온체인 참가 마감 시각. ISO 8601. 컨트랙트가 이 값으로 베팅을 거절하며 **현재보다 뒤여야 한다.** ' +
      '화면에 보여줄 마감은 이보다 앞이고(여유 구간) 목록 API 가 계산해 내려준다.',
    example: '2026-09-05T18:00:00+09:00',
  })
  @IsISO8601()
  closesAt!: string;

  @ApiProperty({
    description:
      '최소 베팅액. **정수 문자열이다** — 포인트 토큰은 decimals 0 이라 값이 곧 포인트 수이고, ' +
      'number 로 다루면 정밀도를 잃는다. 0 은 컨트랙트가 거절한다.',
    example: '1000',
  })
  @Matches(/^[1-9][0-9]*$/, {
    message: 'minBet must be a positive integer string',
  })
  minBet!: string;

  @ApiProperty({
    description: '최대 베팅액. 정수 문자열이며 `minBet` 이상이어야 한다.',
    example: '100000',
  })
  @Matches(/^[1-9][0-9]*$/, {
    message: 'maxBet must be a positive integer string',
  })
  maxBet!: string;
}

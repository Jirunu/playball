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
/**
 * 시각 문자열이 **UTC 오프셋으로 끝나는지** 본다 (S15P21A503-278).
 *
 * ## 왜 필요한가
 *
 * 서비스가 이 값을 `new Date()` 로 파싱하는데, 오프셋이 없으면 JS 명세가
 * **"실행 중인 컴퓨터의 시간대로 채우라"** 고 정해 두었다. 개발자 PC(Asia/Seoul)와
 * 배포 컨테이너(UTC)가 같은 요청을 9시간 다른 시각으로 저장하고, **아무 에러도 나지 않는다.**
 * `startsAt` 은 온체인 메타데이터 해시 재료라 잘못 들어가면 되돌릴 수 없다.
 *
 * ## `Z` 와 `±HH:MM` 만 받는다
 *
 * ECMAScript 명세가 파싱을 보장하는 두 형태다. 나머지는 명세 밖이라 엔진이 받아 줄지가
 * 구현에 달려 있고, 실제로 갈린다.
 *
 * | 입력 | V8 | 받는가 |
 * |---|---|---|
 * | `...+09:00` · `...Z` | 규정대로 | ✅ |
 * | `...+0900` (콜론 없음) | 받아 준다 | ❌ 다른 런타임 보장 없음 |
 * | `...z` (소문자) | 받아 준다 | ❌ 같은 이유 |
 * | `...+09` (시간만) | **`Invalid Date`** | ❌ 아래 참고 |
 * | `2026-09-05` (날짜만) | UTC 자정 | ❌ 관리자가 의도한 마감일 리 없다 |
 *
 * `+09` 가 특히 위험하다. `Invalid Date` 의 `getTime()` 은 `NaN` 이고 **`NaN` 은 어떤
 * 비교에도 `false` 를 주므로**, `assertConsistent` 의 "마감이 과거인가"·"시작보다 뒤인가"
 * 를 전부 소리 없이 통과한다. 목 체인 어댑터도 `metadataHash` 형식만 보기 때문에
 * **201 Created 가 나갔다.** 실체인에서야 `BigInt(NaN)` 이 던진다.
 *
 * 끝부분만 보므로 형식 전체 검증은 `@IsISO8601()` 이 계속 맡는다. 둘이 짝이다.
 */
const UTC_OFFSET_SUFFIX = /(?:Z|[+-]\d{2}:\d{2})$/;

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
      '경기 시작 시각. ISO 8601이며 **UTC 오프셋(`Z` 또는 `±HH:MM`)이 필수다** — 없으면 400. ' +
      '**해시에 들어가 생성 후 변경할 수 없고, 마감보다 뒤다.**',
    example: '2026-09-05T18:30:00+09:00',
  })
  @IsISO8601()
  @Matches(UTC_OFFSET_SUFFIX, {
    message: 'startsAt must end with a UTC offset (Z or ±HH:MM)',
  })
  startsAt!: string;

  @ApiProperty({
    description:
      '온체인 참가 마감 시각. ISO 8601이며 **UTC 오프셋(`Z` 또는 `±HH:MM`)이 필수다** — 없으면 400. ' +
      '컨트랙트가 이 값으로 베팅을 거절하며 **현재보다 뒤여야 한다.** ' +
      '화면에 보여줄 마감은 이보다 앞이고(여유 구간) 목록 API 가 계산해 내려준다.',
    example: '2026-09-05T18:00:00+09:00',
  })
  @IsISO8601()
  @Matches(UTC_OFFSET_SUFFIX, {
    message: 'closesAt must end with a UTC offset (Z or ±HH:MM)',
  })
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

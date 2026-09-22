/**
 * @file betting-event-detail.response.dto.ts
 * @description 베팅 이벤트 상세 조회 응답 DTO.
 * 목록 항목의 필드에 전체 풀을 더한다.
 *
 * ## 목록의 `BettingEventOptionDto` 를 재사용하지 않는 이유
 *
 * ⚠️ **이 절의 근거가 바뀌었다 (S15P21A503-553).** 원래 이유는 비용이었다 — *"목록은 페이지당
 * 최대 100건이라 건마다 선택지별 집계를 돌리면 조회 비용이 뛴다"*. **그 비용은 생기지 않는다.**
 * 목록은 페이지의 이벤트 ID 들에 `IN` 을 거는 `groupBy` **한 번**으로 집계하므로 건수에 비례해
 * 늘지 않는다. 그래서 `-553` 이 목록 선택지에도 `pool` · `poolShareBp` 를 실었고, 지금 두
 * 클래스의 **필드는 같다.**
 *
 * 그래도 클래스를 합치지 않은 것은 **쓰이는 자리가 달라 설명이 달라야** 하기 때문이다 —
 * 목록은 카드의 비율 바가 읽고 상세는 베팅 창이 읽는다. 값이 어긋날 위험은 선언이 아니라 계산
 * 쪽에 있으므로 **변환 함수(`toDetailOption`)는 목록·상세가 공유한다.**
 *
 * ## `oddsBp` 는 "내가 받을 배율" 이 아니다
 *
 * **현재 풀 기준**이다. 내가 걸면 그 금액이 풀에 들어가 배당이 내려간다.
 *
 *     현재    두산 20000 · LG 10000    →  LG 의 oddsBp = 28500 (2.85배)
 *     LG 에 10000 을 걸면              →  실제 수령은 19000 (1.9배)
 *
 * 이 응답은 금액을 모르므로 그 값을 낼 수 없다. 베팅 창이 쓸 견적은 별도 API 가 낸다.
 * 여기 있는 값의 뜻은 **"지금 판이 어떻게 갈렸나"** 다.
 *
 * ## 값이 없을 때 필드를 빼지 않고 센티널을 쓴다 (S15P21A503-181)
 *
 * 배당률은 `netPool ÷ 그 선택지에 걸린 돈` 이라 **아무도 걸지 않은 선택지에서는 분모가 0** 이
 * 되어 계산할 수 없다. 이벤트가 막 만들어져 베팅이 하나도 없을 때가 그 경우다.
 *
 * 이때 필드를 빼면 프론트는 "값이 없음" 과 "서버가 이상함" 을 구분하지 못하고, 아무 값이나
 * 넣으면 진짜 배당률로 읽힌다. 그래서 **정상값과 절대 겹치지 않는 값 하나를 약속으로 정해**
 * 그 자리에 넣는다 — 그것이 센티널이다.
 *
 * `"0"` 을 쓴다. 배당률은 원금을 포함하고 수수료 5% 만 빠지므로 **정상값의 하한은 `9500`**
 * (그 선택지가 풀을 독차지한 경우)이고, 0 이 나올 방법이 없다. `null` 을 쓰지 않은 것은
 * 티켓이 센티널을 지정했기 때문이고, 타입이 `string` 하나로 유지되어 프론트 파서가
 * 단순해지는 이점도 있다.
 */

import { ApiProperty } from '@nestjs/swagger';
import {
  BETTING_EVENT_STATUSES,
  KBO_GAME_STATUSES,
  type BettingEventStatus,
  type KboGameStatus,
} from '@app/shared';

/**
 * 배당률을 낼 수 없을 때 `oddsBp` 에 싣는 센티널.
 *
 * **이 값을 바꾸지 않는다.** 프론트가 이 값으로 "아직 배당 없음" 을 분기하고,
 * `betting-events.service.spec.ts` 가 값 자체를 단언한다.
 */
export const ODDS_UNAVAILABLE = '0';

/** 기준점(basis point) 배율. 10000 = 1.00배 = 100%. */
export const BASIS_POINT_SCALE = 10_000n;

/**
 * 상세 응답의 선택지 항목.
 * 목록의 `BettingEventOptionDto` 에 풀 3종을 더한 모양이다.
 */
export class BettingEventDetailOptionDto {
  @ApiProperty({ description: '0부터 시작하는 온체인 선택지 번호', example: 0 })
  optionIndex!: number;

  @ApiProperty({
    description:
      '선택지 라벨. **온체인 메타데이터 해시의 입력이라 이벤트가 열린 뒤에는 고칠 수 없다.** ' +
      '표시용이 아니다 — 화면 구단색도 AI 의 팀 식별도 이 값을 열쇠로 쓴다. ' +
      '경기 수집 워커가 채우는 값은 **축약명**이다 (ADR-0013).',
    example: '두산',
  })
  label!: string;

  @ApiProperty({
    description:
      '이 선택지에 걸린 금액. 표시 단위 정수 **문자열**. ' +
      '**확정(`CONFIRMED`) 베팅만** 센다 — 접수(`QUEUED`)는 아직 체인에 없는 돈이라 ' +
      '더하면 온체인 풀과 어긋난다.',
    example: '20000',
  })
  pool!: string;

  @ApiProperty({
    description:
      '전체 풀에서 이 선택지가 차지하는 비율. **기준점(basis point) 정수**로 ' +
      '`10000` 이 100% 다(6666 = 66.66%). 전체 풀이 0이면 `0`.\n\n' +
      '⚠️ **"승리 확률" 로 표시하지 않는다.** 이것은 돈이 어느 쪽에 몰렸는지를 나타내는 ' +
      '**풀 지분**이지, 예측 시장의 가격처럼 확률을 뜻하는 값이 아니다. 참여자가 적을 때 ' +
      '특히 어긋난다 — 한 사람이 크게 걸면 지분이 90% 가 되지만 그 팀이 이길 확률은 아니다.',
    minimum: 0,
    maximum: 10000,
    example: 6666,
  })
  poolShareBp!: number;

  @ApiProperty({
    description:
      '**현재 풀 기준** 배당률. 원금을 포함한 값이고, 기준점 정수 **문자열**로 ' +
      '`10000` 이 1.00배다(14250 = 1.425배). 화면은 `Number(oddsBp) / 10000` 으로 쓴다.\n\n' +
      '⚠️ **내 베팅은 반영돼 있지 않다.** 걸면 그 금액이 풀에 들어가 배당이 내려간다 ' +
      '— 풀이 작을수록 크게 내려간다. 이 값은 "지금 판이 어떻게 갈렸나" 이지 ' +
      '"내가 받을 배율" 이 아니다. 금액을 넣었을 때의 예상 수령액은 별도로 구해야 한다.\n\n' +
      '**온체인 조회값이다.** 컨트랙트가 수수료를 뗀 순풀을 돌려주고 서버는 나눗셈만 한다 — ' +
      '서버는 수수료율을 알지 못한다.\n\n' +
      '⚠️ **같은 응답의 `pool` 과 출처가 다르다.** `pool` 은 DB 의 확정 베팅 집계이고 ' +
      '이 값은 체인이 센 풀이라, 인덱서가 밀린 구간에서 잠시 어긋날 수 있다. ' +
      '이 값을 읽은 시점은 `oddsBlockNumber` 다.\n\n' +
      '**수수료를 빼면 이 값은 `poolShareBp` 의 역수일 뿐이라 정보가 없다** — ' +
      '공제가 이 필드에 담기는 유일한 새 정보다(패리뮤추얼 배당의 표시 관례와 같다). ' +
      '그래서 **한 선택지에 전부 몰리면 `9500` 부근**(원금의 95%)까지 내려간다.\n\n' +
      `**\`"${ODDS_UNAVAILABLE}"\` 은 센티널이다** — 배당률이 0배라는 뜻이 **아니라** ` +
      '"산정할 배당이 없다" 는 뜻이다. 컨트랙트가 산정을 거부하는 경우가 그것이다 — ' +
      '① 이 선택지에 아무도 걸지 않았다 ② 풀이 너무 작아 수수료를 떼면 나눠줄 것이 없다 ' +
      '③ 취소된 이벤트다 ④ 정산이 끝난 이벤트의 패배 선택지다 ⑤ 아직 온체인에 없는 이벤트다.\n\n' +
      '**어느 쪽인지는 알 수 없다.** 컨트랙트가 다섯을 같은 값으로 답하므로 서버도 구분하지 ' +
      '않고 사유를 추정하지 않는다. 조회 자체를 못 한 경우(`oddsBlockNumber === null`)만 ' +
      `구분된다. 화면 처리는 모두 같다 — \`oddsBp === '${ODDS_UNAVAILABLE}'\` 로 분기해 ` +
      '"—" 처럼 표시한다.\n\n' +
      '**문자열인 이유**는 한쪽에 최소 베팅만 있고 반대쪽에 큰돈이 몰리면 ' +
      'JSON number 의 안전 범위를 넘을 수 있어서다.',
    example: '14250',
  })
  oddsBp!: string;
}

/**
 * 상세 응답에 딸리는 KBO 경기 정보 (S15P21A503-492).
 *
 * ## 이 칸은 공개다
 *
 * 상세 조회는 비로그인도 부른다. **AI 산출물이 아니라 공개된 KBO 일정 정보**라 그대로
 * 실어 보낸다. 같은 화면의 AI 영역 넷(사전 정보 · 챗봇 · 중계 · 사후 요약)은 전부 로그인인데,
 * **비로그인 방문자도 이 값을 받아야** 화면이 "AI 영역이 있는 경기인데 로그인이 필요하다" 를
 * 그릴 수 있다.
 *
 * ## 이 칸이 화면의 스위치다
 *
 * ```
 * game === null   관리자가 손으로 만든 이벤트다. AI 영역 넷을 아예 그리지 않는다
 * game !== null   자동 생성 이벤트다. 네 영역을 그린다 (사후 요약은 경기 다음 날 자정 이후 생긴다)
 * ```
 *
 * 이 값이 없으면 프론트가 할 수 있는 것은 네 API 를 불러 보고 404 를 받는 것뿐이고,
 * 그중 셋은 로그인 API 라 비로그인 방문자에게 401 → `dropSession()` 이 된다.
 */
export class BettingEventGameDto {
  @ApiProperty({
    description:
      '`kbo_games.id`. **문자열이다**(BigInt). 사전 정보 응답의 `gameId` 와 같은 값이다.',
    example: '12',
  })
  id!: string;

  @ApiProperty({
    description:
      'KST 달력 날짜(`YYYY-MM-DD`). **시각이 아니다** — 같은 경기를 두 줄로 만들지 않기 위한 ' +
      '중복 방지 키라, 우천으로 `startsAt` 이 바뀌어도 이 값은 안 변한다.',
    example: '2026-09-05',
  })
  gameDate!: string;

  @ApiProperty({
    description: '실제 시작 시각 (ISO 8601 UTC).',
    example: '2026-09-05T09:30:00.000Z',
  })
  startsAt!: string;

  @ApiProperty({
    description:
      '원정 팀. **축약 팀명이고 스크래퍼 값 그대로다** — 서버는 형식을 바꾸지 않는다. ' +
      '축약명 · 정식명 · KBO 레거시 코드의 정규화는 AI 서버가 맡는다.',
    example: '두산',
  })
  awayTeam!: string;

  @ApiProperty({ description: '홈 팀. `awayTeam` 과 같은 규칙', example: 'LG' })
  homeTeam!: string;

  @ApiProperty({
    description:
      '경기 진행 상태.\n\n' +
      '⚠️ **이벤트의 `status` 와 다른 축이다.** 둘을 합쳐 읽으면 안 된다 — ' +
      '*취소된 경기에 아직 `OPEN` 인 이벤트가 붙어 있는* 조합이 실제로 성립한다.',
    enum: KBO_GAME_STATUSES,
    example: 'SCHEDULED',
  })
  status!: KboGameStatus;

  @ApiProperty({
    description:
      '경기가 열리는 구장 (S15P21A503-555).\n\n' +
      '**팀명과 달리 정식명이다** — `"대전"` 이 아니라 `"한화생명 볼파크"` 다. 변환은 ' +
      'AI 서버가 하고(S15P21A503-550) 서버는 받은 문자열을 그대로 싣는다. 변환표에 없는 ' +
      '구장(제2구장 등)은 `"울산"` 처럼 **축약명이 그대로 나온다** — 빈칸보다 낫다는 ' +
      '판단이고, 정식명이 필요하면 AI 쪽 표에 줄을 더한다.\n\n' +
      '**`null` 은 "아직 모른다" 다.** 수집 잡이 이 칸을 채우기 전에 만들어진 경기 행이 ' +
      '그렇다 — 과거분 소급은 하지 않으므로 **오래된 경기일수록 `null` 일 확률이 높다.** ' +
      '경기가 구장 없이 열린다는 뜻이 아니므로 화면은 이 값을 "미정" 으로 쓰지 않는다.',
    type: String,
    nullable: true,
    example: '잠실 야구장',
  })
  stadium!: string | null;
}

/**
 * 조회자 본인의 베팅 (S15P21A503-570).
 *
 * ## 이 칸이 메우는 자리
 *
 * *"내 베팅이 지금 얼마짜리인가"* 를 **건 뒤 · 정산 전**에 답한다. 그전에는 이 구간이 비어
 * 있었다 — `GET /bets/quotes` 는 **걸기 전**용이고(입력 금액을 풀에 더하는 전제라 이미 확정된
 * 내 금액을 넣으면 두 번 세어진다. `OPEN` 이 아니면 409 다), `me/claims` 의 정산 근거는
 * **정산 후**에만 채워진다.
 *
 * ## 배당률을 여기 복제하지 않는다
 *
 * `oddsBp` 와 `oddsBlockNumber` 는 같은 응답의 `options[]` 와 최상위에 이미 있다. 같은 숫자를
 * 두 군데 두면 한쪽만 고쳐질 자리가 생긴다.
 */
export class MyBetDto {
  @ApiProperty({
    description: '내가 건 선택지 번호. `options[].optionIndex` 와 같은 축이다.',
    example: 0,
  })
  optionIndex!: number;

  @ApiProperty({
    description:
      '내가 건 금액. 표시 단위 정수 **문자열**이다. **DB 값이라 항상 있다** — ' +
      '체인 조회가 실패해도 이 칸은 채워진다.',
    example: '5000',
  })
  amount!: string;

  @ApiProperty({
    description:
      '**내 선택지가 이기면** 받을 포인트. 원금을 포함하고, 표시 단위 정수 **문자열**이다.\n\n' +
      '⚠️ **확정값이 아니라 추정값이다.** 뒤에 들어오는 남의 베팅이 풀을 다시 바꾸므로 실제 ' +
      '지급액은 **마감 시점 풀**로 정해진다. 이 값이 답하는 것은 *"지금 이 판이 그대로 ' +
      '굳는다면"* 이다. 화면에서 확정 표기와 섞어 쓰지 않는다 (S15P21A503-346).\n\n' +
      '⚠️ **접수(`QUEUED`) 구간에는 같은 응답의 `options[].oddsBp` 와 어긋난다.** 그 배당률은 ' +
      '아직 체인에 없는 내 돈이 반영되기 전 값이라, 사용자가 `amount × oddsBp ÷ 10000` 을 ' +
      '손으로 곱해 보면 이 값보다 후한 숫자가 나온다. **온체인 확정이 되면 둘이 일치한다** — ' +
      '접수 때 가정한 판이 그대로 실현되기 때문이다.\n\n' +
      '**`null` 인 경우** — ① 체인에 물어보지 못했다(`oddsBlockNumber === null`) ' +
      '② 아직 온체인에 없는 이벤트다 ③ 컨트랙트가 산정을 거부했다(취소된 이벤트 · 정산된 ' +
      '이벤트의 패배 선택지) ④ 서버 집계가 체인보다 후해서 값을 내지 않았다. ' +
      '**어느 쪽인지 구분해 주지 않는다.** 화면 처리는 모두 같다 — 금액만 보여주고 예상 ' +
      '수령액 자리는 비운다.\n\n' +
      '`amount` 와 한 칸으로 묶지 않은 이유가 이것이다 — 금액은 항상 있고 이 값은 없을 수 있다.',
    type: String,
    nullable: true,
    example: '7125',
  })
  estimatedPayout!: string | null;
}

/**
 * 베팅 이벤트 상세 응답.
 *
 * 목록 항목(`BettingEventItemDto`)의 필드를 그대로 유지하고 `totalPool` 과 선택지별 풀만
 * 더했다 — 프론트가 목록에서 만든 파서를 상세에서 다시 쓸 수 있게 하기 위해서다.
 */
export class BettingEventDetailDto {
  @ApiProperty({
    description:
      'DB 기본키. **문자열이다** — BigInt 라 자바스크립트 number 범위를 넘을 수 있다. ' +
      '온체인 이벤트 번호(`chainEventId`)가 아니라 이 값이 API 의 식별자다.',
    example: '12',
  })
  id!: string;

  @ApiProperty({ description: '이벤트 제목', example: '두산 vs LG' })
  title!: string;

  @ApiProperty({
    description:
      '설명. **당분간 항상 `null` 이다** — 관리자 생성 폼에 입력칸이 없다.',
    nullable: true,
    example: null,
  })
  description!: string | null;

  @ApiProperty({ description: '종목 대분류', example: 'KBO' })
  category!: string;

  @ApiProperty({
    type: [BettingEventDetailOptionDto],
    description: '선택지. 번호 오름차순',
  })
  options!: BettingEventDetailOptionDto[];

  @ApiProperty({
    description:
      '**저장된 값이 아니라 조회 시점에 판정한 값이다.** 목록과 같은 판정을 쓴다 — ' +
      '화면 마감이 지난 `OPEN` 행은 `CLOSED` 로 나온다.',
    enum: BETTING_EVENT_STATUSES,
    example: 'OPEN',
  })
  status!: BettingEventStatus;

  @ApiProperty({
    description:
      '체인이 확정한 **승리 선택지 번호** (S15P21A503-823). 목록 응답의 같은 이름 필드와 ' +
      '뜻·값이 같다 — `options[].optionIndex` 와 같은 축이다.\n\n' +
      '**`null` 은 "정산되지 않았다" 다** — 정산 전(`OPEN`·`CLOSED`)이거나 취소된 ' +
      '(`CANCELLED`) 경기다. 값이 있으면 `status` 는 `SETTLED` 다.\n\n' +
      '🔴 **`255` 는 무승부다 — 서버가 번역하지 않고 그대로 싣는다.** `options[]` 에 ' +
      '없는 번호라 "이상한 값" 으로 보이지만 `@app/shared` 의 `NO_WINNER_OPTION_INDEX` ' +
      '이고 *"적중자 없음"* 을 뜻하는 정상값이다. **화면은 `null` 과 `255` 를 다르게 ' +
      '다뤄야 한다** — 앞은 "아직 결과가 없다", 뒤는 "결과가 나왔고 아무도 못 맞혔다" 다. ' +
      '이 경우 같은 응답의 `myBet` 은 어느 선택지에 걸었든 미적중이다.\n\n' +
      '번역하지 않는 이유는 관리자 요청 · 온체인 로그 · DB · 응답이 **끝에서 끝까지 같은 ' +
      '값**이어야 어디서 갈라졌는지 추적할 수 있기 때문이다 ' +
      '(`packages/shared/src/settlement.ts`).\n\n' +
      '⚠️ **이 칸이 배당금을 말해 주지는 않는다.** 내가 실제로 받을 금액과 수령 상태는 ' +
      '`GET /users/{userId}/claims` 가 낸다 — 이 응답의 `myBet.estimatedPayout` 은 ' +
      '정산 전 추정값이다.',
    type: Number,
    nullable: true,
    example: 1,
  })
  winningOptionIndex!: number | null;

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
      '화면에 보여줄 마감 = `closesAt − CLOSE_MARGIN_SECONDS`. **프론트가 계산하지 않는다** — ' +
      '여유 값이 환경마다 다르다(로컬 15초 / Sepolia 60초).',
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
    description:
      '전체 풀. 선택지별 `pool` 의 합이며 표시 단위 정수 **문자열**이다.\n\n' +
      '**확정(`CONFIRMED`) 베팅만 센다** — 접수(`QUEUED`)는 아직 체인에 없는 돈이라 더하면 ' +
      '온체인 풀과 어긋난다. 대신 릴레이어 배치와 블록 시간만큼 반영이 늦다.',
    example: '30000',
  })
  totalPool!: string;

  @ApiProperty({
    description: '생성 시각 (ISO 8601). 목록 정렬 기준이다',
    example: '2026-09-03T05:12:00.000Z',
  })
  createdAt!: string;

  @ApiProperty({
    description:
      '선택지별 `oddsBp` 를 읽은 온체인 블록 번호. 정수 **문자열**이다.\n\n' +
      '**모든 선택지를 같은 블록에서 읽는다.** 선택지마다 다른 블록을 쓰면 그 사이 체결로 ' +
      '분자와 분모가 어긋나 어느 시점에도 존재한 적 없는 배당률이 나온다.\n\n' +
      '**`null` 은 체인에 물어보지 못했다는 뜻이다**(노드 장애 등). 이때 모든 `oddsBp` 가 ' +
      `\`"${ODDS_UNAVAILABLE}"\` 이지만 그것은 "배당이 없다" 가 아니라 "모른다" 다. ` +
      '나머지 필드는 DB 값이므로 정상이며, 배당 한 칸 때문에 상세 전체를 막지 않는다.',
    type: String,
    nullable: true,
    example: '1042',
  })
  oddsBlockNumber!: string | null;

  @ApiProperty({
    description:
      '이 이벤트에 연결된 KBO 경기. **`null` 이면 관리자가 손으로 만든 이벤트다.**\n\n' +
      '화면은 이 값으로 AI 영역(사전 정보 · 챗봇 · 중계 · 사후 요약)을 그릴지 정한다 — ' +
      '`null` 이면 네 API 를 아예 부르지 않는다.\n\n' +
      '**목록 응답에도 같은 모양으로 실린다** (S15P21A503-553). 목록 카드는 이 값으로 ' +
      '홈/원정 표시를 그릴지 정한다.',
    type: BettingEventGameDto,
    nullable: true,
  })
  game!: BettingEventGameDto | null;

  @ApiProperty({
    description:
      '조회자 본인의 베팅 (S15P21A503-570). **`null` 은 비로그인이거나 이 경기에 걸지 ' +
      '않았다는 뜻**이고, 둘은 구분되지 않는다.\n\n' +
      '접수(`QUEUED`)와 확정(`CONFIRMED`)을 모두 센다 — 사용자 입장에서는 둘 다 이미 ' +
      '건 것이다. 거절(`REJECTED`)은 빼는데, 그 행은 다시 걸 때 제자리에서 재활용되므로 ' +
      '(S15P21A503-315) 걸지 않은 것과 같은 상태다.\n\n' +
      '**응답의 나머지 칸은 누가 보든 같다.** 개인 값은 이 칸 하나뿐이다.',
    type: MyBetDto,
    nullable: true,
  })
  myBet!: MyBetDto | null;
}

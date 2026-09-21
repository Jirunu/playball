/**
 * @file betting-events-page.response.dto.ts
 * @description 베팅 이벤트 목록 페이지네이션 응답 DTO.
 * 이벤트 항목 및 선택지 정보와 페이지 메타데이터를 정의한다.
 */

import { ApiProperty } from '@nestjs/swagger';
import { BETTING_EVENT_STATUSES, type BettingEventStatus } from '@app/shared';
import {
  BettingEventGameDto,
  ODDS_UNAVAILABLE,
} from './betting-event-detail.response.dto';

/**
 * 베팅 이벤트 선택지 항목 DTO.
 * 온체인 컨트랙트 매핑용으로 0부터 시작하는 0-indexed number 타입의 optionIndex를 가진다.
 *
 * ## 상세의 `BettingEventDetailOptionDto` 와 필드가 같다 (S15P21A503-553)
 *
 * **클래스를 합치지 않는다.** 두 응답이 쓰이는 자리가 달라 설명이 달라야 하기 때문이다 —
 * 목록은 카드의 비율 바가 읽고, 상세는 베팅 창이 읽는다. 값이 어긋날 위험은 선언이 아니라
 * 계산 쪽에 있으므로, **변환은 한 함수(`toDetailOption`)를 공유한다.**
 */
export class BettingEventOptionDto {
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
      '이 선택지에 걸린 금액. 표시 단위 정수 **문자열**. 상세 응답의 같은 이름 필드와 ' +
      '뜻·계산이 같다.\n\n' +
      '**확정(`CONFIRMED`) 베팅만** 센다 — 접수(`QUEUED`)는 아직 체인에 없는 돈이라 ' +
      '더하면 온체인 풀과 어긋난다.\n\n' +
      '⚠️ **목록 카드는 이 값을 쓰지 않는다.** 비율 바가 읽는 것은 `poolShareBp` 다. ' +
      '이 칸은 상세와 모양을 맞춰 프론트가 파서를 공유할 수 있게 하는 데 있다.',
    example: '20000',
  })
  pool!: string;

  @ApiProperty({
    description:
      '전체 풀에서 이 선택지가 차지하는 비율. **기준점(basis point) 정수**로 ' +
      '`10000` 이 100% 다(6666 = 66.66%). 전체 풀이 0이면 `0`. ' +
      '상세 응답의 같은 이름 필드와 뜻·계산이 같다.\n\n' +
      '**목록 카드의 비율 바 두 칸의 폭이 이 값이다.** 값이 없으면 프론트는 폭을 반반으로 ' +
      '그리지 않고 퍼센트를 아예 표시하지 않는다 — 같은 폭 두 칸을 사용자가 50:50 으로 ' +
      '읽는데 실제가 25:75 면 화면이 없는 정보를 꾸며 낸 것이 되기 때문이다.\n\n' +
      '⚠️ **`oddsBp` 에서 역산하지 않는다.** 수수료율을 프론트에 박아야 하고, 무엇보다 ' +
      '**두 값의 출처가 다르다** — 이 값은 DB 의 확정 베팅 집계이고 `oddsBp` 는 체인이 ' +
      '센 풀이다. 역산하면 체인 기준 숫자를 DB 기준 비율인 척 보여주게 된다.\n\n' +
      '⚠️ **"승리 확률" 로 표시하지 않는다.** 돈이 어느 쪽에 몰렸는지를 나타내는 ' +
      '**풀 지분**이지 예측 시장의 가격처럼 확률을 뜻하는 값이 아니다.',
    minimum: 0,
    maximum: 10000,
    example: 6666,
  })
  poolShareBp!: number;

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

  @ApiProperty({ description: '이벤트 제목', example: '두산 vs LG' })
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
      '`CLOSED` 로 나온다 — 마감 잡이 폴링 주기만큼 늦게 도는 구간을 메운다.\n\n' +
      '⚠️ **관리자 목록(`GET /admin/betting-events`)만 화면 마감이 아니라 온체인 마감' +
      '(`closesAt`)으로 판정한다**(S15P21A503-789). 그쪽이 여는 다음 동작은 베팅이 아니라 ' +
      '결과 확정이고, 확정 가드가 `closesAt` 을 보기 때문이다.',
    enum: BETTING_EVENT_STATUSES,
    example: 'OPEN',
  })
  status!: BettingEventStatus;

  @ApiProperty({
    description:
      '체인이 확정한 **승리 선택지 번호** (S15P21A503-823). `options[].optionIndex` 와 ' +
      '같은 축이다.\n\n' +
      '**`null` 은 "정산되지 않았다" 다** — 정산 전(`OPEN`·`CLOSED`)이거나 취소된 ' +
      '(`CANCELLED`) 경기다. 값이 있으면 `status` 는 `SETTLED` 다.\n\n' +
      '🔴 **`255` 는 무승부다 — 서버가 번역하지 않고 그대로 싣는다.** `options[]` 에 ' +
      '없는 번호라 "이상한 값" 으로 보이지만 `@app/shared` 의 `NO_WINNER_OPTION_INDEX` ' +
      '이고 *"적중자 없음"* 을 뜻하는 정상값이다. **화면은 `null` 과 `255` 를 다르게 ' +
      '다뤄야 한다** — 앞은 "아직 결과가 없다", 뒤는 "결과가 나왔고 아무도 못 맞혔다" 다.\n\n' +
      '번역하지 않는 이유는 관리자 요청 · 온체인 로그 · DB · 응답이 **끝에서 끝까지 같은 ' +
      '값**이어야 어디서 갈라졌는지 추적할 수 있기 때문이다 ' +
      '(`packages/shared/src/settlement.ts`).\n\n' +
      '⚠️ **관리자 목록의 `pendingFinalization.winningOptionIndex` 와 다른 값이다.** ' +
      '그쪽은 *관리자가 방금 보낸 확정 요청이 지목한 번호* 라 아직 체인에 박히지 않았고, ' +
      '요청이 되돌려지면 그쪽만 값을 가진 채 이 칸은 계속 `null` 이다.',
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

  @ApiProperty({
    description:
      '이 이벤트에 참여한 사람 수 (S15P21A503-553).\n\n' +
      '**확정(`CONFIRMED`) 베팅만 센다** — 선택지의 `pool` 과 같은 기준이다. ' +
      '접수(`QUEUED`)를 섞으면 **"참여 1명인데 풀 0"** 인 카드가 생기고 같은 화면의 ' +
      '온체인 배당과도 어긋난다.\n\n' +
      '**`pool` 로 대신할 수 없다.** 금액과 사람 수는 다른 값이다 — 한 사람이 큰돈을 ' +
      '걸면 풀은 크고 인원은 하나다.\n\n' +
      '**중복 계산이 없다.** `bets` 의 `@@unique([eventId, walletAddress])`(1인 1이벤트 ' +
      '1회)와 `users.walletAddress` 의 unique 가 겹쳐 이벤트당 유저는 최대 1행이라, ' +
      '행을 그냥 세면 그것이 참여 인원이다.',
    minimum: 0,
    example: 1711,
  })
  participantCount!: number;

  @ApiProperty({
    description:
      '이 이벤트에 달린 댓글 수 (S15P21A503-809).\n\n' +
      '**사람 수가 아니라 글 수다** — 한 사람이 열 번 쓰면 `10` 이다. 바로 위 ' +
      '`participantCount` 와 세는 대상이 다르다.\n\n' +
      '**지워진 댓글은 빼고 센다**(`deletedAt IS NULL`). ' +
      '`GET /betting-events/:eventId/comments` 의 `totalCount` 와 **같은 기준이고 같은 ' +
      '값**이다 — 카드의 숫자와 댓글창 헤더의 "댓글 N개" 가 어긋나면 안 된다.\n\n' +
      '⚠️ **댓글 목록 `items` 의 길이와는 다르다.** 그쪽은 지워진 댓글도 묘비로 싣고 ' +
      '(S15P21A503-743) 이 값은 살아 있는 것만 세므로, 둘이 다른 것이 정상이다.\n\n' +
      '**댓글이 없으면 `0` 이고 `null` 이 아니다.**',
    minimum: 0,
    example: 12,
  })
  commentCount!: number;

  @ApiProperty({
    description:
      '이 이벤트에 연결된 KBO 경기. **`null` 이면 관리자가 손으로 만든 이벤트다** ' +
      '(S15P21A503-553). 상세 응답의 같은 이름 필드와 모양·뜻이 같다.\n\n' +
      '**홈/원정 판정 근거** — 생성 워커가 선택지를 `labels = [game.awayTeam, ' +
      'game.homeTeam]` 순서로 만들기 때문에(`kbo-games/event-creation.worker.ts`), ' +
      '**자동 생성 이벤트는** `optionIndex 0 = 원정`, `1 = 홈` 이 확정이다. ' +
      '`null` 인 수동 생성 이벤트에는 그 규칙이 없으므로 화면이 홈 표시를 그리지 않는다 — ' +
      '`label` 이 관리자 자유 입력이라 어느 쪽이 홈인지 알 방법이 없다.\n\n' +
      '**이 칸은 공개다.** AI 산출물이 아니라 공개된 KBO 일정 정보라 비로그인에게도 싣는다.',
    type: BettingEventGameDto,
    nullable: true,
  })
  game!: BettingEventGameDto | null;

  @ApiProperty({
    description:
      '조회자가 이 이벤트에 걸었는지 (S15P21A503-554). 목록 카드의 `베팅 완료` 칩과 ' +
      '"아직 안 건 경기 먼저" 정렬이 읽는 값이다.\n\n' +
      '**`null` 은 비로그인이다** — "안 걸었다"(`false`)와 다르다. `false` 로 뭉개면 ' +
      '화면이 비로그인 방문자의 카드를 전부 `베팅 가능` 으로 칠하게 되는데, 그것은 ' +
      '서버가 알지 못하는 사실이다.\n\n' +
      '**접수(`QUEUED`)도 `true`다.** 체인에 아직 없어도 사용자는 이미 걸었고 포인트도 ' +
      '예약돼 있다. 반대로 **거절(`REJECTED`)은 `false`** 다 — 그 행은 접수 경로가 ' +
      '제자리에서 재활용하므로(S15P21A503-315) **다시 걸 수 있는 상태**이고, ' +
      '`베팅 완료` 로 칠하면 걸 수 있는 경기를 못 걸게 막는다.\n\n' +
      '⚠️ **같은 응답의 `participantCount`·`pool` 과 기준이 다르다.** 그 둘은 확정 ' +
      '(`CONFIRMED`)만 세어 온체인 풀과 맞춘다. 이 칸이 묻는 것은 *"체인에 얼마가 있나"* 가 ' +
      '아니라 *"내가 이 경기에 손을 댔나"* 라서, 접수를 빼면 방금 건 사용자에게 ' +
      '`베팅 가능` 카드를 다시 보여주게 된다.\n\n' +
      '⚠️ **서버는 이 값으로 정렬하지 않는다.** 로그인 여부에 따라 페이지 순서가 갈리면 ' +
      '쪽 넘김이 흔들린다 — 정렬은 프론트가 받은 한 페이지 안에서 한다.',
    type: Boolean,
    nullable: true,
    example: true,
  })
  myBetPlaced!: boolean | null;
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

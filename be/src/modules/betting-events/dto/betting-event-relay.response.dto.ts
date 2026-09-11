/**
 * @file betting-event-relay.response.dto.ts
 * @description 실시간 중계 조회 응답 DTO.
 *
 * 프로토타입 `ai/kbo-web-prototype/lib/kbo/types.ts` 의 `NormalizedGame` 을 그대로 옮겼다 —
 * `INTEGRATION.md` §3 의 *"타입 정의를 그대로 BE DTO 로 변환"* 을 따르고 **필드를 줄이지
 * 않는다.** 필드 표의 정본은 `docs/ai_api_contract.md` §2-3 이고, 구현되면 Swagger 가 그
 * 자리를 넘겨받는다.
 *
 * ## 형태를 바꾼 필드는 `fetchedAt` 하나다
 *
 * 프로토타입은 `Date.now()` 숫자인데 `api_convention` §5(응답은 ISO 8601 UTC)에 맞췄다.
 * 나머지는 네이버가 준 모양 그대로다 — `gameDateTime` 이 그 규칙을 어기는 것을 알고도
 * 두는 이유는 아래 그 필드 주석에 있다.
 *
 * ## 세 개의 `status` 를 섞어 읽으면 안 된다
 *
 * | 어디 | 값 |
 * |---|---|
 * | `betting_events.status` | `OPEN` `CLOSED` `SETTLED` `CANCELLED` |
 * | `kbo_games.status` | `SCHEDULED` `FINISHED` `CANCELLED` |
 * | **이 응답의 `status`** | `READY` `BEFORE` `STARTED` `RESULT` `CANCEL` `SUSPENDED` |
 *
 * 마지막 것만 네이버 유래이고 나머지 둘과 축이 다르다.
 */

import { ApiProperty } from '@nestjs/swagger';
import type {
  NaverGameStatus,
  RelaySnapshot,
} from '../../../clients/kbo/kbo-relay.port';

/** 주자 상황. */
export class RelayBasesDto {
  @ApiProperty({ description: '1루 주자 유무', example: true })
  first!: boolean;

  @ApiProperty({ description: '2루 주자 유무', example: false })
  second!: boolean;

  @ApiProperty({ description: '3루 주자 유무', example: false })
  third!: boolean;
}

/** 현재 타자 기록. **이닝 교대 중에는 응답 전체가 `null`** 이다. */
export class RelayBatterStatsDto {
  @ApiProperty({ description: '선수명', example: '노시환' })
  name!: string;

  @ApiProperty({ description: '네이버 선수 코드', example: '76290' })
  pcode!: string;

  @ApiProperty({
    description:
      '시즌 타율. 야구 관례대로 **앞의 0 을 뗀 문자열**이다 (`.312`). 값이 없으면 `null`.',
    nullable: true,
    example: '.312',
  })
  seasonAvg!: string | null;

  @ApiProperty({
    description:
      '오늘 성적 한 줄. **값이 있는 항목만 이어 붙인다** — 타수는 0 도 표기하지만 ' +
      '안타·홈런·타점·볼넷·삼진은 0 이면 빠진다. 아무것도 없으면 `null`.',
    nullable: true,
    example: '3타수 1안타 1타점',
  })
  todayLine!: string | null;
}

/** 현재 투수 기록. **이닝 교대 중에는 응답 전체가 `null`** 이다. */
export class RelayPitcherStatsDto {
  @ApiProperty({ description: '선수명', example: '켈리' })
  name!: string;

  @ApiProperty({ description: '네이버 선수 코드', example: '65890' })
  pcode!: string;

  @ApiProperty({
    description: '시즌 평균자책점',
    nullable: true,
    example: '3.21',
  })
  seasonEra!: string | null;

  @ApiProperty({
    description: '오늘 투구 한 줄',
    nullable: true,
    example: '6이닝 2실점 7삼진',
  })
  todayLine!: string | null;
}

/** 이닝별 득점. 양 팀의 칸 수가 같고, 아직 치르지 않은 이닝은 `-` 다. */
export class RelayInningLineDto {
  @ApiProperty({
    description: '홈 팀 이닝별 득점',
    type: [String],
    example: ['0', '0', '2'],
  })
  home!: string[];

  @ApiProperty({
    description: '원정 팀 이닝별 득점',
    type: [String],
    example: ['0', '1', '0'],
  })
  away!: string[];
}

/** 한 이닝(초/말)의 중계 묶음. */
export class RelayInningPlayDto {
  @ApiProperty({ description: '이닝', example: 1 })
  inning!: number;

  @ApiProperty({
    description: '초(`top`) / 말(`bottom`)',
    enum: ['top', 'bottom'],
    example: 'top',
  })
  topBottom!: 'top' | 'bottom';

  @ApiProperty({
    description: '그 이닝에 **실제로 일어난 순서대로** 담긴 중계 텍스트',
    type: [String],
    example: ['1번타자 홍길동, 볼넷으로 출루'],
  })
  texts!: string[];
}

/**
 * 현재 타석의 투구 하나 — 스트라이크존 차트용.
 *
 * 좌표는 피트 단위 야구 관례 좌표계다. 네이버가 투구 추적(PTS) 값을 주지 않는 구장·경기가
 * 있어 `x` · `z` 는 자주 `null` 이 된다.
 */
export class RelayPitchDto {
  @ApiProperty({ description: '타석 내 투구 번호 (1부터)', example: 1 })
  num!: number;

  @ApiProperty({
    description:
      '투구 결과 코드 (`B` 볼 · `S` 스트라이크 · `T` 헛스윙 · `F` 파울 · `H` 인플레이 등)',
    example: 'S',
  })
  result!: string;

  @ApiProperty({
    description:
      '투구 결과 문구. **앞의 "N구" 는 떼어 낸다** — 번호는 `num` 이 갖는다.',
    example: '스트라이크',
  })
  resultText!: string;

  @ApiProperty({ description: '구종', nullable: true, example: '직구' })
  stuff!: string | null;

  @ApiProperty({ description: '구속 (km/h)', nullable: true, example: 148 })
  speedKmh!: number | null;

  @ApiProperty({
    description: '플레이트 통과 수평 위치 (ft). PTS 값이 없으면 `null`',
    nullable: true,
    example: -0.2,
  })
  x!: number | null;

  @ApiProperty({
    description:
      '플레이트 통과 높이 (ft). **PTS 운동학으로 계산한 값**이라 데이터가 빠지거나 ' +
      '비물리적인 해가 나오면 `null`.',
    nullable: true,
    example: 2.8,
  })
  z!: number | null;

  @ApiProperty({
    description: '스트라이크존 상단 (ft). PTS 가 주지 않으면 기본값이 들어간다',
    example: 3.4,
  })
  topSz!: number;

  @ApiProperty({ description: '스트라이크존 하단 (ft)', example: 1.6 })
  bottomSz!: number;

  @ApiProperty({ description: '타자 타석 방향', nullable: true, example: 'R' })
  stance!: string | null;
}

/** 타순표 한 칸. */
export class RelayLineupSlotDto {
  @ApiProperty({ description: '타순 (1부터)', example: 1 })
  batOrder!: number;

  @ApiProperty({
    description: '포지션 **첫 글자**. 알 수 없으면 `-`',
    example: '중',
  })
  pos!: string;

  @ApiProperty({ description: '선수명', example: '홍길동' })
  name!: string;

  @ApiProperty({ description: '네이버 선수 코드', example: '76290' })
  pcode!: string;

  @ApiProperty({
    description:
      '오늘 타율 (`.333`). **타석에 서기 전에는 `null`** — 0.000 을 성적으로 읽히지 않게 한다.',
    nullable: true,
    example: '.333',
  })
  todayAvg!: string | null;

  @ApiProperty({
    description: '오늘 `안타-타수`',
    nullable: true,
    example: '1-3',
  })
  hitAb!: string | null;
}

/** 양 팀 타순표. **라인업 발표 전에는 이 객체 자체가 `null`** 이다. */
export class RelayLineupsDto {
  @ApiProperty({ description: '홈 팀 타순', type: [RelayLineupSlotDto] })
  home!: RelayLineupSlotDto[];

  @ApiProperty({ description: '원정 팀 타순', type: [RelayLineupSlotDto] })
  away!: RelayLineupSlotDto[];
}

/**
 * 승리 확률.
 *
 * ⚠️ **사전 정보(`GET /betting-events/{id}/pregame-brief`)의 `winRate` 와 뜻이 다르다.**
 * 저쪽은 **승률**(`"0.533"` 문자열)이고 이쪽은 **승리 확률**(`62.4` 숫자)이다.
 */
export class RelayWinRateDto {
  @ApiProperty({ description: '홈 팀 승리 확률 (0~100)', example: 62.4 })
  home!: number;

  @ApiProperty({ description: '원정 팀 승리 확률 (0~100)', example: 37.6 })
  away!: number;
}

/** 팀 기록 요약. **경기 전에는 `null`** 이다. */
export class RelayRhebDto {
  @ApiProperty({ description: '득점', example: 3 })
  r!: number;

  @ApiProperty({ description: '안타', example: 8 })
  h!: number;

  @ApiProperty({ description: '실책', example: 0 })
  e!: number;

  @ApiProperty({ description: '볼넷', example: 4 })
  b!: number;
}

/** 실시간 중계 응답. */
export class BettingEventRelayDto {
  @ApiProperty({
    description:
      '네이버 경기 번호. **프론트는 이 값을 몰라도 된다** — 서버가 이벤트에서 찾아낸다. ' +
      '참고·디버깅용으로만 싣는다.',
    example: '20260911KTLT02026',
  })
  gameId!: string;

  @ApiProperty({
    description:
      '네이버가 주는 **경기** 상태. ⚠️ 이벤트의 `status`(`OPEN`·`CLOSED`…)나 ' +
      '`game.status`(`SCHEDULED`·`FINISHED`·`CANCELLED`)와 **다른 축이다.** 섞어 읽지 않는다.',
    enum: ['READY', 'BEFORE', 'STARTED', 'RESULT', 'CANCEL', 'SUSPENDED'],
    example: 'STARTED',
  })
  status!: NaverGameStatus;

  @ApiProperty({
    description:
      '서버가 네이버에서 값을 받아온 시각 (ISO 8601 UTC). **서버 캐시 TTL 이 3초**라 ' +
      '3초보다 자주 불러도 이 값이 그대로 올 수 있다 — 폴링은 3초 간격이면 충분하다.',
    example: '2026-09-11T09:12:03.000Z',
  })
  fetchedAt!: string;

  @ApiProperty({ description: '원정 팀명', example: '한화' })
  awayTeamName!: string;

  @ApiProperty({ description: '홈 팀명', example: 'LG' })
  homeTeamName!: string;

  @ApiProperty({ description: '원정 팀 득점', example: 3 })
  awayScore!: number;

  @ApiProperty({ description: '홈 팀 득점', example: 2 })
  homeScore!: number;

  @ApiProperty({
    description: '현재 이닝. **경기 전에는 `1`** 이다',
    example: 7,
  })
  inning!: number;

  @ApiProperty({
    description: '초(`top`) / 말(`bottom`). **경기 전에는 `top`**',
    enum: ['top', 'bottom'],
    example: 'top',
  })
  topBottom!: 'top' | 'bottom';

  @ApiProperty({ description: '볼', example: 2 })
  ball!: number;

  @ApiProperty({ description: '스트라이크', example: 1 })
  strike!: number;

  @ApiProperty({ description: '아웃', example: 1 })
  out!: number;

  @ApiProperty({ description: '주자 상황', type: RelayBasesDto })
  bases!: RelayBasesDto;

  @ApiProperty({
    description: '현재 타자 기록. **경기 전·이닝 교대 중에는 `null`**',
    type: RelayBatterStatsDto,
    nullable: true,
  })
  batterStats!: RelayBatterStatsDto | null;

  @ApiProperty({
    description: '현재 투수 기록. **경기 전·이닝 교대 중에는 `null`**',
    type: RelayPitcherStatsDto,
    nullable: true,
  })
  pitcherStats!: RelayPitcherStatsDto | null;

  @ApiProperty({
    description: '현재 타자의 네이버 선수 코드',
    nullable: true,
    example: '76290',
  })
  currentBatterPcode!: string | null;

  @ApiProperty({
    description:
      '최근 중계 텍스트. **최신순 · 중복 제거 · 최대 30줄.** 경기 전에는 빈 배열.\n\n' +
      '⚠️ **경기 전체가 아니라 최근 몇 타석이다** — 아래 `inningPlays` 와 같은 제약이다.',
    type: [String],
    example: ['7회초 1사 1루, 노시환 중전 안타'],
  })
  recentPlays!: string[];

  @ApiProperty({
    description:
      '이닝별 중계. 이닝 오름차순, 각 이닝 안은 일어난 순서대로.\n\n' +
      '🔴 **이름과 달리 경기 전체가 아니다.** 네이버 중계 API 가 **최근 타석 몇 개짜리 ' +
      '슬라이딩 윈도우**를 주기 때문에(끝난 경기를 조회하면 86타석 중 마지막 5개만 온다), ' +
      '실제로는 **진행 중인 이닝 하나**만 담기는 것이 보통이다.\n\n' +
      '**"경기 전체 이닝별 중계" 를 이 값으로 그릴 수 없다.** 그러려면 프론트가 폴링하며 ' +
      '누적하거나 별도 수단이 필요하다 — 지금 이 API 는 그것을 제공하지 않는다.\n\n' +
      '같은 이유로 **정산이 끝난 경기를 조회하면 거의 비어 있다.**',
    type: [RelayInningPlayDto],
  })
  inningPlays!: RelayInningPlayDto[];

  @ApiProperty({ description: '이닝별 득점', type: RelayInningLineDto })
  inningLine!: RelayInningLineDto;

  @ApiProperty({
    description: '현재 타석의 투구들. 투구 번호 오름차순',
    type: [RelayPitchDto],
  })
  currentAtBatPitches!: RelayPitchDto[];

  @ApiProperty({
    description: '양 팀 타순표. **라인업 발표 전에는 `null`**',
    type: RelayLineupsDto,
    nullable: true,
  })
  lineups!: RelayLineupsDto | null;

  @ApiProperty({
    description:
      '네이버가 주는 **승리 확률**(0~100). 경기 초반이거나 네이버가 주지 않으면 `null`.\n\n' +
      '⚠️ 사전 정보 응답의 `winRate` 는 **승률**이라 뜻이 다르다.\n\n' +
      '⚠️ 같은 화면의 `poolShareBp` 와도 다르다 — 그쪽은 돈이 어느 쪽에 몰렸는지를 나타내는 ' +
      '**풀 지분**이고 "승리 확률로 표시하지 않는다" 는 경고가 붙어 있다. ' +
      '이 값은 네이버가 계산한 확률이라 결이 다르며, 화면에 어떻게 그릴지는 프론트가 정한다.',
    type: RelayWinRateDto,
    nullable: true,
  })
  winRate!: RelayWinRateDto | null;

  @ApiProperty({
    description:
      '경기 시작 시각. 🔴 **네이버 원본 문자열이고 오프셋이 없다** — `Z` 도 `+09:00` 도 ' +
      '붙지 않는다. `api_convention` §5(응답은 ISO 8601 UTC)와 `~At` 접미사 규칙을 둘 다 ' +
      '어기는 **유일한 필드**다.\n\n' +
      '이 응답이 프로토타입 타입의 그대로 옮김이라 여기만 고치면 어디를 바꾸고 어디를 안 ' +
      '바꿨는지 프론트가 따로 외워야 해서 두었다. **KST 로 읽는다.**\n\n' +
      '**정확한 시각이 필요하면 이벤트 상세의 `startsAt` 을 쓴다** — 그건 ISO UTC 다.',
    example: '2026-09-11T18:30:00',
  })
  gameDateTime!: string;

  @ApiProperty({
    description: '구장. **단건 보강 조회가 실패하면 `null`**',
    nullable: true,
    example: '잠실',
  })
  stadium!: string | null;

  @ApiProperty({
    description: '날씨. 단건 보강 조회가 실패하면 `null`',
    nullable: true,
    example: '맑음',
  })
  weather!: string | null;

  @ApiProperty({
    description: '중계 채널. 단건 보강 조회가 실패하면 `null`',
    nullable: true,
    example: 'SPOTV',
  })
  broadChannel!: string | null;

  @ApiProperty({ description: '홈 팀 엠블럼 URL', nullable: true })
  homeTeamEmblemUrl!: string | null;

  @ApiProperty({ description: '원정 팀 엠블럼 URL', nullable: true })
  awayTeamEmblemUrl!: string | null;

  @ApiProperty({
    description: '승패. **경기가 끝나지 않았으면 `null`**',
    enum: ['HOME', 'AWAY', 'DRAW'],
    nullable: true,
    example: null,
  })
  winner!: 'HOME' | 'AWAY' | 'DRAW' | null;

  @ApiProperty({ description: '홈 선발투수', nullable: true })
  homeStarter!: string | null;

  @ApiProperty({ description: '원정 선발투수', nullable: true })
  awayStarter!: string | null;

  @ApiProperty({
    description: '승리투수. 경기가 끝나지 않았으면 `null`',
    nullable: true,
    example: null,
  })
  winPitcher!: string | null;

  @ApiProperty({
    description: '패전투수. 경기가 끝나지 않았으면 `null`',
    nullable: true,
    example: null,
  })
  losePitcher!: string | null;

  @ApiProperty({
    description: '홈 팀 기록 요약. **경기 전에는 `null`**',
    type: RelayRhebDto,
    nullable: true,
  })
  homeRheb!: RelayRhebDto | null;

  @ApiProperty({
    description: '원정 팀 기록 요약. **경기 전에는 `null`**',
    type: RelayRhebDto,
    nullable: true,
  })
  awayRheb!: RelayRhebDto | null;
}

/**
 * 포트가 준 스냅샷을 응답 DTO 로 옮긴다.
 *
 * **바꾸는 것은 `fetchedAt` 하나다.** 나머지는 필드 이름·모양이 같아 펼쳐 담는다.
 */
export function toRelayDto(snapshot: RelaySnapshot): BettingEventRelayDto {
  const { fetchedAt, ...rest } = snapshot;
  return { ...rest, fetchedAt: fetchedAt.toISOString() };
}

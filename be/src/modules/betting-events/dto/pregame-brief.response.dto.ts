/**
 * @file pregame-brief.response.dto.ts
 * @description 경기 사전 정보 조회 응답 DTO.
 *
 * 필드 표의 정본은 [`docs/ai_api_contract.md`](../../../../../docs/ai_api_contract.md) §2-1 ·
 * §4-1 이다. 구현됐으니 앞으로는 Swagger(`/docs`)가 그 자리를 넘겨받는다.
 *
 * ## AI 응답 구조를 그대로 쓴다
 *
 * 팀별로 묶어 보기 좋게 재구성하지 않는다 — 그렇게 하면 AI 응답이 바뀔 때 변환 코드가 매번
 * 따라 깨진다. 바꾸는 것은 **표기뿐**이다 (`news_summary_a` → `newsSummary`, a/b → 원정/홈).
 * 그 변환은 어댑터가 끝내므로 이 DTO 는 포트 타입을 거의 그대로 싣는다.
 */

import { ApiProperty } from '@nestjs/swagger';
import type {
  PregameBrief,
  PregameTeamBrief,
} from '../../../clients/ai/ai.port';

/** 최근 라인업 한 줄 (S15P21A503-597). */
export class LineupEntryDto {
  @ApiProperty({ description: '타순', example: 1 })
  order!: number;

  @ApiProperty({ description: '포지션', example: '중견수' })
  position!: string;

  @ApiProperty({ example: '황성빈' })
  player!: string;

  @ApiProperty({
    description:
      '시즌 WAR. **숫자다** — 순위 칸들과 달리 AI 가 JSON number 로 주므로 그대로 싣는다.',
    nullable: true,
    example: 1.2,
  })
  war!: number | null;
}

/** 키플레이어 한 명 (S15P21A503-597). */
export class KeyPlayerDto {
  @ApiProperty({
    description:
      '`win_contribution`(타자 승리기여) · `avg`(타율) · `ops` 셋 중 하나. **영문 그대로다** — ' +
      '`"타자 승리기여"` 같은 화면 라벨은 프런트가 정한다(BE 가 표시 문구를 지어내지 않는다).',
    example: 'win_contribution',
  })
  category!: string;

  @ApiProperty({
    description:
      '⚠️ **`"1위"` 다 — `"1"` 이 아니다.** 같은 응답의 팀 순위(`rank`, `"3"`)와 표기가 다르다.',
    example: '1위',
  })
  rank!: string;

  @ApiProperty({ example: '전민재' })
  player!: string;

  @ApiProperty({
    description:
      '범주별 수치. **범주마다 모양이 다르다** — `win_contribution` 은 날짜가 붙고' +
      '(`"+41.0% (07월19일)"`), `avg`·`ops` 는 숫자 문자열만(`"0.308"`)이다.',
    nullable: true,
    example: '+41.0% (07월19일)',
  })
  value!: string | null;

  @ApiProperty({
    description:
      '`win_contribution` **1위에만** 붙는 그날 기록. 그 외에는 항상 `null`.',
    nullable: true,
    example: '4타수 2득점 2안타 3타점',
  })
  detail!: string | null;
}

/**
 * 팀 전력비교 (S15P21A503-597).
 *
 * AI 는 팀명·시즌 성적·최근 5경기도 주지만 **BE 가 싣지 않는다** — 셋 다 이 응답의 `team` ·
 * `wins`/`losses`/`draws` · `recentForm` 에 같은 사실이 이미 있다.
 */
export class TeamRecordDto {
  @ApiProperty({ description: '팀 평균자책점', nullable: true, example: 4.82 })
  era!: number | null;

  @ApiProperty({ description: '팀 타율', nullable: true, example: 0.269 })
  avg!: number | null;

  @ApiProperty({ description: '평균 득점', nullable: true, example: 4.7 })
  avgRunsScored!: number | null;

  @ApiProperty({ description: '평균 실점', nullable: true, example: 5.3 })
  avgRunsAllowed!: number | null;
}

/** 선발투수 시즌 기록 (S15P21A503-597). */
export class PitcherRecordDto {
  @ApiProperty({ nullable: true, example: '박세웅' })
  player!: string | null;

  @ApiProperty({
    description: '투타 유형',
    nullable: true,
    example: '우투우타',
  })
  style!: string | null;

  @ApiProperty({
    description:
      '시즌 성적과 상대팀 통산이 **한 문자열**이다. BE 가 쪼개지 않는다.',
    nullable: true,
    example: '시즌 3승 9패 VS 삼성 1패',
  })
  record!: string | null;

  @ApiProperty({ nullable: true, example: 5.01 })
  era!: number | null;

  @ApiProperty({ nullable: true, example: 1.36 })
  war!: number | null;

  @ApiProperty({ description: '등판 경기 수', nullable: true, example: 22 })
  games!: number | null;

  @ApiProperty({ description: '선발 평균 이닝', nullable: true, example: 5.1 })
  avgInnings!: number | null;

  @ApiProperty({ description: '퀄리티스타트', nullable: true, example: 9 })
  qs!: number | null;

  @ApiProperty({ nullable: true, example: 1.51 })
  whip!: number | null;
}

/** 구종 하나 (S15P21A503-597). */
export class PitchKindDto {
  @ApiProperty({ description: '구종명', example: '직구' })
  type!: string;

  @ApiProperty({
    description: '**단위가 붙은 문자열이다** — BE 가 숫자를 뜯어내지 않는다.',
    example: '35.2%',
  })
  usageRate!: string;

  @ApiProperty({ description: '위와 같다.', example: '145.3km/h' })
  avgSpeed!: string;
}

/** 오늘 선발투수 전력분석 (S15P21A503-597). */
export class StarterAnalysisDto {
  @ApiProperty({ type: PitcherRecordDto })
  pitcher!: PitcherRecordDto;

  @ApiProperty({
    description:
      '구종 목록. 개수는 투수마다 다르다.\n\n' +
      '⚠️ **빈 배열과 `starterAnalysis: null` 은 다른 뜻이다.** 여기가 `[]` 면 "구종 정보만 ' +
      '없음"(투수 기록은 위에 있다)이고, 바깥이 `null` 이면 "선발투수 정보 자체가 없음" 이다.',
    type: [PitchKindDto],
  })
  pitches!: PitchKindDto[];
}

/** 한 팀의 사전 정보. */
export class PregameTeamBriefDto {
  @ApiProperty({
    description:
      'AI 가 정규화한 축약 팀명. 정식 전체명이나 레거시 코드가 아니다.',
    example: '두산',
  })
  team!: string;

  @ApiProperty({
    description:
      '순위. **문자열이다** — 아래 순위 관련 다섯 칸 모두 AI 가 준 표기를 그대로 흘린다. ' +
      'BE 가 숫자로 파싱하지 않는다(표기를 바꾸면 AI 쪽 변경과 어긋난다). 값이 없으면 `null`.',
    nullable: true,
    example: '3',
  })
  rank!: string | null;

  @ApiProperty({ description: '승', nullable: true, example: '8' })
  wins!: string | null;

  @ApiProperty({ description: '패', nullable: true, example: '7' })
  losses!: string | null;

  @ApiProperty({ description: '무', nullable: true, example: '0' })
  draws!: string | null;

  @ApiProperty({
    description:
      '**승률이다** (`.533`). ⚠️ 같은 화면의 중계 응답에도 `winRate` 가 있는데 **그건 승리 ' +
      '확률(0~100 숫자)이라 뜻이 완전히 다르다.** 섞어 읽지 않는다.',
    nullable: true,
    example: '0.533',
  })
  winRate!: string | null;

  @ApiProperty({ description: '게임차', nullable: true, example: '2.0' })
  gamesBehind!: string | null;

  @ApiProperty({
    description:
      '뉴스 기반 3~5문장 요약. **선발투수가 이 문장 안에 녹아 있다** — 별도 필드가 없다.\n\n' +
      '⚠️ **이 칸만 `null` 이 오지 않는다.** 값이 없으면 `"관련 뉴스 없음"` 문자열이다. ' +
      '또 LLM 생성이 실패하면 요약 대신 **뉴스 기사 제목이 그대로** 오기도 해서, 받는 쪽이 ' +
      '구분할 방법이 없다(S15P21A503-518 이 이 칸을 범위에서 뺀 이유).',
    example:
      '두산은 최근 5경기 중 3승을 거두며 상승세다. 오늘 선발투수로는 벤자민이 나설 예정이다.',
  })
  newsSummary!: string;

  @ApiProperty({
    description:
      '최근 5경기 전적. **경기 수가 앞에 붙는다.** 기록이 없으면 `null` 이고, ' +
      '**BE 가 값을 지어내 채우지 않는다** — "정보 없음"으로 쓸지 "-"로 둘지는 화면이 정한다.',
    nullable: true,
    example: '최근 5경기 3승 2패',
  })
  recentForm!: string | null;

  @ApiProperty({
    description:
      '상대 팀과의 맞대결 전적. ⚠️ **승-무-패 순서다** — 흔히 쓰는 승-패-무가 아니다. ' +
      '기록이 없으면 `null`.',
    nullable: true,
    example: '8승 0무 4패',
  })
  headToHead!: string | null;

  @ApiProperty({
    description:
      '최근 라인업(타순 순). **9개 고정이 아니다** — 크롤링된 만큼 오고, 양 팀 개수가 달라도 ' +
      '정상이다.\n\n' +
      '⚠️ **아래 네 칸은 서로 독립으로 `null` 이다.** AI 가 게임센터 탭을 순서대로 눌러 모으는데 ' +
      '탭마다 성공 여부가 갈려서, 넷 중 이 칸만 비고 나머지는 차 있는 응답이 정상 경로로 나온다.',
    nullable: true,
    type: [LineupEntryDto],
  })
  recentLineup!: LineupEntryDto[] | null;

  @ApiProperty({
    description:
      '타자 승리기여·타율·OPS 상위 3명씩(팀당 9명).\n\n' +
      '⚠️ **양 팀 개수가 어긋나면 BE 가 양쪽 다 `null` 로 만든다.** 한쪽만 보여 주면 비교가 ' +
      '한 팀 쪽으로 기울기 때문이다 — 화면은 "한쪽만 있는 상태" 를 만날 일이 없다.',
    nullable: true,
    type: [KeyPlayerDto],
  })
  keyPlayers!: KeyPlayerDto[] | null;

  @ApiProperty({
    description: '팀 전력비교(평균자책점·팀타율·평균득실점).',
    nullable: true,
    type: TeamRecordDto,
  })
  teamRecord!: TeamRecordDto | null;

  @ApiProperty({
    description:
      '오늘 선발투수 기록과 구종. **`newsSummary` 문장 안의 선발투수 언급과 별개 출처다** — ' +
      '둘이 어긋날 수 있고, BE 가 맞추지 않는다.',
    nullable: true,
    type: StarterAnalysisDto,
  })
  starterAnalysis!: StarterAnalysisDto | null;
}

/** 경기 사전 정보 응답. */
export class PregameBriefDto {
  @ApiProperty({
    description:
      '이 정보가 붙은 경기의 ID(`kbo_games.id`). 상세 응답의 `game.id` 와 같다.',
    example: '12',
  })
  gameId!: string;

  @ApiProperty({
    description:
      '이 정보를 만든 시각(ISO 8601 UTC). **요청 시각이 아니다** — 정오 수집 잡이 채운 ' +
      '시점이라 화면은 **"N시간 전 기준"** 으로 쓴다.',
    example: '2026-09-11T03:00:00.000Z',
  })
  generatedAt!: string;

  @ApiProperty({ description: '원정 팀', type: PregameTeamBriefDto })
  away!: PregameTeamBriefDto;

  @ApiProperty({ description: '홈 팀', type: PregameTeamBriefDto })
  home!: PregameTeamBriefDto;
}

/** 저장된 사전 정보에 경기 ID·생성 시각을 얹어 응답 모양으로 만든다. */
export function toPregameBriefDto(params: {
  gameId: bigint;
  generatedAt: Date;
  brief: PregameBrief;
}): PregameBriefDto {
  return {
    gameId: params.gameId.toString(),
    generatedAt: params.generatedAt.toISOString(),
    away: toTeamDto(params.brief.away),
    home: toTeamDto(params.brief.home),
  };
}

/** 포트 타입과 필드가 1:1 이라 그대로 옮긴다. */
function toTeamDto(team: PregameTeamBrief): PregameTeamBriefDto {
  return { ...team };
}

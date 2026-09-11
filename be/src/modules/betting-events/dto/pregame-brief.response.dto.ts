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

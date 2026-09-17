/**
 * @file comments-page.response.dto.ts
 * @description 댓글 목록 응답 DTO. 항목 1건과 그것을 감싼 응답 본문.
 */

import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

/**
 * 댓글 작성자 (S15P21A503-723).
 *
 * 🔴 **`walletAddress` 를 절대 싣지 않는다.** 나가면 누구나 그 사람의 온체인 베팅 내역
 * 전부를 추적할 수 있다. 댓글은 로그인 없이도 읽히는 공개 목록이라 파급이 크다.
 */
export class CommentAuthorDto {
  @ApiProperty({ description: '작성자 ID. 문자열이다.', example: '7' })
  userId!: string;

  @ApiProperty({ description: '작성자 닉네임.', example: '타이거즈팬' })
  nickname!: string;
}

/** 댓글 1건. */
export class CommentItemDto {
  @ApiProperty({
    description:
      '댓글 ID. `BIGINT` 라 **문자열로 직렬화된다** (`api_convention` §5). ' +
      '다음 폴링의 `after` 커서로도 쓴다.',
    example: '1025',
  })
  id!: string;

  @ApiProperty({ type: CommentAuthorDto })
  author!: CommentAuthorDto;

  @ApiProperty({
    description: '본문. 줄바꿈이 보존된다.',
    example: '지금 들어왔는데 분위기 어때요',
  })
  body!: string;

  @ApiProperty({
    description: '작성 시각 (UTC ISO 8601). 화면이 "2분 전" 으로 바꿔 그린다.',
    example: '2026-09-17T09:14:22.000Z',
  })
  createdAt!: string;

  @ApiProperty({
    description:
      '내가 쓴 댓글인지. **삭제 버튼 노출 판정용**이고 비로그인이면 전부 `false` 다.\n\n' +
      '⚠️ 로그인했는데도 전부 `false` 로 보이면 이 경로의 `@ApiBearerAuth()` 누락을 ' +
      '의심한다 — Swagger UI 가 토큰을 안 실어 조용히 익명으로 도는 증상이다 ' +
      '(S15P21A503-634 에서 `myBetPlaced` 가 실제로 그랬다).',
    example: false,
  })
  mine!: boolean;
}

/**
 * 댓글 목록 응답 (S15P21A503-723).
 *
 * 🔴 **`items` 는 항상 `id` 내림차순이다 — 화면 표시 순서와 무관하다.** 서버는 화면이
 * 최신을 위에 그리는지 아래에 그리는지 모른다. 알게 만들면 화면이 바뀔 때마다 API 가
 * 따라 바뀐다. 뒤집는 것은 프론트의 몫이다.
 *
 * ## 모드마다 실리는 필드가 다르다
 *
 * | | `items` | `deletedIds` | `totalCount` | `hasMore` |
 * |---|---|---|---|---|
 * | 최초 · 재개 | ✅ | — | ✅ | ✅ |
 * | 폴링 (`after`) | ✅ | ✅ | ✅ | — |
 * | 이전 더 보기 (`before`) | ✅ | — | ✅ | ✅ |
 *
 * `hasMore` 를 폴링에 안 싣는 이유는 **과거 방향 정보라 폴링과 무관**해서다. 값이 있으면
 * 프론트가 "이걸 써야 하나" 하고 헷갈린다.
 *
 * `totalCount` 는 반대로 **전 모드에 싣는다** — 헤더의 "댓글 42개" 는 어느 모드에서든
 * 최신이어야 한다.
 */
export class CommentsPageDto {
  @ApiProperty({
    type: [CommentItemDto],
    description: '댓글 목록. **`id` 내림차순이다.** 없으면 빈 배열.',
  })
  items!: CommentItemDto[];

  @ApiPropertyOptional({
    description:
      '**폴링 응답에만 실린다.** 화면 상위 50개 중 지워진 댓글의 id — 목록에서 그 줄을 ' +
      '빼라는 뜻이다. 대개 빈 배열이다.\n\n' +
      '모르는 id 가 있으면 무시한다 (아직 못 받은 댓글이 지워진 경우).',
    type: [String],
    example: ['1019'],
  })
  deletedIds?: string[];

  @ApiProperty({
    description:
      '살아 있는 댓글 수. 헤더의 "댓글 42개" 다.\n\n' +
      '**목록 길이와 다른 값이다** — 처음엔 42개 중 20개만 받는다. ' +
      '프론트가 증감시키지 말고 매번 이 값으로 덮어쓴다. 상위 50개 밖에서 지워진 것은 ' +
      '프론트가 영영 못 보기 때문이다.',
    example: 42,
  })
  totalCount!: number;

  @ApiPropertyOptional({
    description:
      '과거 방향으로 더 있는지 → "이전 댓글 더 보기" 노출 여부. **폴링 응답에는 없다.**',
    example: true,
  })
  hasMore?: boolean;
}

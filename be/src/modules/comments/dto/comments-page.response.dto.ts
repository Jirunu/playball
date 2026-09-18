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

/**
 * 댓글 1건.
 *
 * ## 🔴 지워진 댓글도 실린다 — 묘비(tombstone) 다 (S15P21A503-743)
 *
 * 723 은 지워진 행을 응답에서 통째로 뺐다. 그러면 화면에서 **상자가 사라지면서 목록이
 * 위로 당겨져** 읽던 자리가 밀린다. 그래서 행은 남기고 내용만 지운 모양으로 내려준다.
 *
 * | | 살아 있는 댓글 | 묘비 |
 * |---|---|---|
 * | `deleted` | `false` | **`true`** |
 * | `body` | 본문 | **`""`** |
 * | `author` | 있다 | **없다** |
 * | `mine` | 판정값 | **판정값** (S15P21A503-745 에서 `false` 고정을 풀었다) |
 *
 * 🔴 **본문과 닉네임은 어떤 모드로도 나가지 않는다.** DB 행에는 남아 있지만
 * (신고 기능이 없어 문제 댓글을 나중에 볼 방법이 DB 뿐이다) 응답에서는 끊는다.
 * 본문만 지우고 작성자를 남기면 *"누가 무언가를 썼다가 지웠다"* 가 영구히 박제되는데,
 * 그건 삭제라기보다 기록이다.
 *
 * ## 🔴 `author` 는 빼는데 `mine` 은 싣는 것이 모순이 아닌 이유
 *
 * **노출 범위가 다르다.**
 *
 * | | 누가 보는가 | 무엇을 알게 되는가 |
 * |---|---|---|
 * | `author` | **모든 조회자** | *"심플이 무언가를 썼다가 지웠다"* — 제3자에게 남는 기록 |
 * | `mine` | **본인만** `true` | *"이건 내가 쓴 거였다"* — 이미 아는 사실 |
 *
 * 남이 보는 화면에서는 어차피 `false` 라 **밖으로 나가는 정보가 늘지 않는다.** 화면은
 * 이 값으로 말풍선의 좌우·색을 정하므로, 없으면 내가 지운 댓글이 새로고침 후 **화면
 * 반대편으로 건너간다.**
 */
export class CommentItemDto {
  @ApiProperty({
    description:
      '댓글 ID. `BIGINT` 라 **문자열로 직렬화된다** (`api_convention` §5). ' +
      '다음 폴링의 `after` 커서로도 쓴다.',
    example: '1025',
  })
  id!: string;

  @ApiProperty({
    description:
      '**지워진 댓글인지.** `true` 면 `body` 가 `""` 이고 `author` 가 없다 ' +
      '(`mine` 은 그대로 실린다). ' +
      '화면은 상자를 그대로 두고 "작성자에 의해 삭제되었습니다" 를 그린다.',
    example: false,
  })
  deleted!: boolean;

  @ApiPropertyOptional({
    type: CommentAuthorDto,
    description: '작성자. **묘비(`deleted: true`)에는 없다.**',
  })
  author?: CommentAuthorDto;

  @ApiProperty({
    description:
      '본문. 줄바꿈이 보존된다. **묘비면 `""` 다.**\n\n' +
      '⚠️ 빈 문자열로 삭제를 판정하지 말고 `deleted` 를 본다 — 우연히 같아 보일 뿐 ' +
      '같은 뜻이 아니고, 규칙이 깨져도 **조용히** 틀린다.',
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
      '🔴 **묘비에도 실린다** (S15P21A503-745). 화면이 말풍선의 좌우·색을 이 값으로 ' +
      '정하므로, 빼면 내가 지운 댓글이 새로고침 후 반대편으로 건너간다. 작성자 정보와 ' +
      '달리 **남에게는 늘 `false`** 라 새로 노출되는 것이 없다.\n\n' +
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
 *
 * ⚠️ **`items.length` 와 `totalCount` 는 더 벌어진다** (S15P21A503-743). `items` 에는
 * 묘비가 섞이는데 `totalCount` 는 살아 있는 것만 센다. 극단적으로 **`items` 가 차 있는데
 * `totalCount` 가 0** 일 수 있다 — 쓰자마자 지운 이벤트가 그렇다.
 */
export class CommentsPageDto {
  @ApiProperty({
    type: [CommentItemDto],
    description: '댓글 목록. **`id` 내림차순이다.** 없으면 빈 배열.',
  })
  items!: CommentItemDto[];

  @ApiPropertyOptional({
    description:
      '**폴링 응답에만 실린다.** 화면 상위 50개 중 지워진 댓글의 id — 그 줄을 ' +
      '**묘비로 바꾸라**는 뜻이다 (S15P21A503-743 에서 "목록에서 빼라" 에서 바뀌었다). ' +
      '대개 빈 배열이다.\n\n' +
      '`items` 만으로는 알 수 없는 경우를 이것이 메운다 — `items` 는 `after` 보다 새 것만 ' +
      '주므로 **이미 받아 둔 댓글이 지워진 것**은 여기로만 전해진다.\n\n' +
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

/**
 * @file list-comments.query.dto.ts
 * @description 댓글 목록 조회 쿼리 DTO. 한 엔드포인트가 최초·폴링·과거 세 모드를 겸한다.
 */

import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsInt, IsOptional, Matches, Max, Min } from 'class-validator';

/** 기본 조회 건수. */
export const DEFAULT_SIZE = 20;
/** 한 번에 조회 가능한 최대 건수. */
export const MAX_SIZE = 100;
/**
 * 폴링 한 번에 돌려주는 새 댓글·삭제 확인 상한.
 *
 * 화면이 들고 있는 상위 50개까지만 삭제를 알려 준다는 뜻이기도 하다. 그 밖에서 지워진 것은
 * 다음 새로고침이 정리한다 — 실시간성을 잃는 것이지 틀린 값이 남는 것은 아니다.
 */
export const POLL_LIMIT = 50;

/**
 * 댓글 목록 조회 쿼리 (S15P21A503-723).
 *
 * ## 🔴 모드는 `after`/`before` 의 **유무**만으로 갈린다
 *
 * | 요청 | 뜻 | 응답 |
 * |---|---|---|
 * | `?size=20` | 최초 진입 · 재개 | `items` · `totalCount` · `hasMore` |
 * | `?after=<id>` | **폴링** | `items` · `deletedIds` · `totalCount` |
 * | `?before=<id>&size=20` | 이전 댓글 더 보기 | `items` · `totalCount` · `hasMore` |
 *
 * **설계 원안의 `refresh=1` 을 두지 않았다.** 이유가 둘이다.
 *
 * ① 이 저장소는 불린 쿼리 파라미터를 쓰지 않는다 —
 * `list-betting-events.query.dto.ts` 의 `mine` 이 *"쿼리스트링에 boolean 이 없어서
 * `true`/`1`/`yes` 중 무엇을 참으로 볼지 변환 규칙을 얹어야 한다"* 는 근거를 남겼고,
 * 실제로 저장소 전체에 불린 쿼리 파라미터가 하나도 없다.
 *
 * ② 애초에 중복이다. `after` 를 쓰는 곳은 폴링뿐이고 폴링이 아닌 곳은 `after` 를 안 쓴다 —
 * **`after` 의 존재 자체가 "폴링이다" 를 뜻한다.**
 *
 * ⚠️ 전역 `ValidationPipe` 가 `forbidNonWhitelisted: true` 라 **여기 없는 파라미터는 400**
 * 이다. 원안대로 `refresh=1` 을 보내면 거절된다 — 조용히 무시되는 것보다 낫다.
 *
 * ## `page`/`size` 를 쓰지 않는 이유
 *
 * `api_convention` §7 은 페이지네이션을 `page`/`size` 로 못 박았지만, **새 항목이 계속 앞에
 * 꽂히는 목록에는 쓸 수 없다.** 1페이지 `[C10 C9 C8]` 을 읽는 사이 `C11` 이 달리면 2페이지가
 * `skip 3 → [C8 C7 C6]` 이 되어 `C8` 을 두 번 본다.
 *
 * `id` 는 `BIGSERIAL` 이라 단조 증가하고 `createdAt` 과 달리 **동시 삽입에도 동률이 없어서**
 * 커서 키로 맞다.
 */
export class ListCommentsQueryDto {
  @ApiPropertyOptional({
    description: '한 번에 받을 건수.',
    default: DEFAULT_SIZE,
    minimum: 1,
    maximum: MAX_SIZE,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(MAX_SIZE)
  size?: number;

  @ApiPropertyOptional({
    description:
      '**폴링.** 이 id 보다 새 댓글을 최신순으로 돌려주고, 상위 ' +
      `${POLL_LIMIT}개 중 지워진 것의 id 를 \`deletedIds\` 에 함께 싣는다.\n\n` +
      '🔴 **화면에 그린 것이 아니라 "받은 최대 id" 를 보낸다.** 아직 안 그리고 들고만 있는 ' +
      '댓글까지 포함해야 한다 — 그리지 않은 것을 빼면 같은 댓글을 계속 다시 받는다.',
    example: '1024',
  })
  @IsOptional()
  @Matches(/^[1-9]\d*$/, {
    message: 'after 는 앞자리 0 이 없는 양의 정수여야 합니다.',
  })
  after?: string;

  @ApiPropertyOptional({
    description:
      '**이전 댓글 더 보기.** 이 id 보다 오래된 댓글을 최신순으로 돌려준다. ' +
      '목록의 가장 오래된 id 를 보낸다.',
    example: '1004',
  })
  @IsOptional()
  @Matches(/^[1-9]\d*$/, {
    message: 'before 는 앞자리 0 이 없는 양의 정수여야 합니다.',
  })
  before?: string;
}

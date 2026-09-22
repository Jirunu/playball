/**
 * @file list-my-notifications.query.dto.ts
 * @description 내 알림 목록 조회 쿼리 DTO. 한 엔드포인트가 최초·폴링·과거 세 모드를 겸한다.
 */

import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsInt, IsOptional, Matches, Max, Min } from 'class-validator';

/** 기본 조회 건수. 헤더 알림함이 한 번에 그리는 수와 같다. */
export const DEFAULT_SIZE = 20;
/** 한 번에 조회 가능한 최대 건수. `api_convention` §7 과 같은 상한이다. */
export const MAX_SIZE = 100;

/**
 * 내 알림 목록 조회 쿼리 (S15P21A503-876).
 *
 * ## 🔴 모드는 `after`/`before` 의 **유무**만으로 갈린다
 *
 * | 요청 | 뜻 | 응답 |
 * |---|---|---|
 * | `?size=20` | 최초 진입 · 재개 | `items` · `totalCount` · `unreadCount` · `hasMore` |
 * | `?after=<id>` | **폴링** | `items` · `totalCount` · `unreadCount` |
 * | `?before=<id>&size=20` | 이전 알림 더 보기 | `items` · `totalCount` · `unreadCount` · `hasMore` |
 *
 * `ListCommentsQueryDto`(S15P21A503-723)와 **같은 모양이다.** 같은 문제에 같은 해법을 쓰므로
 * 새 모양을 만들지 않았다.
 *
 * ## 🔴 `page`/`size` 를 쓰지 않는 이유 — 티켓 원문에서 뒤집힌 지점이다
 *
 * 티켓의 완료 기준은 처음에 *"기존 목록 API의 페이지 규약을 따르며"* 였다. 그런데 알림은
 * **새 항목이 계속 앞에 꽂히는 목록**이라 offset 이 어긋난다.
 *
 * ```
 * 첫 쪽 읽음:    [N10 N9 N8]          ← 이때 N11 이 적재된다
 * 둘째 쪽 요청:  skip 3 → [N8 N7 N6]  ← N8 을 두 번 본다
 * ```
 *
 * 댓글이 정확히 같은 이유로 커서를 쓴다(`api_convention` §7 의 예외 절). `id` 는
 * `BIGSERIAL` 이라 단조 증가하고 `createdAt` 과 달리 **동시 삽입에도 동률이 없어서**
 * 커서 키로 맞다. 스키마의 `@@index([userId, id(sort: Desc)])` 가 이 쿼리를 위해 미리
 * 깔려 있다.
 *
 * ⚠️ **머지된 FE 가 `?page=&size=` 로 부르고 있다** (S15P21A503-879). 전환은
 * S15P21A503-904 가 하고, **이 티켓이 먼저 머지돼야 한다.**
 *
 * ⚠️ 전역 `ValidationPipe` 가 `forbidNonWhitelisted: true` 라 **여기 없는 파라미터는 400**
 * 이다. 전환 전의 FE 가 보내는 `page` 도 거절된다 — 조용히 무시되어 1쪽만 반복해서
 * 돌려주는 것보다 낫다.
 */
export class ListMyNotificationsQueryDto {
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
      '**폴링.** 이 id 보다 새 알림을 최신순으로 돌려준다.\n\n' +
      '🔴 **화면에 그린 것이 아니라 "받은 최대 id" 를 보낸다.** 아직 안 그리고 들고만 있는 ' +
      '알림까지 포함해야 한다 — 그리지 않은 것을 빼면 같은 알림을 계속 다시 받는다.\n\n' +
      '⚠️ **이 모드에도 `unreadCount` 가 실린다.** 폴링은 새 알림이 왔는지 보는 자리이고 ' +
      '그때 배지가 따라 올라야 한다 — 숫자 하나 때문에 목록을 다시 부르게 만들지 않는다.',
    example: '1024',
  })
  @IsOptional()
  @Matches(/^[1-9]\d*$/, {
    message: 'after 는 앞자리 0 이 없는 양의 정수여야 합니다.',
  })
  after?: string;

  @ApiPropertyOptional({
    description:
      '**이전 알림 더 보기.** 이 id 보다 오래된 알림을 최신순으로 돌려준다. ' +
      '목록의 가장 오래된 id 를 보낸다.',
    example: '1004',
  })
  @IsOptional()
  @Matches(/^[1-9]\d*$/, {
    message: 'before 는 앞자리 0 이 없는 양의 정수여야 합니다.',
  })
  before?: string;
}

/**
 * @file 내 알림 컨트롤러
 * @description 로그인한 사용자의 알림을 최신순으로, 안 읽음 개수와 함께 노출하고
 * 한 건을 읽음으로 바꾼다.
 */

import { Controller, Get, Param, Patch, Query } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import type { AuthenticatedUser } from '../../common/auth/authenticated-user';
import { CurrentUser } from '../../common/auth/current-user.decorator';
import { ApiEnvelope, ApiErrorEnvelope } from '../../common/swagger/envelope';
import { ListMyNotificationsQueryDto } from './dto/list-my-notifications.query.dto';
import {
  MyNotificationItemDto,
  MyNotificationsPageDto,
} from './dto/my-notifications.response.dto';
import {
  NotificationIdParamDto,
  toNotificationId,
} from './dto/notification-id.param.dto';
import { NotificationsService } from './notifications.service';

/**
 * 내 알림 컨트롤러 (S15P21A503-876 목록 · -877 읽음 처리).
 *
 * **`/users/{userId}` 하위에 둔다** — `api_convention` §1 이 S15P21A503-409 에서 `/me` 를
 * 뒤집은 뒤의 규칙이고, FE 어댑터(S15P21A503-879)도 그 근거로 이 경로를 먼저 정했다.
 * `/users/{userId}/point-transactions`·`/users/{userId}/claims` 와 같은 배치다.
 *
 * 소유권 검사는 **전역 `SelfOnlyGuard`** 가 한다 (S15P21A503-480). 이 파일에 `@UseGuards` 가
 * 없는 것이 정상이다.
 *
 * 🔴 **경로의 `userId` 는 인가에만 쓴다. 조회는 `@CurrentUser()` 의 세션 값으로 한다.**
 */
@ApiTags('notifications')
// 전역 프리픽스와 합쳐져 `/api/v1/users/{userId}/notifications` 가 된다.
@Controller('users/:userId/notifications')
@ApiBearerAuth()
@ApiParam({
  name: 'userId',
  description:
    '조회 대상 사용자의 ID. **본인만 허용한다** — 다른 사람의 ID 는 존재 여부와 무관하게 403 이다.',
  example: '42',
})
export class NotificationsController {
  constructor(private readonly notificationsService: NotificationsService) {}

  /**
   * 내 알림 목록을 돌려준다.
   *
   * @param user 조회하는 사용자
   * @param query 커서·건수 조건
   * @returns 모드에 맞는 필드가 담긴 목록 응답
   */
  @Get()
  @ApiOperation({
    summary: '내 알림 목록 (안 읽음 개수 포함)',
    description:
      '내 알림을 **최신순(`id` 내림차순)** 으로 돌려주고, 헤더 배지가 쓸 안 읽음 개수를 함께 ' +
      '싣는다.\n\n' +
      '🔴 **페이지가 아니라 커서다.** `page`/`size` 를 쓰지 않는다 — 알림은 새 항목이 계속 ' +
      '앞에 꽂히는 목록이라 offset 이 어긋난다(첫 쪽을 본 사이 새 알림이 오면 다음 쪽에서 한 ' +
      '건을 두 번 본다). 베팅 이벤트 댓글이 같은 이유로 같은 방식을 쓴다 ' +
      '(`api_convention` §7 의 예외 절).\n\n' +
      '**한 경로가 세 모드를 겸하고 `after`/`before` 의 유무만으로 갈린다.**\n\n' +
      '| 요청 | 뜻 |\n' +
      '|---|---|\n' +
      '| `?size=20` | 최초 진입 · 재개 |\n' +
      '| `?after=<id>` | 폴링 — 그보다 새 알림 |\n' +
      '| `?before=<id>&size=20` | 더 보기 — 그보다 오래된 알림 |\n\n' +
      '**둘을 함께 보내면 400 이다.** 정렬과 `hasMore` 의 의미가 모호해지는데, 조용히 한쪽을 ' +
      '고르면 클라이언트가 못 알아챈다.\n\n' +
      '**`totalCount`·`unreadCount` 는 커서와 무관하게 내 알림 전체 기준이다.** 첫 20건만 ' +
      '받아도 배지가 맞아야 한다. 폴링 응답에도 실린다.\n\n' +
      '**알림 한 줄에 문장이 없다.** `type` 과 `targetId` 뿐이고 문구·아이콘·목적지는 화면이 ' +
      '만든다(S15P21A503-870). 서버가 더해 주는 것은 `targetTitle`·`targetDate` 두 칸의 ' +
      '맥락이고, **경기가 걸린 `BET_REJECTED`·`EVENT_CANCELLED` 에만 값이 있다** — 충전·인출 ' +
      '원장과 NFT 발행에는 이름 칸 자체가 없어 `null` 이다.\n\n' +
      '⚠️ **가리키는 대상이 지워져도 알림 줄은 그대로 나온다.** 두 칸만 `null` 이 된다 — ' +
      '목록에서 빼면 사용자가 받은 알림이 소리 없이 사라진다.\n\n' +
      '**읽음 처리는 이 경로가 아니다** — `PATCH /users/{userId}/notifications/{id}/read` ' +
      '(S15P21A503-877).',
  })
  @ApiEnvelope(MyNotificationsPageDto, {
    description: '최신순. 0건이면 `items` 가 빈 배열이고 두 개수도 0 이다',
  })
  @ApiErrorEnvelope(
    400,
    '`size` 가 범위 밖이거나 `after`/`before` 가 형식에 맞지 않거나 **둘을 함께** 보냈다. `userId` 형식 오류도 여기다(VALIDATION_FAILED). 정의되지 않은 파라미터(`page` 등)도 400 이다',
  )
  @ApiErrorEnvelope(401, '토큰이 없거나 만료됐다')
  @ApiErrorEnvelope(
    403,
    '`userId` 가 본인이 아니다(FORBIDDEN). **존재하지 않는 ID 도 같은 403 이다** — 계정 존재 여부를 흘리지 않는다. 관리자도 예외가 없다',
  )
  listMyNotifications(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: ListMyNotificationsQueryDto,
  ): Promise<MyNotificationsPageDto> {
    return this.notificationsService.listMyNotifications(user, query);
  }

  /**
   * 알림 하나를 읽음으로 바꾼다 (S15P21A503-877).
   *
   * 🔴 **경로의 `userId` 를 서비스에 넘기지 않는다.** 목록과 같이 `@CurrentUser()` 의 세션
   * 값을 쓴다 — 이것은 쓰기라서 가드에 구멍이 나면 남의 데이터 **변조**가 된다
   * (`users.controller.ts` 의 `PATCH` 와 같은 판단이다).
   *
   * @param user 요청자
   * @param params 읽음으로 바꿀 알림 ID
   * @returns `readAt` 이 채워진 그 알림 1건
   */
  @Patch(':notificationId/read')
  @ApiOperation({
    summary: '알림 하나를 읽음으로',
    description:
      '`readAt` 에 지금 시각을 찍는다. **본문이 없는 요청이다** — 바꿀 값이 하나뿐이라 ' +
      '무엇으로 바꿀지 받을 것이 없다.\n\n' +
      '🔴 **여러 번 불러도 결과가 같다.** 두 번째 호출은 아무것도 갱신하지 않고 **처음 읽은 ' +
      '시각을 그대로** 돌려준다 — `readAt IS NULL` 인 행만 갱신하기 때문이다. 화면은 같은 ' +
      '알림을 두 번 눌러도, 두 탭에서 동시에 눌러도 안전하다.\n\n' +
      '🔴 **남의 알림은 404 다.** 없는 알림과 **구별되지 않는다** — 알림 id 가 전역 연속 ' +
      '정수라 403 으로 갈라 주면 번호를 훑는 것만으로 남의 알림이 언제 몇 건 생겼는지 알 수 ' +
      '있다. 발행 폐기(`DELETE /users/{userId}/nft-mints/{mintId}`)와 같은 판단이다.\n\n' +
      '응답은 **목록 항목 한 줄과 같은 모양**이다(`api_convention` §2 — `PATCH` 는 수정된 ' +
      '리소스를 그대로 돌려준다). 화면은 목록에서 그 줄만 갈아 끼우면 된다.\n\n' +
      '⚠️ **`unreadCount` 를 싣지 않는다.** 개수를 말하는 곳은 목록 조회 하나로 둔다 — 두 ' +
      '곳이 말하면 한쪽만 갱신되는 순간이 생긴다.\n\n' +
      '**읽음을 되돌리는 경로는 없다.** 안 읽음으로 되돌리는 개념 자체가 없다.',
  })
  @ApiEnvelope(MyNotificationItemDto, {
    description:
      '읽음 처리 성공. `readAt` 이 반드시 문자열이다. **이미 읽은 알림이면 처음 읽은 시각이 온다**',
  })
  @ApiErrorEnvelope(
    400,
    '`notificationId` 또는 `userId` 가 앞자리 0 없는 양의 정수 문자열이 아니다(VALIDATION_FAILED)',
  )
  @ApiErrorEnvelope(401, '토큰이 없거나 만료됐다')
  @ApiErrorEnvelope(
    403,
    '`userId` 가 본인이 아니다(FORBIDDEN). **존재하지 않는 ID 도 같은 403 이다**. 관리자도 예외가 없다',
  )
  @ApiErrorEnvelope(
    404,
    '그 알림이 없다(NOT_FOUND). **남의 알림을 지정한 경우도 같은 404 다** — 남의 알림 존재 여부를 흘리지 않는다',
  )
  markAsRead(
    @CurrentUser() user: AuthenticatedUser,
    @Param() params: NotificationIdParamDto,
  ): Promise<MyNotificationItemDto> {
    return this.notificationsService.markAsRead(
      user,
      toNotificationId(params.notificationId),
    );
  }
}

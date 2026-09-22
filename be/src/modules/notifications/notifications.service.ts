/**
 * @file notifications.service.ts
 * @description 내 알림 조회와 읽음 처리. 조회는 종류별로 갈리는 대상 표를 묶어서 읽어
 * 이름·날짜를 붙이고, 읽음 처리는 조건부 갱신 한 문장으로 소유권과 멱등을 함께 지킨다.
 */

import { HttpStatus, Injectable } from '@nestjs/common';
import type { NotificationType } from '@app/shared';
import type { AuthenticatedUser } from '../../common/auth/authenticated-user';
import { AppException } from '../../common/errors/app.exception';
import { ERROR_CODES } from '../../common/errors/codes';
import { PrismaService } from '../../common/prisma/prisma.service';
import {
  DEFAULT_SIZE,
  type ListMyNotificationsQueryDto,
} from './dto/list-my-notifications.query.dto';
import {
  MyNotificationItemDto,
  MyNotificationsPageDto,
} from './dto/my-notifications.response.dto';

/** 조회 결과 한 줄에서 응답 구성에 필요한 모양. */
type NotificationRow = {
  id: bigint;
  type: string;
  targetId: bigint;
  readAt: Date | null;
  createdAt: Date;
};

/** 대상에서 뽑아 오는 맥락 두 칸. 대상이 없으면 이 객체 자체가 없다. */
type TargetContext = { title: string; startsAt: Date };

/**
 * 알림 서비스 (S15P21A503-876 조회 · -877 읽음 처리).
 *
 * ## 이 모듈과 `src/notifications/` 는 다른 것이다
 *
 * 이름이 같아 헷갈리는 자리라 먼저 적는다.
 *
 * | 경로 | 하는 일 |
 * |---|---|
 * | `src/notifications/notification-log.ts` | **적재** (leaf). indexer·relayer·modules 세 층이 부른다 |
 * | `src/modules/notifications/` (여기) | **조회**. HTTP 경로를 가진 평범한 도메인 모듈 |
 *
 * 그쪽이 `modules/` 밖에 있는 이유는 `no-cross-module-import` 다. 이 모듈은 반대로
 * 아무도 부르지 않으므로 그 제약과 무관하고, **적재 함수를 import 하지도 않는다.**
 *
 * ## 🔴 `type` 마다 조인할 표가 다르다 — 이 서비스의 전부다
 *
 * 알림 행에는 `targetId` 만 있고 **어느 표의 id 인지는 `type` 이 결정한다.** 표를 가로지르는
 * FK 를 걸 수 없어(S15P21A503-870 §1-4) DB 는 그 짝을 지켜 주지 못한다.
 *
 * | `type` | 대상 표 | `targetTitle` | `targetDate` |
 * |---|---|---|---|
 * | `BET_REJECTED` | `bets` → `betting_events` | 이벤트 제목 | 이벤트 `startsAt` |
 * | `EVENT_CANCELLED` | `betting_events` | 제목 | `startsAt` |
 * | `CHARGE_FAILED` | `point_transactions` | `null` | `null` |
 * | `WITHDRAWAL_FAILED` | `point_transactions` | `null` | `null` |
 * | `NFT_GENERATION_FAILED` | `nft_mints` | `null` | `null` |
 *
 * **아래 셋을 조회조차 하지 않는다.** 그 표들에는 제목 칸이 없어서 읽어 봐야 넣을 값이
 * 없다 — 지어낸 문장을 넣는 것은 *"문구는 화면이 만든다"* 를 서버가 어기는 것이다.
 *
 * ## 🔴 N+1 을 만들지 않는다
 *
 * 항목마다 대상을 조회하면 20건에 쿼리가 20번 나간다. 종류별로 `targetId` 를 **모아서**
 * `id IN (...)` 한 번씩 던진다. 쿼리 총합은 **목록 1 + 건수 2 + 대상 최대 2 = 최대 5회**
 * 이고 **항목 수와 무관하다.** 그 종류가 묶음에 없으면 해당 쿼리는 아예 나가지 않는다.
 */
@Injectable()
export class NotificationsService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * 내 알림 목록을 돌려준다. 한 메서드가 최초·폴링·과거 세 모드를 겸한다.
   *
   * 🔴 **조회는 경로의 `userId` 가 아니라 세션 값으로 한다.** 경로 파라미터는 인가 전용이고
   * 그 판정은 전역 `SelfOnlyGuard` 가 이미 끝냈다 — 기존 본인 조회 API 전부가 같은 모양이다.
   *
   * @param user 조회하는 사용자 (세션)
   * @param query 조회 조건. `after`/`before` 의 유무가 모드를 정한다
   * @returns 모드에 맞는 필드가 담긴 목록 응답
   * @throws {AppException} 400 `VALIDATION_FAILED` — `after` 와 `before` 를 함께 준 경우
   */
  async listMyNotifications(
    user: AuthenticatedUser,
    query: ListMyNotificationsQueryDto,
  ): Promise<MyNotificationsPageDto> {
    /*
      둘 다 받으면 "새 것" 과 "옛 것" 을 한 번에 묻는 것이라 정렬과 `hasMore` 의 의미가
      모호해진다. 조용히 한쪽을 무시하면 화면이 못 알아채므로 막는 쪽이 싸다.
      (댓글 API 와 같은 판단이다.)
    */
    if (query.after !== undefined && query.before !== undefined) {
      throw new AppException(
        ERROR_CODES.VALIDATION_FAILED,
        HttpStatus.BAD_REQUEST,
        'after 와 before 는 함께 쓸 수 없습니다.',
      );
    }

    const userId = BigInt(user.userId);

    /*
      두 집계 모두 **커서 조건을 빼고** 그 사용자 전체를 센다. 헤더 배지가 첫 묶음만 받아도
      맞아야 하기 때문이다. 목록 쿼리에 `COUNT(*) OVER()` 로 합치면 목록이 LIMIT 로 일찍
      끝내지 못하고 그 사용자의 알림을 전부 훑는다 — 비용이 옮겨갈 뿐이다.

      ⚠️ `readAt` 은 `@@index([userId, id DESC])` 에 없어서 안 읽음 집계는 그 사용자의 행을
      훑고 거른다. 사람당 행 수가 작아 지금은 문제가 아니다(스키마 주석이 같은 말을 한다).
    */
    const [totalCount, unreadCount] = await Promise.all([
      this.prisma.notification.count({ where: { userId } }),
      this.prisma.notification.count({ where: { userId, readAt: null } }),
    ]);

    if (query.after !== undefined) {
      return this.listNewer(userId, BigInt(query.after), {
        totalCount,
        unreadCount,
      });
    }
    return this.listPage(userId, query, { totalCount, unreadCount });
  }

  /**
   * 알림 하나를 읽음으로 바꾼다 (S15P21A503-877).
   *
   * 🔴 **조건부 갱신 한 문장이 완료 기준 두 개를 동시에 지킨다.**
   *
   * ```
   * where: { id, userId, readAt: null }
   *              └ 남의 것을 못 바꾼다   └ 읽은 시각을 못 덮어쓴다
   * ```
   *
   * - `userId` 가 `where` 에 있어서 **조회 후 검사(TOCTOU)가 아니다.** 검사와 갱신 사이에
   *   남이 끼어들 틈이 없다.
   * - `readAt: null` 조건이 **두 번째 호출을 0건 갱신으로 만든다.** 무조건 `now()` 를
   *   쓰면 부를 때마다 읽은 시각이 갱신돼 *"다시 호출해도 결과가 같다"* 가 깨진다.
   *
   * 🔴 **남의 알림·없는 알림을 한 답(404)으로 합친다.** 댓글 삭제는 *"있는데 남의 것"* 을
   * 403 으로 가르지만 거기선 그 댓글이 이미 화면에 보인다. 알림은 절대 남에게 보이지 않고
   * id 가 전역 연속 정수(`BIGSERIAL`)라, 403/404 가 갈리면 번호를 훑는 것만으로 **남의
   * 알림이 언제 몇 건 생겼는지** 추정할 수 있다. `SelfOnlyGuard` 가 존재하지 않는 계정도
   * 같은 403 으로 답하는 것과 같은 판단이다.
   *
   * 🔴 **갱신 건수로 분기하지 않는다.** 0건은 *"이미 읽었다"* 와 *"내 것이 아니다"* 를
   * 둘 다 뜻하는데, 어차피 응답에 실을 줄을 다시 읽어야 한다(`updateMany` 는 갱신된 행을
   * 돌려주지 않는다). 그 조회 결과가 없으면 404, 있으면 성공이라 **건수는 볼 일이 없다.**
   *
   * 응답이 `PATCH /users/{userId}` 와 같이 **수정된 리소스 그 자체**인 것은
   * `api_convention` §2 다 — *"`PATCH` 는 200 이고 204 를 쓰지 않는다. 수정된 리소스를
   * 그대로 돌려준다."* 목록의 한 줄과 **같은 모양**이라 화면이 그 줄을 그대로 갈아 끼울 수
   * 있다.
   *
   * @param user 요청자 (세션)
   * @param notificationId 읽음으로 바꿀 알림 ID
   * @returns `readAt` 이 채워진 그 알림 1건. 목록 항목과 같은 모양이다
   * @throws {AppException} 404 `NOT_FOUND` — 없거나 내 알림이 아니다
   */
  async markAsRead(
    user: AuthenticatedUser,
    notificationId: bigint,
  ): Promise<MyNotificationItemDto> {
    const userId = BigInt(user.userId);

    await this.prisma.notification.updateMany({
      where: { id: notificationId, userId, readAt: null },
      data: { readAt: new Date() },
    });

    const row = await this.prisma.notification.findFirst({
      where: { id: notificationId, userId },
      select: this.rowSelect,
    });
    if (row === null) {
      throw new AppException(
        ERROR_CODES.NOT_FOUND,
        HttpStatus.NOT_FOUND,
        '알림을 찾을 수 없습니다.',
      );
    }

    return this.toItem(row, await this.loadTargetContexts([row]));
  }

  /**
   * 폴링 — `after` 보다 새 알림.
   *
   * `hasMore` 를 싣지 않는다. 과거 방향 정보라 폴링과 무관하다.
   *
   * ⚠️ **상한이 `DEFAULT_SIZE` 다.** 오래 열어 둔 탭이 한 번에 수백 건을 받아 토스트가
   * 그만큼 터지는 것을 막는다. 넘친 것은 화면을 새로 열 때 최초 모드가 가져간다.
   */
  private async listNewer(
    userId: bigint,
    after: bigint,
    counts: { totalCount: number; unreadCount: number },
  ): Promise<MyNotificationsPageDto> {
    const rows = await this.prisma.notification.findMany({
      where: { userId, id: { gt: after } },
      orderBy: { id: 'desc' },
      take: DEFAULT_SIZE,
      select: this.rowSelect,
    });

    return {
      items: await this.toItems(rows),
      ...counts,
    };
  }

  /**
   * 최초 진입(`before` 없음)과 이전 알림 더 보기(`before` 있음).
   *
   * 🔴 `hasMore` 를 `items.length < size` 로 추론하지 않는다 — **경계에서 한 번 어긋난다.**
   * 남은 것이 정확히 `size` 개면 버튼이 그대로 있고, 눌렀을 때 0건이 온다.
   * `size + 1` 개를 조회해 **넘치는지로** 판정한다.
   */
  private async listPage(
    userId: bigint,
    query: ListMyNotificationsQueryDto,
    counts: { totalCount: number; unreadCount: number },
  ): Promise<MyNotificationsPageDto> {
    const size = query.size ?? DEFAULT_SIZE;
    const rows = await this.prisma.notification.findMany({
      where: {
        userId,
        ...(query.before === undefined
          ? {}
          : { id: { lt: BigInt(query.before) } }),
      },
      orderBy: { id: 'desc' },
      take: size + 1,
      select: this.rowSelect,
    });

    const hasMore = rows.length > size;
    return {
      items: await this.toItems(rows.slice(0, size)),
      ...counts,
      hasMore,
    };
  }

  /** 알림 행에서 응답 구성에 필요한 칸. */
  private readonly rowSelect = {
    id: true,
    type: true,
    targetId: true,
    readAt: true,
    createdAt: true,
  } as const;

  /**
   * 알림 행들에 대상의 이름·날짜를 붙여 응답 항목으로 바꾼다.
   *
   * @param rows 한 묶음의 알림 행 (이미 정렬·잘림이 끝난 상태)
   * @returns 응답 항목. 입력 순서를 그대로 유지한다
   */
  private async toItems(
    rows: NotificationRow[],
  ): Promise<MyNotificationItemDto[]> {
    const contexts = await this.loadTargetContexts(rows);

    return rows.map((row) => this.toItem(row, contexts));
  }

  /**
   * 알림 행 하나를 응답 항목으로 바꾼다.
   *
   * 목록(`toItems`)과 읽음 처리(`markAsRead`)가 **같은 모양을 내보내야 해서** 한 곳에 둔다 —
   * 화면이 읽음 응답으로 목록의 그 줄을 그대로 갈아 끼우기 때문이다.
   *
   * @param row 알림 행
   * @param contexts 그 묶음의 대상 맥락. 이 행의 것이 없어도 된다
   * @returns 응답 항목 1건
   */
  private toItem(
    row: NotificationRow,
    contexts: Map<string, TargetContext>,
  ): MyNotificationItemDto {
    const context = contexts.get(this.contextKey(row.type, row.targetId));
    return {
      id: row.id.toString(),
      type: row.type as NotificationType,
      targetId: row.targetId.toString(),
      // 대상이 없는 종류이거나 가리키는 행이 지워졌으면 둘 다 `null` 이다.
      // 두 경우를 구분하지 않는다 — 화면이 할 일이 같다.
      targetTitle: context?.title ?? null,
      targetDate: context?.startsAt.toISOString() ?? null,
      readAt: row.readAt?.toISOString() ?? null,
      createdAt: row.createdAt.toISOString(),
    };
  }

  /**
   * 종류별로 `targetId` 를 모아 대상을 한 번씩 조회한다.
   *
   * 🔴 **키를 `type:targetId` 로 잡는다.** `targetId` 만으로는 안 된다 — 종류가 다르면
   * 다른 표의 id 라서 **숫자가 겹칠 수 있다.** `bets.id = 7` 과 `betting_events.id = 7` 이
   * 동시에 존재하는 것은 이상한 일이 아니라 흔한 일이다.
   *
   * @param rows 한 묶음의 알림 행
   * @returns `type:targetId` → 맥락. 대상이 없으면 그 키가 아예 없다
   */
  private async loadTargetContexts(
    rows: NotificationRow[],
  ): Promise<Map<string, TargetContext>> {
    const betIds = this.targetIdsOf(rows, 'BET_REJECTED');
    const eventIds = this.targetIdsOf(rows, 'EVENT_CANCELLED');

    const [bets, events] = await Promise.all([
      // 빈 배열이면 쿼리를 아예 보내지 않는다. `id IN ()` 은 항상 0건이라 갈 이유가 없다.
      betIds.length === 0
        ? []
        : this.prisma.bet.findMany({
            where: { id: { in: betIds } },
            // 베팅 → 이벤트는 필수 관계다(`eventId` non-null). 베팅이 살아 있으면
            // 이벤트도 반드시 있다 — 이 조인만은 고아가 될 수 없다.
            select: {
              id: true,
              event: { select: { title: true, startsAt: true } },
            },
          }),
      eventIds.length === 0
        ? []
        : this.prisma.bettingEvent.findMany({
            where: { id: { in: eventIds } },
            select: { id: true, title: true, startsAt: true },
          }),
    ]);

    const contexts = new Map<string, TargetContext>();
    for (const bet of bets) {
      contexts.set(this.contextKey('BET_REJECTED', bet.id), {
        title: bet.event.title,
        startsAt: bet.event.startsAt,
      });
    }
    for (const event of events) {
      contexts.set(this.contextKey('EVENT_CANCELLED', event.id), {
        title: event.title,
        startsAt: event.startsAt,
      });
    }
    return contexts;
  }

  /**
   * 한 묶음에서 그 종류의 `targetId` 만 중복 없이 모은다.
   *
   * @param rows 한 묶음의 알림 행
   * @param type 골라낼 종류
   * @returns `id IN (...)` 에 그대로 넣을 목록. 없으면 빈 배열
   */
  private targetIdsOf(
    rows: NotificationRow[],
    type: NotificationType,
  ): bigint[] {
    return [
      ...new Set(
        rows.filter((row) => row.type === type).map((row) => row.targetId),
      ),
    ];
  }

  /** 대상 맥락 맵의 키. 종류가 다르면 다른 표의 id 라 숫자만으로는 겹친다. */
  private contextKey(type: string, targetId: bigint): string {
    return `${type}:${targetId.toString()}`;
  }
}

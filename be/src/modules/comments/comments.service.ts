/**
 * @file comments.service.ts
 * @description 베팅 이벤트 댓글의 조회·작성·삭제. 소프트 삭제 필터가 갈리는 유일한 지점이다.
 */

import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import type { AuthenticatedUser } from '../../common/auth/authenticated-user';
import { AppException } from '../../common/errors/app.exception';
import { ERROR_CODES } from '../../common/errors/codes';
import { PrismaService } from '../../common/prisma/prisma.service';
import {
  CommentItemDto,
  CommentsPageDto,
} from './dto/comments-page.response.dto';
import {
  DEFAULT_SIZE,
  POLL_LIMIT,
  type ListCommentsQueryDto,
} from './dto/list-comments.query.dto';
import { containsProfanity } from '../../common/moderation/profanity';

/** 조회 결과 한 줄에서 응답 구성에 필요한 모양. */
type CommentRow = {
  id: bigint;
  body: string;
  createdAt: Date;
  /** 소프트 삭제 시각. `null` 이 아니면 묘비로 내려간다 (S15P21A503-743) */
  deletedAt: Date | null;
  userId: bigint;
  user: { id: bigint; nickname: string };
};

/**
 * 댓글 서비스 (S15P21A503-723).
 *
 * ## 🔴 조회를 한 클래스로 묶는 이유 — 이 스키마의 첫 소프트 삭제다
 *
 * `deletedAt` 을 보는 방식이 **경로마다 다르고**, 선례가 없어서 알려 줄 코드가 없다.
 *
 * | 조회 | `deletedAt` | 빠뜨리면 |
 * |---|---|---|
 * | 목록 (최초·after·before) | **거르지 않는다** — 묘비로 싣는다 | 지운 댓글이 화면에서 **사라져** 목록이 튄다 |
 * | 댓글 수 | `IS NULL` 로 거른다 | 숫자가 부푼다 |
 * | 폴링의 `deletedIds` | **거르지 않는다** | 삭제 반영이 **조용히** 멈춘다 |
 *
 * 마지막 줄이 특히 위험하다 — 오류가 나지 않아서 아무도 모른다.
 *
 * ## 🔴 목록이 `deletedAt` 을 안 거르게 바뀌었다 (S15P21A503-743)
 *
 * 723 은 세 조회 모두 `IS NULL` 로 걸렀다. 그래서 지워진 댓글이 화면에 **도착조차 하지
 * 않았고**, 상자가 통째로 사라지며 목록이 위로 당겨졌다. 지금은 행을 싣되 `toItem` 이
 * 내용을 끊어 **묘비**로 만든다.
 *
 * ⚠️ 조건을 뺀 것이 **느려지는 게 아니라 빨라진다.** `deletedAt` 은 인덱스
 * `(eventId, id DESC)` 에 없어서 조건에 넣으면 후처리 필터가 되고, `take` 를 채우려고
 * 더 읽는다. 조건이 없으면 인덱스가 `ORDER BY` 까지 받아 정확히 `take` 행에서 멈춘다 —
 * `deletedIds` 쿼리가 **이미 같은 이유로** 조건을 안 걸고 있다(아래 주석).
 */
@Injectable()
export class CommentsService {
  private readonly logger = new Logger(CommentsService.name);

  constructor(private readonly prisma: PrismaService) {}

  /**
   * 댓글 목록을 돌려준다. 한 메서드가 최초·폴링·과거 세 모드를 겸한다.
   *
   * @param eventId 대상 이벤트 ID
   * @param query 조회 조건. `after`/`before` 의 유무가 모드를 정한다
   * @param viewer 조회자. 비로그인이면 `null` 이고 `mine` 이 전부 `false` 가 된다
   * @returns 모드에 맞는 필드가 담긴 목록 응답
   * @throws {AppException} 400 `VALIDATION_FAILED` — `after` 와 `before` 를 함께 준 경우
   */
  async list(
    eventId: bigint,
    query: ListCommentsQueryDto,
    viewer: AuthenticatedUser | null,
  ): Promise<CommentsPageDto> {
    /*
      둘 다 받으면 "새 것" 과 "옛 것" 을 한 번에 묻는 것이라 정렬과 `hasMore` 의 의미가
      모호해진다. 조용히 한쪽을 무시하면 프론트가 못 알아채므로 막는 쪽이 싸다.
    */
    if (query.after !== undefined && query.before !== undefined) {
      throw new AppException(
        ERROR_CODES.VALIDATION_FAILED,
        HttpStatus.BAD_REQUEST,
        'after 와 before 는 함께 쓸 수 없습니다.',
      );
    }

    const viewerId = viewer === null ? null : BigInt(viewer.userId);

    // 댓글 수는 전 모드에 실린다. 목록 쿼리에 `COUNT(*) OVER()` 로 합치면 목록이 LIMIT 로
    // 일찍 끝내지 못하고 조건에 맞는 행을 전부 훑는다 — 비용이 옮겨갈 뿐이다.
    const totalCount = await this.prisma.eventComment.count({
      where: { eventId, deletedAt: null },
    });

    if (query.after !== undefined) {
      return this.listNewer(eventId, BigInt(query.after), viewerId, totalCount);
    }
    return this.listPage(eventId, query, viewerId, totalCount);
  }

  /**
   * 폴링 — `after` 보다 새 댓글과, 상위 50개 중 지워진 것의 id.
   *
   * `hasMore` 를 싣지 않는다. 과거 방향 정보라 폴링과 무관하다.
   */
  private async listNewer(
    eventId: bigint,
    after: bigint,
    viewerId: bigint | null,
    totalCount: number,
  ): Promise<CommentsPageDto> {
    const [rows, recent] = await Promise.all([
      this.prisma.eventComment.findMany({
        // 🔴 `deletedAt` 을 거르지 않는다 — 지워진 것도 묘비로 실어야 한다 (743).
        where: { eventId, id: { gt: after } },
        orderBy: { id: 'desc' },
        take: POLL_LIMIT,
        select: this.rowSelect,
      }),
      /*
        🔴 **`deletedAt: { not: null }` 로 좁히지 않는다.**

        `deletedAt` 은 인덱스 `(eventId, id DESC)` 에 없어서 조건에 넣으면 **후처리 필터**가
        된다. 지워진 것이 드물수록(정상이다) 50개를 채우려고 그 이벤트의 댓글을 더 많이
        훑는다 — 지워진 것이 하나도 없으면 전부 훑는다. 가장 흔한 경우가 가장 비싸다.

        조건 없이 최신 50행만 읽으면 인덱스가 `ORDER BY` 까지 그대로 받아 **정확히 50행**
        에서 멈춘다. 화면이 들고 있는 상위 50개와 같은 구간이므로 결과도 같다.
      */
      this.prisma.eventComment.findMany({
        where: { eventId },
        orderBy: { id: 'desc' },
        take: POLL_LIMIT,
        select: { id: true, deletedAt: true },
      }),
    ]);

    return {
      items: rows.map((row) => this.toItem(row, viewerId)),
      deletedIds: recent
        .filter((row) => row.deletedAt !== null)
        .map((row) => row.id.toString()),
      totalCount,
    };
  }

  /**
   * 최초 진입(`before` 없음)과 이전 댓글 더 보기(`before` 있음).
   *
   * 🔴 `hasMore` 를 `items.length < size` 로 추론하지 않는다 — **경계에서 한 번 어긋난다.**
   * 남은 게 정확히 `size` 개면 버튼이 그대로 있고, 눌렀을 때 0개가 온다.
   * `size + 1` 개를 조회해 **넘치는지로** 판정한다.
   */
  private async listPage(
    eventId: bigint,
    query: ListCommentsQueryDto,
    viewerId: bigint | null,
    totalCount: number,
  ): Promise<CommentsPageDto> {
    const size = query.size ?? DEFAULT_SIZE;
    const rows = await this.prisma.eventComment.findMany({
      where: {
        // 🔴 `deletedAt` 을 거르지 않는다 — 묘비도 한 줄을 차지한다 (743).
        eventId,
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
      items: rows.slice(0, size).map((row) => this.toItem(row, viewerId)),
      totalCount,
      hasMore,
    };
  }

  /**
   * 댓글을 남긴다.
   *
   * @param eventId 대상 이벤트 ID
   * @param body 본문. DTO 가 이미 앞뒤 공백을 자르고 길이를 검증했다
   * @param author 작성자
   * @returns 방금 만든 댓글. **항상 `deleted: false`** 다 — 갓 만든 행이라 묘비일 수 없다
   * @throws {AppException} 400 `COMMENT_PROFANITY_DETECTED` · 404 `NOT_FOUND`
   */
  async create(
    eventId: bigint,
    body: string,
    author: AuthenticatedUser,
  ): Promise<CommentItemDto> {
    if (containsProfanity(body)) {
      /*
        🔴 **본문을 로그에 남긴다.** 이 로그의 목적이 *"오탐이 많은지"* 판단이고, 어떤
        문장이 걸렸는지 모르면 그 판단을 할 수 없다. 통과했으면 누구나 읽었을 공개 글이라
        비밀도 아니다.

        반대로 **작성자는 남기지 않는다** — 누가 욕했는지 추적하는 것은 목적이 아니고,
        함께 남기면 그 대장이 된다.
      */
      this.logger.warn(
        `클린봇 차단 (eventId=${eventId.toString()}): ${JSON.stringify(body)}`,
      );
      throw new AppException(
        ERROR_CODES.COMMENT_PROFANITY_DETECTED,
        HttpStatus.BAD_REQUEST,
        '부적절한 표현이 포함되어 있습니다.',
      );
    }

    /*
      이벤트가 없으면 FK 위반(P2003)이 나는데, 그것을 잡아 404 로 바꾸는 대신 먼저 센다.
      Prisma 오류 코드로 분기하면 다른 FK(작성자)와 구분이 안 된다.
    */
    const exists = await this.prisma.bettingEvent.count({
      where: { id: eventId },
    });
    if (exists === 0) {
      throw new AppException(
        ERROR_CODES.NOT_FOUND,
        HttpStatus.NOT_FOUND,
        '이벤트를 찾을 수 없습니다.',
      );
    }

    const created = await this.prisma.eventComment.create({
      data: { eventId, userId: BigInt(author.userId), body },
      select: this.rowSelect,
    });

    return this.toItem(created, BigInt(author.userId));
  }

  /**
   * 내 댓글을 지운다. **소프트 삭제다** — 행은 남고 `deletedAt` 만 찍힌다.
   *
   * 남기는 이유는 신고 기능이 없어서다. 문제 댓글을 나중에 확인할 방법이 DB 뿐이다.
   *
   * @param commentId 지울 댓글 ID
   * @param requester 요청자
   * @throws {AppException} 404 `COMMENT_NOT_FOUND` · 403 `FORBIDDEN`
   */
  async remove(commentId: bigint, requester: AuthenticatedUser): Promise<void> {
    const comment = await this.prisma.eventComment.findUnique({
      where: { id: commentId },
      select: { id: true, userId: true, deletedAt: true },
    });

    /*
      이미 지워진 것도 404 다. 행은 남아 있지만 사용자에게는 없는 것과 같고, 남이 먼저
      지웠거나 내가 두 번 누른 경우라 "있는데 못 지운다"(403)와 구분된다.

      🔴 공통 `NOT_FOUND` 가 아니라 `COMMENT_NOT_FOUND` 다 — 화면이 모달을 닫고 목록으로
      돌아갈 이유가 없다. 그 줄만 빼면 된다.
    */
    if (comment === null || comment.deletedAt !== null) {
      throw new AppException(
        ERROR_CODES.COMMENT_NOT_FOUND,
        HttpStatus.NOT_FOUND,
        '댓글을 찾을 수 없습니다.',
      );
    }

    if (comment.userId !== BigInt(requester.userId)) {
      throw new AppException(
        ERROR_CODES.FORBIDDEN,
        HttpStatus.FORBIDDEN,
        '본인이 작성한 댓글만 삭제할 수 있습니다.',
      );
    }

    await this.prisma.eventComment.update({
      where: { id: commentId },
      data: { deletedAt: new Date() },
    });
  }

  /** 목록 조회가 공통으로 쓰는 `select`. 🔴 `walletAddress` 를 절대 넣지 않는다. */
  private readonly rowSelect = {
    id: true,
    body: true,
    createdAt: true,
    deletedAt: true,
    userId: true,
    user: { select: { id: true, nickname: true } },
  } as const;

  /**
   * 조회 행을 응답 항목으로 바꾼다.
   *
   * 🔴 **지워진 본문이 밖으로 나가는 것을 막는 유일한 지점이다** (S15P21A503-743).
   * 세 모드가 전부 이 함수를 거치므로 여기서 한 번 끊으면 전부 같은 보장을 받는다.
   * 반대로 **여기를 우회해 응답을 만드는 코드가 생기면 그 즉시 샌다.**
   *
   * 묘비에서 `author` 를 빼는 이유: 본문만 지우고 작성자를 남기면 *"누가 무언가를 썼다가
   * 지웠다"* 가 영구히 박제된다 — 그건 삭제가 아니라 기록이다.
   *
   * ## 🔴 그런데 `mine` 은 싣는다 (S15P21A503-745)
   *
   * 743 은 `mine` 도 같은 이유로 `false` 에 고정했다. **그 판단이 틀렸다.**
   *
   * | | 누가 보는가 | 무엇을 알게 되는가 |
   * |---|---|---|
   * | `author` | **모든 조회자** | *"심플이 무언가를 썼다가 지웠다"* — 제3자에게 남는 기록 |
   * | `mine` | **본인만** `true` | *"이건 내가 쓴 거였다"* — 이미 아는 사실 |
   *
   * 남이 보는 화면에서는 어차피 `false` 다. 즉 **밖으로 나가는 정보가 하나도 늘지 않는다.**
   * 743 이 막으려던 것은 "제3자에게 남는 기록" 이고 `mine` 은 그 범주가 아니다.
   *
   * 빼 두면 실제로 손해가 난다 — 화면은 내 말풍선을 오른쪽·네이비로 그리는데, 묘비에
   * `mine` 이 없으면 **내가 지운 댓글이 새로고침 후 화면 반대편으로 건너간다.** 자리를
   * 지키려고 묘비를 만든 것인데 정작 자리를 옮기는 셈이다.
   *
   * ⚠️ `rowSelect` 는 여전히 `body` 를 **DB 에서 읽는다.** 여기서 버릴 뿐이다. 안 읽게
   * 하려면 쿼리를 둘로 쪼개야 하는데, 새는 지점이 이 함수 하나뿐이라 값하지 않는다.
   *
   * 🔴 **`mine` 은 id 로 판정한다.** 닉네임은 `@unique` 지만 바뀔 수 있다. 그리고
   * `AuthenticatedUser.userId` 는 **문자열**, `comment.userId` 는 **bigint** 라 한쪽으로
   * 맞춰야 한다 — 호출부에서 `bigint` 로 좁혀 넘긴다.
   */
  private toItem(row: CommentRow, viewerId: bigint | null): CommentItemDto {
    // 🔴 `mine` 판정은 살아 있는 줄과 **같은 식**이어야 한다. 갈리면 조용히 어긋난다.
    const mine = viewerId !== null && row.userId === viewerId;

    if (row.deletedAt !== null) {
      return {
        id: row.id.toString(),
        deleted: true,
        body: '',
        createdAt: row.createdAt.toISOString(),
        mine,
      };
    }

    return {
      id: row.id.toString(),
      deleted: false,
      author: {
        userId: row.user.id.toString(),
        nickname: row.user.nickname,
      },
      body: row.body,
      createdAt: row.createdAt.toISOString(),
      mine,
    };
  }
}

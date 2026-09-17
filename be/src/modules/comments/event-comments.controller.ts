/**
 * @file event-comments.controller.ts
 * @description 베팅 이벤트 하위의 댓글 목록 조회·작성 컨트롤러.
 */

import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { AuthenticatedUser } from '../../common/auth/authenticated-user';
import { CurrentUser } from '../../common/auth/current-user.decorator';
import { MaybeCurrentUser } from '../../common/auth/maybe-current-user.decorator';
import { OptionalAuth } from '../../common/auth/optional-auth.decorator';
import { readThrottleEnv } from '../../common/config/env.schema';
import { ApiEnvelope, ApiErrorEnvelope } from '../../common/swagger/envelope';
import { CommentsService } from './comments.service';
import { CommentEventIdParamDto } from './dto/comment-event-id.param.dto';
import {
  CommentItemDto,
  CommentsPageDto,
} from './dto/comments-page.response.dto';
import { CreateCommentRequestDto } from './dto/create-comment.request.dto';
import { ListCommentsQueryDto } from './dto/list-comments.query.dto';

/**
 * 댓글 **조회** 상한. 기본 묶음을 덮어쓴다.
 *
 * 🔴 **읽기 경로에 상한을 따로 두는 이유가 있다.** 화면이 1초마다 부르므로 뷰어 한 명이
 * 분당 60회이고, 같은 페이지의 중계 폴링(3초)까지 더하면 80회다. 기본 묶음 120회로는
 * **같은 공인 IP 를 쓰는 두 명이면 넘긴다** — 추적 단위가 사용자가 아니라 **IP** 다.
 */
const COMMENT_POLL_THROTTLE = (() => {
  const env = readThrottleEnv();
  return {
    default: {
      limit: env.THROTTLE_COMMENT_POLL_LIMIT,
      ttl: env.THROTTLE_COMMENT_POLL_TTL_MS,
    },
  };
})();

/** 댓글 **작성** 상한. 사람이 손으로 누르는 경로라 훨씬 좁다. */
const COMMENT_THROTTLE = (() => {
  const env = readThrottleEnv();
  return {
    default: {
      limit: env.THROTTLE_COMMENT_LIMIT,
      ttl: env.THROTTLE_COMMENT_TTL_MS,
    },
  };
})();

/**
 * 베팅 이벤트 댓글 컨트롤러 (S15P21A503-723).
 *
 * ## 폴더와 URL 이 다른 것이 정상이다
 *
 * `comments` 모듈 안에 있으면서 `betting-events/...` 경로를 선언한다. `betting-events`
 * 모듈에 두면 그쪽이 이 모듈의 서비스를 import 해야 하는데 **`no-cross-module-import` 가
 * 막는다** (`be/.dependency-cruiser.cjs`). `claims` 모듈이 `users/:userId/claims` 를,
 * `raffle-events` 가 `users/:userId/entries` 를 갖는 것과 같은 모양이다.
 *
 * 덕분에 **`betting-events` 모듈을 한 줄도 건드리지 않는다.**
 *
 * ## 🔴 `@OptionalAuth()` 는 클래스가 아니라 **GET 메서드에만** 붙인다
 *
 * `BettingEventsController` 는 모든 라우트가 읽기라 클래스 단위로 붙였다. 여기는 `POST` 가
 * 섞여 있고 전역 `JwtAuthGuard` 의 기본값이 *"인증 필요"* 다 — **클래스에 붙이면 작성까지
 * 비로그인에 열린다.**
 *
 * ## 🔴 `@ApiBearerAuth()` 를 함께 붙인다. 모순이 아니다
 *
 * *"토큰이 필요하다"* 가 아니라 문서에 대고 *"이 요청은 토큰을 받을 수 있다"* 고 말하는
 * 것이다. 없으면 **Swagger UI 가 이 경로에만 `Authorization` 을 안 싣고** `mine` 이 조용히
 * 늘 `false` 로 보인다 — S15P21A503-634 에서 `myBetPlaced` 가 실제로 그랬고 아무도 몰랐다.
 *
 * 잘못된 토큰은 익명이 아니라 401 이다 (S15P21A503-554).
 */
@ApiTags('comments')
@ApiBearerAuth()
@Controller('betting-events/:eventId/comments')
@ApiParam({
  name: 'eventId',
  description: '댓글을 읽거나 달 베팅 이벤트 ID.',
  example: '12',
})
export class EventCommentsController {
  constructor(private readonly commentsService: CommentsService) {}

  /**
   * 댓글 목록을 돌려준다. 최초 진입·폴링·이전 댓글 더 보기를 한 라우트가 겸한다.
   *
   * @param user 조회자. 비로그인이면 `null`
   * @param params 이벤트 ID
   * @param query `after`/`before` 의 유무가 모드를 정한다
   * @returns 모드에 맞는 필드가 담긴 목록
   */
  @Get()
  @OptionalAuth()
  @Throttle(COMMENT_POLL_THROTTLE)
  @ApiOperation({
    summary: '댓글 목록 조회 (공개)',
    description:
      '**로그인 없이 부를 수 있다.** 로그인하면 각 항목에 `mine` 이 채워져 삭제 버튼을 ' +
      '그릴 수 있다.\n\n' +
      '**한 라우트가 세 모드를 겸하고, 모드는 `after`/`before` 의 유무만으로 갈린다.**\n\n' +
      '- `?size=20` — 최초 진입·재개. `items` · `totalCount` · `hasMore`\n' +
      '- `?after=<id>` — **폴링.** `items` · `deletedIds` · `totalCount`\n' +
      '- `?before=<id>&size=20` — 이전 댓글 더 보기. `items` · `totalCount` · `hasMore`\n\n' +
      '🔴 **`items` 는 항상 `id` 내림차순이다.** 화면 표시 순서와 무관하다 — 서버는 화면이 ' +
      '최신을 위에 그리는지 아래에 그리는지 모른다. 뒤집는 것은 프론트의 몫이다.\n\n' +
      '⚠️ **`page`/`size` 페이지네이션이 아니다** (`api_convention` §7 예외). 새 댓글이 계속 ' +
      '앞에 꽂히는 목록이라 offset 이 어긋난다 — 1페이지를 읽는 사이 새 댓글이 달리면 ' +
      '2페이지에서 같은 댓글을 다시 본다.\n\n' +
      '⚠️ `after` 와 `before` 를 함께 주면 **400** 이다.\n\n' +
      '**레이트리밋이 기본 묶음보다 넉넉하다** — 화면이 1초마다 부르기 때문이다. ' +
      '상한은 IP 단위이므로 같은 회선을 쓰는 인원이 많으면 환경변수로 올려야 한다.',
  })
  @ApiEnvelope(CommentsPageDto, { description: '`id` 내림차순' })
  @ApiErrorEnvelope(
    400,
    '`VALIDATION_FAILED` — `after` 와 `before` 동시 지정, 정의되지 않은 파라미터, 형식 오류',
  )
  @ApiErrorEnvelope(429, '`TOO_MANY_REQUESTS` — 폴링 상한 초과')
  async list(
    @MaybeCurrentUser() user: AuthenticatedUser | null,
    @Param() params: CommentEventIdParamDto,
    @Query() query: ListCommentsQueryDto,
  ): Promise<CommentsPageDto> {
    return this.commentsService.list(BigInt(params.eventId), query, user);
  }

  /**
   * 댓글을 남긴다.
   *
   * @param user 작성자. 전역 가드가 비로그인을 401 로 막는다
   * @param params 이벤트 ID
   * @param dto 본문
   * @returns 방금 만든 댓글 1건
   */
  @Post()
  @Throttle(COMMENT_THROTTLE)
  @ApiOperation({
    summary: '댓글 작성',
    description:
      '**로그인이 필요하다.** 본문은 앞뒤 공백을 자르고 최대 200자다.\n\n' +
      '🔴 **부적절한 표현이 들어 있으면 400 `COMMENT_PROFANITY_DETECTED` 이고 저장되지 ' +
      '않는다.** 화면은 이 코드를 받으면 낙관적으로 넣은 말풍선을 되돌리되 ' +
      '**입력 내용은 살려 둬야 한다** — 사전 기반 판정이라 오탐이 날 수 있고, 그때 ' +
      '사용자가 고쳐 쓸 수단이 사라진다.\n\n' +
      '응답은 방금 만든 댓글 1건이다. 화면이 낙관적으로 넣은 임시 줄을 이것으로 교체하고, ' +
      '**그때 폴링 커서를 올린다** — 임시 id 가 커서로 나가면 서버가 해석할 수 없다.',
  })
  @ApiEnvelope(CommentItemDto, { status: 201 })
  @ApiErrorEnvelope(
    400,
    '`VALIDATION_FAILED` (길이·빈 값) · `COMMENT_PROFANITY_DETECTED` (클린봇)',
  )
  @ApiErrorEnvelope(401, '`UNAUTHORIZED` — 로그인이 필요하다')
  @ApiErrorEnvelope(404, '`NOT_FOUND` — 이벤트가 없다')
  @ApiErrorEnvelope(429, '`TOO_MANY_REQUESTS` — 작성 상한 초과')
  async create(
    @CurrentUser() user: AuthenticatedUser,
    @Param() params: CommentEventIdParamDto,
    @Body() dto: CreateCommentRequestDto,
  ): Promise<CommentItemDto> {
    return this.commentsService.create(BigInt(params.eventId), dto.body, user);
  }
}

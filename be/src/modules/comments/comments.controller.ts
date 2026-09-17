/**
 * @file comments.controller.ts
 * @description 댓글 단건 조작 컨트롤러. 지금은 본인 삭제 하나다.
 */

import {
  Controller,
  Delete,
  HttpCode,
  HttpStatus,
  Param,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AuthenticatedUser } from '../../common/auth/authenticated-user';
import { CurrentUser } from '../../common/auth/current-user.decorator';
import { ApiErrorEnvelope } from '../../common/swagger/envelope';
import { CommentsService } from './comments.service';
import { CommentIdParamDto } from './dto/comment-id.param.dto';

/**
 * 댓글 단건 컨트롤러 (S15P21A503-723).
 *
 * **이벤트 하위가 아니라 최상위다.** 댓글 id 가 전역 유일해서 경로에 `eventId` 를 끼워도
 * 검증에 쓰이지 않는 장식이 된다 — 베팅·수령이 `/betting-events/{id}/bets` 가 아니라
 * 최상위로 나간 것과 같은 판단이다 (`api_convention` §1 정정 문단).
 *
 * 목록·작성은 `EventCommentsController` 가 이벤트 하위에서 맡는다. 같은 모듈의 두
 * 컨트롤러가 다른 경로를 가지는 모양이고, `point-transactions` 모듈이 이미 그렇다.
 */
@ApiTags('comments')
@ApiBearerAuth()
@Controller('comments')
export class CommentsController {
  constructor(private readonly commentsService: CommentsService) {}

  /**
   * 내 댓글을 지운다.
   *
   * @param user 요청자
   * @param params 삭제할 댓글 ID
   */
  @Delete(':commentId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: '내 댓글 삭제',
    description:
      '**본인이 쓴 댓글만 지울 수 있다.** 남의 댓글은 403 이다.\n\n' +
      '**소프트 삭제다** — 행은 남고 `deletedAt` 만 찍힌다. 신고 기능이 없어 문제 댓글을 ' +
      '나중에 확인할 방법이 DB 뿐이기 때문이다. 사용자에게는 완전히 사라진 것으로 보인다.\n\n' +
      '**이미 지워진 댓글도 404 `COMMENT_NOT_FOUND`** 다 — 남이 먼저 지웠거나 두 번 누른 ' +
      '경우라 "있는데 못 지운다"(403)와 구분된다.\n\n' +
      '🔴 화면은 이 404 로 **모달을 닫지 않는다.** 공통 `NOT_FOUND`(이벤트가 없다)와 갈라 ' +
      '둔 이유가 그것이다 — 목록에서 그 줄만 빼면 된다.\n\n' +
      '다른 사람이 보는 목록에서는 다음 폴링의 `deletedIds` 로 사라진다.',
  })
  @ApiErrorEnvelope(401, '`UNAUTHORIZED` — 로그인이 필요하다')
  @ApiErrorEnvelope(403, '`FORBIDDEN` — 남의 댓글이다')
  @ApiErrorEnvelope(404, '`COMMENT_NOT_FOUND` — 없거나 이미 지워졌다')
  async remove(
    @CurrentUser() user: AuthenticatedUser,
    @Param() params: CommentIdParamDto,
  ): Promise<void> {
    await this.commentsService.remove(BigInt(params.commentId), user);
  }
}

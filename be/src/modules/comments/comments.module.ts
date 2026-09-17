/**
 * @file 댓글 모듈
 * @description 베팅 이벤트 댓글의 조회·작성·삭제를 묶는다. 전부 오프체인이라 체인 의존이 없다.
 */

import { Module } from '@nestjs/common';
import { PrismaModule } from '../../common/prisma/prisma.module';
import { CommentsController } from './comments.controller';
import { CommentsService } from './comments.service';
import { EventCommentsController } from './event-comments.controller';

/**
 * 댓글 루트 모듈 (S15P21A503-723).
 *
 * ## 컨트롤러가 둘이고 경로가 갈린다
 *
 * | 컨트롤러 | 경로 |
 * |---|---|
 * | `EventCommentsController` | `betting-events/:eventId/comments` — 목록·작성 |
 * | `CommentsController` | `comments/:commentId` — 삭제 |
 *
 * 🔴 **앞의 것이 `betting-events` 모듈에 있지 않은 이유**는 `no-cross-module-import` 다
 * (`be/.dependency-cruiser.cjs`). 거기 두면 `betting-events` 가 이 모듈의 서비스를 import
 * 해야 하고 `pnpm depcruise` 가 즉시 실패한다. Nest 의 `@Controller()` 경로는 폴더와
 * 무관하므로 여기서 선언하면 된다 — `claims` 가 `users/:userId/claims` 를 갖는 것과 같다.
 *
 * 덕분에 **`betting-events` 모듈은 한 줄도 바뀌지 않는다.**
 *
 * ## 체인 의존이 없다
 *
 * 댓글은 전부 오프체인이다. 온체인에 올리지 않는 결정적인 이유는 가스비가 아니라
 * **삭제가 불가능**해서다 — 악성 댓글이 영구 박제된다. `CLAUDE.md` §7 이 정한 온체인
 * 경계(참여·확정·정산·추첨) 밖이기도 하다. 그래서 `RelayerTxModule` 도 `ChainModule` 도
 * 필요 없고, 이 모듈이 그것들을 import 하게 되는 변경은 설계가 어긋났다는 신호다.
 */
@Module({
  imports: [PrismaModule],
  controllers: [EventCommentsController, CommentsController],
  providers: [CommentsService],
})
export class CommentsModule {}

import { Controller, Get, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Public } from '../../common/auth/public.decorator';
import { ApiEnvelope, ApiErrorEnvelope } from '../../common/swagger/envelope';
import { BettingEventsService } from './betting-events.service';
import { BettingEventsPageDto } from './dto/betting-events-page.response.dto';
import { ListBettingEventsQueryDto } from './dto/list-betting-events.query.dto';

/**
 * 공개 이벤트 조회 (S15P21A503-179, Slice 1.2.1 · 1.2.2).
 *
 * ## 관리자 컨트롤러와 파일을 나눈 이유
 *
 * 한 파일에 두면 `@UseGuards(AdminGuard)` 가 걸린 클래스와 `@Public()` 이 걸린 클래스가
 * 섞여서 **어느 라우트가 열려 있는지 읽기 어려워진다.** 관리자 API 는 잘못 열리면 바로
 * 사고라서, 파일 이름만 보고도 갈리는 편이 낫다.
 *
 * ## 서비스 메서드는 관리자 목록과 **같은 것**을 쓴다
 *
 * 지금 두 화면이 요구하는 데이터가 같다. 응답을 미리 나누면 쓰는 곳 없는 필드가 생긴다.
 * 갈라질 지점은 나중에 온다 — 관리자는 운영 메타(`txHash` · `createdBy`)를, 사용자는
 * 로그인 사용자 컨텍스트("내가 이미 베팅했는지")를 원하게 된다. 그때 한쪽만 넓힌다.
 */
@ApiTags('betting-events')
// 전역 프리픽스와 합쳐져 `/api/v1/betting-events` 가 된다. `api_convention.md` §1 이
// 목록 엔드포인트 이름을 이렇게 정해 뒀다.
@Controller('betting-events')
/**
 * **클래스에** 붙인다. 메서드마다 붙이면 라우트를 더할 때 빠뜨릴 수 있는데, 이 컨트롤러는
 * 처음부터 공개 조회 전용이라 클래스 단위가 의도를 정확히 적는다.
 *
 * 붙이면 가드가 `Authorization` 헤더를 **아예 읽지 않는다.** 프론트는 토큰이 있으면 모든
 * 요청에 자동으로 싣기 때문에(`fe/src/app/api/client.ts`) 공개 엔드포인트에도 만료된 토큰이
 * 딸려 올 수 있는데, 거기서 토큰을 검사하면 **만료된 토큰을 가진 사람이 목록조차 못 본다.**
 */
@Public()
export class BettingEventsController {
  constructor(private readonly bettingEventsService: BettingEventsService) {}

  @Get()
  @ApiOperation({
    summary: '이벤트 목록 조회 (공개)',
    description:
      '**로그인 없이 부를 수 있다.** 전 상태 이벤트를 최신순으로 돌려주며, 응답은 ' +
      '`GET /api/v1/admin/betting-events` 와 완전히 같다. ' +
      '`status` 는 저장값이 아니라 조회 시점의 판정값이다 — 화면 마감(`closesAt − ' +
      'CLOSE_MARGIN_SECONDS`)이 지난 `OPEN` 은 `CLOSED` 로 나온다. ' +
      '참가 가능한 것만 보려면 `?status=OPEN` 을 쓴다(Slice 1.2.2).',
  })
  @ApiEnvelope(BettingEventsPageDto, {
    description: '조회 성공. 최신순, 페이지 정보는 `data` 안에 있다',
  })
  @ApiErrorEnvelope(
    400,
    '`page` · `size` · `status` 가 규칙을 벗어났다(VALIDATION_FAILED). ' +
      '정의되지 않은 파라미터를 보낸 경우도 포함한다',
  )
  listEvents(
    @Query() query: ListBettingEventsQueryDto,
  ): Promise<BettingEventsPageDto> {
    return this.bettingEventsService.listEvents(query);
  }
}

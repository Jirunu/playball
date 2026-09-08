/**
 * @file 내 응모 이력 컨트롤러
 * @description 로그인한 사용자의 응모 이력과 당첨 여부를 목록으로 노출한다.
 */

import { Controller, Get, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AuthenticatedUser } from '../../common/auth/authenticated-user';
import { CurrentUser } from '../../common/auth/current-user.decorator';
import { ApiEnvelope, ApiErrorEnvelope } from '../../common/swagger/envelope';
import { ListMyRaffleEntriesQueryDto } from './dto/list-my-entries.query.dto';
import { MyRaffleEntriesPageDto } from './dto/my-entries.response.dto';
import { RaffleEntriesService } from './raffle-entries.service';

/**
 * 내 응모 이력 컨트롤러 (S15P21A503-205).
 *
 * **`/me` 하위에 둔다.** `api_convention` §1 이 *"내 것 조회는 `/me` 하위로 통일"* 로 정했고,
 * 그 표가 이 경로를 `GET /me/entries` 로 적어 두었다. `/me/claims`(S15P21A503-196)·
 * `/me/withdrawals`(S15P21A503-199)와 같은 배치다.
 *
 * 투입(`POST /raffle-events/{id}/entries`)은 대상 이벤트가 주어라 그쪽 하위에 남는다 —
 * 조회만 `/me` 로 온다.
 */
@ApiTags('raffle-entries')
// 전역 프리픽스와 합쳐져 `/api/v1/me/entries` 가 된다.
@Controller('me/entries')
@ApiBearerAuth()
export class MyRaffleEntriesController {
  constructor(private readonly raffleEntriesService: RaffleEntriesService) {}

  /**
   * 내 응모 이력을 돌려준다.
   *
   * @param user 조회하는 사용자
   * @param query 페이지 조건
   * @returns 응모 이력 페이지
   */
  @Get()
  @ApiOperation({
    summary: '내 응모 이력과 당첨 여부',
    description:
      '내 응모 줄 전부를 응모 최신순으로 돌려준다. **한 이벤트에 여러 줄이 있을 수 있다** — ' +
      '응모는 나눠 넣을 수 있고 그때마다 줄이 하나씩 생긴다.\n\n' +
      '**`isWinner` 는 3값이다.** 추첨 전(`OPEN`·`CLOSED`)에는 `false` 가 아니라 `null` 이다 — ' +
      '`false` 는 "떨어졌다" 이고, 둘을 같은 값으로 만들면 화면이 추첨 전 응모를 낙첨으로 ' +
      '그린다. 당첨은 이벤트당 1인 1회라 같은 이벤트의 여러 줄이 같은 값을 갖는다.\n\n' +
      '⚠️ **`mileageSpent` 는 저장된 값이 아니라 `quantity × entryPrice` 역산이다.** 마일리지 ' +
      '차감 원장을 두지 않기로 했고(ADR-0008), 단가가 불변이라 이 계산이 성립한다.\n\n' +
      '쌓인 쪽은 `GET /me/mileage-grants` 가 본다. **두 목록을 합쳐야 잔액이 설명된다** — ' +
      '적립 합에서 이 목록의 `mileageSpent` 합을 뺀 것이 `GET /me` 의 `mileageBalance` 다.',
  })
  @ApiEnvelope(MyRaffleEntriesPageDto, {
    description: '응모 최신순. 0건이면 `totalPages` 도 0 이다',
  })
  @ApiErrorEnvelope(400, '`page` 나 `size` 가 범위 밖이다(VALIDATION_FAILED)')
  @ApiErrorEnvelope(401, '토큰이 없거나 만료됐다')
  listMyEntries(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: ListMyRaffleEntriesQueryDto,
  ): Promise<MyRaffleEntriesPageDto> {
    return this.raffleEntriesService.listMyEntries(user, query);
  }
}

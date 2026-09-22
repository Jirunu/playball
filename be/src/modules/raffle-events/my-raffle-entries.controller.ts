/**
 * @file 내 응모 이력 컨트롤러
 * @description 로그인한 사용자의 응모 이력과 당첨 여부를 목록으로 노출한다.
 */

import { Controller, Get, Query } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import type { AuthenticatedUser } from '../../common/auth/authenticated-user';
import { CurrentUser } from '../../common/auth/current-user.decorator';
import { ApiEnvelope, ApiErrorEnvelope } from '../../common/swagger/envelope';
import { ListMyRaffleEntriesQueryDto } from './dto/list-my-entries.query.dto';
import { MyRaffleEntriesPageDto } from './dto/my-entries.response.dto';
import { RaffleEntriesService } from './raffle-entries.service';

/**
 * 내 응모 이력 컨트롤러 (S15P21A503-205).
 *
 * **`/users/{userId}` 하위에 둔다** (S15P21A503-409). 예전에는 `/me/entries` 였고
 * `api_convention` §1 도 *"내 것 조회는 `/me` 하위로 통일"* 로 정하고 있었는데, 타인·관리자
 * 열람으로 넓힐 자리를 만들려고 뒤집었다. 그 대신 필요해진 소유권 검사는 `SelfOnlyGuard`
 * 한 곳으로 모은다. **이제 그 가드는 전역이다** (S15P21A503-480) — 이 파일에 `@UseGuards`
 * 가 없는 것이 정상이다. `/users/{userId}/claims`(S15P21A503-196)·
 * `/users/{userId}/withdrawals`(S15P21A503-199)와 같은 배치다.
 *
 * 투입(`POST /raffle-events/{id}/entries`)은 대상 이벤트가 주어라 그쪽 하위에 남는다 —
 * 조회만 사용자 하위로 온다.
 *
 * 🔴 **경로의 `userId` 는 인가에만 쓴다. 조회는 계속 `@CurrentUser()` 의 세션 값으로 한다.**
 */
@ApiTags('raffle-entries')
// 전역 프리픽스와 합쳐져 `/api/v1/users/{userId}/entries` 가 된다.
@Controller('users/:userId/entries')
@ApiBearerAuth()
@ApiParam({
  name: 'userId',
  description:
    '조회 대상 사용자의 ID. **본인만 허용한다** — 다른 사람의 ID 는 존재 여부와 무관하게 403 이다.',
  example: '42',
})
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
      '쌓인 쪽은 `GET /users/{userId}/mileage-grants` 가 본다.\n\n' +
      '⚠️ **지출 경로가 둘이다** (S15P21A503-760, ADR-0016). 잔액은 이렇게 설명된다 — ' +
      '`적립 합 − 응모 지출 합 − NFT 발행 지출 = GET /users/{userId} 의 mileageBalance`.\n\n' +
      '두 지출은 **성격이 다르다.** 응모는 위처럼 단가로 **역산**하고, NFT 발행은 차감 시점 금액이 ' +
      '`nft_mints.spentMileage` 에 **스냅샷**으로 남는다 — 발행에는 역산할 단가가 없기 때문이다.',
  })
  @ApiEnvelope(MyRaffleEntriesPageDto, {
    description: '응모 최신순. 0건이면 `totalPages` 도 0 이다',
  })
  @ApiErrorEnvelope(
    400,
    '`page` 나 `size` 가 범위 밖이거나 `userId` 형식이 틀렸다(VALIDATION_FAILED)',
  )
  @ApiErrorEnvelope(401, '토큰이 없거나 만료됐다')
  @ApiErrorEnvelope(
    403,
    '`userId` 가 본인이 아니다(FORBIDDEN). **존재하지 않는 ID 도 같은 403 이다** — 계정 존재 여부를 흘리지 않는다. 관리자도 예외가 없다',
  )
  listMyEntries(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: ListMyRaffleEntriesQueryDto,
  ): Promise<MyRaffleEntriesPageDto> {
    return this.raffleEntriesService.listMyEntries(user, query);
  }
}

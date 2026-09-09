/**
 * @file 내 인출 내역 컨트롤러
 * @description 로그인한 사용자의 인출 내역을 목록과 단건으로 노출한다. 단건은 소각 확정 폴링용이다.
 */

import { Controller, Get, Param, Query, UseGuards } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import type { AuthenticatedUser } from '../../common/auth/authenticated-user';
import { CurrentUser } from '../../common/auth/current-user.decorator';
import { SelfOnlyGuard } from '../../common/auth/self-only.guard';
import { ApiEnvelope, ApiErrorEnvelope } from '../../common/swagger/envelope';
import { ListMyWithdrawalsQueryDto } from './dto/list-my-withdrawals.query.dto';
import {
  MyWithdrawalItemDto,
  MyWithdrawalsPageDto,
} from './dto/my-withdrawals.response.dto';
import { WithdrawalIdParamDto } from './dto/withdrawal-id.param.dto';
import { WithdrawalsService } from './withdrawals.service';

/**
 * 내 인출 내역 컨트롤러.
 *
 * **`/users/{userId}` 하위에 둔다** (S15P21A503-409). 예전에는 `/me/withdrawals` 였고 이 자리에
 * *"`/users/{id}/withdrawals` 처럼 만들면 남의 자원 접근 검증이 매번 필요해진다"* 는 주석이 있었다.
 * 타인·관리자 열람으로 넓힐 자리를 만들려고 그 대가를 치르기로 했고, 검증은 `SelfOnlyGuard`
 * 한 곳으로 모아서 갚는다.
 *
 * > 충전 단건이 `GET /point-transactions/charges/{id}` 인 것과 다른데, 그쪽은 *같은
 * > `paymentId` 로 재조회가 막힌다* 는 별개 사정에서 나온 배치다(S15P21A503-277).
 *
 * 🔴 **경로의 `userId` 는 인가에만 쓴다. 조회는 계속 `@CurrentUser()` 의 세션 값으로 한다.**
 */
@ApiTags('point-transactions')
// 전역 프리픽스와 합쳐져 `/api/v1/users/{userId}/withdrawals` 가 된다.
@Controller('users/:userId/withdrawals')
@UseGuards(SelfOnlyGuard)
@ApiBearerAuth()
@ApiParam({
  name: 'userId',
  description:
    '조회 대상 사용자의 ID. **본인만 허용한다** — 다른 사람의 ID 는 존재 여부와 무관하게 403 이다.',
  example: '42',
})
export class MyWithdrawalsController {
  constructor(private readonly withdrawalsService: WithdrawalsService) {}

  /**
   * 내 인출 내역 목록을 돌려준다.
   *
   * @param user 조회하는 사용자
   * @param query 페이지 조건
   * @returns 인출 내역 페이지
   */
  @Get()
  @ApiOperation({
    summary: '내 인출 내역 목록',
    description:
      '내 인출 원장 줄 전부를 신청 최신순으로 돌려준다. **화면 진입 시 한 번 부르는 자리다.**\n\n' +
      '**충전 줄은 섞이지 않는다** — 원장은 같은 테이블이지만 방향(`WITHDRAW`)으로 좁힌다. ' +
      '두 방향은 상태 집합이 달라(`PAID` 는 충전에만, `BURNED` 는 인출에만) 한 목록에 담으면 ' +
      '화면이 모르는 값을 받는다.\n\n' +
      '**확정 폴링에 이 API 를 쓰지 않는다.** 인출이 많으면 방금 신청한 건이 뒤 페이지로 밀릴 수 ' +
      '있고, 목록 정렬에 기대는 화면 코드는 정렬이 바뀌는 순간 조용히 깨진다. ' +
      '폴링은 `GET /users/{userId}/withdrawals/{id}` 가 맡는다.\n\n' +
      '**잔액이 응답에 없다.** 정본은 `GET /api/v1/users/{userId}` 다 — 두 곳이 잔액을 말하면 ' +
      '인덱서가 원장 줄과 잔액을 한 트랜잭션으로 바꾸는 사이에 어긋난 값이 나간다.',
  })
  @ApiEnvelope(MyWithdrawalsPageDto, { description: '신청 최신순' })
  @ApiErrorEnvelope(
    400,
    '`page` 나 `size` 가 범위 밖이거나 `userId` 형식이 틀렸다(VALIDATION_FAILED)',
  )
  @ApiErrorEnvelope(401, '토큰이 없거나 만료됐다')
  @ApiErrorEnvelope(
    403,
    '`userId` 가 본인이 아니다(FORBIDDEN). **존재하지 않는 ID 도 같은 403 이다** — 계정 존재 여부를 흘리지 않는다. 관리자도 예외가 없다',
  )
  listMyWithdrawals(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: ListMyWithdrawalsQueryDto,
  ): Promise<MyWithdrawalsPageDto> {
    return this.withdrawalsService.listMyWithdrawals(user, query);
  }

  /**
   * 내 인출 건 하나를 돌려준다. 소각 확정 폴링이 부르는 자리다.
   *
   * @param user 조회하는 사용자
   * @param params 인출 원장 줄의 ID
   * @returns 인출 내역 한 건
   */
  @Get(':id')
  @ApiOperation({
    summary: '내 인출 건 조회 (폴링)',
    description:
      '접수 응답으로 받은 `id` 의 현재 상태를 돌려준다. **화면이 결말을 알아내는 수단이다.**\n\n' +
      '접수 API 는 소각이 확정되기 전에 응답하므로 `status` 가 늘 `REQUESTED` 다. 확정은 인덱서가 ' +
      '온체인 `Withdrawn` 로그를 읽을 때 일어나고, API 는 그 시점을 모른다 — 그 뒤를 알려면 같은 ' +
      '줄을 다시 읽는 수밖에 없다.\n\n' +
      '**본인 경로 아래에서 남의 줄을 가리키면 403 이 아니라 404 다.** `id` 가 연속된 정수라 ' +
      '403 을 주면 그 번호의 인출이 존재한다는 사실이 새어 나간다. 충전 줄의 `id` 를 넣어도 같은 404 다.',
  })
  @ApiEnvelope(MyWithdrawalItemDto, {
    description: '원장에 저장된 상태 그대로. 조회 시점 판정을 하지 않는다',
  })
  @ApiErrorEnvelope(
    400,
    '`userId` 나 `id` 가 앞자리 0 없는 양의 정수 문자열이 아니다(VALIDATION_FAILED)',
  )
  @ApiErrorEnvelope(401, '토큰이 없거나 만료됐다')
  @ApiErrorEnvelope(
    403,
    '`userId` 가 본인이 아니다(FORBIDDEN). 존재하지 않는 ID 도 같은 403 이다',
  )
  @ApiErrorEnvelope(
    404,
    '그런 인출 건이 없거나 **내 것이 아니다**(NOT_FOUND). 충전 줄을 가리켜도 여기에 걸린다',
  )
  getMyWithdrawal(
    @CurrentUser() user: AuthenticatedUser,
    @Param() params: WithdrawalIdParamDto,
  ): Promise<MyWithdrawalItemDto> {
    return this.withdrawalsService.getMyWithdrawal(user, params.id);
  }
}

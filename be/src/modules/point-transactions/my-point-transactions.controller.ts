/**
 * @file 내 포인트 원장 컨트롤러
 * @description 로그인한 사용자의 충전·인출 내역을 방향 구분이 실린 한 목록으로 노출한다.
 */

import { Controller, Get, Query, UseGuards } from '@nestjs/common';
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
import { ListMyPointTransactionsQueryDto } from './dto/list-my-point-transactions.query.dto';
import { MyPointTransactionsPageDto } from './dto/my-point-transactions.response.dto';
import { PointTransactionsService } from './point-transactions.service';

/**
 * 내 포인트 원장 컨트롤러 (S15P21A503-205).
 *
 * **`/users/{userId}` 하위에 둔다** (S15P21A503-409). 예전에는 `/me/point-transactions` 였고
 * `api_convention` §1 도 *"내 것 조회는 `/me` 하위로 통일"* 로 정하고 있었는데, 타인·관리자
 * 열람으로 넓힐 자리를 만들려고 뒤집었다. 그 대신 필요해진 소유권 검사는 `SelfOnlyGuard`
 * 한 곳으로 모은다 — 경로마다 흩어놓지 않는다.
 * `/users/{userId}/withdrawals`(S15P21A503-199)·`/users/{userId}/claims`(S15P21A503-196)와 같은 배치다.
 *
 * 🔴 **경로의 `userId` 는 인가에만 쓴다. 조회는 계속 `@CurrentUser()` 의 세션 값으로 한다.**
 *
 * ## `/users/{userId}/withdrawals` 와 같은 줄을 돌려준다 — 의도된 중복이다
 *
 * `?direction=WITHDRAW` 로 물으면 인출 전용 목록과 같은 집합이 온다. 지우지 않고 둘 다
 * 남기는 이유는 **소비처가 갈리기 때문**이다 — 인출 화면은 인출만 보고 응답 DTO 도 인출
 * 상태로 좁혀져 있는데, 지갑 "내역" 표는 두 방향을 한 표에 그린다. 한쪽으로 합치면 남는
 * 쪽이 자기와 상관없는 칸을 들고 있게 된다.
 */
@ApiTags('point-transactions')
// 전역 프리픽스와 합쳐져 `/api/v1/users/{userId}/point-transactions` 가 된다.
@Controller('users/:userId/point-transactions')
@UseGuards(SelfOnlyGuard)
@ApiBearerAuth()
@ApiParam({
  name: 'userId',
  description:
    '조회 대상 사용자의 ID. **본인만 허용한다** — 다른 사람의 ID 는 존재 여부와 무관하게 403 이다.',
  example: '42',
})
export class MyPointTransactionsController {
  constructor(
    private readonly pointTransactionsService: PointTransactionsService,
  ) {}

  /**
   * 내 포인트 원장 목록을 돌려준다.
   *
   * @param user 조회하는 사용자
   * @param query 페이지·필터 조건
   * @returns 원장 페이지
   */
  @Get()
  @ApiOperation({
    summary: '내 포인트 원장 목록 (충전 + 인출)',
    description:
      '내 원장 줄을 **방향 구분(`direction`)을 실어** 최신순으로 돌려준다. 화면의 "내역" 표 ' +
      '하나를 채우는 자리다.\n\n' +
      '**네 축이 전부 선택이고 빠진 축은 "전체" 다.** 겹칠 수 없는 조합 — 예를 들어 ' +
      '`?status=PAID&direction=WITHDRAW`(`PAID` 는 충전에만 있다) — 은 **400 이 아니라 빈 ' +
      '목록**이다. 필터 축의 교집합이 비는 것은 오류가 아니다. 집합 밖의 값(`status=FOO`)만 ' +
      '400 이다.\n\n' +
      '`?asset=MILEAGE` 도 **빈 목록**이다 — 마일리지는 원장을 두지 않기로 했고(ADR-0008) ' +
      '적립은 다른 표에 있다. 0건은 오답이 아니라 사실이다.\n\n' +
      '`?q=` 는 **트랜잭션 해시 부분 일치**(대소문자 무시)이고, 숫자만 넣으면 **금액 완전 ' +
      '일치**를 함께 본다. ⚠️ 금액은 부분 일치가 아니다 — `100` 으로 `10000` 을 찾을 수 없다.\n\n' +
      '**`GET /users/{userId}/withdrawals` 와 같은 줄이 겹쳐 나온다.** 의도된 중복이다 — 인출 화면과 ' +
      '지갑 내역 표는 응답 모양이 서로 다르다.\n\n' +
      '**확정 폴링에 이 API 를 쓰지 않는다.** 방금 신청한 건이 뒤 페이지로 밀릴 수 있다. ' +
      '폴링은 `GET /point-transactions/charges/{id}` 와 `GET /users/{userId}/withdrawals/{id}` 가 맡는다.\n\n' +
      '**잔액이 응답에 없다.** 정본은 `GET /api/v1/users/{userId}` 다 — 두 곳이 잔액을 말하면 인덱서가 ' +
      '원장 줄과 잔액을 한 트랜잭션으로 바꾸는 사이에 어긋난 값이 나간다.',
  })
  @ApiEnvelope(MyPointTransactionsPageDto, {
    description: '최신순. 0건이면 `totalPages` 도 0 이다',
  })
  @ApiErrorEnvelope(
    400,
    '`page`·`size` 가 범위 밖이거나 `direction`·`status`·`asset` 이 집합 밖의 값이다. `userId` 형식 오류도 여기다(VALIDATION_FAILED)',
  )
  @ApiErrorEnvelope(401, '토큰이 없거나 만료됐다')
  @ApiErrorEnvelope(
    403,
    '`userId` 가 본인이 아니다(FORBIDDEN). **존재하지 않는 ID 도 같은 403 이다** — 계정 존재 여부를 흘리지 않는다. 관리자도 예외가 없다',
  )
  listMyPointTransactions(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: ListMyPointTransactionsQueryDto,
  ): Promise<MyPointTransactionsPageDto> {
    return this.pointTransactionsService.listMyPointTransactions(user, query);
  }
}

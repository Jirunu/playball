/**
 * @file 내 수령 현황 컨트롤러
 * @description 로그인한 사용자의 정산·수령 현황을 목록과 단건으로 노출한다. 단건은 확정 폴링용이다.
 */

import { Controller, Get, Param, Query } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import type { AuthenticatedUser } from '../../common/auth/authenticated-user';
import { CurrentUser } from '../../common/auth/current-user.decorator';
import { ApiEnvelope, ApiErrorEnvelope } from '../../common/swagger/envelope';
import { ClaimsService } from './claims.service';
import { ClaimEventIdParamDto } from './dto/claim-event-id.param.dto';
import { ListMyClaimsQueryDto } from './dto/list-my-claims.query.dto';
import { MyClaimItemDto, MyClaimsPageDto } from './dto/my-claims.response.dto';

/**
 * 내 수령 현황 컨트롤러.
 *
 * **`/users/{userId}` 하위에 둔다** (S15P21A503-409). 예전에는 `/me/claims` 였고 이 자리에
 * *"`/users/{id}/claims` 처럼 만들면 남의 자원 접근 검증이 매번 필요해진다"* 는 주석이 있었다.
 * 그 판단이 틀렸던 것은 아니고, **타인·관리자 열람으로 넓힐 자리를 만들려고 대가를 치르기로 한 것**이다.
 * 검증은 `SelfOnlyGuard` 한 곳으로 모아서 갚는다 — 경로마다 흩어놓지 않는다.
 * **이제 그 가드는 전역이다** (S15P21A503-480). 이 파일에 `@UseGuards` 가 없는 것이 정상이다.
 *
 * 🔴 **경로의 `userId` 는 인가에만 쓴다. 조회는 계속 `@CurrentUser()` 의 세션 값으로 한다.**
 */
@ApiTags('claims')
// 전역 프리픽스와 합쳐져 `/api/v1/users/{userId}/claims` 가 된다.
@Controller('users/:userId/claims')
@ApiBearerAuth()
@ApiParam({
  name: 'userId',
  description:
    '조회 대상 사용자의 ID. **본인만 허용한다** — 다른 사람의 ID 는 존재 여부와 무관하게 403 이다.',
  example: '42',
})
export class MyClaimsController {
  constructor(private readonly claimsService: ClaimsService) {}

  /**
   * 내 수령 현황 목록을 돌려준다.
   *
   * @param user 조회하는 사용자
   * @param query 페이지 조건
   * @returns 수령 현황 페이지
   */
  @Get()
  @ApiOperation({
    summary: '내 수령 현황 목록',
    description:
      '내 베팅을 참가·정산·수령 상태와 함께 돌려준다. **화면 진입 시 한 번 부르는 자리다.**\n\n' +
      '**`status` 를 안 주면 세 상태가 다 온다** (S15P21A503-205). `QUEUED` 는 접수됐고 아직 ' +
      '체인에서 결말이 안 난 것이며 **포인트가 예약으로 잠겨 있다**(총액은 그대로이고 가용액만 ' +
      '줄어 있다). `REJECTED` 는 안 들어갔고 **예약이 풀린** 것이다(만료도 여기 들어간다). ' +
      '둘이 안 보이면 사용자는 가용액이 줄어든 채 ' +
      '기록이 없는 구간을 만난다. **수령할 것만 보려면 `?status=CONFIRMED` 다** — ' +
      'S15P21A503-196 이 주던 범위가 그것이다.\n\n' +
      '**결과 대기 중인 베팅도 포함한다.** 정산이 끝난 것만 주면 아직 결과가 안 나온 내 베팅을 ' +
      '볼 자리가 없어져, 사용자는 자기 베팅이 사라진 것으로 본다.\n\n' +
      '**적중률은 봉투에 실린다** — `hitRate` · `settledBets` · `hitBets`. ⚠️ **필터·페이지와 ' +
      '무관한 전체 집계다** — `?status=QUEUED` 로 걸러도 내 전적 전체를 가리킨다. 분모가 0이면 ' +
      '`hitRate` 는 0 이 아니라 null 이다.\n\n' +
      '**확정 폴링에 이 API 를 쓰지 않는다.** 참여 경기가 많으면 방금 수령한 건이 뒤 페이지로 ' +
      '밀려 상태 변화를 놓친다. 폴링은 `GET /users/{userId}/claims/{eventId}` 가 맡는다.\n\n' +
      '**잔액이 응답에 없다.** 정본은 `GET /users/{userId}` 다 — 두 곳이 잔액을 말하면 인덱서가 ' +
      '표시와 잔액을 한 트랜잭션으로 바꾸는 사이에 어긋난 값이 나간다.',
  })
  @ApiEnvelope(MyClaimsPageDto, { description: '베팅 최신순' })
  @ApiErrorEnvelope(
    400,
    '`page` 나 `size` 가 범위 밖이거나 `userId` 형식이 틀렸다(VALIDATION_FAILED)',
  )
  @ApiErrorEnvelope(401, '토큰이 없거나 만료됐다')
  @ApiErrorEnvelope(
    403,
    '`userId` 가 본인이 아니다(FORBIDDEN). **존재하지 않는 ID 도 같은 403 이다** — 계정 존재 여부를 흘리지 않는다. 관리자도 예외가 없다',
  )
  listMyClaims(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: ListMyClaimsQueryDto,
  ): Promise<MyClaimsPageDto> {
    return this.claimsService.listMyClaims(user, query);
  }

  /**
   * 내 수령 건 하나를 돌려준다. 확정 폴링이 부르는 자리다.
   *
   * @param user 조회하는 사용자
   * @param params 경기의 DB 기본키
   * @returns 수령 현황 한 건
   */
  @Get(':eventId')
  @ApiOperation({
    summary: '내 수령 건 단건 조회 (확정 폴링용)',
    description:
      '`POST /claims` 이후 **수령이 확정됐는지 확인하는 경로다.** 3초 간격으로 부르고 ' +
      '`claimStatus` 가 `CLAIMED` 로 바뀌면 멈춘다.\n\n' +
      '**응답 모양이 목록 항목과 완전히 같다** — 화면이 같은 렌더러로 처리할 수 있게 맞췄다. ' +
      '폴링 중 실제로 변하는 값은 `claimStatus` · `claimedAt` · `claimTxHash` 셋뿐이다.\n\n' +
      '**간격을 3초보다 줄여도 소용없다.** 확정 반영이 인덱서 주기(`INDEXER_POLL_MS`, 기본 3000ms)에 ' +
      '묶여 있다. 60초까지 `CLAIMING` 이면 "처리 지연" 으로 안내하되 **실패로 단정하지 않는다** — ' +
      '체인이 늦게 반영될 수 있다.',
  })
  @ApiEnvelope(MyClaimItemDto, { description: '조회 성공' })
  @ApiErrorEnvelope(
    400,
    '`userId` 나 `eventId` 형식이 틀렸다(VALIDATION_FAILED)',
  )
  @ApiErrorEnvelope(401, '토큰이 없거나 만료됐다')
  @ApiErrorEnvelope(
    403,
    '`userId` 가 본인이 아니다(FORBIDDEN). 존재하지 않는 ID 도 같은 403 이다',
  )
  @ApiErrorEnvelope(
    404,
    '그 경기에 확정된 내 베팅이 없다(NOT_FOUND). **본인 `userId` 아래에서 남의 건을 가리켜도 같은 404 다** — 403 이 아니라 404 인 것이 의도다. 존재 여부를 흘리지 않는다',
  )
  getMyClaim(
    @CurrentUser() user: AuthenticatedUser,
    @Param() params: ClaimEventIdParamDto,
  ): Promise<MyClaimItemDto> {
    return this.claimsService.getMyClaim(user, params.eventId);
  }
}

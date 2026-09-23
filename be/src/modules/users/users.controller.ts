/**
 * @file users.controller.ts
 * @description 사용자 프로필 및 계정 관련 API 컨트롤러.
 * 현재 인증된 사용자의 마이페이지 프로필 상세 정보를 조회하고 연락처 네 필드를 수정하는 엔드포인트를 제공한다.
 */

import { Body, Controller, Get, Patch, Query } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import type { AuthenticatedUser } from '../../common/auth/authenticated-user';
import { CurrentUser } from '../../common/auth/current-user.decorator';
import { ApiEnvelope, ApiErrorEnvelope } from '../../common/swagger/envelope';
import { ListMyMileageGrantsQueryDto } from './dto/list-my-mileage-grants.query.dto';
import { MyBalanceResponseDto } from './dto/my-balance.response.dto';
import { MyMileageGrantsPageDto } from './dto/my-mileage-grants.response.dto';
import { MyProfileResponseDto } from './dto/my-profile.response.dto';
import { UpdateMyProfileRequestDto } from './dto/update-my-profile.request.dto';
import { UsersService } from './users.service';

/**
 * 사용자 정보 조회 컨트롤러.
 *
 * **`/users/{userId}` 하위에 둔다** (S15P21A503-409). 예전에는 `/me` 하위였고
 * `api_convention` §1 도 그렇게 적고 있었는데, 타인·관리자 열람으로 넓힐 자리를 만들려고
 * 뒤집었다. `/me` 는 경로가 대상을 가리키지 않아 그 확장을 표현할 수 없다.
 *
 * 그 대신 `/me` 가 공짜로 주던 안전 — *"남의 것을 볼 방법이 아예 없음"* — 을 잃는다.
 * **`SelfOnlyGuard` 가 그것을 대신 갚는다.** 경로 `userId` 와 세션을 대조해 본인만 통과시킨다.
 * **전역 가드라 이 파일에는 아무것도 붙어 있지 않다** (S15P21A503-480) — 붙이는 것을
 * 잊어 뚫리는 일을 없애려고 기본 적용으로 바꿨다. 예외는 `@AllowOtherUsers()` 로 명시한다.
 *
 * 🔴 **경로의 `userId` 는 인가에만 쓴다. 조회는 계속 `@CurrentUser()` 의 세션 값으로 한다.**
 * 서비스에 경로 값을 넘기면 가드에 구멍이 나는 순간 그것이 남의 데이터 유출이 된다.
 */
@ApiTags('users')
// 전역 프리픽스와 합쳐져 `/api/v1/users/{userId}` 가 된다.
@Controller('users/:userId')
@ApiParam({
  name: 'userId',
  description:
    '조회 대상 사용자의 ID. **본인만 허용한다** — 다른 사람의 ID 는 존재 여부와 무관하게 403 이다.',
  example: '42',
})
export class UsersController {
  constructor(private readonly usersService: UsersService) {}

  /**
   * 로그인한 본인의 상세 프로필 정보를 조회한다.
   *
   * @param user 현재 인증된 사용자 컨텍스트
   * @returns 사용자 프로필 및 포인트/마일리지 잔액 DTO
   */
  @Get()
  @ApiBearerAuth()
  @ApiOperation({
    summary: '내 정보 조회',
    description:
      '로그인한 사용자의 회원정보·바인딩 지갑·잔액 2종을 돌려준다. **지갑 주소는 소문자이고 ' +
      '잔액은 문자열이다.** 신규 회원의 잔액은 둘 다 `"0"` 이다 — 가입은 포인트·마일리지를 ' +
      '지급하지 않는다.\n\n' +
      '⚠️ **주소는 `null` 일 수 있다** (S15P21A503-651). 가입 단계에서 받지 않게 바뀌어, ' +
      '그 뒤 가입한 회원은 `PATCH` 로 채우기 전까지 비어 있다. 이메일·전화번호는 필수라 ' +
      '항상 문자열이다.\n\n' +
      '⚠️ **`profileImageCid` 도 `null` 일 수 있다** (S15P21A503-832). 발행한 카드가 ' +
      '없거나 프로필 사진으로 쓰지 않기로 한 상태다. **헤더 아바타가 이 응답을 읽는다** — ' +
      '따로 조회하지 않게 여기 실었다.',
  })
  @ApiEnvelope(MyProfileResponseDto, {
    description:
      '조회 성공. 열한 필드가 모두 실린다 (주소·프로필 사진은 `null` 일 수 있다)',
  })
  @ApiErrorEnvelope(
    400,
    '`userId` 가 앞자리 0 없는 양의 정수 문자열이 아니다(VALIDATION_FAILED)',
  )
  @ApiErrorEnvelope(
    401,
    '토큰이 없거나 위조됐다(UNAUTHORIZED). 만료됐거나 로그아웃된 토큰이면 TOKEN_EXPIRED 다',
  )
  @ApiErrorEnvelope(
    403,
    '`userId` 가 본인이 아니다(FORBIDDEN). **존재하지 않는 ID 도 같은 403 이다** — 계정 존재 여부를 흘리지 않는다. 관리자도 예외가 없다',
  )
  getMyProfile(
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<MyProfileResponseDto> {
    return this.usersService.getMyProfile(user.userId);
  }

  /**
   * 로그인한 본인의 연락처 정보를 부분 수정한다 (S15P21A503-621).
   *
   * **저장소의 첫 `PATCH` 다.** 인터셉터·예외 필터·검증 파이프는 모두 메서드를 가리지
   * 않으므로 추가 설정이 없다. 그 가정은 `be/test/profile-update.e2e-spec.ts` 가 봉투를
   * 실제로 확인해 고정한다.
   *
   * 🔴 **경로의 `userId` 를 서비스에 넘기지 않는다.** 조회 세 개와 같이 `@CurrentUser()`
   * 의 세션 값을 쓴다 — 이것은 쓰기라서 가드에 구멍이 나면 남의 데이터 **변조**가 된다.
   *
   * @param user 현재 인증된 사용자 컨텍스트
   * @param request 수정할 필드. 보낸 것만 반영된다
   * @returns 수정이 반영된 프로필 상세 DTO
   */
  @Patch()
  @ApiBearerAuth()
  @ApiOperation({
    summary: '내 정보 수정',
    description:
      '**보낸 필드만 바뀐다.** 넷 다 선택이고, 빠뜨린 칸은 그대로 남는다.\n\n' +
      '🔴 **지갑 주소 · 로그인 아이디 · 권한 · 잔액은 바꿀 수 없다.** 요청 바디에 실으면 ' +
      '스펙에 없는 필드라 **400** 이다 — 조용히 무시하지 않는다. 지갑은 가입 때 바인딩한 ' +
      '뒤 불변이고, 그것을 강제하는 수단이 *"바꾸는 경로를 두지 않는 것"* 이다.\n\n' +
      '비밀번호는 여기서 바꾸지 않는다(S15P21A503-650). 바꾸면 모든 기기가 로그아웃되므로 ' +
      '연락처 수정과 부작용이 다르다.\n\n' +
      '🔴 **프로필 사진(`profileImageCid`)도 이 경로다** (S15P21A503-832). 전용 ' +
      '엔드포인트를 따로 두지 않았다 — 부분 수정 계약(`undefined` 는 안 바꿈, `null` 은 ' +
      '해제)이 이미 여기 서 있고, 그것이 설정·해제에 그대로 필요한 규칙이다. ' +
      '**URL 이 아니라 CID 를 보낸다.** 그 사용자가 발행한 카드의 CID 가 아니면 **422** 다.\n\n' +
      '응답은 `GET /users/{userId}` 와 **같은 열한 필드**다 — 수정 직후 다시 조회하지 않아도 된다.',
  })
  @ApiEnvelope(MyProfileResponseDto, {
    description: '수정 성공. 반영된 뒤의 열한 필드가 모두 실린다',
  })
  @ApiErrorEnvelope(
    400,
    '필드 형식이 틀렸거나, **바꿀 항목이 하나도 없거나**, 수정할 수 없는 필드를 보냈거나, `userId` 형식이 틀렸다(VALIDATION_FAILED). 닉네임에 사용 금지어가 있으면 `USER_NAME_NOT_ALLOWED` 로 갈린다 — 길이 위반과 달리 **무엇을 고쳐야 할지 모르는 거절**이라 화면이 입력을 지우면 안 된다',
  )
  @ApiErrorEnvelope(401, '토큰이 없거나 위조·만료됐다')
  @ApiErrorEnvelope(
    403,
    '`userId` 가 본인이 아니다(FORBIDDEN). **존재하지 않는 ID 도 같은 403 이다**. 관리자도 예외가 없다',
  )
  @ApiErrorEnvelope(
    409,
    '닉네임이 이미 다른 사용자의 것이다(USER_NICKNAME_DUPLICATED). **자기 닉네임을 그대로 다시 보내는 것은 통과한다**',
  )
  @ApiErrorEnvelope(
    422,
    '`profileImageCid` 가 그 사용자의 카드가 아니다(PROFILE_IMAGE_NOT_OWNED). 발행한 적이 없거나, 남의 카드이거나, **그 사이에 환불로 되돌려진** 경우다',
  )
  updateMyProfile(
    @CurrentUser() user: AuthenticatedUser,
    @Body() request: UpdateMyProfileRequestDto,
  ): Promise<MyProfileResponseDto> {
    return this.usersService.updateMyProfile(user.userId, request);
  }

  /**
   * 잔액만 조회한다 (S15P21A503-356 · 649).
   *
   * @param user 현재 인증된 사용자 컨텍스트
   * @returns 잔액 네 칸 · 파생 두 값 · 한도 네 값 · 일일 사용 현황 세 값
   */
  @Get('balance')
  @ApiBearerAuth()
  @ApiOperation({
    summary: '내 잔액 조회',
    description:
      '**폴링 대상 엔드포인트다.** 충전 확정을 기다리는 동안 잔액만 다시 읽을 수 있게 ' +
      '`GET /users/{userId}` 와 분리했다 — 그쪽은 이메일·전화번호·주소를 함께 돌려주므로 몇 초마다 ' +
      '개인정보를 다시 내보내게 된다.\n\n' +
      '🔴 **`availableForBet` 과 `availableForWithdraw` 는 다른 값일 수 있다.** ' +
      'Soft(미확정 충전)로는 베팅 접수·예약만 되고 인출은 되지 않는다 — 체인에 없는 토큰은 ' +
      '소각할 수 없다.\n\n' +
      '`pointBalance` 는 `availableForBet` 과 같은 값이다. `GET /users/{userId}` 와의 호환을 위해 ' +
      '두 이름을 함께 준다.\n\n' +
      '🔴 **한도가 셋이고 풀리는 시점이 다르다.** `softLimit`·`softPendingLimit` 은 민팅이 ' +
      '확정되면 풀리지만 `dailyChargeLimit` 은 **자정(KST)까지 유지된다** — 화면이 *"언제 ' +
      '다시 되나"* 를 말하려면 `dailyChargeResetAt` 을 쓴다. 일일 한도의 기본값은 1조로 ' +
      '**사실상 무제한**이다(S15P21A503-908).\n\n' +
      '**금액은 전부 문자열, 건수 둘만 숫자, 시각은 ISO 8601 이다.**',
  })
  @ApiEnvelope(MyBalanceResponseDto, {
    description: '조회 성공. 열네 필드가 모두 실린다',
  })
  @ApiErrorEnvelope(
    400,
    '`userId` 가 앞자리 0 없는 양의 정수 문자열이 아니다(VALIDATION_FAILED)',
  )
  @ApiErrorEnvelope(401, '토큰이 없거나 위조·만료됐다')
  @ApiErrorEnvelope(
    403,
    '`userId` 가 본인이 아니다(FORBIDDEN). **존재하지 않는 ID 도 같은 403 이다** — 계정 존재 여부를 흘리지 않는다. 관리자도 예외가 없다',
  )
  getMyBalance(
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<MyBalanceResponseDto> {
    return this.usersService.getMyBalance(user.userId);
  }

  /**
   * 내 마일리지 적립 내역을 조회한다 (S15P21A503-205, 완료 기준 ③).
   *
   * @param user 현재 인증된 사용자 컨텍스트
   * @param query 페이지 조건
   * @returns 적립 내역 페이지
   */
  @Get('mileage-grants')
  @ApiBearerAuth()
  @ApiOperation({
    summary: '내 마일리지 적립 내역',
    description:
      '마일리지가 **쌓인** 기록을 적립 최신순으로 돌려준다. 베팅 한 건에 한 줄이고 ' +
      '(`betId` UNIQUE) 되돌리는 경로가 없어 취소·정정 줄이 없다.\n\n' +
      '**금액은 적립 시점 스냅샷이다** — 적립률이 바뀌어도 지난 줄은 따라 변하지 않는다.\n\n' +
      '⚠️ **차감 내역은 여기 없다.** 마일리지 차감 원장을 두지 않기로 했다(ADR-0008). ' +
      '그래서 **이 목록의 합은 잔액과 같지 않다** — 나간 만큼이 빠져 있다.\n\n' +
      '**나가는 경로가 둘이다** (S15P21A503-760, ADR-0016). 응모는 ' +
      '`GET /users/{userId}/entries` 가 수량과 단가로 **역산**해 보여주고, NFT 발행은 차감 시점 ' +
      '금액이 `nft_mints.spentMileage` 에 **스냅샷**으로 남는다. ' +
      '`적립 합 − 응모 지출 합 − NFT 발행 지출 = mileageBalance` 다.\n\n' +
      '**잔액이 응답에 없다.** 정본은 `GET /users/{userId}` 의 `mileageBalance` 다.',
  })
  @ApiEnvelope(MyMileageGrantsPageDto, {
    description: '적립 최신순. 0건이면 `totalPages` 도 0 이다',
  })
  @ApiErrorEnvelope(
    400,
    '`page` 나 `size` 가 범위 밖이거나 `userId` 형식이 틀렸다(VALIDATION_FAILED)',
  )
  @ApiErrorEnvelope(401, '토큰이 없거나 만료됐다')
  @ApiErrorEnvelope(
    403,
    '`userId` 가 본인이 아니다(FORBIDDEN). 존재하지 않는 ID 도 같은 403 이다',
  )
  listMyMileageGrants(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: ListMyMileageGrantsQueryDto,
  ): Promise<MyMileageGrantsPageDto> {
    return this.usersService.listMyMileageGrants(user.userId, query);
  }
}

import { Controller, Get } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AuthenticatedUser } from '../../common/auth/authenticated-user';
import { CurrentUser } from '../../common/auth/current-user.decorator';
import { ApiEnvelope, ApiErrorEnvelope } from '../../common/swagger/envelope';
import { MyProfileResponseDto } from './dto/my-profile.response.dto';
import { UsersService } from './users.service';

@ApiTags('users')
// 전역 프리픽스와 합쳐져 `GET /api/v1/me` 가 된다.
//
// 경로는 `me` 인데 폴더는 `users` 다. 일부러다 — 데이터 원본이 `users` 테이블이고,
// API 컨벤션 §1 이 예고한 `/me/bets`·`/me/entries` 는 **베팅·응모 모듈의 것**이라
// 각자 `@Controller('me/bets')` 로 붙는다. `modules/me/` 를 만들면 서로 다른 도메인이
// 한 폴더로 끌려온다.
@Controller('me')
export class UsersController {
  constructor(private readonly usersService: UsersService) {}

  /**
   * 내 정보 조회 (Slice 0.1.8).
   *
   * 마이페이지가 쓴다. 세션 조회(`GET /auth/session`)와 겹쳐 보이지만 목적이 다르다 —
   * 그쪽은 **"내 토큰이 아직 유효한가"** 라서 앱을 켤 때마다 불리고 네 필드만 준다.
   * 여기는 화면에 그릴 아홉 필드를 준다.
   *
   * ## `@Public()` 을 붙이지 않는 것이 인증이다
   *
   * 전역 가드(`JwtAuthGuard`)가 모든 라우트 앞에 서 있어서, 아무것도 안 하면 인증이
   * 걸린다(S15P21A503-171). 헤더 파싱·토큰 검증·`tokenVersion` 대조는 이미 끝났고
   * 여기서는 그 결과만 받는다.
   *
   * ## 남의 정보를 요청할 수 없다
   *
   * 경로에도 쿼리에도 `id` 가 없다. 대상은 `@CurrentUser()` 가 준 토큰의 주인뿐이라,
   * 원본 스토리의 *"본인의 정보만 조회할 수 있다"* 가 **검사가 아니라 구조로** 지켜진다.
   * `/users/{id}` 형태로 만들었다면 요청마다 소유권 검사가 필요했을 것이다
   * (API 컨벤션 §1 이 `/me` 로 통일하라고 한 이유가 이것이다).
   */
  @Get()
  @ApiBearerAuth()
  @ApiOperation({
    summary: '내 정보 조회',
    description:
      '로그인한 사용자의 회원정보·바인딩 지갑·잔액 2종을 돌려준다. **지갑 주소는 소문자이고 ' +
      '잔액은 문자열이다.** 신규 회원의 잔액은 둘 다 `"0"` 이다 — 가입은 포인트·마일리지를 ' +
      '지급하지 않는다.',
  })
  @ApiEnvelope(MyProfileResponseDto, {
    description: '조회 성공. 아홉 필드가 모두 실린다',
  })
  @ApiErrorEnvelope(
    401,
    '토큰이 없거나 위조됐다(UNAUTHORIZED). 만료됐거나 로그아웃된 토큰이면 TOKEN_EXPIRED 다',
  )
  getMyProfile(
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<MyProfileResponseDto> {
    return this.usersService.getMyProfile(user.userId);
  }
}

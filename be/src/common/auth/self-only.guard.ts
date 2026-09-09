/**
 * @file self-only.guard.ts
 * @description 경로의 `:userId` 가 로그인한 본인인지 대조하는 소유권 인가 가드.
 * 본인 조회 API 를 `/users/{userId}` 하위로 옮기면서(S15P21A503-409) 필요해졌다.
 */

import { HttpStatus, Injectable, type CanActivate } from '@nestjs/common';
import type { ExecutionContext } from '@nestjs/common';
import { AppException } from '../errors/app.exception';
import { ERROR_CODES } from '../errors/codes';
import type { AuthenticatedUser } from './authenticated-user';

/**
 * `users.id` 경로 파라미터 형식. 앞자리 0 이 없는 양의 정수 문자열.
 * `ClaimEventIdParamDto` · `WithdrawalIdParamDto` 와 같은 규칙이다.
 *
 * 단건 조회 DTO 들이 `userId` 칸을 선언할 때 이 상수를 그대로 가져다 쓴다 — 규칙이 두 벌이
 * 되면 한쪽만 고치는 사고가 난다. 실제 판정은 언제나 이 가드가 먼저 한다.
 */
export const USER_ID_PATTERN = /^[1-9]\d*$/;

/**
 * 본인 자원 소유권 인가 가드 (Self-Only Authorization Guard).
 *
 * `/users/{userId}/…` 하위의 본인 조회 엔드포인트에 `@UseGuards(SelfOnlyGuard)` 로 건다.
 * 전역 `JwtAuthGuard` 가 채운 `request.user` 의 `userId` 와 경로 파라미터를 대조한다.
 *
 * ## 왜 형식 검사까지 여기서 하는가
 *
 * NestJS 는 **가드 → 인터셉터 → 파이프** 순으로 돈다. `ValidationPipe` 는 이 가드보다 늦게
 * 돌기 때문에, `userId` 를 파라미터 DTO 로 검증하게 두면 `/users/abc/…` 가 파이프에 닿기 전에
 * 여기서 "본인 아님" 으로 걸려 **형식 오류가 403 으로 나간다.**
 * 그래서 형식(400) → 소유권(403) 순서를 이 가드가 직접 잡는다.
 *
 * 같은 이유로 **`userId` 용 파라미터 DTO 를 두지 않는다.** 두면 정규식이 두 벌이 되고
 * 그중 파이프 쪽은 영원히 실행되지 않는 죽은 규칙이 된다. Swagger 표기는 `@ApiParam` 이 맡는다.
 *
 * ## 역할을 보지 않는다
 *
 * 관리자도 남의 자원을 볼 수 없다. 타인 열람이 필요해지면 그 정책을 이 가드에 넣게 되고,
 * 그때가 서비스 시그니처를 여는 시점이다 — 지금은 열지 않는다.
 *
 * @throws {AppException} VALIDATION_FAILED(400) 경로 `userId` 가 형식에 맞지 않을 때
 * @throws {AppException} FORBIDDEN(403) 경로 `userId` 가 로그인한 본인이 아닐 때
 */
@Injectable()
export class SelfOnlyGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<{
      user?: AuthenticatedUser;
      params?: Record<string, string | undefined>;
    }>();

    const pathUserId = request.params?.userId;

    // 이 가드는 `:userId` 가 있는 경로에만 붙인다. 없다는 것은 붙일 곳을 잘못 골랐다는 뜻이라
    // 개발 실수로 간주하고 던진다. 통과시키면 인가가 없는 경로가 조용히 생긴다.
    // `@CurrentUser()` 가 인증 컨텍스트 부재를 다루는 방식과 같다.
    if (pathUserId === undefined) {
      throw new Error(
        'SelfOnlyGuard 는 경로에 :userId 가 있는 라우트에서만 쓸 수 있습니다. ' +
          '컨트롤러 프리픽스에 :userId 가 있는지 확인하세요.',
      );
    }

    // ① 형식 검사가 먼저다. 파이프는 가드보다 늦게 돌아 400 을 만들 기회가 없다.
    if (!USER_ID_PATTERN.test(pathUserId)) {
      throw new AppException(
        ERROR_CODES.VALIDATION_FAILED,
        HttpStatus.BAD_REQUEST,
        'userId 는 앞자리 0 이 없는 양의 정수여야 합니다.',
      );
    }

    // ② 소유권. 존재하지 않는 ID 도 여기서 403 이다 — DB 를 보지 않으므로 404 와 구분되지 않고,
    // 구분해 주면 연속된 정수 ID 를 훑는 것만으로 가입 여부를 알아낼 수 있다.
    if (request.user?.userId !== pathUserId) {
      throw new AppException(
        ERROR_CODES.FORBIDDEN,
        HttpStatus.FORBIDDEN,
        '본인의 정보만 조회할 수 있습니다.',
      );
    }

    return true;
  }
}

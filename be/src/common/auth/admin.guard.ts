import { HttpStatus, Injectable, type CanActivate } from '@nestjs/common';
import type { ExecutionContext } from '@nestjs/common';
import { AppException } from '../errors/app.exception';
import { ERROR_CODES } from '../errors/codes';
import type { AuthenticatedUser } from './authenticated-user';

/** `users.role` 이 이 값일 때만 관리자다. 스키마 기본값은 `USER` 다. */
const ADMIN_ROLE = 'ADMIN';

/**
 * 관리자 전용 라우트 가드 (S15P21A503-177).
 *
 * ## 인증이 아니라 **인가**다
 *
 * 토큰 검증은 전역 `JwtAuthGuard` 가 이미 끝냈다(S15P21A503-171). 전역 가드가 먼저 돌고
 * 컨트롤러 가드가 뒤에 돌므로, 여기 도착했을 때 `request.user` 는 채워져 있다.
 * 이 가드가 하는 일은 그 값의 `role` 을 보는 것뿐이다.
 *
 * ## 왜 전역이 아닌가
 *
 * 인증은 "기본이 잠금" 이 맞지만(빠뜨리면 401 로 드러난다), 인가는 라우트마다 다르다.
 * 전역으로 걸면 일반 사용자 API 마다 예외 데코레이터를 붙여야 하고, 그건 붙이는 것을
 * 잊었을 때 **막히는 게 아니라 열리는** 방향이 아니라 반대로 전부 막히는 방향이라
 * 개발이 멈춘다. 관리자 컨트롤러에만 `@UseGuards(AdminGuard)` 로 붙인다.
 *
 * ## 왜 `common/auth/` 인가
 *
 * `-191`(확정·취소)도 같은 판정이 필요한데 모듈 간 직접 import 는 금지다
 * (`.dependency-cruiser.cjs` 의 `no-cross-module-import`). `-171` 이 `AuthenticatedUser` 를
 * 여기 둔 것과 같은 이유다 — 아무것도 의존하지 않는 판정이라 `common/` 이 제자리다.
 */
@Injectable()
export class AdminGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const request = context
      .switchToHttp()
      .getRequest<{ user?: AuthenticatedUser }>();

    // 전역 인증 가드가 채워 두지 않았다면 이 라우트가 `@Public()` 이라는 뜻이다.
    // 공개이면서 관리자 전용일 수는 없으므로 통과시키지 않는다.
    if (request.user?.role !== ADMIN_ROLE) {
      throw new AppException(
        ERROR_CODES.FORBIDDEN,
        HttpStatus.FORBIDDEN,
        '관리자만 접근할 수 있습니다.',
      );
    }

    return true;
  }
}

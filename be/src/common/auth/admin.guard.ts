/**
 * @file admin.guard.ts
 * @description 관리자 권한(ADMIN) 인가 가드.
 * JwtAuthGuard로 인증된 사용자의 role이 ADMIN인지 검증한다.
 */

import { HttpStatus, Injectable, type CanActivate } from '@nestjs/common';
import type { ExecutionContext } from '@nestjs/common';
import type { UserRole } from '@app/shared';
import { AppException } from '../errors/app.exception';
import { ERROR_CODES } from '../errors/codes';
import type { AuthenticatedUser } from './authenticated-user';

/**
 * `users.role` 관리자 권한 값.
 *
 * 🔴 `USER_ROLES[1]` 로 쓰지 않는다. 누군가 그 배열을 재정렬하면 이 값이 조용히 `'USER'`
 * 가 되고 가드가 모든 사용자를 통과시킨다 — 타입도 테스트도 안 막는다. 타입으로 묶으면
 * 재정렬에 영향받지 않고 오타는 컴파일이 막는다.
 */
const ADMIN_ROLE: UserRole = 'ADMIN';

/**
 * 관리자 권한 인가 가드 (Admin Authorization Guard).
 *
 * 전역 JwtAuthGuard를 통과한 인증 사용자(`request.user`)의 역할이 `ADMIN`인지 검증한다.
 * 관리자 전용 엔드포인트에 `@UseGuards(AdminGuard)`로 지정하여 적용한다.
 *
 * @throws {AppException} FORBIDDEN 사용자의 role이 ADMIN이 아닐 때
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

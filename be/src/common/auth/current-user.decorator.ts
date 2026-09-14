/**
 * @file current-user.decorator.ts
 * @description 현재 인증된 사용자 컨텍스트를 주입하는 파라미터 데코레이터.
 */

import { createParamDecorator, type ExecutionContext } from '@nestjs/common';
import type { AuthenticatedUser } from './authenticated-user';

/**
 * 인증 사용자 주입 파라미터 데코레이터.
 *
 * JwtAuthGuard가 `request.user`에 설정한 `AuthenticatedUser` 객체를 컨트롤러 핸들러 파라미터로 주입한다.
 * 인증되지 않았거나 `@Public()` 라우트에서 호출 시 개발 실수로 간주하여 에러를 던진다.
 *
 * @example
 * ```ts
 * @Get('me')
 * getMyProfile(@CurrentUser() user: AuthenticatedUser) { ... }
 * ```
 */
export const CurrentUser = createParamDecorator(
  (_data: unknown, context: ExecutionContext): AuthenticatedUser => {
    const request = context
      .switchToHttp()
      .getRequest<{ user?: AuthenticatedUser }>();

    if (request.user === undefined) {
      throw new Error(
        '@CurrentUser 는 인증이 필요한 라우트에서만 쓸 수 있습니다. ' +
          '이 라우트에 @Public() 이 붙어 있지 않은지 확인하세요.',
      );
    }

    return request.user;
  },
);

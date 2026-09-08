import { createParamDecorator, type ExecutionContext } from '@nestjs/common';
import type { AuthenticatedUser } from './authenticated-user';

/**
 * @file 선택적 인증 사용자 주입 데코레이터
 * @description 인증됐으면 사용자 컨텍스트를, 아니면 null 을 주입한다.
 */

/**
 * 선택적 인증 사용자 주입 파라미터 데코레이터.
 *
 * `@OptionalAuth()` 라우트에서 쓴다. 던지는 `@CurrentUser` 와 달리 비로그인을 정상 상태로
 * 보고 `null` 을 준다 — 호출부가 개인 필드를 채울지 말지 그 값으로 가른다.
 *
 * @example
 * ```ts
 * @OptionalAuth()
 * @Get()
 * list(@MaybeCurrentUser() user: AuthenticatedUser | null) { ... }
 * ```
 */
export const MaybeCurrentUser = createParamDecorator(
  (_data: unknown, context: ExecutionContext): AuthenticatedUser | null => {
    const request = context
      .switchToHttp()
      .getRequest<{ user?: AuthenticatedUser }>();

    return request.user ?? null;
  },
);

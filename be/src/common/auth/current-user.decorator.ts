import { createParamDecorator, type ExecutionContext } from '@nestjs/common';
import type { AuthenticatedUser } from './authenticated-user';

/**
 * 인증을 통과한 사용자를 컨트롤러 인자로 받는다 (S15P21A503-171).
 *
 * ```ts
 * @Get('session')
 * session(@CurrentUser() user: AuthenticatedUser): AuthUserDto { ... }
 * ```
 *
 * `JwtAuthGuard` 가 `request.user` 에 넣어 둔 값을 꺼내 줄 뿐이다.
 * **컨트롤러는 헤더도 토큰도 보지 않는다.**
 *
 * ## `@Public()` 과 함께 쓰면 던진다
 *
 * 공개 엔드포인트에는 가드가 사용자를 채우지 않으므로 여기서 꺼낼 것이 없다.
 * 그때 `undefined` 를 그대로 넘기면 컨트롤러가 `user.userId` 에서 터지고,
 * **에러 메시지가 원인을 가리키지 않는다.**
 *
 * 그래서 `AppException` 이 아니라 평범한 `Error` 를 던진다 — 이것은 클라이언트의
 * 잘못이 아니라 **코드를 잘못 조합한 것**이고, 401 이 아니라 500 으로 드러나야 맞다.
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

import {
  HttpStatus,
  Injectable,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { AuthenticatedUser } from '../../../common/auth/authenticated-user';
import { IS_PUBLIC_KEY } from '../../../common/auth/public.decorator';
import { AppException } from '../../../common/errors/app.exception';
import { ERROR_CODES } from '../../../common/errors/codes';
import { AuthService } from '../auth.service';

/** `Authorization: Bearer <token>` 의 접두사. 대소문자를 구분한다 — RFC 6750 표기다. */
const BEARER_PREFIX = 'Bearer ';

/**
 * 전역 인증 가드 (S15P21A503-171).
 *
 * `app.module.ts` 가 `APP_GUARD` 로 등록해서 **모든 라우트 앞에 선다.**
 *
 * ## 기본이 잠금이다
 *
 * ```
 * @Public() 이 붙어 있다  → 토큰을 보지도 않고 통과
 * 그 외                   → Bearer 토큰이 유효해야 통과
 * ```
 *
 * 방향이 이쪽인 이유는 **깜빡했을 때 어느 쪽으로 실패하느냐** 때문이다. 반대로 두면
 * 인증을 빠뜨린 엔드포인트가 조용히 열린 채 배포된다. 지금 방향이면 401 로 막혀서 바로 드러난다.
 *
 * ## 공개 엔드포인트에서는 헤더를 **읽지 않는다**
 *
 * 프론트는 토큰이 있으면 모든 요청에 자동으로 싣는다(`fe/src/app/api/client.ts`).
 * 만료된 토큰을 가진 사람이 이벤트 목록을 보러 왔을 때 **여기서 토큰을 검사하면
 * 목록조차 못 본다.** `@Public()` 은 "인증과 무관하다" 는 뜻이므로 아예 보지 않는다.
 *
 * ## 판정은 전부 `AuthService.authenticate` 가 한다
 *
 * 가드가 하는 일은 **헤더에서 토큰 문자열을 꺼내는 것**까지다. 서명·만료·모양·
 * `tokenVersion` 대조는 서비스 한 곳에 있다 — 발급(170)과 검증이 같은 모듈을 쓰게 하려는 것이다.
 *
 * ## Swagger 는 이 가드의 영향을 받지 않는다
 *
 * `/api/v1/docs` 는 `SwaggerModule.setup` 이 붙인 Express 미들웨어이고 Nest 라우트가
 * 아니라서 가드를 거치지 않는다. 문서는 토큰 없이 계속 열린다.
 */
@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly authService: AuthService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    // 핸들러가 우선이고 없으면 컨트롤러를 본다 — 컨트롤러 전체를 공개로 열 수 있다.
    const isPublic = this.reflector.getAllAndOverride<boolean | undefined>(
      IS_PUBLIC_KEY,
      [context.getHandler(), context.getClass()],
    );
    if (isPublic === true) return true;

    const request = context.switchToHttp().getRequest<{
      headers: Record<string, string | string[] | undefined>;
      user?: AuthenticatedUser;
    }>();

    const header = request.headers.authorization;
    if (typeof header !== 'string' || !header.startsWith(BEARER_PREFIX)) {
      throw new AppException(
        ERROR_CODES.UNAUTHORIZED,
        HttpStatus.UNAUTHORIZED,
        '로그인이 필요합니다.',
      );
    }

    // 실패하면 여기서 던진다 — UNAUTHORIZED 또는 TOKEN_EXPIRED (auth.service.ts).
    request.user = await this.authService.authenticate(
      header.slice(BEARER_PREFIX.length),
    );

    return true;
  }
}

/**
 * @file JwtAuthGuard
 * @description 전역 JWT 인증 가드. Authorization 헤더의 Bearer 토큰 검증 및 요청 컨텍스트 사용자 주입.
 */

import {
  HttpStatus,
  Injectable,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { AuthenticatedUser } from '../../../common/auth/authenticated-user';
import { IS_OPTIONAL_AUTH_KEY } from '../../../common/auth/optional-auth.decorator';
import { IS_PUBLIC_KEY } from '../../../common/auth/public.decorator';
import { AppException } from '../../../common/errors/app.exception';
import { ERROR_CODES } from '../../../common/errors/codes';
import { AuthService } from '../auth.service';

/** RFC 6750 Bearer 토큰 헤더 접두사 */
const BEARER_PREFIX = 'Bearer ';

/**
 * 전역 JWT 인증 가드.
 *
 * 애플리케이션의 모든 라우트에 대해 기본적으로 Bearer JWT 인증을 요구합니다.
 * `@Public()` 데코레이터가 핸들러나 컨트롤러 클래스에 선언된 경우 토큰 검증을 건너뜁니다.
 */
@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly authService: AuthService,
  ) {}

  /**
   * 요청의 인증 상태를 확인하고 request.user에 인증된 사용자 정보를 주입합니다.
   *
   * @param context - 실행 컨텍스트
   * @returns 인증 성공 여부 (항상 true 반환, 실패 시 예외 투척)
   * @throws {AppException} UNAUTHORIZED - Authorization 헤더가 없거나 Bearer 포맷이 아닌 경우
   * @throws {AppException} UNAUTHORIZED | TOKEN_EXPIRED - 토큰 검증 실패 시 AuthService에서 전파
   */
  async canActivate(context: ExecutionContext): Promise<boolean> {
    // 핸들러 레벨 설정이 컨트롤러 레벨보다 우선 적용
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
    const hasBearer =
      typeof header === 'string' && header.startsWith(BEARER_PREFIX);

    if (!hasBearer) {
      // 선택적 인증 라우트는 토큰이 **없을 때만** 익명으로 통과한다.
      // 잘못된 토큰까지 익명으로 떨어뜨리지 않는 이유 — 만료된 세션을 가진 사용자가
      // 개인 필드만 빈 화면을 보게 되어 "내 기록이 사라졌다" 로 읽힌다.
      const isOptional = this.reflector.getAllAndOverride<boolean | undefined>(
        IS_OPTIONAL_AUTH_KEY,
        [context.getHandler(), context.getClass()],
      );
      if (isOptional === true) return true;

      throw new AppException(
        ERROR_CODES.UNAUTHORIZED,
        HttpStatus.UNAUTHORIZED,
        '로그인이 필요합니다.',
      );
    }

    // 토큰 검증 및 사용자 엔티티 조회 (실패 시 AppException 투척)
    request.user = await this.authService.authenticate(
      header.slice(BEARER_PREFIX.length),
    );

    return true;
  }
}

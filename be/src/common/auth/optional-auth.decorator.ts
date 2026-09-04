import { SetMetadata } from '@nestjs/common';

/**
 * @file 선택적 인증 데코레이터
 * @description 비로그인 접근을 허용하되, 토큰이 실려 오면 검증해 사용자 컨텍스트를 채우도록 마킹한다.
 * 목록을 누구나 보되 로그인한 사람에게만 개인 필드를 얹는 라우트에 쓴다.
 *
 * `@Public()` 과 다르다. 공개는 토큰을 아예 보지 않아 로그인한 사용자도 익명으로 처리되고,
 * 이쪽은 토큰이 있으면 평소대로 검증한다 — 잘못된 토큰은 익명이 아니라 401 이다.
 *
 * @example
 * ```ts
 * @OptionalAuth()
 * @Get()
 * listEvents(@MaybeCurrentUser() user: AuthenticatedUser | null) { ... }
 * ```
 */
export const IS_OPTIONAL_AUTH_KEY = 'isOptionalAuth';

export const OptionalAuth = () => SetMetadata(IS_OPTIONAL_AUTH_KEY, true);

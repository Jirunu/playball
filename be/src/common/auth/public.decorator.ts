import { SetMetadata } from '@nestjs/common';

/**
 * @file 공개 엔드포인트 데코레이터
 * @description 전역 JwtAuthGuard의 인증 검사를 건너뛰도록 엔드포인트 또는 컨트롤러를 공개(Public)로 마킹한다.
 * 기본 인증 정책이 '기본 잠금(Default Deny)'이므로, 비로그인 접근이 허용되어야 하는 라우트에 명시적으로 부여한다.
 *
 * @example
 * ```ts
 * @Public()
 * @Get('events')
 * listEvents() { ... }
 * ```
 */
export const IS_PUBLIC_KEY = 'isPublic';

export const Public = () => SetMetadata(IS_PUBLIC_KEY, true);

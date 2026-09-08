/**
 * @file bootstrap
 * @description main.ts 런타임과 E2E 테스트 환경이 공유하는 전역 파이프라인 및 요청 경계 설정
 */

import { HttpStatus, ValidationPipe } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Env } from './common/config/env.schema';
import { AppException } from './common/errors/app.exception';
import { ERROR_CODES } from './common/errors/codes';

/**
 * 애플리케이션의 전역 요청/응답 파이프라인을 구성합니다.
 *
 * `main.ts`와 E2E 테스트 환경 간의 일관된 HTTP 계약(글로벌 프리픽스, ValidationPipe, CORS 등)을 보장합니다.
 * Swagger UI 바인딩이나 포트 리스닝(`listen`) 등 런타임 전용 설정은 여기서 제외됩니다.
 *
 * @param app - NestExpressApplication 인스턴스
 * @param config - 타입 안전성이 보장된 ConfigService
 */
export function configureApp(
  app: NestExpressApplication,
  config: ConfigService<Env, true>,
): void {
  // 불필요한 서버 배너 노출 방지
  app.disable('x-powered-by');

  // 전역 API 프리픽스 설정 (/api/v1)
  app.setGlobalPrefix('api/v1');

  // 전역 유효성 검사 파이프 구성
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      exceptionFactory: (errors) =>
        new AppException(
          ERROR_CODES.VALIDATION_FAILED,
          HttpStatus.BAD_REQUEST,
          '입력값이 올바르지 않습니다.',
          errors.map((e) => ({
            field: e.property,
            reasons: Object.values(e.constraints ?? {}),
          })),
        ),
    }),
  );

  // CORS 정책 구성
  app.enableCors({
    origin: config.get('CORS_ORIGIN', { infer: true }),
    credentials: true,
  });
}

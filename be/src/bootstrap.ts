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
  // 🔴 **레이트리밋이 전 사용자를 한 바구니에 넣지 않게 하는 한 줄이다** (S15P21A503-483).
  //
  // BE 는 loopback 에만 바인딩되고 Host Nginx 가 `/api/v1/` 을 프록시한다(infra/CI-CD.md).
  // 이 설정이 없으면 Express 는 `req.ip` 를 **연결 상대**로 보므로 모든 요청의 IP 가
  // 프록시 주소 하나로 같아진다 — 한 사람이 상한을 채우면 **전원이 429** 다.
  // 막으려던 것보다 나쁜 장애라, 상한보다 이 줄이 먼저다.
  //
  // `1` 은 *"바로 앞 홉 하나만 믿는다"* 는 뜻이다. 그 홉이 Host Nginx 이고, 그보다 더
  // 믿으면 클라이언트가 `X-Forwarded-For` 를 지어내 상한을 우회할 수 있다.
  //
  // ⚠️ Nginx 쪽에 `proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;` 가
  // 있어야 짝이 맞는다. 그 설정은 저장소 밖(EC2 호스트)이라 인프라 담당자 확인이 필요하다 —
  // 없으면 이 줄이 있어도 IP 가 프록시 주소로 남는다.
  app.set('trust proxy', 1);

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

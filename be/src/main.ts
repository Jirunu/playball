/**
 * @file main
 * @description NestJS 애플리케이션 엔트리포인트. 서버 인스턴스 생성, Swagger 문서화 및 HTTP 리스닝 개시.
 */

import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { AppModule } from './app.module';
import { configureApp } from './bootstrap';
import type { Env } from './common/config/env.schema';

/** OpenAPI(Swagger) 문서 엔드포인트 경로 */
const DOCS_PATH = 'api/v1/docs';

/**
 * 애플리케이션 부트스트랩 함수.
 * 서버 인스턴스를 초기화하고 전역 파이프라인 및 OpenAPI 문서를 설정한 뒤 포트를 개방합니다.
 */
async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  const config = app.get<ConfigService<Env, true>>(ConfigService);

  // E2E 환경과 공유되는 전역 파이프라인(프리픽스, 유효성 검사 파이프, CORS 등) 구성
  configureApp(app, config);

  // OpenAPI (Swagger) 문서 설정
  const documentConfig = new DocumentBuilder()
    .setTitle('KBO 예측 플랫폼 API')
    .setDescription(
      '모든 응답은 `{ success, data }` 봉투에 담긴다. 실패는 `{ success: false, error }` 다.\n' +
        '금액·수량·ID 는 정밀도 때문에 문자열로 내려간다 — `Number()` 로 바꾸지 않는다.',
    )
    .setVersion('v1')
    .addBearerAuth({ type: 'http', scheme: 'bearer', bearerFormat: 'JWT' })
    .build();

  SwaggerModule.setup(
    DOCS_PATH,
    app,
    SwaggerModule.createDocument(app, documentConfig),
  );

  app.enableShutdownHooks();

  await app.listen(config.get('PORT', { infer: true }));
}

void bootstrap();

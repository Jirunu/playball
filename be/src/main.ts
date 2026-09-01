import { ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { AppModule } from './app.module';
import type { Env } from './common/config/env.schema';

/** 문서 주소. 전역 프리픽스 안에 두어 다른 엔드포인트와 앞부분을 맞춘다. */
const DOCS_PATH = 'api/v1/docs';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  const config = app.get<ConfigService<Env, true>>(ConfigService);

  // Express 가 기본으로 붙이는 X-Powered-By 헤더를 끈다.
  // 서버 종류를 굳이 알려줄 이유가 없다.
  app.disable('x-powered-by');

  app.setGlobalPrefix('api/v1');

  // DTO 클래스 하나가 검증과 문서를 동시에 만든다 (ADR-0004).
  //   whitelist          — DTO 에 없는 필드는 버린다
  //   forbidNonWhitelisted — 버리는 대신 400 으로 알린다. 오타를 조용히 삼키지 않는다
  //   transform          — 쿼리스트링은 전부 문자열이라 DTO 타입으로 변환이 필요하다
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );

  // createDocument 는 등록된 라우트를 훑으므로 앱이 완성된 뒤에 부른다.
  const documentConfig = new DocumentBuilder()
    .setTitle('KBO 예측 플랫폼 API')
    .setDescription(
      '모든 응답은 `{ success, data }` 봉투에 담긴다. 실패는 `{ success: false, error }` 다.\n' +
        '금액·수량·ID 는 정밀도 때문에 문자열로 내려간다 — `Number()` 로 바꾸지 않는다.',
    )
    .setVersion('v1')
    .build();

  SwaggerModule.setup(
    DOCS_PATH,
    app,
    SwaggerModule.createDocument(app, documentConfig),
  );

  app.enableShutdownHooks();

  app.enableCors({
    origin: config.get('CORS_ORIGIN', { infer: true }),
    credentials: true,
  });

  await app.listen(config.get('PORT', { infer: true }));
}

void bootstrap();

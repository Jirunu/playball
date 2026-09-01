import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { AppModule } from './app.module';
import { configureApp } from './bootstrap';
import type { Env } from './common/config/env.schema';

/** 문서 주소. 전역 프리픽스 안에 두어 다른 엔드포인트와 앞부분을 맞춘다. */
const DOCS_PATH = 'api/v1/docs';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  const config = app.get<ConfigService<Env, true>>(ConfigService);

  // 요청 경계 설정은 e2e 와 공유한다. 여기서만 하면 테스트가 그것을 못 받는다.
  configureApp(app, config);

  // createDocument 는 등록된 라우트를 훑으므로 앱이 완성된 뒤에 부른다.
  const documentConfig = new DocumentBuilder()
    .setTitle('KBO 예측 플랫폼 API')
    .setDescription(
      '모든 응답은 `{ success, data }` 봉투에 담긴다. 실패는 `{ success: false, error }` 다.\n' +
        '금액·수량·ID 는 정밀도 때문에 문자열로 내려간다 — `Number()` 로 바꾸지 않는다.',
    )
    .setVersion('v1')
    // 첫 인증 필요 엔드포인트가 로그아웃(S15P21A503-170)이다. 이 등록이 있어야
    // `@ApiBearerAuth()` 가 가리킬 스키마가 생기고, 문서 화면의 Authorize 로 토큰을 넣어
    // 직접 호출해 볼 수 있다. 없으면 데코레이터가 없는 스키마를 참조한다.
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

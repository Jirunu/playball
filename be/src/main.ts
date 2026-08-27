import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module';
import type { Env } from './common/config/env.schema';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  const config = app.get<ConfigService<Env, true>>(ConfigService);

  // Express 가 기본으로 붙이는 X-Powered-By 헤더를 끈다.
  // 서버 종류를 굳이 알려줄 이유가 없다.
  app.disable('x-powered-by');

  app.setGlobalPrefix('api/v1');

  app.enableShutdownHooks();

  app.enableCors({
    origin: config.get('CORS_ORIGIN', { infer: true }),
    credentials: true,
  });

  await app.listen(config.get('PORT', { infer: true }));
}

void bootstrap();

import { NestFactory } from '@nestjs/core';
import { ConfigService } from '@nestjs/config';
import { AppModule } from './app.module';
import type { Env } from './common/config/env.schema';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  const config = app.get<ConfigService<Env, true>>(ConfigService);

  // 브라우저는 FE(5173)에서 BE로 가는 요청을 교차 출처로 본다.
  // client.ts가 credentials: 'include'로 보내므로 와일드카드(*)는 쓸 수 없고
  // 정확한 출처와 Access-Control-Allow-Credentials가 함께 필요하다.
  app.enableCors({
    origin: config.get('CORS_ORIGIN', { infer: true }),
    credentials: true,
  });

  await app.listen(config.get('PORT', { infer: true }));
}

void bootstrap();

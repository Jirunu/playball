import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { ReplayModule } from './replay.module';
import { ReplayService } from './replay.service';

// HTTP 서버를 띄우지 않는다. createApplicationContext 는 DI 컨테이너만 만든다.
async function bootstrap(): Promise<void> {
  const logger = new Logger('replay');
  const app = await NestFactory.createApplicationContext(ReplayModule, {
    logger: ['log', 'warn', 'error'],
  });

  try {
    const result = await app.get(ReplayService).run();
    logger.log(JSON.stringify(result));
  } catch (error) {
    logger.error(
      'replay 실패 — 트랜잭션이 롤백돼 프로젝션은 이전 상태 그대로다',
      error instanceof Error ? error.stack : String(error),
    );
    await app.close();
    // 실패를 종료 코드로 알린다. CI 나 운영 스크립트가 이 값을 본다.
    process.exitCode = 1;
    return;
  }

  await app.close();
}

void bootstrap();

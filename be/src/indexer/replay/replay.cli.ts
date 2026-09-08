/**
 * @file replay.cli.ts
 * @description 인덱서 원장(Raw Log) 기반 프로젝션 재구축 CLI 진입점.
 * HTTP 서버 없이 독립형 NestJS ApplicationContext로 구동된다.
 */

import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { ReplayModule } from './replay.module';
import { ReplayService } from './replay.service';

/**
 * 인덱서 프로젝션 재생 스크립트 부트스트랩 함수.
 */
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

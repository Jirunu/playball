import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../common/config/env.schema';
import { IndexerService } from './indexer.service';

// 라이브러리를 쓰지 않는 이유:
// @nestjs/schedule 의 @Interval 은 컴파일 타임 상수를 요구한다.
// INDEXER_POLL_MS 는 런타임 값이라 결국 SchedulerRegistry.addInterval 을 쓰게 되는데,
// 그건 setInterval 에 레지스트리 조회를 얹은 것이다. 잡이 하나뿐인 지금은 값이 없다 (규칙 4).
@Injectable()
export class IndexerScheduler implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(IndexerScheduler.name);
  private timer?: NodeJS.Timeout;

  constructor(
    private readonly indexer: IndexerService,
    private readonly config: ConfigService<Env, true>,
  ) {}

  onModuleInit(): void {
    // 테스트는 tick() 을 직접 부른다. 폴러가 같이 돌면 단정과 경합한다.
    if (this.config.get('NODE_ENV', { infer: true }) === 'test') return;

    const ms = this.config.get('INDEXER_POLL_MS', { infer: true });
    this.timer = setInterval(() => void this.safeTick(), ms);
    this.logger.log(`인덱서 폴링 시작 (${ms}ms)`);
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  // 한 틱의 실패가 폴러를 죽이면 안 된다.
  // 트랜잭션이 롤백돼 커서가 그대로이므로, 다음 틱이 같은 구간을 다시 시도한다.
  private async safeTick(): Promise<void> {
    try {
      await this.indexer.tick();
    } catch (error) {
      this.logger.error(
        '틱 실패 — 커서는 전진하지 않았다',
        error instanceof Error ? error.stack : String(error),
      );
    }
  }
}

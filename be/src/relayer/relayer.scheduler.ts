/**
 * @file relayer.scheduler.ts
 * @description 릴레이어 주기 실행 스케줄러.
 * 서버 부팅 시 미완료 배치를 선복구하고, 설정된 주기(RELAYER_POLL_MS)마다 배치 편성을 실행한다.
 */

import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../common/config/env.schema';
import { RelayerService } from './relayer.service';

/**
 * 릴레이어 폴링 스케줄러 서비스.
 */
@Injectable()
export class RelayerScheduler implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(RelayerScheduler.name);
  private timer?: NodeJS.Timeout;
  private inFlight: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly relayer: RelayerService,
    private readonly config: ConfigService<Env, true>,
  ) {}

  async onModuleInit(): Promise<void> {
    if (this.config.get('NODE_ENV', { infer: true }) === 'test') return;

    // 1. 서버 부팅 시 크래시된 BUILDING 상태 배치를 먼저 안전하게 해체 및 복구
    try {
      await this.relayer.recoverBuildingBatchesOnBoot();
    } catch (error) {
      this.logger.error(
        '부팅 시 BUILDING 배치 복구 중 예외 발생',
        error instanceof Error ? error.stack : String(error),
      );
    }

    // 2. 주기적 스케줄러 루프 시작
    const ms = this.config.get('RELAYER_POLL_MS', { infer: true });
    this.timer = setInterval(() => {
      this.inFlight = this.safeTick();
    }, ms);
    this.logger.log(`릴레이어 스케줄러 시작 (${ms}ms)`);
  }

  async onModuleDestroy(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    await this.inFlight;
  }

  private async safeTick(): Promise<void> {
    try {
      await this.relayer.processBatches();
    } catch (error) {
      this.logger.error(
        '릴레이어 틱 처리 중 예외 발생',
        error instanceof Error ? error.stack : String(error),
      );
    }
  }
}

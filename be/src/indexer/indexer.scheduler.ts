/**
 * @file IndexerScheduler
 * @description 온체인 이벤트 로그 폴링을 주기적으로 실행하고 안전한 종료(Graceful Shutdown)를 관리하는 스케줄러
 */

import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../common/config/env.schema';
import { IndexerStatusStore } from '../common/observability/indexer-status.store';
import { IndexerService } from './indexer.service';

/**
 * 인덱서 주기적 폴링 스케줄러.
 *
 * `INDEXER_POLL_MS` 간격으로 `IndexerService.tick()`을 호출하며,
 * 애플리케이션 종료 시 진행 중인 인덱싱 트랜잭션이 안전하게 완료될 때까지 대기합니다.
 */
@Injectable()
export class IndexerScheduler implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(IndexerScheduler.name);
  private timer?: NodeJS.Timeout;
  /** 현재 실행 중인 틱 작업 프로미스 (종료 대기용) */
  private inFlight: Promise<void> = Promise.resolve();

  constructor(
    private readonly indexer: IndexerService,
    private readonly config: ConfigService<Env, true>,
    private readonly status: IndexerStatusStore,
  ) {}

  /**
   * 모듈 초기화 시 타이머 기반 인덱서 폴링을 시작합니다. (테스트 환경 제외)
   */
  onModuleInit(): void {
    if (this.config.get('NODE_ENV', { infer: true }) === 'test') return;

    const ms = this.config.get('INDEXER_POLL_MS', { infer: true });
    this.timer = setInterval(() => {
      this.inFlight = this.safeTick();
    }, ms);
    this.logger.log(`인덱서 폴링 시작 (${ms}ms)`);
  }

  /**
   * 모듈 종료 시 타이머를 해제하고 진행 중인 틱 트랜잭션이 끝날 때까지 대기합니다.
   */
  async onModuleDestroy(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    await this.inFlight;
  }

  /**
   * 개별 틱을 실행하고 예외 발생 시 에러 로깅 후 스케줄러 루프를 유지합니다.
   *
   * 🔴 **예외를 삼키는 것이 여기서는 옳다** — 던지면 폴링 루프가 죽어 인덱서가 영영 멈춘다.
   * 다만 그 때문에 **실패가 로그에만 남고 아무도 보지 않았다**(감사 IDX-04). 그래서
   * S15P21A503-457 이 여기에 카운터를 붙였다. 성공 기록은 `tick()` 안에 있다 — `safeHead` 가
   * 그쪽 지역 변수이기도 하고, 스케줄러가 돌지 않는 테스트 환경에서도 기록돼야 하기 때문이다.
   */
  private async safeTick(): Promise<void> {
    try {
      await this.indexer.tick();
    } catch (error) {
      this.status.recordFailure();
      this.logger.error(
        '틱 실패 — 커서는 전진하지 않았습니다.',
        error instanceof Error ? error.stack : String(error),
      );
    }
  }
}

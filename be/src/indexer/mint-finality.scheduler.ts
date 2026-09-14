/**
 * @file MintFinalityScheduler
 * @description 민팅 최종 확정 판정을 주기적으로 실행하고 안전한 종료를 관리하는 스케줄러
 */

import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../common/config/env.schema';
import { MintFinalityService } from './mint-finality.service';

/**
 * 민팅 확정 판정 폴링 스케줄러.
 *
 * `MINT_FINALITY_POLL_MS` 간격으로 {@link MintFinalityService.tick} 을 호출하며,
 * 애플리케이션 종료 시 진행 중인 판정이 끝날 때까지 대기한다.
 */
@Injectable()
export class MintFinalityScheduler implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(MintFinalityScheduler.name);
  private timer?: NodeJS.Timeout;
  /** 현재 실행 중인 틱 (종료 대기용) */
  private inFlight: Promise<void> = Promise.resolve();
  /**
   * 틱 중복 진입 차단.
   *
   * 체인 조회가 느리면 한 틱이 폴링 주기보다 길어진다. 그때 다음 틱이 겹쳐 들어오면 아직
   * `PAID` 인 **같은 줄을 다시 후보로 집는다.** 상태 전이가 조건부 갱신이라 잔액이 두 번
   * 늘지는 않지만, 확정된 건이 대기열에서 빠지기 전에 같은 조회를 반복하는 것은 낭비다.
   */
  private isRunning = false;

  constructor(
    private readonly mintFinality: MintFinalityService,
    private readonly config: ConfigService<Env, true>,
  ) {}

  /**
   * 모듈 초기화 시 타이머 기반 판정 폴링을 시작합니다. (테스트 환경 제외)
   */
  onModuleInit(): void {
    if (this.config.get('NODE_ENV', { infer: true }) === 'test') return;

    const ms = this.config.get('MINT_FINALITY_POLL_MS', { infer: true });
    this.timer = setInterval(() => {
      this.inFlight = this.safeTick();
    }, ms);
    this.logger.log(`민팅 확정 판정 폴링 시작 (${ms}ms)`);
  }

  /**
   * 타이머를 해제하고 진행 중인 판정이 끝날 때까지 대기합니다.
   */
  async onModuleDestroy(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    await this.inFlight;
  }

  /**
   * 한 틱을 실행한다. 예외를 삼켜 폴링 루프를 유지하고, 실제로 판정한 틱만 로그를 남긴다.
   */
  private async safeTick(): Promise<void> {
    if (this.isRunning) return;

    this.isRunning = true;
    try {
      const result = await this.mintFinality.tick();
      if (result.scanned > 0) {
        this.logger.log(
          `민팅 확정 판정 — scanned=${result.scanned} ` +
            `confirmed=${result.confirmed} pending=${result.pending} ` +
            `reorged=${result.reorged} unknown=${result.unknown}`,
        );
      }
    } catch (error) {
      this.logger.error(
        '민팅 확정 판정 틱 실패',
        error instanceof Error ? error.stack : String(error),
      );
    } finally {
      this.isRunning = false;
    }
  }
}

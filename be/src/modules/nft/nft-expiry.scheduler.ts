/**
 * @file NftExpiryScheduler
 * @description 생성 결과 만료 폐기를 주기적으로 실행하고 안전한 종료를 관리하는 스케줄러 (S15P21A503-763).
 */

import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../../common/config/env.schema';
import { NftExpiryService } from './nft-expiry.service';

/**
 * 생성 결과 만료 폴링 스케줄러.
 *
 * 구조는 `ChargeRecoveryScheduler`·`ChargeMintScheduler` 와 같다 — 하는 일은 다르지만
 * *"주기 폴링 + 중복 진입 차단 + 안전한 종료"* 라는 요구가 같다.
 *
 * ## 부팅 실행을 하지 않는다
 *
 * 충전 복구 쪽은 *"서버가 내려가 있던 동안 쌓인 줄이 그만큼 더 기다린다"* 는 이유로 부팅 시
 * 한 번 돌린다. **여기는 그 이유가 약하다** — 폐기가 몇 분 늦어도 사용자가 기다리는 것이
 * 없고, 오히려 부팅 직후 대량 갱신이 다른 기동 작업과 겹친다. 첫 발화는 한 주기 뒤다.
 *
 * ## 주기가 결정 시간보다 짧아야 한다
 *
 * 주기가 결정 시간(기본 30분)보다 길면 폐기가 그만큼 더 늦어진다. 기본값을 1분으로 둔 것은
 * **경계를 정확히 맞추려는 것이 아니라** 늦어도 1분 안에는 지워지게 하려는 것이다 —
 * 30분은 사용자에게 주는 최소 시간이지 정확한 만료 시각이 아니다.
 */
@Injectable()
export class NftExpiryScheduler implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(NftExpiryScheduler.name);
  private timer?: NodeJS.Timeout;
  /** 현재 실행 중인 틱 (종료 대기용) */
  private inFlight: Promise<void> = Promise.resolve();
  /**
   * 틱 중복 진입 차단.
   *
   * 폐기는 조건부 `updateMany` 하나라 겹쳐도 같은 행을 두 번 갱신하지는 않는다(두 번째는
   * 상태가 이미 `EXPIRED` 라 0행). 그래도 막는 이유는 **대량 갱신이 겹치면 DB 부하가 두
   * 배가 되기 때문**이다.
   */
  private isRunning = false;

  constructor(
    private readonly expiry: NftExpiryService,
    private readonly config: ConfigService<Env, true>,
  ) {}

  /** 주기 폴링을 시작한다. (테스트 환경 제외) */
  onModuleInit(): void {
    if (this.config.get('NODE_ENV', { infer: true }) === 'test') return;

    const ms = this.config.get('NFT_EXPIRY_POLL_MS', { infer: true });
    this.timer = setInterval(() => {
      this.inFlight = this.safeTick();
    }, ms);
    this.logger.log(`NFT 생성 결과 만료 폴링 시작 (${ms}ms)`);
  }

  /** 타이머를 해제하고 진행 중인 폐기가 끝날 때까지 대기한다. */
  async onModuleDestroy(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    await this.inFlight;
  }

  /** 한 틱을 실행한다. 예외를 삼켜 폴링 루프를 유지한다. */
  private async safeTick(): Promise<void> {
    if (this.isRunning) return;

    this.isRunning = true;
    try {
      await this.expiry.runOnce();
    } catch (error) {
      this.logger.error(`NFT 생성 결과 만료 폐기 실패 — ${String(error)}`);
    } finally {
      this.isRunning = false;
    }
  }
}

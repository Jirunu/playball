/**
 * @file NftRefundScheduler
 * @description 발행 되돌리기를 주기적으로 실행하고 안전한 종료를 관리한다.
 */

import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../../common/config/env.schema';
import { NftRefundService } from './nft-refund.service';

/**
 * 발행 되돌리기 폴링 스케줄러 (S15P21A503-762).
 *
 * 구조는 `NftExpiryScheduler` 와 같다 — *"주기 폴링 + 중복 진입 차단 + 안전한 종료"*.
 *
 * ## 부팅 실행을 한다
 *
 * 만료 폐기(`NftExpiryScheduler`)는 부팅 실행을 하지 않는다 — 폐기가 몇 분 늦어도 기다리는
 * 사람이 없기 때문이다. **여기는 반대다.** 서버가 내려가 있던 동안 되돌려야 할 행이 쌓였다면
 * 그만큼 **사용자의 마일리지가 묶여 있다.**
 *
 * ## 주기가 길어도 되는 이유
 *
 * 기본 1분이다. 되돌리기는 사용자가 화면에서 기다리는 동작이 아니고, 어차피 체인 확정을
 * 기다리던 중이라 몇십 초가 체감되지 않는다. 대신 **`NFT_SIGN_WAIT_MINUTES`(기본 10분)보다는
 * 충분히 짧아야** 회수가 그 경계 가까이에서 일어난다.
 */
@Injectable()
export class NftRefundScheduler implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(NftRefundScheduler.name);
  private timer?: NodeJS.Timeout;
  /** 현재 실행 중인 틱 (종료 대기용) */
  private inFlight: Promise<void> = Promise.resolve();
  /**
   * 틱 중복 진입 차단.
   *
   * 되돌리기 자체는 조건부 `updateMany` 라 겹쳐도 같은 행을 두 번 되돌리지는 않는다
   * (두 번째는 `status` 가 이미 `FAILED` 라 0행). 그래도 막는 이유는 **같은 행에 Pinata
   * 삭제 호출이 두 번 나가고 로그가 두 배가 되기 때문**이다.
   */
  private isRunning = false;

  constructor(
    private readonly refund: NftRefundService,
    private readonly config: ConfigService<Env, true>,
  ) {}

  /** 부팅 시 한 번 돌린 뒤 주기 폴링을 시작한다. (테스트 환경 제외) */
  async onModuleInit(): Promise<void> {
    if (this.config.get('NODE_ENV', { infer: true }) === 'test') return;

    await this.safeTick();

    const ms = this.config.get('NFT_REFUND_POLL_MS', { infer: true });
    this.timer = setInterval(() => {
      this.inFlight = this.safeTick();
    }, ms);
    this.logger.log(`NFT 발행 되돌리기 폴링 시작 (${ms}ms)`);
  }

  /** 타이머를 해제하고 진행 중인 되돌리기가 끝날 때까지 대기한다. */
  async onModuleDestroy(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    await this.inFlight;
  }

  /** 한 틱을 실행한다. 예외를 삼켜 폴링 루프를 유지한다. */
  private async safeTick(): Promise<void> {
    if (this.isRunning) return;

    this.isRunning = true;
    try {
      await this.refund.runOnce();
    } catch (error) {
      this.logger.error(
        'NFT 발행 되돌리기 틱 실패',
        error instanceof Error ? error.stack : String(error),
      );
    } finally {
      this.isRunning = false;
    }
  }
}

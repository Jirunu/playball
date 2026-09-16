/**
 * @file WithdrawalSendScheduler
 * @description 접수된 인출을 릴레이어로 배출하는 주기 실행과 안전한 종료를 관리하는 스케줄러.
 */

import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../../common/config/env.schema';
import { WithdrawalsService } from './withdrawals.service';

/**
 * 인출 배출 폴링 스케줄러 (S15P21A503-609).
 *
 * `WITHDRAW_SEND_POLL_MS` 간격으로
 * {@link WithdrawalsService.drainQueuedWithdrawals} 를 호출한다.
 *
 * 구조는 {@link WithdrawalRecoveryScheduler} 와 같다 — 두 루틴이 하는 일은 다르지만
 * *"주기 폴링 + 중복 진입 차단 + 안전한 종료"* 라는 요구가 같다.
 *
 * ## 🔴 주기가 서명 마감에 묶인다
 *
 * 사용자 서명의 `deadline` 이 10분이다. 이 주기가 그에 비해 크면 접수가 마감을 넘겨
 * 죽고 **사용자가 다시 서명해야 한다.** 초 단위로 두는 이유이고, env 기본값이 3초다.
 */
@Injectable()
export class WithdrawalSendScheduler implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(WithdrawalSendScheduler.name);
  private timer?: NodeJS.Timeout;
  /** 현재 실행 중인 틱 (종료 대기용) */
  private inFlight: Promise<void> = Promise.resolve();
  /**
   * 틱 중복 진입 차단.
   *
   * 체인 응답이 느리면 한 틱이 폴링 주기보다 길어진다. 그때 다음 틱이 겹쳐 들어오면
   * **같은 줄을 두 번 보낸다** — 논스가 같아 두 번째는 되돌아가지만, 릴레이어 가스를
   * 태우고 실패 경로가 그 줄의 예약을 풀어 버릴 수 있다.
   */
  private isRunning = false;

  constructor(
    private readonly withdrawals: WithdrawalsService,
    private readonly config: ConfigService<Env, true>,
  ) {}

  /**
   * 부팅 시 한 번 배출한 뒤 주기 폴링을 시작한다. (테스트 환경 제외)
   *
   * 부팅 실행을 두는 이유는 `setInterval` 의 첫 발화가 한 주기 뒤라, 서버가 내려가 있던
   * 동안 접수된 줄이 그만큼 더 기다리기 때문이다. **마감이 10분뿐이라 그 지연이 곧바로
   * 만료로 이어진다.**
   */
  async onModuleInit(): Promise<void> {
    if (this.config.get('NODE_ENV', { infer: true }) === 'test') return;

    await this.safeTick();

    const ms = this.config.get('WITHDRAW_SEND_POLL_MS', { infer: true });
    this.timer = setInterval(() => {
      this.inFlight = this.safeTick();
    }, ms);
    this.logger.log(`인출 배출 폴링 시작 (${ms}ms)`);
  }

  /** 타이머를 해제하고 진행 중인 배출이 끝날 때까지 대기한다. */
  async onModuleDestroy(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    await this.inFlight;
  }

  /**
   * 한 틱을 실행한다. 예외를 삼켜 폴링 루프를 유지하고, 실제로 무언가 처리한 틱만 로그를 남긴다.
   */
  private async safeTick(): Promise<void> {
    if (this.isRunning) return;

    this.isRunning = true;
    try {
      const result = await this.withdrawals.drainQueuedWithdrawals();
      if (result.scanned > 0) {
        this.logger.log(
          `인출 배출 — scanned=${result.scanned} ` +
            `sent=${result.sent} expired=${result.expired}`,
        );
      }
    } catch (error) {
      this.logger.error(
        '인출 배출 틱 실패',
        error instanceof Error ? error.stack : String(error),
      );
    } finally {
      this.isRunning = false;
    }
  }
}

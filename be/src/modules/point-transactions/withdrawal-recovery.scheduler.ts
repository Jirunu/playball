/**
 * @file WithdrawalRecoveryScheduler
 * @description 전송 결과가 불명인 인출 건의 판별·차감 복구를 주기적으로 실행하고 안전한 종료를 관리하는 스케줄러.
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
 * 미전송 인출 복구 폴링 스케줄러 (S15P21A503-199).
 *
 * `WITHDRAW_RECOVERY_POLL_MS` 간격으로
 * {@link WithdrawalsService.recoverStrandedWithdrawals} 를 호출하며,
 * 애플리케이션 종료 시 진행 중인 복구가 끝날 때까지 대기한다.
 *
 * 구조는 {@link ChargeRecoveryScheduler} 와 같다 — 두 루틴이 하는 일은 다르지만
 * *"주기 폴링 + 중복 진입 차단 + 안전한 종료"* 라는 요구가 같다.
 */
@Injectable()
export class WithdrawalRecoveryScheduler
  implements OnModuleInit, OnModuleDestroy
{
  private readonly logger = new Logger(WithdrawalRecoveryScheduler.name);
  private timer?: NodeJS.Timeout;
  /** 현재 실행 중인 틱 (종료 대기용) */
  private inFlight: Promise<void> = Promise.resolve();
  /**
   * 틱 중복 진입 차단.
   *
   * 체인 응답이 느리면 한 틱이 폴링 주기보다 길어진다. 그때 다음 틱이 겹쳐 들어오면
   * **같은 줄을 두 번 복구해 잔액을 두 번 되돌린다.** 이 루틴이 막으려는 종류의 사고가
   * 루틴 자신에게서 나는 셈이다.
   */
  private isRunning = false;

  constructor(
    private readonly withdrawals: WithdrawalsService,
    private readonly config: ConfigService<Env, true>,
  ) {}

  /**
   * 부팅 시 한 번 복구를 돌린 뒤 주기 폴링을 시작한다. (테스트 환경 제외)
   *
   * 부팅 실행을 두는 이유는 `setInterval` 의 첫 발화가 한 주기 뒤라, 서버가 내려가 있던
   * 동안 쌓인 줄이 그만큼 더 기다리기 때문이다. 임계값을 넘긴 줄만 집고 판정은 체인이
   * 하므로, 부팅 직후 실행이 위험을 늘리지 않는다.
   */
  async onModuleInit(): Promise<void> {
    if (this.config.get('NODE_ENV', { infer: true }) === 'test') return;

    await this.safeTick();

    const ms = this.config.get('WITHDRAW_RECOVERY_POLL_MS', { infer: true });
    this.timer = setInterval(() => {
      this.inFlight = this.safeTick();
    }, ms);
    this.logger.log(`미전송 인출 복구 폴링 시작 (${ms}ms)`);
  }

  /**
   * 타이머를 해제하고 진행 중인 복구가 끝날 때까지 대기한다.
   */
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
      const result = await this.withdrawals.recoverStrandedWithdrawals();
      if (result.scanned > 0) {
        this.logger.log(
          `미전송 인출 복구 — scanned=${result.scanned} ` +
            `restored=${result.restored} pendingOnChain=${result.pendingOnChain}`,
        );
      }
    } catch (error) {
      this.logger.error(
        '미전송 인출 복구 틱 실패',
        error instanceof Error ? error.stack : String(error),
      );
    } finally {
      this.isRunning = false;
    }
  }
}

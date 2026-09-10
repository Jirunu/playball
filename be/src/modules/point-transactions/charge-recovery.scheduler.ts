/**
 * @file ChargeRecoveryScheduler
 * @description 충전 장애 복구 서비스를 주기적으로 실행하고 안전한 종료를 관리하는 스케줄러 (S15P21A503-359).
 */

import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../../common/config/env.schema';
import { ChargeRecoveryService } from './charge-recovery.service';

/**
 * 충전 장애 복구 폴링 스케줄러.
 *
 * `CHARGE_RECOVERY_POLL_MS` 간격으로 {@link ChargeRecoveryService.runOnce} 를 호출한다.
 * 구조는 `ChargeMintScheduler` · `WithdrawalRecoveryScheduler` 와 같다 — 하는 일은 다르지만
 * *"주기 폴링 + 중복 진입 차단 + 안전한 종료"* 라는 요구가 같다.
 *
 * ## 전송 스케줄러와 왜 따로인가
 *
 * 주기가 다르다. 전송(`CHARGE_MINT_POLL_MS`, 3초)은 **사용자가 기다리는 지연**이지만,
 * 복구는 분 단위 임계를 넘긴 줄만 집고 매 틱 체인에 여러 번 물어본다(영수증·블록 판정·
 * 잔액). 한 루프에 합치면 둘 중 하나가 잘못된 주기로 돌게 된다.
 *
 * 그리고 **복구가 느려도 전송이 막히면 안 된다** — 체인이 느릴 때 복구 틱이 길어지는데,
 * 같은 루프면 그동안 신규 충전의 민팅이 나가지 않는다.
 */
@Injectable()
export class ChargeRecoveryScheduler implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(ChargeRecoveryScheduler.name);
  private timer?: NodeJS.Timeout;
  /** 현재 실행 중인 틱 (종료 대기용) */
  private inFlight: Promise<void> = Promise.resolve();
  /**
   * 틱 중복 진입 차단.
   *
   * 체인 응답이 느리면 한 틱이 폴링 주기보다 길어진다. 그때 다음 틱이 겹쳐 들어오면
   * **같은 줄을 두 번 판정해 Soft 를 두 번 회수하거나 확정을 두 번 되돌린다.** 서비스의
   * 조건부 상태 전이가 2차 방어지만, 겹치기를 애초에 막는 편이 싸다.
   */
  private isRunning = false;

  constructor(
    private readonly recovery: ChargeRecoveryService,
    private readonly config: ConfigService<Env, true>,
  ) {}

  /**
   * 부팅 시 한 번 돌린 뒤 주기 폴링을 시작한다. (테스트 환경 제외)
   *
   * 부팅 실행을 두는 이유는 `setInterval` 의 첫 발화가 한 주기 뒤라, 서버가 내려가 있던
   * 동안 쌓인 줄이 그만큼 더 기다리기 때문이다. 임계값을 넘긴 줄만 집고 판정은 체인이
   * 하므로 부팅 직후 실행이 위험을 늘리지 않는다.
   */
  async onModuleInit(): Promise<void> {
    if (this.config.get('NODE_ENV', { infer: true }) === 'test') return;

    await this.safeTick();

    const ms = this.config.get('CHARGE_RECOVERY_POLL_MS', { infer: true });
    this.timer = setInterval(() => {
      this.inFlight = this.safeTick();
    }, ms);
    this.logger.log(`충전 장애 복구 폴링 시작 (${ms}ms)`);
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
      const r = await this.recovery.runOnce();
      if (r.scanned > 0 || r.reorgedBlocks > 0 || r.reconciled > 0) {
        this.logger.log(
          `충전 장애 복구 — scanned=${r.scanned} 불명=${r.unconfirmed} ` +
            `확정실패=${r.failed} 지연=${r.delayed} ` +
            `재조직블록=${r.reorgedBlocks} 재조직처리=${r.reorgHandled} ` +
            `대사=${r.reconciled} 경보=${r.alerts}`,
        );
      }
    } catch (error) {
      this.logger.error(
        '충전 장애 복구 틱 실패',
        error instanceof Error ? error.stack : String(error),
      );
    } finally {
      this.isRunning = false;
    }
  }
}

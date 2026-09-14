/**
 * @file ReorgScheduler
 * @description 재조직 감지·처방 서비스를 주기적으로 실행하고 안전한 종료를 관리하는
 * 스케줄러 (S15P21A503-431).
 */

import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../common/config/env.schema';
import { ReorgService } from './reorg.service';

/**
 * 재조직 감지 폴링 스케줄러.
 *
 * `REORG_RECOVERY_POLL_MS` 간격으로 {@link ReorgService.runOnce} 를 호출한다. 골격은
 * `ChargeRecoveryScheduler` · `WithdrawalRecoveryScheduler` 와 같다 — 하는 일은 다르지만
 * *"주기 폴링 + 중복 진입 차단 + 안전한 종료"* 라는 요구가 같다.
 *
 * ## 충전 복구와 왜 따로 도나
 *
 * 359 는 재조직 감지를 충전 복구 틱 안에서 돌렸다. 431 이 감지를 도메인 공용으로 올리면서
 * **충전 모듈에 종속될 이유가 없어졌다** — 이제 이 루프는 베팅·인출·수령·정산도 본다.
 *
 * 주기를 `CHARGE_RECOVERY_POLL_MS` 와 나눠 둔 것도 같은 이유다. 충전 복구 루프는 이 티켓
 * 뒤에도 그대로 살아 있고(낙오 줄 판별 · 원장·체인 대사), 두 루프가 한 변수를 읽으면 한쪽
 * 주기를 조정할 때 다른 쪽이 함께 움직인다.
 */
@Injectable()
export class ReorgScheduler implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(ReorgScheduler.name);
  private timer?: NodeJS.Timeout;
  /** 현재 실행 중인 틱 (종료 대기용) */
  private inFlight: Promise<void> = Promise.resolve();
  /**
   * 틱 중복 진입 차단.
   *
   * 체인 응답이 느리면 한 틱이 폴링 주기보다 길어진다. 그때 다음 틱이 겹쳐 들어오면
   * **같은 블록을 두 번 판정해 확정을 두 번 되돌린다.** 서비스의 조건부 상태 전이가
   * 2차 방어지만, 겹치기를 애초에 막는 편이 싸다.
   */
  private isRunning = false;

  constructor(
    private readonly reorg: ReorgService,
    private readonly config: ConfigService<Env, true>,
  ) {}

  /**
   * 부팅 시 한 번 돌린 뒤 주기 폴링을 시작한다. (테스트 환경 제외)
   *
   * 부팅 실행을 두는 이유는 `setInterval` 의 첫 발화가 한 주기 뒤라, 서버가 내려가 있던
   * 동안 뒤집힌 블록이 그만큼 더 방치되기 때문이다.
   */
  async onModuleInit(): Promise<void> {
    if (this.config.get('NODE_ENV', { infer: true }) === 'test') return;

    await this.safeTick();

    const ms = this.config.get('REORG_RECOVERY_POLL_MS', { infer: true });
    this.timer = setInterval(() => {
      this.inFlight = this.safeTick();
    }, ms);
    this.logger.log(`재조직 감지 폴링 시작 (${ms}ms)`);
  }

  /**
   * 타이머를 해제하고 진행 중인 처리가 끝날 때까지 대기한다.
   */
  async onModuleDestroy(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    await this.inFlight;
  }

  /**
   * 한 틱을 실행한다. 예외를 삼켜 폴링 루프를 유지하고, 실제로 무언가 감지한 틱만 로그를 남긴다.
   *
   * **정상 운영에서는 아무것도 감지되지 않는 것이 기대값이다.** 그래서 조용한 틱은 로그를
   * 남기지 않는다 — 60초마다 "재조직 0건" 이 쌓이면 진짜 경보가 묻힌다.
   */
  private async safeTick(): Promise<void> {
    if (this.isRunning) return;

    this.isRunning = true;
    try {
      const r = await this.reorg.runOnce();
      if (r.reorgedBlocks > 0) {
        this.logger.error(
          `재조직 처리 — 블록=${r.reorgedBlocks} 충전처방=${r.chargeHandled} ` +
            `수동확인표시=${r.flagged} 경보=${r.alerts}`,
        );
      }
    } catch (error) {
      this.logger.error(
        '재조직 감지 틱 실패',
        error instanceof Error ? error.stack : String(error),
      );
    } finally {
      this.isRunning = false;
    }
  }
}

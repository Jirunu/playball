/**
 * @file ChargeMintScheduler
 * @description 충전 민팅 전송 처리기를 주기적으로 실행하고 안전한 종료를 관리하는 스케줄러.
 */

import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../../common/config/env.schema';
import { ChargeMintWorker } from './charge-mint.worker';

/**
 * 충전 민팅 전송 폴링 스케줄러.
 *
 * `CHARGE_MINT_POLL_MS` 간격으로 {@link ChargeMintWorker.runOnce} 를 호출하며,
 * 애플리케이션 종료 시 진행 중인 전송이 끝날 때까지 대기한다.
 *
 * ## 요청 경로가 이 스케줄러를 깨우지 않는다 (S15P21A503-357)
 *
 * 충전 API 는 Soft 를 지급하고 바로 응답하므로 **사용자는 민팅을 기다리지 않는다.** 민팅이
 * 한 주기 늦어도 Hard 는 어차피 `CHAIN_CONFIRMATIONS` 만큼 뒤에 온다. 요청 경로가 워커를
 * 직접 부르면 S15P21A503-356 이 없앤 *"응답 뒤에 떠 있는 프로미스"* 가 되살아나므로,
 * 깨우기 신호를 만들지 않고 순수 폴링만 둔다.
 */
@Injectable()
export class ChargeMintScheduler implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(ChargeMintScheduler.name);
  private timer?: NodeJS.Timeout;
  /** 현재 실행 중인 틱 (종료 대기용) */
  private inFlight: Promise<void> = Promise.resolve();
  /**
   * 틱 중복 진입 차단.
   *
   * 체인 응답이 느리면 한 틱이 폴링 주기보다 길어진다. 그때 다음 틱이 겹쳐 들어오면
   * **아직 `mintRawTx` 가 비어 있는 같은 줄을 다시 후보로 집어 서명을 두 번 한다.**
   * 논스가 둘 배정되어 하나는 채굴될 수 없는 서명본으로 남는다.
   */
  private isRunning = false;

  constructor(
    private readonly worker: ChargeMintWorker,
    private readonly config: ConfigService<Env, true>,
  ) {}

  /**
   * 부팅 시 한 번 돌린 뒤 주기 폴링을 시작한다. (테스트 환경 제외)
   *
   * 부팅 실행을 두는 이유는 `setInterval` 의 첫 발화가 한 주기 뒤라, 서버가 내려가 있던
   * 동안 쌓인 줄이 그만큼 더 기다리기 때문이다.
   *
   * **재시작 직후의 첫 틱이 특히 중요하다** — 서명만 되고 브로드캐스트되지 않은 논스가
   * 남아 있으면 그것을 뚫어야 후속 민팅이 채굴될 수 있고, 워커의 1차 통과가 그 일을 한다.
   */
  async onModuleInit(): Promise<void> {
    if (this.config.get('NODE_ENV', { infer: true }) === 'test') return;

    await this.safeTick();

    const ms = this.config.get('CHARGE_MINT_POLL_MS', { infer: true });
    this.timer = setInterval(() => {
      this.inFlight = this.safeTick();
    }, ms);
    this.logger.log(`충전 민팅 전송 폴링 시작 (${ms}ms)`);
  }

  /**
   * 타이머를 해제하고 진행 중인 전송이 끝날 때까지 대기한다.
   *
   * S15P21A503-356 의 위험 2(*"응답 뒤에 시작한 전송은 프로세스 종료를 견디지 못한다"*)가
   * 여기서 닫힌다 — 전송이 이 스케줄러의 틱 안에서만 일어나므로 종료가 그것을 기다린다.
   * 그래도 종료가 강제되면 `mintRawTx` 가 남아 있어 다음 부팅의 1차 통과가 이어받는다.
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
      const result = await this.worker.runOnce();
      if (result.sent > 0 || result.rebroadcast > 0 || result.failed > 0) {
        this.logger.log(
          `충전 민팅 전송 — sent=${result.sent} ` +
            `rebroadcast=${result.rebroadcast} failed=${result.failed} ` +
            `blocked=${String(result.blocked)}`,
        );
      }
    } catch (error) {
      this.logger.error(
        '충전 민팅 전송 틱 실패',
        error instanceof Error ? error.stack : String(error),
      );
    } finally {
      this.isRunning = false;
    }
  }
}

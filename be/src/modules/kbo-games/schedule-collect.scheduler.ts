/**
 * @file ScheduleCollectScheduler
 * @description 경기 일정 수집 처리기를 매일 06시(KST)에 실행하고, 부팅 시 지나간 몫을 보충하는 스케줄러.
 */

import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Cron } from '@nestjs/schedule';
import type { Env } from '../../common/config/env.schema';
import { WorkerStatusStore } from '../../common/observability/worker-status.store';
import { SCHEDULE_COLLECT_HOUR_KST } from './kbo-games.constants';
import { ScheduleCollectWorker } from './schedule-collect.worker';

/**
 * 경기 일정 수집 스케줄러 (S15P21A503-490).
 *
 * `PregameCollectScheduler`(-504)와 같은 모양이다 — cron + 부팅 보충 실행 + 중복 진입 차단.
 * 그쪽 주석이 이 패턴을 왜 골랐는지 설명하므로 여기서 되풀이하지 않고, **다른 점만** 적는다.
 *
 * ## 사전 정보 수집과 다른 점
 *
 * | | 사전 정보(-504) | 일정(이 파일) |
 * |---|---|---|
 * | 시각 | 12시 — 뉴스가 정오에 뜬다 | 06시 — 첫 경기 이벤트 생성(08시)보다 앞서야 한다 |
 * | AI 호출 | 경기마다 한 번, 각 수십 초 | 하루 한 번 |
 * | 부팅 시 `await` | 안 한다 (회차가 길어 HTTP 서버가 늦게 뜬다) | **안 한다** (같은 이유는 아니지만 뒤따르는 잡들이 이 줄을 기다리게 두지 않는다) |
 *
 * 한 회차가 짧은데도 `await` 하지 않는 것은, AI 서버가 안 떠 있을 때 타임아웃 35초를 부팅
 * 경로에서 그대로 먹기 때문이다. 종료는 `onModuleDestroy` 가 받아 준다.
 */
@Injectable()
export class ScheduleCollectScheduler implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(ScheduleCollectScheduler.name);
  /** 현재 실행 중인 회차 (종료 대기용) */
  private inFlight: Promise<void> = Promise.resolve();
  /** 중복 진입 차단. 부팅 보충 실행과 cron 발화가 겹칠 수 있다. */
  private isRunning = false;

  constructor(
    private readonly worker: ScheduleCollectWorker,
    private readonly config: ConfigService<Env, true>,
    private readonly status: WorkerStatusStore,
  ) {}

  /**
   * 매일 KST 06시 발화.
   *
   * `disabled` 를 데코레이터에서 판정하는 이유는 등록이 DI 보다 먼저 일어나기 때문이다.
   * `ConfigService` 를 쓸 수 없어 `process.env` 를 직접 본다 — `PregameCollectScheduler` 와
   * 같은 모양이다. **이게 없으면 e2e 가 하필 06시에 돌 때 테스트 DB 에 줄이 생긴다.**
   */
  @Cron(`0 ${SCHEDULE_COLLECT_HOUR_KST} * * *`, {
    name: 'schedule-collect',
    timeZone: 'Asia/Seoul',
    waitForCompletion: true,
    disabled: process.env.NODE_ENV === 'test',
  })
  async handleCron(): Promise<void> {
    this.inFlight = this.safeRun();
    await this.inFlight;
  }

  /**
   * 부팅 시 한 번 실행한다. (테스트 환경 제외)
   *
   * **`await` 하지 않는다.** AI 서버가 안 떠 있으면 타임아웃 35초를 부팅 경로에서 먹는다.
   */
  onModuleInit(): void {
    if (this.config.get('NODE_ENV', { infer: true }) === 'test') return;

    this.inFlight = this.safeRun();
  }

  /** 진행 중인 회차가 끝날 때까지 대기한다. */
  async onModuleDestroy(): Promise<void> {
    await this.inFlight;
  }

  /** 한 회차를 실행한다. 예외를 삼켜 다음 발화를 살리고, 실제로 무언가 한 회차만 로그를 남긴다. */
  private async safeRun(): Promise<void> {
    if (this.isRunning) return;

    this.isRunning = true;
    try {
      const result = await this.worker.runOnce();
      // 🔴 **로그 조건문 밖이다** (S15P21A503-614). 아래 로그는 무언가 한 회차만 남기는데,
      // 기록까지 그 조건에 묶으면 *"0건으로 정상 종료"* 가 흔적을 안 남겨 **안 돈 것과
      // 구별되지 않는다.** 이 워커는 결과에 실패 칸이 없어 항목 수를 넘기지 않는다.
      this.status.recordSuccess('scheduleCollect');
      if (result.saved > 0 || result.skipped > 0) {
        this.logger.log(
          `경기 일정 수집 — saved=${result.saved} skipped=${result.skipped}`,
        );
      }
    } catch (error) {
      this.status.recordFailure('scheduleCollect');
      this.logger.error(
        '경기 일정 수집 실패',
        error instanceof Error ? error.stack : String(error),
      );
    } finally {
      this.isRunning = false;
    }
  }
}

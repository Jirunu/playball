/**
 * @file PregameCollectScheduler
 * @description 사전 정보 수집 처리기를 매일 정오(KST)에 실행하고, 부팅 시 지나간 몫을 보충하는 스케줄러.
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
import { COLLECT_HOUR_KST } from './kbo-games.constants';
import { PregameCollectWorker } from './pregame-collect.worker';

/**
 * 사전 정보 수집 스케줄러 (S15P21A503-504).
 *
 * ## 저장소의 다른 스케줄러들과 다른 점
 *
 * `charge-mint` 등 넷은 `setInterval` 주기 폴링이다. 이쪽은 **벽시계 시각**이 요구사항이라
 * (정오 무렵에 뉴스가 뜬다) cron 을 쓴다. 그것 때문에 이 티켓이 `@nestjs/schedule` 을
 * 도입했다 — S15P21A503-490·-494 는 배선만 하면 된다.
 *
 * ## 부팅 보충 실행
 *
 * cron 은 서버가 정오에 내려가 있으면 **그날 몫을 통째로 잃는다.** 그래서 부팅 때 한 번
 * 부른다. 보충용 분기를 따로 두지 않는다 — 워커의 시각 게이트가 그대로 답을 준다.
 *
 * | 부팅 시각(KST) | 게이트 | 결과 |
 * |---|---|---|
 * | 09:00 | 막는다 | 아무것도 안 한다. 정오에 cron 이 돈다 |
 * | 15:00 | 통과 | 그날 몫을 지금 집는다 |
 * | 15:00 (이미 채워짐) | 통과 | 후보 0건. 멱등성이 막는다 |
 */
@Injectable()
export class PregameCollectScheduler implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(PregameCollectScheduler.name);
  /** 현재 실행 중인 회차 (종료 대기용) */
  private inFlight: Promise<void> = Promise.resolve();
  /** 중복 진입 차단. 부팅 보충 실행과 cron 발화가 겹칠 수 있다 — 한 회차가 수십 초다. */
  private isRunning = false;

  constructor(
    private readonly worker: PregameCollectWorker,
    private readonly config: ConfigService<Env, true>,
    private readonly status: WorkerStatusStore,
  ) {}

  /**
   * 매일 KST 정오 발화.
   *
   * `disabled` 를 데코레이터에서 판정하는 이유는 등록이 DI 보다 먼저 일어나기 때문이다.
   * `ConfigService` 를 쓸 수 없어 `process.env` 를 직접 본다 — `app.module.ts` 의
   * `ignoreEnvFile` 이 같은 이유로 같은 모양이다. **이게 없으면 e2e 가 하필 정오에 돌 때
   * 테스트 DB 에 줄이 생긴다.**
   */
  @Cron(`0 ${COLLECT_HOUR_KST} * * *`, {
    name: 'pregame-collect',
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
   * **`await` 하지 않는다.** 한 회차가 경기 수 × 수십 초라, 기다리면 그동안 HTTP 서버가
   * 뜨지 않는다. `charge-mint` 등은 틱이 짧아 기다리지만 여기는 성격이 다르다. 종료는
   * `onModuleDestroy` 가 받아 준다.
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
      // 구별되지 않는다.** `empty` 는 넘기지 않는다 — 그건 실패가 아니라 *"AI 는 답했는데
      // 최근 전적이 없더라"* 이고, 둘을 뭉치면 -549 가 갈라 놓은 것을 도로 합치는 셈이다.
      this.status.recordSuccess('pregameCollect', result.failed);
      // empty 를 조건에 넣지 않으면 그날 경기가 전부 빈 응답인 회차에 스케줄러가
      // 아무 말도 없이 끝난다 (S15P21A503-549). failed 로 뭉치지 않는 이유도 같다 —
      // "AI 가 불통이었다" 와 "AI 는 답했는데 최근 전적이 없더라" 는 다른 사건이다.
      if (result.collected > 0 || result.failed > 0 || result.empty > 0) {
        this.logger.log(
          `경기 사전 정보 수집 — collected=${result.collected} ` +
            `failed=${result.failed} empty=${result.empty}`,
        );
      }
    } catch (error) {
      this.status.recordFailure('pregameCollect');
      this.logger.error(
        '경기 사전 정보 수집 실패',
        error instanceof Error ? error.stack : String(error),
      );
    } finally {
      this.isRunning = false;
    }
  }
}

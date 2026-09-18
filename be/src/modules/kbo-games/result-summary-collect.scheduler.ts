/**
 * @file ResultSummaryCollectScheduler
 * @description 경기 결과 요약 수집 처리기를 매일 자정(KST)에 실행하고, 부팅 시 지나간 몫을 보충하는 스케줄러.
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
import { RESULT_SUMMARY_COLLECT_HOUR_KST } from './kbo-games.constants';
import { ResultSummaryCollectWorker } from './result-summary-collect.worker';

/**
 * 경기 결과 요약 수집 스케줄러 (S15P21A503-494).
 *
 * `ScheduleCollectScheduler`(-490) · `PregameCollectScheduler`(-504)와 같은 모양이다 —
 * cron + 부팅 보충 실행 + 중복 진입 차단. 그쪽 주석이 이 패턴을 왜 골랐는지 설명하므로
 * 여기서 되풀이하지 않고 **다른 점만** 적는다.
 *
 * ## 앞의 둘과 다른 점
 *
 * | | 일정(-490) · 사전 정보(-504) | 결과 요약(이 파일) |
 * |---|---|---|
 * | 대상 | **오늘** 경기 | **어제** 경기 |
 * | 워커의 시각 게이트 | 있다 (`kstHour(now) < 기준시`) | **없다** |
 *
 * 게이트가 없는 이유가 대상 차이에서 나온다. 저 둘은 대상이 오늘이라 *"지금 수집해도 되나"*
 * 가 성립하지만(정오 전에 받으면 전날 뉴스가 굳는다), **이 잡의 대상은 어제라 언제 불러도
 * 이미 끝난 날이다.** 그래서 보충 실행이 09시에 일어나든 15시에 일어나든 같은 날을 본다.
 *
 * ## 부팅 보충 실행은 회차 안의 재시도와 다른 것을 막는다
 *
 * 워커는 AI 호출 실패를 **같은 회차 안에서** 다시 시도한다(S15P21A503-546). 그것으로도
 * 못 막는 것이 **회차 자체가 일어나지 않은 날**이다 — 자정에 서버가 내려가 있으면 부를
 * 코드가 없어 재시도할 것도 없고, 대상이 "어제" 라 다음 자정은 다른 날을 본다. 보충 실행이
 * 없으면 **그날 요약이 영구히 없다.**
 *
 * 보충 실행이 대상도 호출 횟수도 늘리지 않는다. 후보 조건이 *"요약이 없는 경기"* 라
 * 채워진 뒤에는 후보 0건으로 끝나고 AI 를 아예 부르지 않는다.
 */
@Injectable()
export class ResultSummaryCollectScheduler
  implements OnModuleInit, OnModuleDestroy
{
  private readonly logger = new Logger(ResultSummaryCollectScheduler.name);
  /** 현재 실행 중인 회차 (종료 대기용) */
  private inFlight: Promise<void> = Promise.resolve();
  /** 중복 진입 차단. 부팅 보충 실행과 cron 발화가 겹칠 수 있다. */
  private isRunning = false;

  constructor(
    private readonly worker: ResultSummaryCollectWorker,
    private readonly config: ConfigService<Env, true>,
    private readonly status: WorkerStatusStore,
  ) {}

  /**
   * 매일 KST 자정 발화.
   *
   * `disabled` 를 데코레이터에서 판정하는 이유는 등록이 DI 보다 먼저 일어나기 때문이다.
   * `ConfigService` 를 쓸 수 없어 `process.env` 를 직접 본다 — 형제 스케줄러들과 같은 모양이다.
   */
  @Cron(`0 ${RESULT_SUMMARY_COLLECT_HOUR_KST} * * *`, {
    name: 'result-summary-collect',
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
   * **`await` 하지 않는다.** AI 서버가 안 떠 있으면 타임아웃을 부팅 경로에서 그대로 먹고,
   * 한 회차가 경기마다 수 초씩이라 그 대기가 길다.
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
      // 🔴 **로그 조건문 밖이다** (S15P21A503-614). 기록까지 아래 조건에 묶으면
      // *"0건으로 정상 종료"* 가 흔적을 안 남겨 **안 돈 것과 구별되지 않는다.**
      this.status.recordSuccess('resultSummaryCollect', result.failed);
      if (result.collected > 0 || result.skipped > 0 || result.failed > 0) {
        this.logger.log(
          `경기 결과 요약 수집 — collected=${result.collected} ` +
            `skipped=${result.skipped} failed=${result.failed}`,
        );
      }
    } catch (error) {
      // 일정 호출이 실패해 회차를 통째로 포기한 경우가 여기로 온다.
      this.status.recordFailure('resultSummaryCollect');
      this.logger.error(
        '경기 결과 요약 수집 실패',
        error instanceof Error ? error.stack : String(error),
      );
    } finally {
      this.isRunning = false;
    }
  }
}

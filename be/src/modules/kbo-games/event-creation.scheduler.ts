/**
 * @file EventCreationScheduler
 * @description 베팅 이벤트 생성 처리기를 5분마다 실행하는 스케줄러.
 */

import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { WorkerStatusStore } from '../../common/observability/worker-status.store';
import { EventCreationWorker } from './event-creation.worker';
import { EVENT_CREATION_POLL_CRON } from './kbo-games.constants';

/**
 * 베팅 이벤트 생성 스케줄러 (S15P21A503-491).
 *
 * ## 형제 스케줄러(`PregameCollectScheduler`)보다 짧은 이유
 *
 * 그쪽은 **부팅 보충 실행**이 있다 — 하루 한 번 정오에 도는 잡이라 그 시각에 서버가 내려가
 * 있으면 그날 몫을 통째로 잃는다. 그래서 부팅 때 한 번 더 부르고, 그 호출이 cron 발화와
 * 겹칠 수 있어 중복 진입 차단과 종료 대기가 따라붙는다.
 *
 * 이쪽은 5분 주기라 **부팅 직후 늦어도 5분이면 첫 회차가 돈다.** 6시간 리드타임에 5분은
 * 의미가 없으므로 보충 실행을 두지 않고, 그러면 진입 지점이 cron 하나뿐이라
 * `waitForCompletion` 이 겹침을 막아 준다. 차단 장치도 필요 없다.
 *
 * 한 회차가 길어질 수 있다는 점은 같다 — 사전 정보가 없는 경기가 섞이면 AI 호출이 경기당
 * 수십 초다. `waitForCompletion: true` 가 그동안 다음 발화를 미룬다.
 */
@Injectable()
export class EventCreationScheduler {
  private readonly logger = new Logger(EventCreationScheduler.name);

  constructor(
    private readonly worker: EventCreationWorker,
    private readonly status: WorkerStatusStore,
  ) {}

  /**
   * 5분마다 발화.
   *
   * `disabled` 를 데코레이터에서 판정하는 이유는 등록이 DI 보다 먼저 일어나기 때문이다.
   * `ConfigService` 를 쓸 수 없어 `process.env` 를 직접 본다 — `PregameCollectScheduler` 가
   * 같은 이유로 같은 모양이다. **이게 없으면 e2e 가 도는 중에 테스트 DB 로 대기 줄이
   * 들어가고, 체인에 트랜잭션까지 나간다.**
   */
  @Cron(EVENT_CREATION_POLL_CRON, {
    name: 'event-creation',
    waitForCompletion: true,
    disabled: process.env.NODE_ENV === 'test',
  })
  async handleCron(): Promise<void> {
    try {
      const result = await this.worker.runOnce();
      // 🔴 **아래 로그 조건문 밖이다** (S15P21A503-614). 기록까지 그 조건에 묶으면
      // *"0건으로 정상 종료"* 가 흔적을 안 남겨 **안 돈 것과 구별되지 않는다.**
      this.status.recordSuccess('eventCreation', result.failed);
      // 실제로 무언가 한 회차만 남긴다. 5분마다 "0건" 을 적으면 로그가 그걸로 덮인다.
      if (result.created > 0 || result.failed > 0) {
        this.logger.log(
          `베팅 이벤트 생성 — created=${result.created} failed=${result.failed}`,
        );
      }
    } catch (error) {
      this.status.recordFailure('eventCreation');
      // 다음 발화를 살린다. 워커가 경기마다 잡으므로 여기까지 오는 것은 후보 조회나
      // 관리자 조회가 통째로 실패한 경우다.
      this.logger.error(
        '베팅 이벤트 생성 실패',
        error instanceof Error ? error.stack : String(error),
      );
    }
  }
}

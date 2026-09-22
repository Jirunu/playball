/**
 * @file worker-status.store.ts
 * @description 경기 정보 워커 4종의 회차 결과와 프로세스 기동 시각을 프로세스 메모리에 들고 있는 보관소.
 */

import { Injectable } from '@nestjs/common';

/**
 * 상태를 따로 세는 워커.
 *
 * `KboGamesModule` 의 스케줄러 4종과 1:1 이다. 값은 `@Cron` 이름(`schedule-collect` …)이
 * 아니라 **응답에 그대로 나갈 키**라 camelCase 다 (`docs/api_convention.md` 필드명 규칙).
 */
export type WorkerKey =
  | 'scheduleCollect'
  | 'pregameCollect'
  | 'eventCreation'
  | 'resultSummaryCollect';

/** 어느 시점의 워커 하나를 통째로 떠낸 값 */
export interface WorkerStatusSnapshot {
  /** 마지막으로 회차가 끝난 시각. 성공·실패를 가리지 않는다. 한 번도 안 돌았으면 `null` */
  lastRunAt: Date | null;
  /** 예외 없이 끝난 회차 수 (기동 이후 누계) */
  successCount: number;
  /** 예외로 끝난 회차 수 (기동 이후 누계) */
  failureCount: number;
  /** 연속 실패 회차 수. 성공 한 번이 0 으로 되돌린다 */
  consecutiveFailures: number;
  /**
   * 마지막 회차가 **저장하지 못한 경기 수**. 모르면 `null`.
   *
   * 🔴 **회차 성공/실패와 다른 층이다.** 워커는 *"한 경기의 실패가 나머지를 막지 않는다"*
   * 는 정책이라 경기 단위 실패를 **삼키고** 회차는 성공으로 끝난다. 이 숫자가 없으면
   * *"돌긴 돌았는데 그날 경기 전부가 AI 실패"* 가 성공과 구별되지 않는다 — 화면이 비는
   * 가장 흔한 경로가 통째로 안 보인다.
   *
   * `null` 인 경우가 둘이고, 둘 다 *"0 건 실패"* 가 아니라 *"모른다"* 다.
   *
   * | 언제 | 뜻 |
   * |---|---|
   * | `scheduleCollect` 는 항상 | 그 워커의 결과에 실패 칸이 없다 (`saved`/`skipped` 뿐) |
   * | 회차가 예외로 끝났을 때 | 세다 말았다 — 남은 경기를 돌지도 못했다 |
   */
  lastRunFailedItems: number | null;
}

/** 워커 전부를 한 번에 떠낸 값 */
export type WorkerStatusSnapshots = Record<WorkerKey, WorkerStatusSnapshot>;

/** 아직 한 번도 안 돈 워커의 상태. 🔴 시각은 `null`, 건수는 0 이다 */
function neverRan(): WorkerStatusSnapshot {
  return {
    lastRunAt: null,
    successCount: 0,
    failureCount: 0,
    consecutiveFailures: 0,
    lastRunFailedItems: null,
  };
}

/**
 * 경기 정보 워커가 **쓰고** 헬스체크가 **읽는** 상태 보관소 (S15P21A503-614).
 *
 * {@link IndexerStatusStore} 와 같은 자리·같은 방식이다 — 그 파일이 *왜 `common/` 인지*,
 * *왜 메모리인지*, *왜 {@link ObservabilityModule} 로만 주입받아야 하는지*를 설명하므로
 * 여기서 되풀이하지 않고 **이 보관소에만 있는 것**을 적는다.
 *
 * ## 왜 워커의 결과 타입을 그대로 들고 있지 않나
 *
 * 네 워커의 `runOnce()` 결과가 전부 다르고(`{saved,skipped}` · `{collected,failed,empty}` ·
 * `{created,failed}` · `{collected,skipped,failed}`) **지금도 바뀐다** — S15P21A503-549 가
 * 바로 지난주 `PregameCollectResult` 에 `empty` 를 더했다. 그것을 그대로 실으면 워커 내부
 * 사정이 바뀔 때마다 **공개 응답 스키마가 흔들린다.** 회차 단위로 평평하게 눕히고, 항목
 * 실패만 숫자 하나로 받는다.
 *
 * ## 왜 기동 시각이 여기 있나
 *
 * `successCount` 는 **누계**라 언제부터 센 것인지 모르면 해석할 수 없는 숫자다. 기준 시각과
 * 건수를 떼어 두면 읽는 쪽이 둘을 맞춰 볼 방법이 없어, 같은 보관소가 함께 답한다.
 */
@Injectable()
export class WorkerStatusStore {
  /**
   * 프로세스가 뜬 시각. {@link successCount} 누계의 기준점이다.
   *
   * 🔴 **한 번 계산해 고정한다.** 요청마다 `Date.now() - process.uptime()` 을 다시 계산하면
   * 같은 프로세스인데 값이 ms 단위로 흔들려 *"재시작했나"* 를 못 읽는다. DI 시각(`new Date()`)
   * 을 쓰지 않는 것은 그게 **프로세스가 아니라 모듈**이 뜬 시각이기 때문이다.
   */
  readonly startedAt = new Date(Date.now() - process.uptime() * 1000);

  /**
   * 워커별 현재 상태.
   *
   * 기록할 때마다 **객체를 통째로 갈아 끼운다.** 그래야 {@link snapshot} 이 얕은 복사만으로도
   * 안전하다 — 안에 든 객체는 아무도 고치지 않는다.
   */
  private states: WorkerStatusSnapshots = {
    scheduleCollect: neverRan(),
    pregameCollect: neverRan(),
    eventCreation: neverRan(),
    resultSummaryCollect: neverRan(),
  };

  /**
   * 회차가 예외 없이 끝났다.
   *
   * @param key 어느 워커인가
   * @param failedItems 그 회차가 저장하지 못한 경기 수. **세지 않는 워커는 넘기지 않는다**
   *   (`scheduleCollect`). 0 을 넘기는 것과 뜻이 다르다 — `null` 은 *"모른다"* 다
   */
  recordSuccess(key: WorkerKey, failedItems: number | null = null): void {
    const previous = this.states[key];

    this.states = {
      ...this.states,
      [key]: {
        lastRunAt: new Date(),
        successCount: previous.successCount + 1,
        failureCount: previous.failureCount,
        // 🔴 성공 한 번이 연쇄를 끊는다. 누적만 하면 *"예전에 몇 번 실패했나"* 를 세게
        // 되는데, 운영이 알고 싶은 것은 *"지금 계속 실패 중인가"* 다.
        consecutiveFailures: 0,
        lastRunFailedItems: failedItems,
      },
    };
  }

  /**
   * 회차가 예외로 끝났다.
   *
   * 🔴 **`lastRunFailedItems` 를 지난 회차 값으로 남겨 두지 않는다.** 이번 회차는 세다
   * 말았으므로 그 숫자는 *이번* 회차에 대해 아무 말도 하지 않는다. 남겨 두면 **끝난 지
   * 오래된 숫자를 지금 상태로 읽는다.**
   *
   * @param key 어느 워커인가
   */
  recordFailure(key: WorkerKey): void {
    const previous = this.states[key];

    this.states = {
      ...this.states,
      [key]: {
        lastRunAt: new Date(),
        successCount: previous.successCount,
        failureCount: previous.failureCount + 1,
        consecutiveFailures: previous.consecutiveFailures + 1,
        lastRunFailedItems: null,
      },
    };
  }

  /** 지금 상태를 떠낸다. 호출자가 값을 바꿔도 보관소에 영향이 없다 */
  snapshot(): WorkerStatusSnapshots {
    return { ...this.states };
  }
}

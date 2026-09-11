/**
 * @file indexer-status.store.ts
 * @description 인덱서 틱의 마지막 관측값과 연속 실패 횟수를 프로세스 메모리에 들고 있는 보관소.
 */

import { Injectable } from '@nestjs/common';

/** 어느 시점의 인덱서 상태를 통째로 떠낸 값 */
export interface IndexerStatusSnapshot {
  /** 마지막 틱이 관측한 안전 블록(safeHead). 아직 한 번도 안 돌았으면 `null` */
  lastSafeHead: bigint | null;
  /** 마지막으로 틱이 돈 시각. 성공·실패를 가리지 않는다 */
  lastTickAt: Date | null;
  /** 연속 실패 횟수. 성공 한 번이 0 으로 되돌린다 */
  consecutiveFailures: number;
}

/**
 * 인덱서가 **쓰고** 헬스체크가 **읽는** 상태 보관소 (S15P21A503-457).
 *
 * ## 왜 이 파일이 `common/` 에 있나
 *
 * 인덱서 지연을 밖에서 보려면 `indexer/` 의 값과 `common/health/` 의 응답이 만나야 하는데,
 * 둘을 직접 잇는 방법은 모두 방향이 나쁘다.
 *
 * | 방법 | 문제 |
 * |---|---|
 * | health 가 `IndexerScheduler` 를 주입 | **층이 뒤집힌다** — `common` 은 모두가 쓰는 바닥인데 그것이 `indexer` 를 알게 된다 |
 * | `indexer_cursors` 에 컬럼 추가 | 🔴 **DB 가 죽었을 때 실패를 못 센다** — 정작 세야 할 상황이다 |
 * | **이 파일** | `indexer → common`(정방향) · `health → common`(같은 층) |
 *
 * ## 왜 메모리인가
 *
 * *"연속 실패 횟수"* 는 본질적으로 런타임 값이다. 프로세스를 다시 띄우면 0 이 맞다 —
 * 재시작 전의 실패를 이어 세면 *"지금 계속 실패 중인가"* 를 답하지 못한다.
 *
 * ⚠️ **{@link ObservabilityModule} 을 통해서만 주입받아라.** 양쪽에 따로 `providers` 로
 * 넣으면 서로 다른 인스턴스가 생겨 **health 가 인덱서의 기록을 영원히 못 본다** — 오류도
 * 나지 않고 그냥 `null` 만 나온다.
 */
@Injectable()
export class IndexerStatusStore {
  private lastSafeHead: bigint | null = null;
  private lastTickAt: Date | null = null;
  private consecutiveFailures = 0;

  /**
   * 틱이 끝까지 돌았다. 관측한 안전 블록을 남기고 실패 연쇄를 끊는다.
   *
   * @param safeHead 이번 틱이 기준으로 삼은 안전 블록 번호
   */
  recordSuccess(safeHead: bigint): void {
    this.lastSafeHead = safeHead;
    this.lastTickAt = new Date();
    this.consecutiveFailures = 0;
  }

  /**
   * 틱이 예외로 끝났다.
   *
   * 🔴 **`lastSafeHead` 를 지우지 않는다.** 실패했다고 *"체인 머리를 모른다"* 가 되는 것은
   * 아니다 — 마지막으로 알았던 머리를 유지해야 그 사이 벌어진 격차가 계속 보인다. 지우면
   * 정지가 길어질수록 `lag` 이 `null` 이 되어 **가장 필요한 순간에 숫자가 사라진다.**
   */
  recordFailure(): void {
    this.lastTickAt = new Date();
    this.consecutiveFailures += 1;
  }

  /** 지금 상태를 떠낸다. 호출자가 값을 바꿔도 보관소에 영향이 없다 */
  snapshot(): IndexerStatusSnapshot {
    return {
      lastSafeHead: this.lastSafeHead,
      lastTickAt: this.lastTickAt,
      consecutiveFailures: this.consecutiveFailures,
    };
  }
}

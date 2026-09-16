/**
 * @file indexer-status.store.ts
 * @description 인덱서 틱의 마지막 관측값과 연속 실패 횟수를 프로세스 메모리에 들고 있는 보관소.
 */

import { Injectable } from '@nestjs/common';

/** 어느 시점의 인덱서 상태를 통째로 떠낸 값 */
export interface IndexerStatusSnapshot {
  /** 마지막 틱이 관측한 안전 블록(safeHead). 아직 한 번도 안 돌았으면 `null` */
  lastSafeHead: bigint | null;
  /**
   * 마지막 틱이 관측한 체인 머리(`latest`). 아직 한 번도 안 돌았으면 `null`
   * (S15P21A503-596).
   *
   * 🔴 **`lastSafeHead` 와 갱신 시점이 다르다.** 머리는 틱이 `latest` 를 읽자마자,
   * 안전 블록은 틱이 끝까지 성공해야 남는다. 그 차이가 이 값의 존재 이유다 — 태그가
   * 멈춰 `lastSafeHead` 가 굳어 있는 동안에도 머리는 계속 전진하므로 격차가 벌어진다.
   */
  lastChainHead: bigint | null;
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
  private lastChainHead: bigint | null = null;
  private lastTickAt: Date | null = null;
  private consecutiveFailures = 0;

  /**
   * 틱이 체인 머리를 읽었다 (S15P21A503-596).
   *
   * ## 왜 `recordSuccess` 와 따로인가
   *
   * 🔴 **머리를 읽은 것은 틱의 성공이 아니다.** `finalized` 태그가 `UNKNOWN` 이면 틱은
   * 머리만 알고 그대로 빠져나간다 — 그때 `recordSuccess` 를 부르면 두 가지가 망가진다.
   *
   * | | |
   * |---|---|
   * | `consecutiveFailures` 가 0 이 된다 | *"계속 실패 중인가"* 의 답이 틀린다 |
   * | `lastSafeHead` 가 덮인다 | 멈춘 경계가 지워져 **격차가 안 보인다** — 정작 봐야 할 때 |
   *
   * ## 🔴 `lastTickAt` 은 갱신한다
   *
   * 그 값의 정의가 *"성공·실패를 가리지 않고 틱이 돈 시각"* 이다. 머리를 정상 조회했다면
   * **폴링 루프는 명백히 살아 있다.** 갱신하지 않으면 태그만 멈춘 상황이 *"루프 자체가
   * 죽었다"* 로 읽혀(DTO 설명이 그렇게 말한다) 사람이 프로세스를 재시작하러 간다 —
   * 문제는 노드에 있는데.
   *
   * @param chainHead 이번 틱이 읽은 `latest` 블록 번호
   */
  recordChainHead(chainHead: bigint): void {
    this.lastChainHead = chainHead;
    this.lastTickAt = new Date();
  }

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
      lastChainHead: this.lastChainHead,
      lastTickAt: this.lastTickAt,
      consecutiveFailures: this.consecutiveFailures,
    };
  }
}

import { WorkerStatusStore } from './worker-status.store';

/**
 * 보관소 자체는 숫자 몇 개라 로직이 거의 없다. 그런데 **어느 값이 언제 지워지고 언제
 * 남는가**가 이 티켓의 요점이라 그 규칙만 못 박는다 (S15P21A503-614).
 */
describe('WorkerStatusStore', () => {
  let store: WorkerStatusStore;

  beforeEach(() => {
    store = new WorkerStatusStore();
  });

  /**
   * 🔴 **처음에는 "안 돌았다" 다.** 시각을 기동 시각으로 채우거나 건수를 0 이 아닌 값으로
   * 두면 *"한 번도 안 돈 워커"* 와 *"돌았는데 아무 일도 없던 워커"* 가 같아 보인다 —
   * 이 티켓이 갈라 놓으려는 바로 그 둘이다.
   */
  it('처음에는 네 워커 전부 실행 기록이 없다', () => {
    const snapshot = store.snapshot();

    expect(Object.keys(snapshot)).toEqual([
      'scheduleCollect',
      'pregameCollect',
      'eventCreation',
      'resultSummaryCollect',
    ]);
    for (const status of Object.values(snapshot)) {
      expect(status).toEqual({
        lastRunAt: null,
        successCount: 0,
        failureCount: 0,
        consecutiveFailures: 0,
        lastRunFailedItems: null,
      });
    }
  });

  it('성공을 기록하면 시각과 건수가 남는다', () => {
    store.recordSuccess('pregameCollect', 3);

    expect(store.snapshot().pregameCollect).toEqual({
      lastRunAt: expect.any(Date) as Date,
      successCount: 1,
      failureCount: 0,
      consecutiveFailures: 0,
      lastRunFailedItems: 3,
    });
  });

  /**
   * 🔴 **항목 수를 안 넘기면 0 이 아니라 `null` 이다.** `scheduleCollect` 는 결과에 실패
   * 칸이 아예 없는데, 그것을 0 으로 적으면 *"한 건도 실패 안 했다"* 는 **하지 않은 말**이 된다.
   */
  it('항목 수를 넘기지 않은 워커는 null 로 남는다', () => {
    store.recordSuccess('scheduleCollect');

    expect(store.snapshot().scheduleCollect.lastRunFailedItems).toBeNull();
  });

  it('실패가 누적된다', () => {
    store.recordFailure('eventCreation');
    store.recordFailure('eventCreation');
    store.recordFailure('eventCreation');

    const status = store.snapshot().eventCreation;
    expect(status.failureCount).toBe(3);
    expect(status.consecutiveFailures).toBe(3);
    expect(status.successCount).toBe(0);
  });

  /**
   * 🔴 **성공 한 번이 연쇄를 끊는다.** 누적만 하면 *"예전에 몇 번 실패했나"* 를 세게 되는데,
   * 운영이 알고 싶은 것은 *"지금 계속 실패 중인가"* 다. 누계(`failureCount`)는 그대로 둔다 —
   * 그건 기동 이후 몇 번 터졌는지를 답하는 다른 질문이다.
   */
  it('성공하면 연속 실패만 0 으로 돌아가고 누계는 남는다', () => {
    store.recordFailure('eventCreation');
    store.recordFailure('eventCreation');

    store.recordSuccess('eventCreation', 0);

    const status = store.snapshot().eventCreation;
    expect(status.consecutiveFailures).toBe(0);
    expect(status.failureCount).toBe(2);
    expect(status.successCount).toBe(1);
  });

  /**
   * 🔴 **실패한 회차는 항목 수를 지운다.**
   *
   * 회차가 통째로 터졌으면 경기를 세다 말았거나 아예 못 돌았다. 지난 회차의 숫자를 남겨
   * 두면 **끝난 지 오래된 값을 지금 상태로 읽는다** — `lastRunFailedItems` 의 뜻이
   * *"마지막 회차"* 이기 때문이다.
   */
  it('실패하면 지난 회차의 항목 수가 남지 않는다', () => {
    store.recordSuccess('resultSummaryCollect', 5);

    store.recordFailure('resultSummaryCollect');

    expect(store.snapshot().resultSummaryCollect.lastRunFailedItems).toBeNull();
  });

  /**
   * 🔴 **한 워커의 실패가 다른 워커를 건드리지 않는다.** 워커별로 갈라 보는 것이 이 티켓의
   * 목적이라, 여기가 섞이면 *"어느 잡이 멈췄나"* 에 답하지 못한다.
   */
  it('워커끼리 상태가 섞이지 않는다', () => {
    store.recordFailure('scheduleCollect');
    store.recordSuccess('pregameCollect', 0);

    const snapshot = store.snapshot();
    expect(snapshot.scheduleCollect.failureCount).toBe(1);
    expect(snapshot.pregameCollect.failureCount).toBe(0);
    expect(snapshot.pregameCollect.successCount).toBe(1);
    expect(snapshot.eventCreation.lastRunAt).toBeNull();
  });

  /** 떠낸 값을 호출자가 고쳐도 보관소가 따라 바뀌지 않는다. */
  it('스냅샷은 보관소와 분리돼 있다', () => {
    const before = store.snapshot();
    store.recordSuccess('eventCreation', 1);

    expect(before.eventCreation.successCount).toBe(0);
    expect(store.snapshot().eventCreation.successCount).toBe(1);
  });

  /**
   * 🔴 **기동 시각은 프로세스의 것이고 고정이다.** 건수가 누계라 기준점이 흔들리면
   * 해석할 수 없고, 값이 매번 달라지면 *"재시작했나"* 를 못 읽는다.
   */
  it('기동 시각은 과거의 한 시점으로 고정된다', () => {
    const { startedAt } = store;

    expect(startedAt.getTime()).toBeLessThanOrEqual(Date.now());
    expect(store.startedAt).toBe(startedAt);
  });
});

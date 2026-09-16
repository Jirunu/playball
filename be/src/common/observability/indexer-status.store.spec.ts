import { IndexerStatusStore } from './indexer-status.store';

/**
 * 보관소 자체는 필드 셋뿐이라 로직이 거의 없다. 그런데 **어느 값이 언제 지워지는가**가
 * 이 티켓의 요점이라 그 규칙만 못 박는다 (S15P21A503-457).
 */
describe('IndexerStatusStore', () => {
  let store: IndexerStatusStore;

  beforeEach(() => {
    store = new IndexerStatusStore();
  });

  /**
   * 🔴 **처음에는 전부 "모른다" 다.** 부팅 직후 `safeHead` 를 0 으로 두면 헬스체크의
   * `lag` 이 0 으로 계산되어 *"따라잡았다"* 로 보인다 — 아직 아무것도 안 읽었는데.
   */
  it('처음에는 관측값이 없고 실패도 0 이다', () => {
    expect(store.snapshot()).toEqual({
      lastSafeHead: null,
      lastChainHead: null,
      lastTickAt: null,
      consecutiveFailures: 0,
    });
  });

  it('성공을 기록하면 safeHead 와 시각이 남는다', () => {
    store.recordSuccess(1250n);

    const snapshot = store.snapshot();
    expect(snapshot.lastSafeHead).toBe(1250n);
    expect(snapshot.lastTickAt).toBeInstanceOf(Date);
    expect(snapshot.consecutiveFailures).toBe(0);
  });

  it('실패가 누적된다', () => {
    store.recordFailure();
    store.recordFailure();
    store.recordFailure();

    expect(store.snapshot().consecutiveFailures).toBe(3);
  });

  /**
   * 🔴 **성공 한 번이 연쇄를 끊는다.** 누적만 하면 *"예전에 몇 번 실패했나"* 를 세게 되는데,
   * 운영이 알고 싶은 것은 *"지금 계속 실패 중인가"* 다.
   */
  it('성공하면 실패 연쇄가 0 으로 돌아간다', () => {
    store.recordFailure();
    store.recordFailure();

    store.recordSuccess(10n);

    expect(store.snapshot().consecutiveFailures).toBe(0);
  });

  /**
   * 🔴 **실패는 `safeHead` 를 지우지 않는다.**
   *
   * 실패했다고 *"체인 머리를 모른다"* 가 되는 것은 아니다. 지우면 정지가 길어질수록
   * `lag` 이 `null` 이 되어 **가장 필요한 순간에 격차가 사라진다** — 인덱서가 멈춘 채
   * 시간이 갈수록 헬스체크가 더 조용해지는 셈이다.
   */
  it('🔴 실패해도 마지막으로 알던 safeHead 를 유지한다', () => {
    store.recordSuccess(1250n);

    store.recordFailure();
    store.recordFailure();

    const snapshot = store.snapshot();
    expect(snapshot.lastSafeHead).toBe(1250n);
    expect(snapshot.consecutiveFailures).toBe(2);
  });

  it('실패도 마지막 틱 시각을 갱신한다 — 루프가 살아 있다는 증거다', () => {
    store.recordFailure();

    expect(store.snapshot().lastTickAt).toBeInstanceOf(Date);
  });
});

/**
 * 🔴 **체인 머리를 따로 기록한다** (S15P21A503-596).
 *
 * `safeHead` 는 `finalized` 태그다(509). 태그가 멈추면 인덱싱 전체가 멈추는데 커서가 그
 * 멈춘 경계를 따라잡아 `/health` 의 `lag` 은 **0** 이 된다 — 가장 건강한 숫자와 완전한
 * 정지가 같은 값으로 보인다. 정체를 보려면 머리를 따로 들고 있어야 한다.
 */
describe('IndexerStatusStore — 체인 머리 (S15P21A503-596)', () => {
  let store: IndexerStatusStore;

  beforeEach(() => {
    store = new IndexerStatusStore();
  });

  it('머리를 기록하면 스냅샷에 남는다', () => {
    store.recordChainHead(1266n);

    expect(store.snapshot().lastChainHead).toBe(1266n);
  });

  /**
   * 🔴 **`lastTickAt` 은 갱신한다.** 그 값의 정의가 *"성공·실패를 가리지 않고 틱이 돈
   * 시각"* 이고, 머리를 정상 조회했다면 폴링 루프는 명백히 살아 있다. 갱신하지 않으면
   * 태그만 멈춘 상황이 *"루프 자체가 죽었다"* 로 읽혀 엉뚱한 곳을 고치러 간다.
   */
  it('🔴 lastTickAt 을 갱신한다 — 루프가 살아 있다는 증거다', () => {
    store.recordChainHead(1266n);

    expect(store.snapshot().lastTickAt).toBeInstanceOf(Date);
  });

  /**
   * 🔴 **머리를 읽은 것은 틱의 성공이 아니다.**
   *
   * 태그가 `UNKNOWN` 인 틱은 머리만 알고 빠져나간다. 그때 실패 연쇄가 끊기면
   * *"계속 실패 중인가"* 의 답이 틀린다.
   */
  it('🔴 실패 연쇄를 끊지 않는다', () => {
    store.recordFailure();
    store.recordFailure();

    store.recordChainHead(1266n);

    expect(store.snapshot().consecutiveFailures).toBe(2);
  });

  /**
   * 🔴 **멈춘 경계를 지우면 격차가 사라진다.**
   *
   * `lastSafeHead` 를 덮으면 태그가 멈춘 동안 격차가 계속 0 으로 보인다 — 정작 봐야 할
   * 때 숫자가 없어진다.
   */
  it('🔴 lastSafeHead 를 건드리지 않는다', () => {
    store.recordSuccess(1250n);

    store.recordChainHead(1266n);
    store.recordChainHead(1280n);

    expect(store.snapshot().lastSafeHead).toBe(1250n);
    expect(store.snapshot().lastChainHead).toBe(1280n);
  });

  it('성공 기록은 머리를 건드리지 않는다', () => {
    store.recordChainHead(1266n);

    store.recordSuccess(1250n);

    // 둘은 서로 독립이다 — 갱신 시점이 다른 것이 이 설계의 요점이다.
    expect(store.snapshot().lastChainHead).toBe(1266n);
    expect(store.snapshot().lastSafeHead).toBe(1250n);
  });
});

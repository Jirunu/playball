import type { PrismaService } from '../prisma/prisma.service';
import { IndexerStatusStore } from '../observability/indexer-status.store';
import { WorkerStatusStore } from '../observability/worker-status.store';
import { HealthController } from './health.controller';

/**
 * 헬스체크의 인덱서 지표 조립 (S15P21A503-457).
 *
 * ## 유닛으로 볼 것과 e2e 로 볼 것
 *
 * 여기서는 **스냅샷과 커서를 어떻게 숫자로 만드는가**만 본다 — 특히 *"모르면 null"* 규칙과
 * 가장 뒤처진 커서를 고르는 조회 모양이다. 세 조각이 한 프로세스에서 **같은 인스턴스를
 * 공유하는가**는 목으로 확인할 수 없어 `test/health.e2e-spec.ts` 가 맡는다.
 */
/**
 * `@SkipThrottle()` 이 남기는 메타데이터 키 (S15P21A503-483).
 *
 * `@nestjs/throttler` 가 `THROTTLER_SKIP + <묶음 이름>` 으로 정의한다
 * (`throttler.decorator.js` 의 `SkipThrottle`). 인자 없이 쓰면 이름이 `default` 다.
 *
 * ⚠️ **상수를 import 하지 않고 문자열로 적는다.** 패키지가 그 상수를 런타임 엔트리로
 * 내보내지 않아 `undefined` 가 되고, 그러면 키가 `"undefineddefault"` 가 되어 **조회가
 * 조용히 빗나간다** — 단정이 통과하는 것이 아니라 늘 실패해서 알아챘다.
 */
const SKIP_METADATA_KEY = 'THROTTLER:SKIPdefault';

describe('HealthController', () => {
  const findFirst = jest.fn();

  function build() {
    findFirst.mockReset().mockResolvedValue(null);
    const prisma = {
      indexerCursor: { findFirst },
    } as unknown as PrismaService;
    const status = new IndexerStatusStore();
    const workers = new WorkerStatusStore();

    return {
      controller: new HealthController(prisma, status, workers),
      status,
      workers,
    };
  }

  /**
   * 🔴 **레이트리밋에서 빠져 있는가** (S15P21A503-483).
   *
   * 모니터링·로드밸런서가 주기적으로 부르는 자리라, 상한이 걸리면 **457 이 만든 관측
   * 수단이 막힌다** — 인덱서가 멈춘 것을 확인할 길이 사라진다.
   *
   * ⚠️ **e2e 로는 이것을 못 잡는다.** throttler 의 카운터가 라우트별이라 health 는 자기
   * 버킷을 쓰고, 다른 경로가 상한에 걸려도 health 는 어차피 통과한다 — `@SkipThrottle()`
   * 을 지워도 e2e 5건이 전부 통과했다(변이 실측). 그래서 **데코레이터가 붙어 있다는
   * 사실 자체**를 여기서 단정한다.
   */
  it('🔴 health 는 레이트리밋에서 제외돼 있다 (S15P21A503-483)', () => {
    // 키가 `THROTTLER_SKIP + <묶음 이름>` 이다 (`throttler.decorator.js`).
    // `@SkipThrottle()` 은 인자 없이 쓰면 `{ default: true }` 라 묶음 이름이 `default` 다.
    // 메서드 참조를 그대로 넘기면 `unbound-method` 에 걸린다. 여기서는 **부르지 않고
    // 메타데이터만** 읽으므로 `this` 가 필요 없다 — 디스크립터에서 꺼내 그 뜻을 드러낸다.
    const handler = Object.getOwnPropertyDescriptor(
      HealthController.prototype,
      'check',
    )?.value as object;

    expect(Reflect.getMetadata(SKIP_METADATA_KEY, handler)).toBe(true);
  });

  it('DB 질의가 성공하면 db 는 ok 다', async () => {
    const { controller } = build();

    expect((await controller.check()).db).toBe('ok');
  });

  /**
   * 🔴 **실행 기록이 없는 것과 실패한 것은 다른 상태다** (S15P21A503-614).
   *
   * 한 번도 안 돈 워커의 시각을 기동 시각으로 채우거나 건수를 지어내면, 밖에서
   * *"아예 안 돌았다"* 와 *"돌았는데 실패했다"* 를 구별할 수 없다 — 그 구별이 이 칸의
   * 존재 이유다.
   */
  it('🔴 기록이 없으면 워커 넷이 전부 "안 돌았다" 로 나간다', async () => {
    const { controller } = build();

    const { workers, startedAt } = await controller.check();

    expect(workers.scheduleCollect).toEqual({
      lastRunAt: null,
      successCount: 0,
      failureCount: 0,
      consecutiveFailures: 0,
      lastRunFailedItems: null,
    });
    expect(Object.keys(workers)).toHaveLength(4);
    // 건수의 기준점이라 없으면 누계를 해석할 수 없다.
    expect(startedAt).toEqual(expect.any(String));
  });

  it('보관소에 남은 회차 결과가 그대로 실린다', async () => {
    const { controller, workers: store } = build();
    store.recordSuccess('pregameCollect', 3);
    store.recordFailure('eventCreation');

    const { workers } = await controller.check();

    expect(workers.pregameCollect.successCount).toBe(1);
    expect(workers.pregameCollect.lastRunFailedItems).toBe(3);
    // Date 를 그대로 내보내지 않는다 — 응답 규약이 ISO 8601 문자열이다.
    expect(workers.pregameCollect.lastRunAt).toEqual(expect.any(String));
    expect(workers.eventCreation.consecutiveFailures).toBe(1);
    expect(workers.eventCreation.lastRunFailedItems).toBeNull();
  });

  /**
   * 🔴 **워커가 전부 실패해도 200 이다.** 컨테이너 헬스체크가 이 경로의 성공 여부만 보므로
   * (`infra/compose/compose.yml`), 여기서 던지면 **AI 서버 하나 때문에 API 컨테이너가
   * 롤백된다.**
   */
  it('🔴 워커가 전부 실패해도 응답은 그대로 만들어진다', async () => {
    const { controller, workers: store } = build();
    store.recordFailure('scheduleCollect');
    store.recordFailure('pregameCollect');
    store.recordFailure('eventCreation');
    store.recordFailure('resultSummaryCollect');

    const health = await controller.check();

    expect(health.db).toBe('ok');
    expect(health.workers.resultSummaryCollect.failureCount).toBe(1);
  });

  /**
   * 🔴 **워커 상태 때문에 DB 를 더 부르지 않는다** (완료 기준). 이 경로는 `@SkipThrottle`
   * 이라 모니터가 주기적으로 두드리는데, 질의를 더하면 그 빈도만큼 DB 로 간다.
   */
  it('🔴 DB 질의는 커서 조회 한 번뿐이다', async () => {
    const { controller, workers: store } = build();
    store.recordSuccess('scheduleCollect');

    await controller.check();

    expect(findFirst).toHaveBeenCalledTimes(1);
  });

  /**
   * 🔴 **가장 뒤처진 커서를 본다.** 감시 주소마다 커서가 따로 있어, 아무 하나를 고르거나
   * 평균을 내면 **한쪽만 멈춘 상황이 가려진다.** 하나라도 밀리면 그것이 병목이다.
   */
  it('🔴 가장 뒤처진 커서를 조회한다', async () => {
    const { controller } = build();

    await controller.check();

    expect(findFirst).toHaveBeenCalledWith({
      orderBy: { lastProcessedBlock: 'asc' },
      select: { lastProcessedBlock: true },
    });
  });

  /**
   * 🔴 **모르는 것을 0 으로 답하지 않는다.**
   *
   * 틱이 한 번도 안 돌았으면 체인 머리를 모른다. 그때 `lag: 0` 을 주면 *"모른다"* 와
   * *"따라잡았다"* 가 같은 값이 되어 **정지를 건강으로 읽는다.** 부팅 직후가 정확히 그
   * 상태이고, 그 순간이 첫 경보를 놓치기 가장 쉬운 때다.
   */
  it('🔴 틱 전에는 safeHead 도 lag 도 null 이다', async () => {
    const { controller } = build();
    findFirst.mockResolvedValueOnce({ lastProcessedBlock: 100n });

    const { indexer } = await controller.check();

    expect(indexer.safeHead).toBeNull();
    expect(indexer.lag).toBeNull();
    // 커서는 알고 있으므로 그것만은 답한다.
    expect(indexer.lastProcessedBlock).toBe('100');
  });

  it('🔴 커서 행이 없으면 lag 이 null 이다', async () => {
    const { controller, status } = build();
    status.recordSuccess(1250n);

    const { indexer } = await controller.check();

    expect(indexer.lastProcessedBlock).toBeNull();
    expect(indexer.lag).toBeNull();
    expect(indexer.safeHead).toBe('1250');
  });

  it('둘 다 알면 격차를 숫자로 답한다', async () => {
    const { controller, status } = build();
    status.recordSuccess(1250n);
    findFirst.mockResolvedValueOnce({ lastProcessedBlock: 1234n });

    const { indexer } = await controller.check();

    expect(indexer.lag).toBe(16);
    expect(indexer.consecutiveFailures).toBe(0);
    expect(indexer.lastTickAt).toEqual(expect.any(String));
  });

  /**
   * 체인을 바꿔 커서를 되감으면 커서가 머리보다 앞설 수 있다. 음수 지연은 뜻이 없어 0 으로
   * 눕힌다 — *"밀리지 않았다"* 가 맞는 답이다.
   */
  it('커서가 머리보다 앞서면 lag 은 0 이다', async () => {
    const { controller, status } = build();
    status.recordSuccess(100n);
    findFirst.mockResolvedValueOnce({ lastProcessedBlock: 120n });

    expect((await controller.check()).indexer.lag).toBe(0);
  });

  it('연속 실패 횟수를 그대로 싣는다', async () => {
    const { controller, status } = build();
    status.recordFailure();
    status.recordFailure();
    status.recordFailure();

    expect((await controller.check()).indexer.consecutiveFailures).toBe(3);
  });

  /**
   * DB 가 죽으면 이 응답이 아니라 5xx 가 나가야 한다 — 지표를 채우려다 삼키면
   * *"DB 는 죽었는데 health 는 200"* 이 된다.
   */
  it('DB 질의가 실패하면 던진다', async () => {
    const { controller } = build();
    findFirst.mockRejectedValueOnce(new Error('연결 끊김'));

    await expect(controller.check()).rejects.toThrow('연결 끊김');
  });
});

/**
 * 🔴 **태그 정체를 `lag` 과 구분해 본다** (S15P21A503-596).
 *
 * ## 왜 `lag` 만으로는 안 되나
 *
 * 509 이후 `safeHead` 는 `finalized` 태그다. 태그가 멈추면 인덱싱 전체가 멈추는데,
 * **커서가 그 멈춘 경계를 따라잡아 `lag` 이 0 이 된다** — 가장 건강한 숫자와 완전한
 * 정지가 같은 값으로 보인다. 369 가 Amoy 공개 노드에서 격차 10시간을 실측했다.
 *
 * ```
 * chainHead ──finalityLag──> safeHead ──lag──> lastProcessedBlock
 *   (latest)   노드·제공자 문제  (finalized)   인덱서 문제
 * ```
 */
describe('HealthController — 확정 태그 격차 (S15P21A503-596)', () => {
  const findFirst = jest.fn();

  function build() {
    findFirst.mockReset().mockResolvedValue(null);
    const prisma = {
      indexerCursor: { findFirst },
    } as unknown as PrismaService;
    const status = new IndexerStatusStore();
    const workers = new WorkerStatusStore();

    return {
      controller: new HealthController(prisma, status, workers),
      status,
      workers,
    };
  }

  /**
   * 🔴 **이 단정이 완료 기준 그 자체다.**
   *
   * 태그가 멈춘 채 머리만 전진하는 상황을 만든다. 커서는 멈춘 경계까지 다 처리했다 —
   * 그래서 `lag` 은 **0** 이다. 그 상태에서 `finalityLag` 만이 정지를 말한다.
   */
  it('🔴 태그가 멈추면 lag 은 0 인데 finalityLag 만 커진다', async () => {
    const { controller, status } = build();
    // 커서는 멈춘 경계(1250)까지 다 처리했다.
    findFirst.mockResolvedValue({ lastProcessedBlock: 1250n });
    status.recordSuccess(1250n); // 태그가 1250 에 멈췄다
    status.recordChainHead(3850n); // 머리는 계속 전진한다

    const { indexer } = await controller.check();

    // 지금 지표로는 "가장 건강한 상태" 로 보인다.
    expect(indexer.lag).toBe(0);
    // 🔴 실제로는 2,600 블록 뒤처져 있다.
    expect(indexer.finalityLag).toBe(2600);
    expect(indexer.chainHead).toBe('3850');
    expect(indexer.safeHead).toBe('1250');
  });

  it('둘 다 알면 격차를 숫자로 답한다', async () => {
    const { controller, status } = build();
    status.recordSuccess(1250n);
    status.recordChainHead(1266n);

    expect((await controller.check()).indexer.finalityLag).toBe(16);
  });

  /**
   * 🔴 **모르면 0 이 아니라 null 이다.** 0 을 쓰면 *"모른다"* 와 *"따라잡았다"* 가 같은
   * 값이 되어 정지를 건강으로 읽는다 — 기존 `lag` 이 같은 판단을 한다.
   */
  it.each<[string, (s: IndexerStatusStore) => void]>([
    ['틱 전이라 둘 다 모름', () => {}],
    [
      '머리만 앎 (태그가 UNKNOWN 인 채로만 돌았다)',
      (s) => s.recordChainHead(1266n),
    ],
    ['safeHead 만 앎', (s) => s.recordSuccess(1250n)],
  ])('🔴 %s 이면 finalityLag 이 null 이다', async (_label, arrange) => {
    const { controller, status } = build();
    arrange(status);

    expect((await controller.check()).indexer.finalityLag).toBeNull();
  });

  /**
   * `finalized` 가 `latest` 를 앞설 수는 없지만, 둘을 **다른 시점에** 기록하므로
   * (머리는 매 틱, safeHead 는 성공한 틱만) 순간적으로 역전이 보일 수 있다.
   * 음수 격차는 뜻이 없어 0 으로 눕힌다 — 기존 `lag` 과 같은 이유다.
   */
  it('머리보다 safeHead 가 앞서면 finalityLag 은 0 이다', async () => {
    const { controller, status } = build();
    status.recordChainHead(1250n);
    status.recordSuccess(1266n);

    expect((await controller.check()).indexer.finalityLag).toBe(0);
  });

  /**
   * 🔴 **`/health` 에서 RPC 를 새로 부르지 않는다.**
   *
   * 이 경로는 `@SkipThrottle` 이라 모니터가 주기적으로 두드린다. 여기서 체인을 부르면
   * 그 호출량이 그대로 노드로 가 레이트리밋을 스스로 유발한다(S15P21A503-608).
   * 값은 인덱서 틱이 이미 읽어 둔 것을 보관소에서 꺼내 쓴다.
   */
  it('🔴 체인 포트를 주입받지 않는다 — 값은 보관소에서만 온다', () => {
    // 생성자 인자가 prisma 와 보관소 둘(S15P21A503-614 로 워커 보관소가 늘었다)뿐이면
    // 체인을 부를 방법 자체가 없다. 이 숫자를 올릴 때는 **무엇이 늘었는지** 확인하고 올린다.
    expect(HealthController.length).toBe(3);
  });
});

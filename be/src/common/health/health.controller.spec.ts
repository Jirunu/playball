import type { PrismaService } from '../prisma/prisma.service';
import { IndexerStatusStore } from '../observability/indexer-status.store';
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
describe('HealthController', () => {
  const findFirst = jest.fn();

  function build() {
    findFirst.mockReset().mockResolvedValue(null);
    const prisma = {
      indexerCursor: { findFirst },
    } as unknown as PrismaService;
    const status = new IndexerStatusStore();

    return { controller: new HealthController(prisma, status), status };
  }

  it('DB 질의가 성공하면 db 는 ok 다', async () => {
    const { controller } = build();

    expect((await controller.check()).db).toBe('ok');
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

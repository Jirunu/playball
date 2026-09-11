import { ConfigService } from '@nestjs/config';
import type { Env } from '../common/config/env.schema';
import { IndexerStatusStore } from '../common/observability/indexer-status.store';
import { IndexerScheduler } from './indexer.scheduler';
import type { IndexerService } from './indexer.service';

// 폴링은 시간에 의존한다. 실제로 기다리면 느리고 불안정하므로 가짜 타이머로 시간을 직접 민다.
describe('IndexerScheduler', () => {
  const POLL_MS = 3000;

  function build(nodeEnv: Env['NODE_ENV'] = 'development') {
    const tick = jest.fn<Promise<void>, []>().mockResolvedValue(undefined);
    const indexer = { tick } as unknown as IndexerService;

    const config = {
      get: (key: string) => (key === 'NODE_ENV' ? nodeEnv : POLL_MS),
    } as unknown as ConfigService<Env, true>;

    // 진짜 보관소를 쓴다 — 필드 셋뿐이라 목으로 바꿔 얻을 것이 없고, 오히려 스케줄러가
    // 실제로 어느 메서드를 부르는지 값으로 확인할 수 있다.
    const status = new IndexerStatusStore();

    return {
      scheduler: new IndexerScheduler(indexer, config, status),
      tick,
      status,
    };
  }

  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('INDEXER_POLL_MS 마다 tick 을 부른다', async () => {
    const { scheduler, tick } = build();

    scheduler.onModuleInit();
    expect(tick).not.toHaveBeenCalled(); // 시작 즉시 부르지는 않는다

    jest.advanceTimersByTime(POLL_MS * 3);
    expect(tick).toHaveBeenCalledTimes(3);

    await scheduler.onModuleDestroy();
  });

  it('onModuleDestroy 이후에는 멈춘다', async () => {
    const { scheduler, tick } = build();

    scheduler.onModuleInit();
    jest.advanceTimersByTime(POLL_MS);
    expect(tick).toHaveBeenCalledTimes(1);

    await scheduler.onModuleDestroy();
    jest.advanceTimersByTime(POLL_MS * 5);
    expect(tick).toHaveBeenCalledTimes(1);
  });

  it('한 틱이 실패해도 폴러가 죽지 않는다', async () => {
    const { scheduler, tick } = build();
    tick.mockRejectedValueOnce(new Error('RPC 끊김'));
    jest
      .spyOn(scheduler['logger'], 'error')
      .mockImplementation(() => undefined);

    scheduler.onModuleInit();

    jest.advanceTimersByTime(POLL_MS);
    await Promise.resolve(); // 거부된 프로미스의 catch 가 돌 기회를 준다
    jest.advanceTimersByTime(POLL_MS);

    expect(tick).toHaveBeenCalledTimes(2);
    await scheduler.onModuleDestroy();
  });

  it('종료할 때 진행 중인 틱이 끝나기를 기다린다', async () => {
    const { scheduler, tick } = build();

    // 아직 끝나지 않은 틱을 만든다
    let finish!: () => void;
    tick.mockReturnValueOnce(
      new Promise<void>((resolve) => {
        finish = resolve;
      }),
    );

    scheduler.onModuleInit();
    jest.advanceTimersByTime(POLL_MS);
    expect(tick).toHaveBeenCalledTimes(1);

    let done = false;
    const closing = scheduler.onModuleDestroy().then(() => {
      done = true;
    });

    // 틱이 끝나기 전에는 종료가 완료되면 안 된다.
    // 이걸 기다리지 않으면 PrismaService 가 먼저 연결을 끊는다.
    await Promise.resolve();
    expect(done).toBe(false);

    finish();
    await closing;
    expect(done).toBe(true);
  });

  /**
   * 🔴 **예외를 삼키는 것이 이 티켓의 출발점이다** (S15P21A503-457).
   *
   * 위 *"폴러가 죽지 않는다"* 가 옳은 동작인데, 그 대가로 **실패가 로그에만 남고 아무도
   * 보지 않았다**(감사 IDX-04). 446 의 커서 정지가 실제로 터졌어도 밖에서는 몰랐을 것이다.
   * 이제 세어서 헬스체크로 내보낸다.
   */
  it('🔴 틱이 실패하면 연속 실패로 센다 (S15P21A503-457)', async () => {
    const { scheduler, tick, status } = build();
    tick
      .mockRejectedValueOnce(new Error('RPC 끊김'))
      .mockRejectedValueOnce(new Error('RPC 끊김'));
    jest
      .spyOn(scheduler['logger'], 'error')
      .mockImplementation(() => undefined);

    scheduler.onModuleInit();

    jest.advanceTimersByTime(POLL_MS);
    await Promise.resolve();
    jest.advanceTimersByTime(POLL_MS);
    await Promise.resolve();

    expect(status.snapshot().consecutiveFailures).toBe(2);
    await scheduler.onModuleDestroy();
  });

  it('틱이 성공하면 스케줄러가 실패로 세지 않는다', async () => {
    const { scheduler, status } = build();

    scheduler.onModuleInit();
    jest.advanceTimersByTime(POLL_MS * 2);
    await Promise.resolve();

    expect(status.snapshot().consecutiveFailures).toBe(0);
    await scheduler.onModuleDestroy();
  });

  it('NODE_ENV=test 이면 아예 시작하지 않는다', () => {
    const { scheduler, tick } = build('test');

    scheduler.onModuleInit();
    jest.advanceTimersByTime(POLL_MS * 10);

    expect(tick).not.toHaveBeenCalled();
  });
});

import { ConfigService } from '@nestjs/config';
import type { Env } from '../common/config/env.schema';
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

    return { scheduler: new IndexerScheduler(indexer, config), tick };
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

  it('NODE_ENV=test 이면 아예 시작하지 않는다', () => {
    const { scheduler, tick } = build('test');

    scheduler.onModuleInit();
    jest.advanceTimersByTime(POLL_MS * 10);

    expect(tick).not.toHaveBeenCalled();
  });
});

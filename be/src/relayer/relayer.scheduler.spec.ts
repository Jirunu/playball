import { ConfigService } from '@nestjs/config';
import type { Env } from '../common/config/env.schema';
import { RelayerScheduler } from './relayer.scheduler';
import type { RelayerService } from './relayer.service';

describe('RelayerScheduler', () => {
  const POLL_MS = 3000;

  function build(nodeEnv: Env['NODE_ENV'] = 'development') {
    const processBatches = jest.fn().mockResolvedValue({
      expiredCount: 0,
      submittedBatchId: null,
      submittedItemCount: 0,
      failedBatchId: null,
    });
    const relayer = { processBatches } as unknown as RelayerService;

    const config = {
      get: (key: string) => (key === 'NODE_ENV' ? nodeEnv : POLL_MS),
    } as unknown as ConfigService<Env, true>;

    return { scheduler: new RelayerScheduler(relayer, config), processBatches };
  }

  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('NODE_ENV=test 일 때는 타이머를 시작하지 않는다', () => {
    const { scheduler, processBatches } = build('test');

    scheduler.onModuleInit();
    jest.advanceTimersByTime(10000);

    expect(processBatches).not.toHaveBeenCalled();
  });

  it('NODE_ENV!=test 일 때 주기적으로 processBatches 를 호출한다', () => {
    const { scheduler, processBatches } = build('development');

    scheduler.onModuleInit();

    jest.advanceTimersByTime(POLL_MS);
    expect(processBatches).toHaveBeenCalledTimes(1);

    jest.advanceTimersByTime(POLL_MS);
    expect(processBatches).toHaveBeenCalledTimes(2);
  });

  it('onModuleDestroy 호출 시 타이머가 정지된다', async () => {
    const { scheduler, processBatches } = build('development');

    scheduler.onModuleInit();
    await scheduler.onModuleDestroy();

    jest.advanceTimersByTime(10000);
    expect(processBatches).not.toHaveBeenCalled();
  });
});

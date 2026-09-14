import { ConfigService } from '@nestjs/config';
import type { Env } from '../common/config/env.schema';
import { RelayerScheduler } from './relayer.scheduler';
import type { RelayerService } from './relayer.service';

describe('RelayerScheduler', () => {
  const POLL_MS = 3000;

  function build(nodeEnv: Env['NODE_ENV'] = 'development') {
    const processBatches = jest.fn().mockResolvedValue({
      expiredCount: 0,
      closedEventCount: 0,
      forcedBatchCount: 0,
      forcedItemCount: 0,
      recoveredBuildingCount: 0,
      recoveredSubmittedCount: 0,
      submittedBatchId: null,
      submittedItemCount: 0,
      failedBatchId: null,
    });
    const recoverBuildingBatchesOnBoot = jest.fn().mockResolvedValue(0);
    const relayer = {
      processBatches,
      recoverBuildingBatchesOnBoot,
    } as unknown as RelayerService;

    const config = {
      get: (key: string) => (key === 'NODE_ENV' ? nodeEnv : POLL_MS),
    } as unknown as ConfigService<Env, true>;

    return {
      scheduler: new RelayerScheduler(relayer, config),
      processBatches,
      recoverBuildingBatchesOnBoot,
    };
  }

  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('NODE_ENV=test 일 때는 타이머를 시작하지 않고 부팅 복구도 호출하지 않는다', async () => {
    const { scheduler, processBatches, recoverBuildingBatchesOnBoot } =
      build('test');

    await scheduler.onModuleInit();
    jest.advanceTimersByTime(10000);

    expect(processBatches).not.toHaveBeenCalled();
    expect(recoverBuildingBatchesOnBoot).not.toHaveBeenCalled();
  });

  it('NODE_ENV!=test 일 때 부팅 복구를 1회 호출하고 주기적으로 processBatches 를 호출한다', async () => {
    const { scheduler, processBatches, recoverBuildingBatchesOnBoot } =
      build('development');

    await scheduler.onModuleInit();

    expect(recoverBuildingBatchesOnBoot).toHaveBeenCalledTimes(1);

    jest.advanceTimersByTime(POLL_MS);
    expect(processBatches).toHaveBeenCalledTimes(1);

    jest.advanceTimersByTime(POLL_MS);
    expect(processBatches).toHaveBeenCalledTimes(2);
  });

  it('onModuleDestroy 호출 시 타이머가 정지된다', async () => {
    const { scheduler, processBatches } = build('development');

    await scheduler.onModuleInit();
    await scheduler.onModuleDestroy();

    jest.advanceTimersByTime(10000);
    expect(processBatches).not.toHaveBeenCalled();
  });
});

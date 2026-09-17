import type { ConfigService } from '@nestjs/config';
import type { Env } from '../../common/config/env.schema';
import { WithdrawalSendScheduler } from './withdrawal-send.scheduler';
import type { WithdrawalsService } from './withdrawals.service';

/**
 * 인출 배출 폴링 스케줄러 (S15P21A503-609).
 *
 * 구조는 `WithdrawalRecoveryScheduler` 와 같다. 여기서 보는 것은 **주기·중복 진입 차단·
 * 안전한 종료** 셋이고, 배출 판단 자체는 `withdrawals.service.spec.ts` 가 본다.
 */
describe('WithdrawalSendScheduler (S15P21A503-609)', () => {
  const POLL_MS = 3000;

  function build(nodeEnv: Env['NODE_ENV'] = 'development') {
    const drain = jest
      .fn<Promise<{ scanned: number; sent: number; expired: number }>, []>()
      .mockResolvedValue({ scanned: 0, sent: 0, expired: 0 });
    const withdrawals = {
      drainQueuedWithdrawals: drain,
    } as unknown as WithdrawalsService;

    const config = {
      get: (key: string) => (key === 'NODE_ENV' ? nodeEnv : POLL_MS),
    } as unknown as ConfigService<Env, true>;

    return {
      scheduler: new WithdrawalSendScheduler(withdrawals, config),
      drain,
    };
  }

  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  /**
   * 🔴 **부팅 직후 한 번 돈다.**
   *
   * `setInterval` 의 첫 발화는 한 주기 뒤다. 서명 마감이 10분뿐이라, 서버가 내려가 있던
   * 동안 접수된 줄은 그 지연이 곧바로 만료로 이어진다.
   */
  it('🔴 부팅 시 한 번 배출한 뒤 주기 폴링을 시작한다', async () => {
    const { scheduler, drain } = build();

    await scheduler.onModuleInit();
    expect(drain).toHaveBeenCalledTimes(1);

    // ⚠️ 주기를 한 번에 여러 개 밀면 안 된다. 가짜 타이머는 콜백 사이에 마이크로태스크를
    // 비우지 않아, 앞 틱이 아직 `isRunning` 인 채로 뒤 틱이 들어와 전부 막힌다 —
    // 그건 아래 중복 진입 테스트가 볼 성질이고 여기서 보려는 것이 아니다.
    for (let i = 2; i <= 4; i += 1) {
      jest.advanceTimersByTime(POLL_MS);
      await Promise.resolve();
      expect(drain).toHaveBeenCalledTimes(i);
    }

    await scheduler.onModuleDestroy();
  });

  it('테스트 환경에서는 폴링을 걸지 않는다', async () => {
    const { scheduler, drain } = build('test');

    await scheduler.onModuleInit();
    jest.advanceTimersByTime(POLL_MS * 5);

    expect(drain).not.toHaveBeenCalled();
  });

  /**
   * 🔴 **겹쳐 들어오면 같은 줄을 두 번 보낸다.**
   *
   * 체인 응답이 느리면 한 틱이 주기보다 길어진다. 논스가 같아 두 번째는 되돌아가지만,
   * 릴레이어 가스를 태우고 그 실패 경로가 줄의 예약을 풀어 버릴 수 있다.
   */
  it('🔴 이전 틱이 안 끝났으면 다음 틱이 겹쳐 들어가지 않는다', async () => {
    const { scheduler, drain } = build();
    let release!: () => void;
    drain.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = () => resolve({ scanned: 0, sent: 0, expired: 0 });
        }),
    );

    const boot = scheduler.onModuleInit();
    jest.advanceTimersByTime(POLL_MS * 3);

    // 첫 틱이 아직 안 끝났으므로 그 한 번뿐이다.
    expect(drain).toHaveBeenCalledTimes(1);

    release();
    await boot;
    await scheduler.onModuleDestroy();
  });

  it('틱이 던져도 폴링 루프가 살아 있다', async () => {
    const { scheduler, drain } = build();
    drain.mockRejectedValueOnce(new Error('체인 끊김'));

    await scheduler.onModuleInit();
    jest.advanceTimersByTime(POLL_MS);

    expect(drain).toHaveBeenCalledTimes(2);

    await scheduler.onModuleDestroy();
  });
});

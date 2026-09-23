import { ChainReadBreaker } from './chain-read-breaker';

/** {@link ChainReadBreaker} 의 상수와 같은 값. 다르게 두면 스펙이 실제와 다른 경계를 본다. */
const THRESHOLD = 3;
const OPEN_MS = 30_000;

/**
 * 시간을 손으로 미는 시계.
 *
 * 🔴 `jest.useFakeTimers()` 를 쓰지 않는다. 이 클래스가 시계를 인자로 받는 이유가 바로
 * 그것이다 — 서비스 스펙들이 `setSystemTime` 으로 시간을 **고정**하기 때문에 `Date.now()`
 * 에 기대면 쿨다운이 영원히 풀리지 않는다.
 */
function fakeClock(start = 1_000_000) {
  let now = start;
  return {
    now: () => now,
    advance: (ms: number) => {
      now += ms;
    },
  };
}

describe('ChainReadBreaker', () => {
  it('기본 상태는 닫혀 있다', () => {
    expect(new ChainReadBreaker().isOpen()).toBe(false);
  });

  // 일시적 흔들림 한두 번에 배당을 끄면, 멀쩡한 체인에서 배당이 자주 사라진다.
  it('임계 미만의 연속 실패로는 열리지 않는다', () => {
    const breaker = new ChainReadBreaker(fakeClock().now);

    for (let i = 0; i < THRESHOLD - 1; i += 1) breaker.recordFailure();

    expect(breaker.isOpen()).toBe(false);
  });

  it('연속 실패가 임계에 닿으면 열린다', () => {
    const breaker = new ChainReadBreaker(fakeClock().now);

    for (let i = 0; i < THRESHOLD; i += 1) breaker.recordFailure();

    expect(breaker.isOpen()).toBe(true);
  });

  // 성공이 끊어 주지 않으면 하루 동안 띄엄띄엄 난 실패가 쌓여 멀쩡한 체인을 막는다.
  it('중간에 성공하면 실패 연쇄가 끊긴다', () => {
    const breaker = new ChainReadBreaker(fakeClock().now);

    breaker.recordFailure();
    breaker.recordFailure();
    breaker.recordSuccess();
    breaker.recordFailure();
    breaker.recordFailure();

    expect(breaker.isOpen()).toBe(false);
  });

  it('성공은 열린 차단도 바로 닫는다', () => {
    const breaker = new ChainReadBreaker(fakeClock().now);
    for (let i = 0; i < THRESHOLD; i += 1) breaker.recordFailure();

    breaker.recordSuccess();

    expect(breaker.isOpen()).toBe(false);
  });

  describe('쿨다운', () => {
    // 경계에서 한 칸 어긋나면 차단이 의도보다 짧거나 길어진다.
    it('유지 시간 직전에는 아직 열려 있다', () => {
      const clock = fakeClock();
      const breaker = new ChainReadBreaker(clock.now);
      for (let i = 0; i < THRESHOLD; i += 1) breaker.recordFailure();

      clock.advance(OPEN_MS - 1);

      expect(breaker.isOpen()).toBe(true);
    });

    it('유지 시간이 지나면 닫힌다', () => {
      const clock = fakeClock();
      const breaker = new ChainReadBreaker(clock.now);
      for (let i = 0; i < THRESHOLD; i += 1) breaker.recordFailure();

      clock.advance(OPEN_MS);

      expect(breaker.isOpen()).toBe(false);
    });

    /**
     * 🔴 쿨다운이 지난 뒤의 첫 조회는 **탐침**이다. 그것이 또 실패하면 다시 임계만큼
     * 기다리게 두면 안 된다 — 체인이 아직 죽어 있는데 요청 3개가 다시 백오프를 끝까지 탄다.
     */
    it('쿨다운 뒤 실패 한 번이면 즉시 다시 열린다', () => {
      const clock = fakeClock();
      const breaker = new ChainReadBreaker(clock.now);
      for (let i = 0; i < THRESHOLD; i += 1) breaker.recordFailure();
      clock.advance(OPEN_MS);
      expect(breaker.isOpen()).toBe(false);

      breaker.recordFailure();

      expect(breaker.isOpen()).toBe(true);
    });

    // 탐침이 성공하면 정상으로 돌아가야 한다. 안 그러면 회복을 영영 못 알아챈다.
    it('쿨다운 뒤 성공하면 연쇄가 초기화된다', () => {
      const clock = fakeClock();
      const breaker = new ChainReadBreaker(clock.now);
      for (let i = 0; i < THRESHOLD; i += 1) breaker.recordFailure();
      clock.advance(OPEN_MS);

      breaker.recordSuccess();
      breaker.recordFailure();

      expect(breaker.isOpen()).toBe(false);
    });
  });
});

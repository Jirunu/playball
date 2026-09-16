import { kstDayStart, kstNextDayStart } from './kst-day';

/**
 * 일일 충전 한도의 "하루"를 정하는 경계다 (S15P21A503-648).
 *
 * 🔴 **틀려도 예외가 나지 않는다.** 경계가 UTC 로 밀리면 한국 시간 오전 9시에 한도가
 * 리셋되고, 사용자는 *"자정에 풀린다"* 는 안내와 다른 동작을 본다. 조용한 오작동이라
 * 스펙이 유일한 검문소다.
 *
 * KST 는 서머타임이 없어 언제나 UTC+09:00 이다. 그래서 라이브러리 없이 고정 오프셋으로
 * 계산하고, 그 가정이 깨지지 않는지를 아래 케이스가 지킨다.
 */
describe('kstDayStart — KST 달력일의 경계', () => {
  it('KST 자정 직전과 직후가 다른 날로 갈린다', () => {
    // 2026-09-16 23:59:59 KST = 2026-09-16 14:59:59 UTC
    const beforeMidnight = new Date('2026-09-16T14:59:59.999Z');
    // 2026-09-17 00:00:00 KST = 2026-09-16 15:00:00 UTC
    const afterMidnight = new Date('2026-09-16T15:00:00.000Z');

    expect(kstDayStart(beforeMidnight).toISOString()).toBe(
      '2026-09-15T15:00:00.000Z',
    );
    expect(kstDayStart(afterMidnight).toISOString()).toBe(
      '2026-09-16T15:00:00.000Z',
    );
  });

  /**
   * UTC 자정은 KST 오전 9시다. 고정 오프셋을 빼먹으면 여기서 날이 하루 밀린다 —
   * 위 케이스만으로는 `setUTCHours(0,0,0,0)` 만 부른 구현도 통과할 수 있다.
   */
  it('UTC 자정이 아니라 KST 자정에서 갈린다', () => {
    // 2026-09-16 00:00:00 UTC = 같은 날 09:00 KST → 경계는 그 전날 15:00Z 다
    const utcMidnight = new Date('2026-09-16T00:00:00.000Z');

    expect(kstDayStart(utcMidnight).toISOString()).toBe(
      '2026-09-15T15:00:00.000Z',
    );
  });

  it('KST 자정 정각은 그 자신이 그날의 시작이다', () => {
    const kstMidnight = new Date('2026-09-16T15:00:00.000Z');

    expect(kstDayStart(kstMidnight).toISOString()).toBe(
      '2026-09-16T15:00:00.000Z',
    );
  });
});

describe('kstNextDayStart — 화면이 보여줄 리셋 시각', () => {
  it('그날의 시작에서 정확히 24시간 뒤다', () => {
    const now = new Date('2026-09-16T14:59:59.999Z');

    expect(kstNextDayStart(now).toISOString()).toBe('2026-09-16T15:00:00.000Z');
  });

  /**
   * 월말·연말에 날짜 계산이 무너지는지 본다. `Date` 산술에 맡기면 저절로 넘어가지만,
   * 문자열을 조립하는 구현으로 바뀌면 여기서 걸린다.
   */
  it('월이 바뀌는 경계를 넘긴다', () => {
    // 2026-09-30 23:00 KST
    const monthEnd = new Date('2026-09-30T14:00:00.000Z');

    expect(kstNextDayStart(monthEnd).toISOString()).toBe(
      '2026-09-30T15:00:00.000Z',
    );
  });
});

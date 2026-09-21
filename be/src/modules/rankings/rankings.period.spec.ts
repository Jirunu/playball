import {
  SEASON_START_MONTH_DAY,
  allTimeRange,
  periodRange,
} from './rankings.period';

/**
 * 랭킹 기간 경계 스펙 (S15P21A503-795).
 *
 * 🔴 **경계가 KST 여야 한다.** KBO 야간 경기는 21~22시에 끝나고 정산도 그때 일어난다.
 * UTC 로 자르면 그날 경기의 상당수가 다음 날 랭킹으로 넘어간다 — 예외가 나지 않고
 * 조용히 틀리는 종류라 여기서 직접 고정한다.
 *
 * 상한을 `now` 가 아니라 **기간의 끝**으로 잡는 것도 함께 본다. `settledAt` 은 미래일 수
 * 없어 결과가 같지만, 경계가 고정돼야 응답의 `periodEnd` 가 "이 순간 기준" 이라고
 * 거짓말하지 않는다 (계획서 §3-2).
 */
describe('periodRange — 랭킹 기간의 경계', () => {
  /** 2026-09-18(금) 19:00 KST. 그 주는 09-14(월)에 시작해 09-21(월)에 끝난다. */
  const friday = new Date('2026-09-18T10:00:00.000Z');

  describe('DAILY', () => {
    it('그날 00:00 KST 부터 다음 날 00:00 KST 까지다', () => {
      const { from, to } = periodRange('DAILY', friday);

      expect(from.toISOString()).toBe('2026-09-17T15:00:00.000Z');
      expect(to.toISOString()).toBe('2026-09-18T15:00:00.000Z');
    });

    /**
     * KST 자정 직전/직후가 다른 날로 갈리는지. UTC 로 잘랐다면 둘 다 같은 날이 된다.
     */
    it('KST 자정 경계에서 날이 갈린다', () => {
      const beforeMidnight = periodRange(
        'DAILY',
        new Date('2026-09-17T14:59:59.999Z'),
      );
      const afterMidnight = periodRange(
        'DAILY',
        new Date('2026-09-17T15:00:00.000Z'),
      );

      expect(beforeMidnight.from.toISOString()).toBe(
        '2026-09-16T15:00:00.000Z',
      );
      expect(afterMidnight.from.toISOString()).toBe('2026-09-17T15:00:00.000Z');
    });
  });

  describe('WEEKLY', () => {
    it('그 주 월요일 00:00 KST 부터 다음 주 월요일까지다', () => {
      const { from, to } = periodRange('WEEKLY', friday);

      expect(from.toISOString()).toBe('2026-09-13T15:00:00.000Z');
      expect(to.toISOString()).toBe('2026-09-20T15:00:00.000Z');
    });

    it('월요일 자정 경계에서 주가 갈린다', () => {
      const lastWeek = periodRange(
        'WEEKLY',
        new Date('2026-09-13T14:59:59.999Z'),
      );
      const thisWeek = periodRange(
        'WEEKLY',
        new Date('2026-09-13T15:00:00.000Z'),
      );

      expect(lastWeek.from.toISOString()).toBe('2026-09-06T15:00:00.000Z');
      expect(thisWeek.from.toISOString()).toBe('2026-09-13T15:00:00.000Z');
    });
  });

  describe('SEASON', () => {
    it('그 해 시즌 시작일 00:00 KST 부터다', () => {
      const { from } = periodRange('SEASON', friday);

      expect(from.toISOString()).toBe('2025-12-31T15:00:00.000Z');
    });

    /** 상한은 내일 자정이다 — 오늘 정산된 건이 시즌 집계에서 빠지면 안 된다. */
    it('오늘 정산된 건을 포함한다', () => {
      const { to } = periodRange('SEASON', friday);

      expect(to.toISOString()).toBe('2026-09-18T15:00:00.000Z');
    });

    /**
     * 시즌 경계가 **연도에 묶여 있다**는 것을 고정한다. 1월 1일이 아닌 다른 날짜로 옮기려면
     * `SEASON_START_MONTH_DAY` 하나만 바꾸면 되고, 그때 이 테스트가 먼저 깨진다.
     */
    it('연도가 바뀌면 시즌 시작도 함께 옮겨간다', () => {
      const nextYear = periodRange(
        'SEASON',
        new Date('2027-05-01T00:00:00.000Z'),
      );

      expect(nextYear.from.toISOString()).toBe('2026-12-31T15:00:00.000Z');
      expect(SEASON_START_MONTH_DAY).toEqual({ month: 1, day: 1 });
    });
  });

  it('모든 기간에서 시작이 끝보다 앞이다', () => {
    for (const period of ['DAILY', 'WEEKLY', 'SEASON'] as const) {
      const { from, to } = periodRange(period, friday);

      expect(from.getTime()).toBeLessThan(to.getTime());
    }
  });

  /**
   * 연속 적중 랭킹 전용 창.
   *
   * 🔴 **시즌보다 앞서야 한다.** 시즌으로 자르면 1월 1일 00:00 에 지난해 연승자의 집계 줄이
   * 사라져, 연속은 살아 있는데 표에서 없어진다. 그 사고를 막는 것이 이 함수의 존재 이유라
   * 시작점이 시즌보다 앞이라는 사실 자체를 고정한다.
   */
  describe('allTimeRange', () => {
    it('시작이 epoch 다', () => {
      expect(allTimeRange(friday).from).toEqual(new Date(0));
    });

    it('상한은 시즌과 같다 — 둘 다 오늘 정산된 건까지다', () => {
      expect(allTimeRange(friday).to).toEqual(periodRange('SEASON', friday).to);
    });

    it('해가 바뀌어도 시즌 시작보다 앞선다', () => {
      const newYear = new Date('2027-01-01T00:30:00.000Z');

      expect(allTimeRange(newYear).from.getTime()).toBeLessThan(
        periodRange('SEASON', newYear).from.getTime(),
      );
    });
  });
});

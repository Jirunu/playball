import {
  KST_OFFSET_MS,
  kstCalendarDate,
  kstDateString,
  kstDayStart,
  kstNextWeekStart,
  kstWeekStart,
  kstHour,
  kstNextDayStart,
} from './kst';

/**
 * KST 달력 좌표 헬퍼 스펙 (S15P21A503-593).
 *
 * ## 무엇을 고정하나
 *
 * 이 헬퍼들은 원래 워커 4곳과 서비스 1곳에 **복제**돼 있었고 단위 스펙이 없었다. 한 자리로
 * 모으면서, 지금까지 워커 스펙이 간접적으로만 덮던 **달력 경계**를 여기서 직접 고정한다.
 *
 * ## 🔴 경계가 왜 `15:00Z` 인가
 *
 * KST 자정은 UTC 로 **전날 15:00** 이다. 그래서 `…T14:59:59Z` 와 `…T15:00:00Z` 사이에서
 * 한국 달력 날짜가 하루 넘어간다. 수집 잡들이 조회 키와 AI `date` 파라미터를 이 함수로
 * 만들기 때문에, 여기서 하루가 어긋나면 **엉뚱한 날 경기를 집는다.**
 *
 * 테스트가 `TZ` 에 흔들리지 않도록 입력은 전부 `Z` 가 붙은 UTC 리터럴을 쓴다.
 */
describe('KST 달력 좌표 헬퍼', () => {
  describe('KST_OFFSET_MS', () => {
    it('9시간을 밀리초로 나타낸다', () => {
      expect(KST_OFFSET_MS).toBe(32_400_000);
    });
  });

  describe('kstHour', () => {
    it('낮 경기 시각(14시)을 KST 기준으로 읽는다', () => {
      // 05:00Z = 14:00 KST — 주말 낮 경기 시작 시각
      expect(kstHour(new Date('2026-09-15T05:00:00Z'))).toBe(14);
    });

    it('수집 잡 게이트 기준인 정오를 읽는다', () => {
      // 03:00Z = 12:00 KST
      expect(kstHour(new Date('2026-09-15T03:00:00Z'))).toBe(12);
    });

    it('KST 자정 직전은 23시다', () => {
      expect(kstHour(new Date('2026-09-15T14:59:59Z'))).toBe(23);
    });

    it('KST 자정을 넘기면 0시로 돌아간다', () => {
      expect(kstHour(new Date('2026-09-15T15:00:00Z'))).toBe(0);
    });
  });

  describe('kstDateString', () => {
    it('UTC 달력과 하루 어긋나는 밤 시각을 한국 날짜로 읽는다', () => {
      // UTC 로는 9월 14일 밤이지만 한국은 이미 9월 15일 08:30
      expect(kstDateString(new Date('2026-09-14T23:30:00Z'))).toBe(
        '2026-09-15',
      );
    });

    it('KST 자정 직전까지는 날짜가 넘어가지 않는다', () => {
      expect(kstDateString(new Date('2026-09-15T14:59:59Z'))).toBe(
        '2026-09-15',
      );
    });

    it('KST 자정을 넘기면 다음 날이 된다', () => {
      expect(kstDateString(new Date('2026-09-15T15:00:00Z'))).toBe(
        '2026-09-16',
      );
    });

    it('월 경계를 넘긴다', () => {
      expect(kstDateString(new Date('2026-08-31T15:00:00Z'))).toBe(
        '2026-09-01',
      );
    });

    it('연 경계를 넘긴다', () => {
      expect(kstDateString(new Date('2026-12-31T15:00:00Z'))).toBe(
        '2027-01-01',
      );
    });

    it('윤년 2월 29일을 그대로 낸다', () => {
      expect(kstDateString(new Date('2028-02-28T15:00:00Z'))).toBe(
        '2028-02-29',
      );
    });
  });

  describe('kstCalendarDate', () => {
    it('@db.Date 비교용 UTC 자정을 낸다 — 시·분·초·밀리초가 0', () => {
      const result = kstCalendarDate(new Date('2026-09-15T05:00:00Z'));

      expect(result.toISOString()).toBe('2026-09-15T00:00:00.000Z');
      expect(result.getUTCHours()).toBe(0);
      expect(result.getUTCMinutes()).toBe(0);
      expect(result.getUTCSeconds()).toBe(0);
      expect(result.getUTCMilliseconds()).toBe(0);
    });

    it('UTC 달력과 하루 어긋나는 밤 시각을 한국 날짜로 읽는다', () => {
      expect(
        kstCalendarDate(new Date('2026-09-14T23:30:00Z')).toISOString(),
      ).toBe('2026-09-15T00:00:00.000Z');
    });

    it('KST 자정 직전까지는 날짜가 넘어가지 않는다', () => {
      expect(
        kstCalendarDate(new Date('2026-09-15T14:59:59Z')).toISOString(),
      ).toBe('2026-09-15T00:00:00.000Z');
    });

    it('KST 자정을 넘기면 다음 날이 된다', () => {
      expect(
        kstCalendarDate(new Date('2026-09-15T15:00:00Z')).toISOString(),
      ).toBe('2026-09-16T00:00:00.000Z');
    });

    it('월 경계를 넘긴다', () => {
      expect(
        kstCalendarDate(new Date('2026-08-31T15:00:00Z')).toISOString(),
      ).toBe('2026-09-01T00:00:00.000Z');
    });

    it('연 경계를 넘긴다', () => {
      expect(
        kstCalendarDate(new Date('2026-12-31T15:00:00Z')).toISOString(),
      ).toBe('2027-01-01T00:00:00.000Z');
    });

    it('kstDateString 과 같은 날짜를 가리킨다', () => {
      const at = new Date('2026-09-15T14:59:59Z');

      expect(kstCalendarDate(at).toISOString().slice(0, 10)).toBe(
        kstDateString(at),
      );
    });
  });

  /**
   * 하루의 경계 (S15P21A503-648). 원래 `common/kst-day.spec.ts` 에 있던 것을 673 이 여기로
   * 옮겼다 — **단언은 한 글자도 고치지 않았다.** 자리만 옮긴 것이 맞는지를 그 사실이 지킨다.
   *
   * 🔴 **틀려도 예외가 나지 않는다.** 경계가 UTC 로 밀리면 한국 시간 오전 9시에 일일 충전
   * 한도가 리셋되고, 사용자는 *"자정에 풀린다"* 는 안내와 다른 동작을 본다.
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

      expect(kstNextDayStart(now).toISOString()).toBe(
        '2026-09-16T15:00:00.000Z',
      );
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

  // ───────────────────────────────────────────────────────────
  // 주의 경계 — 주간 랭킹이 쓴다 (S15P21A503-795)
  // ───────────────────────────────────────────────────────────

  describe('kstWeekStart — KST 달력주의 경계 (월요일 시작)', () => {
    /** 2026-09-14 는 월요일, 2026-09-20 은 일요일, 2026-09-21 은 그다음 월요일이다. */
    it('주 한가운데의 시각에서 그 주 월요일 00:00 KST 를 준다', () => {
      // 2026-09-18(금) 19:00 KST
      const friday = new Date('2026-09-18T10:00:00.000Z');

      expect(kstWeekStart(friday).toISOString()).toBe(
        '2026-09-13T15:00:00.000Z',
      );
    });

    /**
     * 🔴 **이 서비스의 한 주는 일요일에 끝난다.**
     *
     * `Date#getUTCDay()` 는 일요일에 `0` 을 준다. 그 값을 그대로 빼는 구현
     * (`date - day * DAY`)은 일요일에 **아무것도 빼지 않아** 그날을 주의 시작으로 만든다.
     * 예외가 나지 않고 조용히 틀리는 종류라 여기서 직접 고정한다.
     */
    it('일요일은 그 주의 시작이 아니라 끝이다', () => {
      // 2026-09-20(일) 22:00 KST — 여전히 09-14 로 시작한 주에 속한다
      const sunday = new Date('2026-09-20T13:00:00.000Z');

      expect(kstWeekStart(sunday).toISOString()).toBe(
        '2026-09-13T15:00:00.000Z',
      );
    });

    it('월요일 자정 직후는 자기 자신이다', () => {
      // 2026-09-14(월) 00:00 KST 정각
      const mondayMidnight = new Date('2026-09-13T15:00:00.000Z');

      expect(kstWeekStart(mondayMidnight).toISOString()).toBe(
        '2026-09-13T15:00:00.000Z',
      );
    });

    it('월요일 자정 직전은 이전 주에 속한다', () => {
      // 2026-09-13(일) 23:59:59.999 KST
      const justBefore = new Date('2026-09-13T14:59:59.999Z');

      expect(kstWeekStart(justBefore).toISOString()).toBe(
        '2026-09-06T15:00:00.000Z',
      );
    });
  });

  describe('kstNextWeekStart — 주간 집계의 상한', () => {
    it('그 주의 시작에서 정확히 7일 뒤다', () => {
      const friday = new Date('2026-09-18T10:00:00.000Z');

      expect(kstNextWeekStart(friday).toISOString()).toBe(
        '2026-09-20T15:00:00.000Z',
      );
    });
  });
});

import { KST_OFFSET_MS, kstCalendarDate, kstDateString, kstHour } from './kst';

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
});

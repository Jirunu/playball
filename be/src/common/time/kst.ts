/**
 * @file KST 달력 좌표 헬퍼 (KST Calendar Helpers)
 * @description UTC `Date` 를 한국 표준시(UTC+9) 달력으로 읽는 공용 변환. 판정은 하지 않는다.
 */

/**
 * 한국 표준시(KST, UTC+9) 오프셋 (밀리초).
 *
 * **고정값이어도 되는 이유** — 한국에는 서머타임이 없다. 1988년 이후 UTC+9 에서 바뀐 적이
 * 없어서 오프셋 하나로 달력 변환이 끝난다.
 */
export const KST_OFFSET_MS = 9 * 60 * 60 * 1000;

/**
 * KST 기준 시(0-23).
 *
 * @param at 기준 시각 (UTC)
 * @returns 그 시각을 한국 달력으로 읽었을 때의 시 (0-23)
 */
export function kstHour(at: Date): number {
  return new Date(at.getTime() + KST_OFFSET_MS).getUTCHours();
}

/**
 * KST 달력 날짜를 `YYYY-MM-DD` 로. AI 의 `date` 파라미터가 이 모양을 쓴다.
 *
 * @param at 기준 시각 (UTC)
 * @returns 한국 달력 날짜 문자열 `YYYY-MM-DD`
 */
export function kstDateString(at: Date): string {
  return new Date(at.getTime() + KST_OFFSET_MS).toISOString().slice(0, 10);
}

/**
 * KST 달력 날짜를 `@db.Date` 비교용 UTC 자정 값으로 만든다.
 *
 * Prisma 의 `@db.Date` 컬럼은 시각 없는 날짜라 **UTC 자정 `Date`** 로 비교해야 한다.
 * 9시간을 더해 한국 달력의 연·월·일을 뽑은 뒤, 그 세 값으로 `Date.UTC` 를 다시 만든다 —
 * 시·분·초·밀리초가 전부 0 이 된다.
 *
 * @param at 기준 시각 (UTC)
 * @returns 한국 달력으로 그날에 해당하는 UTC 자정 `Date`
 */
export function kstCalendarDate(at: Date): Date {
  const shifted = new Date(at.getTime() + KST_OFFSET_MS);
  return new Date(
    Date.UTC(
      shifted.getUTCFullYear(),
      shifted.getUTCMonth(),
      shifted.getUTCDate(),
    ),
  );
}

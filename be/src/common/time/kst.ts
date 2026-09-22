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

// ─────────────────────────────────────────────────────────────
// 하루의 경계 — 일일 충전 한도가 쓴다 (S15P21A503-648)
//
// 🔴 **위의 달력 좌표 헬퍼와 목적이 다르다.** 저쪽은 *"이 시각을 한국 달력으로 읽으면
// 몇 시·며칠인가"*, 이쪽은 *"그 하루가 언제 시작하고 언제 끝나는가"* 다. 원래 별도 파일
// (`common/kst-day.ts`)이었는데 `KST_OFFSET_MS` 가 두 벌이 되어 여기로 합쳤다
// (S15P21A503-673).
// ─────────────────────────────────────────────────────────────

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * `now` 가 속한 KST 달력일이 시작된 순간.
 *
 * 돌려주는 `Date` 는 그 순간의 **절대 시각**이다 — KST 자정은 UTC 로 전날 15:00 이므로
 * `2026-09-17 00:00 KST` 는 `2026-09-16T15:00:00.000Z` 로 나온다. 원장 조회의
 * `createdAt >= ?` 에 그대로 넣을 수 있다(`point_transactions.createdAt` 이 timestamptz 다).
 *
 * 🔴 **`Date` 의 로컬 시간 메서드(`getHours`·`setHours`)를 쓰지 않는다.** 그것들은 서버의
 * TZ 환경변수를 따르므로 배포 환경이 UTC 면 경계가 9시간 밀린다. 예외가 나지 않고 조용히
 * 틀리는 종류라, 계산을 전부 epoch 밀리초 산술로 한다.
 *
 * @param now 기준 시각
 * @returns 그 시각이 속한 KST 달력일의 00:00
 */
export function kstDayStart(now: Date): Date {
  // KST 로 옮겨 놓고 자르면 "KST 기준 자정" 이 된다. 자른 뒤 다시 UTC 로 되돌린다.
  const shifted = now.getTime() + KST_OFFSET_MS;

  return new Date(Math.floor(shifted / DAY_MS) * DAY_MS - KST_OFFSET_MS);
}

/**
 * `now` 가 속한 KST 달력일의 **다음** 자정 — 곧 일일 충전 한도가 리셋되는 시각이다.
 *
 * 화면이 *"오늘 한도를 다 썼습니다. HH:mm 에 초기화됩니다"* 를 그리는 근거로 쓴다
 * (S15P21A503-649).
 *
 * @param now 기준 시각
 * @returns 다음 KST 자정
 */
export function kstNextDayStart(now: Date): Date {
  return new Date(kstDayStart(now).getTime() + DAY_MS);
}

// ─────────────────────────────────────────────────────────────
// 주의 경계 — 주간 랭킹이 쓴다 (S15P21A503-795)
// ─────────────────────────────────────────────────────────────

const WEEK_MS = 7 * DAY_MS;

/**
 * `now` 가 속한 KST 달력주가 시작된 순간. **한 주는 월요일에 시작한다.**
 *
 * 하루 경계와 같은 규칙으로 절대 시각을 돌려준다 — `2026-09-14 00:00 KST`(월)는
 * `2026-09-13T15:00:00.000Z` 다. `settledAt >= ?` 에 그대로 넣을 수 있다.
 *
 * 🔴 **`getUTCDay()` 를 그대로 빼면 일요일에 틀린다.** 그 함수는 일요일에 `0` 을 주므로
 * `dayStart − day × DAY` 로 쓰면 일요일에 아무것도 빼지 않아 **그날이 주의 시작**이 된다.
 * 실제로는 주의 마지막 날이다. 그래서 월요일이 0 이 되도록 `(day + 6) % 7` 로 옮긴다 —
 * 일요일은 6 이 되어 6일 전으로 간다.
 *
 * 요일 판정을 `kstDayStart` 의 결과 위에서 하는 것도 의도다. 원본 시각에서 바로 읽으면
 * 그 시각의 UTC 요일이 나와 KST 자정~09:00 구간이 전날 요일로 잡힌다.
 *
 * @param now 기준 시각
 * @returns 그 시각이 속한 KST 달력주의 월요일 00:00
 */
export function kstWeekStart(now: Date): Date {
  const dayStart = kstDayStart(now);
  const kstWeekday = new Date(dayStart.getTime() + KST_OFFSET_MS).getUTCDay();
  const daysSinceMonday = (kstWeekday + 6) % 7;

  return new Date(dayStart.getTime() - daysSinceMonday * DAY_MS);
}

/**
 * `now` 가 속한 KST 달력주의 **다음** 시작 — 주간 집계의 상한이다.
 *
 * 상한을 `now` 가 아니라 주의 끝으로 잡는 이유는 계획서 §3-2 에 있다. `settledAt` 은
 * 미래일 수 없어 결과가 같지만, 경계가 고정돼야 응답의 `periodEnd` 가 거짓말을 하지 않는다.
 *
 * @param now 기준 시각
 * @returns 다음 KST 월요일 00:00
 */
export function kstNextWeekStart(now: Date): Date {
  return new Date(kstWeekStart(now).getTime() + WEEK_MS);
}

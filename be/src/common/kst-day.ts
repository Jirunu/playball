/**
 * @file kst-day.ts
 * @description 일일 충전 한도가 쓰는 **KST 달력일의 경계** (S15P21A503-648).
 *
 * ## 왜 SQL 이 아니라 여기인가
 *
 * 같은 경계를 두 곳이 쓴다 — 충전 판정(`balance/ledger.ts` 의 `grantSoft`)과 잔액 조회가
 * 내려줄 사용량·리셋 시각(S15P21A503-649). `date_trunc(... AT TIME ZONE 'Asia/Seoul')` 로
 * 각 쿼리에 묻어 두면 양쪽이 같은 식을 따로 들게 되고, 한쪽만 고쳐질 때 *"막힌 이유"* 와
 * *"화면이 보여준 잔여"* 가 어긋난다. 순수 함수 하나면 그 갈림이 생기지 않는다.
 *
 * ## 고정 오프셋을 쓰는 근거
 *
 * KST 는 **서머타임이 없다.** 1988년 이후 언제나 UTC+09:00 이라 날짜 라이브러리를
 * 들이지 않는다(CLAUDE.md §3 — 기존 도구로 되면 의존성을 늘리지 않는다).
 *
 * 🔴 **`Date` 의 로컬 시간 메서드(`getHours`·`setHours`)를 쓰지 않는다.** 그것들은 서버의
 * TZ 환경변수를 따르므로 배포 환경이 UTC 면 경계가 9시간 밀린다. 예외가 나지 않고 조용히
 * 틀리는 종류라, 계산을 전부 epoch 밀리초 산술로 한다.
 */

/** KST = UTC+09:00 (서머타임 없음). */
const KST_OFFSET_MS = 9 * 60 * 60 * 1000;

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * `now` 가 속한 KST 달력일이 시작된 순간.
 *
 * 돌려주는 `Date` 는 그 순간의 **절대 시각**이다 — KST 자정은 UTC 로 전날 15:00 이므로
 * `2026-09-17 00:00 KST` 는 `2026-09-16T15:00:00.000Z` 로 나온다. 원장 조회의
 * `createdAt >= ?` 에 그대로 넣을 수 있다(`point_transactions.createdAt` 이 timestamptz 다).
 *
 * @param now 기준 시각
 * @returns 그 시각이 속한 KST 달력일의 00:00
 */
export function kstDayStart(now: Date): Date {
  // KST 로 옮겨 놓고 자르면 "KST 기준 자정"이 된다. 자른 뒤 다시 UTC 로 되돌린다.
  const shifted = now.getTime() + KST_OFFSET_MS;

  return new Date(Math.floor(shifted / DAY_MS) * DAY_MS - KST_OFFSET_MS);
}

/**
 * `now` 가 속한 KST 달력일의 **다음** 자정 — 곧 한도가 리셋되는 시각이다.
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

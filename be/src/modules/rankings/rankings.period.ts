/**
 * @file 랭킹 기간 경계 (Ranking Period Boundaries)
 * @description `period` 를 집계 질의의 `[from, to)` 로 바꾼다. KST 달력 기준이다.
 */

import {
  KST_OFFSET_MS,
  kstDayStart,
  kstNextDayStart,
  kstNextWeekStart,
  kstWeekStart,
} from '../../common/time/kst';
import type { RankingPeriod } from './ranking-board';

/**
 * 시즌이 시작하는 KST 달력 날짜.
 *
 * **1월 1일로 둔 이유** — 지금 저장소의 데이터가 전부 한 해 안에 있어 "올해 1월 1일" ·
 * "KBO 개막일" · "전체 누적" 셋의 결과가 같다. 셋 중 **설명이 가장 짧은 것**을 골랐다.
 * KBO 개막일(보통 3월 말)로 옮기고 싶으면 이 상수만 바꾼다 — 달력 계산은 그대로다.
 *
 * ⚠️ 여기를 바꾸면 `rankings.period.spec.ts` 의 시즌 테스트가 먼저 깨진다. 의도된 것이다.
 */
export const SEASON_START_MONTH_DAY = { month: 1, day: 1 } as const;

/** 집계 질의에 그대로 넣는 반열린 구간. */
export type PeriodRange = { from: Date; to: Date };

/**
 * 집계 스냅샷의 창. `RankingPeriod` 셋에 **전 기간**이 하나 더 있다.
 *
 * `'ALL'` 은 `GET /rankings` 의 `period` 값이 아니다 — 연속 적중 랭킹이 안에서만 쓴다.
 * 그래서 `RANKING_PERIODS` 에 넣지 않는다 (넣으면 공개 파라미터가 하나 늘어난다).
 */
export type AggregateWindow = RankingPeriod | 'ALL';

/**
 * `now` 가 속한 KST 연도의 시즌 시작 순간.
 *
 * 연·월·일을 KST 달력으로 읽어 다시 조립한 뒤 오프셋을 빼 절대 시각으로 되돌린다.
 * `Date` 의 로컬 시간 메서드를 쓰지 않는 것은 `kst.ts` 와 같은 이유다 — 서버 TZ 에 따라
 * 조용히 9시간이 밀린다.
 */
function seasonStart(now: Date): Date {
  const kstYear = new Date(now.getTime() + KST_OFFSET_MS).getUTCFullYear();

  return new Date(
    Date.UTC(
      kstYear,
      SEASON_START_MONTH_DAY.month - 1,
      SEASON_START_MONTH_DAY.day,
    ) - KST_OFFSET_MS,
  );
}

/**
 * `period` 를 집계 구간으로 바꾼다.
 *
 * ## 🔴 상한을 `now` 로 잡지 않는다
 *
 * `settledAt` 은 미래일 수 없으므로 집계 **결과**는 어느 쪽이든 같다. 그런데 상한이 `now`
 * 면 질의 인자가 매 호출 달라져, 응답의 `periodEnd` 가 *"이 순간까지 반영됐다"* 고
 * 말하게 된다. 실제로는 최대 60초 묵은 캐시 스냅샷이다. 경계를 기간의 끝으로 고정하고
 * **스냅샷 시각은 `asOf` 로 따로** 싣는 것이 정직하다 (계획서 §3-2).
 *
 * @param period 조회 기간
 * @param now 기준 시각
 * @returns `[from, to)` — `from` 포함, `to` 제외
 */
export function periodRange(period: RankingPeriod, now: Date): PeriodRange {
  switch (period) {
    case 'DAILY':
      return { from: kstDayStart(now), to: kstNextDayStart(now) };
    case 'WEEKLY':
      return { from: kstWeekStart(now), to: kstNextWeekStart(now) };
    case 'SEASON':
      // 상한이 "내일 자정" 인 것은 **오늘 정산된 건을 포함하기 위해서**다.
      // 오늘 자정으로 두면 오늘 끝난 경기가 시즌 집계에서 빠진다.
      return { from: seasonStart(now), to: kstNextDayStart(now) };
  }
}

/**
 * 전 기간 구간. 연속 적중 랭킹 전용이다.
 *
 * ## 🔴 시즌으로 자르면 **해가 바뀌는 순간 연승자가 사라진다**
 *
 * 연속 길이는 폼 질의가 기간 없이 계산하는데, 순위표의 나머지 칸(적중률·투입·회수)은 집계
 * 스냅샷에서 온다. 그 스냅샷이 시즌이면 **1월 1일 00:00 에 지난해 10연승자의 줄이
 * 통째로 없어진다** — 연속은 살아 있는데 표에서 사라지는 것이라, 이 랭킹이 답하려던 질문
 * ("지금 누가 몇 연승인가")에 정확히 반대로 답한다.
 *
 * 그래서 연속 적중만 창을 전 기간으로 연다. 두 값(연속과 통계)이 같은 범위를 보게 된다.
 *
 * ⚠️ 그래서 봉투의 `periodStart` 가 **1970-01-01** 이다. 화면이 그것을 적지 않는 것을
 * 확인했고(`fe/src/features/rankings` 는 파싱만 하고 그리지 않는다), *"전 기간"* 을
 * 정직하게 말하는 값이 달리 없다 — 가장 이른 정산 시각을 쓰려면 질의가 하나 더 든다.
 */
export function allTimeRange(now: Date): PeriodRange {
  return { from: new Date(0), to: kstNextDayStart(now) };
}

/**
 * @file 랭킹 집계 질의 (Ranking Aggregation Queries)
 * @description raw SQL 두 벌. 조립은 `ranking-board.ts`, 캐시는 `rankings.service.ts` 가 한다.
 *
 * ## 왜 Prisma 질의가 아니라 raw SQL 인가
 *
 * 적중 판정이 `bets.optionIndex = betting_events.winningOptionIndex` 라는 **두 표의 컬럼
 * 비교**인데 Prisma 의 `where` 는 그것을 표현하지 못한다. `claims.service.ts` 는 한 사람의
 * 행만 읽어 JS 에서 셌지만, 랭킹은 **전체 사용자를 `GROUP BY`** 해야 해서 그 길이 없다.
 * 그 파일의 주석이 *"목록이 커져 이것이 보이면 그때 집계를 따로 뗀다"* 고 예고한 자리다.
 */

import type { UserRole } from '@app/shared';

import type { PrismaService } from '../../common/prisma/prisma.service';
import type { FormResult, RankingAggregate } from './ranking-board';

/**
 * 공개 순위표에서 빼는 역할.
 *
 * 🔴 **운영 계정이 공개 랭킹에 섞이면 안 된다.** 관리자는 결과를 확정하는 쪽이라 같은 표에
 * 세울 대상이 아니고, 무엇보다 시연·점검으로 넣은 베팅이 남의 등수를 한 칸씩 밀어낸다.
 *
 * `USER_ROLES[1]` 로 꺼내지 않는 것은 그 배열이 *"순서에 의미를 싣지 마라"* 고 못박아
 * 두었기 때문이다. 문자열을 적되 `UserRole` 로 묶어, 역할 이름이 바뀌면 컴파일이 깨지게 한다.
 *
 * ⚠️ 관리자 본인이 랭킹을 열면 `me` 가 `null` 이다 — 집계에 자기 줄이 없으므로. 공개 화면의
 * 정확함을 위해 감수한다.
 */
const EXCLUDED_ROLE: UserRole = 'ADMIN';

/**
 * 집계 질의 한 줄의 raw 결과.
 *
 * `$queryRaw` 는 Prisma 가 타입을 만들어 주지 않으므로 여기서 선언한다. **컬럼 별칭과
 * 짝**이라 한쪽만 고치면 런타임에 `undefined` 가 흐른다 — 함께 고친다.
 */
interface AggregateRow {
  userId: bigint;
  nickname: string;
  supportedTeam: string | null;
  joinedAt: Date;
  settledBets: number;
  hitBets: number;
  staked: bigint;
  payout: bigint;
  hitStaked: bigint;
  bestPayout: bigint;
  firstSettledAt: Date;
  lastSettledAt: Date;
}

interface FormRow {
  userId: bigint;
  streak: number;
  recentForm: string[];
}

/** 최근 폼에 담을 경기 수. 늘리려면 이 숫자 하나만 바꾼다. */
const RECENT_FORM_SIZE = 5;

/**
 * 기간 안에서 사용자별 성적을 집계한다.
 *
 * ## 🔴 `::bigint` · `::int` 캐스팅을 지운다면
 *
 * Postgres 의 `SUM(bigint)` 은 **`numeric`** 을 돌려주고, Prisma 는 그것을 `Decimal` 로
 * 넘긴다. `bigint` 를 기대한 `payout - staked` 가 **예외 없이 조용히** 틀어진다.
 * `COUNT(*)` 도 `bigint` 라 `::int` 가 없으면 `settledBets` 가 `BigInt` 로 온다.
 *
 * ## 사용자 조인을 여기서 하는 이유
 *
 * 페이지에 뿌릴 20명만 따로 읽는 방법도 있지만, **구단 랭킹이 전체 참여자의
 * `supportedTeam` 을 필요로 한다.** 여기서 한 번 조인해 두면 스냅샷 하나로 개인·구단
 * 랭킹이 모두 만들어져 질의가 하나 줄어든다. 기본키 조인이라 비용도 작다.
 *
 * ⚠️ 그래서 닉네임·구단이 **스냅샷에 갇힌다.** 바꿔도 캐시 TTL(20초) 안에는 옛 값이 보인다.
 *
 * @param prisma 프리즈마 클라이언트
 * @param from 기간 시작 (포함)
 * @param to 기간 끝 (제외)
 * @returns 사용자별 집계. 기간 안에 판정된 참여가 없는 사용자는 줄이 없다
 */
export async function fetchAggregates(
  prisma: PrismaService,
  from: Date,
  to: Date,
): Promise<RankingAggregate[]> {
  const rows = await prisma.$queryRaw<AggregateRow[]>`
    SELECT b."userId",
           u."nickname",
           u."supportedTeam",
           u."createdAt"                                                          AS "joinedAt",
           COUNT(*)::int                                                          AS "settledBets",
           COUNT(*) FILTER (WHERE b."optionIndex" = e."winningOptionIndex")::int  AS "hitBets",
           SUM(b."amount")::bigint                                                AS "staked",
           SUM(COALESCE(b."payoutAmount", 0))::bigint                             AS "payout",
           COALESCE(
             SUM(b."amount") FILTER (WHERE b."optionIndex" = e."winningOptionIndex"),
             0
           )::bigint                                                              AS "hitStaked",
           MAX(COALESCE(b."payoutAmount", 0))::bigint                             AS "bestPayout",
           MIN(e."settledAt")                                                     AS "firstSettledAt",
           MAX(e."settledAt")                                                     AS "lastSettledAt"
      FROM "bets" b
      JOIN "betting_events" e ON e."id" = b."eventId"
      JOIN "users" u ON u."id" = b."userId"
     WHERE b."status" = 'CONFIRMED'
       AND e."status" = 'SETTLED'
       AND e."winningOptionIndex" IS NOT NULL
       AND u."role" <> ${EXCLUDED_ROLE}
       AND e."settledAt" >= ${from}
       AND e."settledAt" <  ${to}
     GROUP BY b."userId", u."nickname", u."supportedTeam", u."createdAt"
  `;

  return rows;
}

/**
 * 사용자별 **현재 연속 적중**과 **최근 5경기 폼**을 한 번에 읽는다.
 *
 * ## 둘이 같은 질의인 이유
 *
 * `judged` 는 이미 사용자별로 최신순 번호(`rn`)가 매겨진 적중/미적중 목록이다. 연속 적중은
 * *"처음 틀린 자리 − 1"* 이고 최근 폼은 *"`rn <= 5` 를 모은 것"* 이라, **같은 CTE 를
 * 재사용하므로 스캔이 늘지 않는다.**
 *
 * ## ⚠️ 기간을 타지 않는다
 *
 * "현재 연속" 은 기간을 자르는 순간 뜻이 사라진다(지난주로 자른 연속 적중은 무엇인가?).
 * 최근 폼도 같은 이유로 전 기간이다 — **일간 랭킹 화면에도 어제 경기가 폼에 섞여 보인다.**
 * 화면 라벨을 "최근 5경기" 로 두고 기간명을 붙이지 않는 것이 그 대응이다.
 *
 * 🔴 `ORDER BY` 의 둘째 칸 `b."id" DESC` 가 필요하다. 같은 경기에서 정산된 건들은
 * `settledAt` 이 **동일**해서, 이것이 없으면 연속 길이가 실행마다 달라질 수 있다.
 *
 * ⚠️ 여기서는 역할을 거르지 않는다. `users` 를 조인하지 않는 질의라 거르려면 조인을 하나
 * 늘려야 하는데, 결과 맵은 **집계에 줄이 있는 사용자에게만** 붙으므로 관리자 항목은 어차피
 * 아무 데도 쓰이지 않는다. 걸러서 얻는 것이 없다.
 *
 * @param prisma 프리즈마 클라이언트
 * @returns `userId` 문자열 → 연속·폼
 */
export async function fetchForms(
  prisma: PrismaService,
): Promise<Map<string, { streak: number; recentForm: FormResult[] }>> {
  const rows = await prisma.$queryRaw<FormRow[]>`
    WITH judged AS (
      SELECT b."userId",
             (b."optionIndex" = e."winningOptionIndex") AS is_hit,
             ROW_NUMBER() OVER (
               PARTITION BY b."userId"
               ORDER BY e."settledAt" DESC, b."id" DESC
             ) AS rn
        FROM "bets" b
        JOIN "betting_events" e ON e."id" = b."eventId"
       WHERE b."status" = 'CONFIRMED'
         AND e."status" = 'SETTLED'
         AND e."winningOptionIndex" IS NOT NULL
    ),
    first_miss AS (
      SELECT "userId", MIN(rn) AS miss_rn
        FROM judged
       WHERE NOT is_hit
       GROUP BY "userId"
    ),
    streaks AS (
      SELECT j."userId",
             COALESCE(f.miss_rn - 1, MAX(j.rn))::int AS streak
        FROM judged j
        LEFT JOIN first_miss f ON f."userId" = j."userId"
       GROUP BY j."userId", f.miss_rn
    ),
    recent AS (
      SELECT "userId",
             array_agg(
               CASE WHEN is_hit THEN 'HIT' ELSE 'MISS' END ORDER BY rn
             ) AS recent_form
        FROM judged
       WHERE rn <= ${RECENT_FORM_SIZE}
       GROUP BY "userId"
    )
    SELECT s."userId", s."streak", r.recent_form AS "recentForm"
      FROM streaks s
      JOIN recent r ON r."userId" = s."userId"
  `;

  return new Map(
    rows.map((row) => [
      row.userId.toString(),
      {
        streak: row.streak,
        // SQL 의 CASE 가 두 값만 만들지만 raw 결과는 `string[]` 로 온다.
        recentForm: row.recentForm as FormResult[],
      },
    ]),
  );
}

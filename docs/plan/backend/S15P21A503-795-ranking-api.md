# S15P21A503-795 — 랭킹 집계 조회 API 구현

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-795](https://ssafy.atlassian.net/browse/S15P21A503-795) |
| 제목 | [BE] 랭킹 집계 조회 API 구현 |
| 브랜치 | `feature/S15P21A503-795-ranking-api` (`develop` 에서) |
| 담당 | 이예준 |
| 상위 에픽 | [S15P21A503-794](https://ssafy.atlassian.net/browse/S15P21A503-794) — [DEV] 4.0 사용자가 랭킹을 확인한다 |
| 스토리 포인트 | 5 |
| 짝 티켓 | [S15P21A503-797](https://ssafy.atlassian.net/browse/S15P21A503-797) (FE, `relates to`) |

**완료 기준** (티켓 원문)

1. `GET /rankings` 가 metric(적중률·수익률·순수익) × period(일간·주간·시즌)로 순위를 내려준다
2. `GET /rankings/streaks` · `GET /rankings/teams` 가 연속 적중과 응원 구단별 랭킹을 내려준다
3. `@OptionalAuth` 로 비로그인도 200 이고, 로그인 시 봉투의 `me` 에 내 순위가 실린다 (순위권 밖이어도)
4. 기간 기준 시각은 `event.settledAt` 이고 경계는 KST 다
5. 최소 참여 건수 미달자는 순위에서 빠지고, 그 하한값이 응답에 실린다
6. 동점 tiebreak 이 결정적이라 같은 요청이 항상 같은 순서를 준다
7. 응답에 `walletAddress` 를 넣지 않는다

---

## 1. 왜 이 작업이 필요한가

지금 이 서비스에는 **다른 사람과 자기를 비교할 자리가 없다.** 참여하고, 결과를 보고, 수령하면
그 경기는 끝이다. `/account` 가 내 적중률을 보여주지만 그 숫자가 높은 건지 낮은 건지 판단할
기준이 없다.

랭킹은 그 기준을 만든다. 그리고 **재방문 이유**를 만든다 — 경기가 정산될 때마다 순위가 움직이고,
내가 몇 위인지는 오늘 다시 들어와야 알 수 있다.

### 1-1. 새 판정 규칙을 만들지 않는 것이 이 티켓의 핵심 제약

적중 판정은 이미 존재한다. `be/src/modules/claims/claims.service.ts` 의 `computeHitStats` 와
`resolveIsHit` 가 그것이고, `/account` 의 내 적중률이 그 값이다.

**랭킹이 다른 규칙을 쓰면 같은 사람의 적중률이 화면 두 곳에서 다르게 보인다.** 그 순간 사용자는
둘 다 못 믿게 되고, 어느 쪽이 맞는지 코드를 읽기 전에는 우리도 모른다.

> ⚠️ 다만 **그 코드를 재사용할 수는 없다.** 모듈 경계가 막는다 — §2-4 를 먼저 읽는다.

## 2. 현재 상태

### 2-1. 이미 있는 것 — 랭킹의 재료는 전부 갖춰져 있다

| 재료 | 위치 | 이 티켓에서 |
|---|---|---|
| 적중 판정 규칙 | `modules/claims/claims.service.ts` `computeHitStats` · `resolveIsHit` | **읽어서 옮긴다** (import 불가, §2-4) |
| 정산 시점 지급액 | `indexer/handlers/settle.ts` | **수령 여부와 무관하게** 전원 기록 |
| 응원 구단 | `users.supportedTeam` | `NULL` 가능 (ADR-0013) |
| 비로그인 허용 + 로그인 식별 | `common/auth/optional-auth.decorator.ts` · `maybe-current-user.decorator.ts` | 그대로 쓴다 |
| KST 달력 헬퍼 | `common/time/kst.ts` (`kstDayStart` · `kstNextDayStart`) | 주간 경계만 없다 |
| **BigInt → 문자열 직렬화** | `common/interceptors/response.interceptor.ts` | **전역이다. 손으로 변환하지 않는다** |
| 봉투 `{ success, data }` | 같은 인터셉터 | 페이지 정보는 `data` 안 (§7 규약) |
| **레이트리밋** | `common/guards/app-throttler.guard.ts` (`APP_GUARD` 전역) | 자동 적용. **추가 작업 없음** |
| 페이지네이션 규약 | `docs/api_convention.md` §7 | `page`(1부터) · `size`(기본 20, 최대 100) |

`payoutAmount` 가 **정산 시점에** 채워진다는 점이 중요하다. `settle.ts` 는 미적중 건도
`payoutAmount = 0` 으로 일괄 갱신하고, 적중자 0명인 경기도 전원 0 을 쓴다. 그래서 사용자가 수령
버튼을 누르지 않아도 수익 집계가 정확하다 — **수령 여부를 조건에 넣을 필요가 없다.**

### 2-2. 없는 것

- 랭킹 모듈·엔드포인트·DTO 전부 없다
- 여러 사용자를 가로질러 집계하는 질의가 저장소에 하나도 없다 (`computeHitStats` 는 한 사람만 본다)
- 주간(월요일 시작) KST 경계 헬퍼가 없다

### 2-3. `computeHitStats` 가 남긴 예고

그 함수의 주석은 집계를 JS 로 한 이유를 이렇게 적어 뒀다.

> 적중 판정은 `bet.optionIndex = event.winningOptionIndex` 라는 **두 표의 컬럼 비교**인데,
> Prisma 의 `where` 는 그것을 표현하지 못한다. (…) **목록이 커져 이것이 보이면 그때 집계를 따로 뗀다.**

이 티켓이 그 "그때" 다. 한 사람이 아니라 **전체 사용자**를 `GROUP BY` 해야 하므로 행을 전부 JS 로
끌어올 수 없다. raw SQL 을 쓰는 것은 그 주석이 예고한 경로이지 패턴 이탈이 아니다.

### 2-4. 🔴 모듈 경계가 코드 재사용을 막는다

`be/.dependency-cruiser.cjs` 의 첫 규칙:

```js
name: 'no-cross-module-import',
from: { path: '^src/modules/([^/]+)/' },
to:   { path: '^src/modules/(?!$1)[^/]+/' },
severity: 'error',
```

**`src/modules/rankings/` 는 `src/modules/claims/` 를 import 할 수 없다.** 즉 §1-1 의
*"같은 규칙을 쓴다"* 는 **함수 재사용이 아니라 규칙 복제**라는 뜻이다. 계획 단계에서 이것을
분명히 해 둔다 — 구현 중에 발견하면 `pnpm depcruise` 가 MR 직전에 터진다.

복제가 만드는 위험(규칙이 두 곳에 산다)의 대응은 §4-8 에 있다.

같은 파일의 `modules-cannot-touch-indexer` 도 있다. `settle.ts` 는 **근거로 읽을 뿐 import 하지
않는다** — 이 티켓은 온체인 유래 데이터를 읽기만 한다.

## 3. 무엇을 할 것인가

### 3-1. 판정 규칙 — 그대로 옮긴다

```text
모집단  bet.status = 'CONFIRMED'
      ∧ event.status = 'SETTLED'
      ∧ event.winningOptionIndex IS NOT NULL
      ∧ event.settledAt ∈ [기간 시작, 기간 끝)

적중    bet.optionIndex = event.winningOptionIndex
```

- `QUEUED` · `REJECTED` 는 체인에 들어가지 않았으므로 빠진다
- 취소(`CANCELLED`) 경기는 `status = 'SETTLED'` 조건에서 자동으로 빠진다 — 없던 일이라 맞고 틀리고가 없다

### 3-2. 기간 — 기준 시각은 `settledAt`, 경계는 KST

| period | 범위 `[시작, 끝)` |
|---|---|
| `DAILY` | 오늘 00:00 KST ~ **내일 00:00 KST** |
| `WEEKLY` | 이번 주 월 00:00 KST ~ **다음 주 월 00:00 KST** |
| `SEASON` | 시즌 시작 ~ **내일 00:00 KST** (§7-1) |

기준을 `bet.createdAt` 이 아니라 `event.settledAt` 으로 잡은 이유: 참여 시각을 기준으로 하면
**당일 랭킹이 하루 종일 비어 있다.** 오늘 건 베팅은 오늘 저녁에야 정산되므로 적중률의 분모가
0 이다. 정산 시각을 기준으로 하면 경기가 끝날 때마다 순위가 움직여 랭킹판을 다시 볼 이유가 생긴다.

**상한을 `now` 로 잡지 않는다.** `settledAt` 은 미래일 수 없으므로 결과는 같지만, 상한이
`now` 면 질의 인자가 매 호출 달라져 캐시·응답의 `periodEnd` 가 "이 순간 기준" 이라고 거짓말을
한다. 실제로는 최대 60초 묵은 스냅샷이다(§4-5). 경계를 고정하고 **스냅샷 시각은 `asOf` 로 따로
싣는다**(§3-9).

🔴 **경계를 UTC 로 자르면 안 된다.** KBO 야간 경기는 21~22시에 끝나고 정산도 그때 일어난다.
UTC 로 자르면 그날 경기의 상당수가 다음 날 랭킹으로 넘어간다. `common/time/kst.ts` 에
`kstWeekStart` 를 더해 쓴다 — `kstDayStart` 가 이미 같은 방식으로 `15:00Z` 경계를 다루고 있다.

### 3-3. 집계 질의 — 한 번 돌리고 배열을 캐시한다

**요청 하나당 쿼리 하나가 아니다.** period 당 전체 사용자 집계 배열을 한 번 만들어 캐시하고,
페이지도 내 순위도 그 배열에서 자른다. metric 3종 × 페이지 N 개 요청이 전부 **같은 캐시 한 벌**을
쓴다.

```sql
SELECT b."userId",
       COUNT(*)::int                                                          AS settled_bets,
       COUNT(*) FILTER (WHERE b."optionIndex" = e."winningOptionIndex")::int  AS hit_bets,
       SUM(b."amount")::bigint                                                AS staked,
       SUM(COALESCE(b."payoutAmount", 0))::bigint                             AS payout,
       -- ↓ 여기부터는 §3-11 의 "공짜 칸" 이다. 같은 스캔에 집계 함수만 더한다
       SUM(b."amount") FILTER (WHERE b."optionIndex" = e."winningOptionIndex")::bigint
                                                                              AS hit_staked,
       MAX(COALESCE(b."payoutAmount", 0))::bigint                             AS best_payout,
       MAX(e."settledAt")                                                     AS last_settled_at,
       MIN(e."settledAt")                                                     AS first_settled_at
FROM bets b
JOIN betting_events e ON e.id = b."eventId"
WHERE b.status = 'CONFIRMED'
  AND e.status = 'SETTLED'
  AND e."winningOptionIndex" IS NOT NULL
  AND e."settledAt" >= $1
  AND e."settledAt" <  $2
GROUP BY b."userId"
```

지표는 이 한 벌에서 전부 파생된다.

```text
적중률    hit_bets / settled_bets
수익률    payout / staked − 1     (staked = 0 은 모집단 정의상 생기지 않는다)
순수익    payout − staked         (BigInt)
평균 베팅  staked / settled_bets   (BigInt 나눗셈)
```

**집계 함수를 더하는 것은 행을 더 읽는 것이 아니다.** 같은 스캔·같은 `GROUP BY` 에 컬럼만
붙으므로 위 네 칸(`hit_staked`·`best_payout`·`last_settled_at`·`first_settled_at`)의 비용은
사실상 0 이다. 그래서 지금 안 쓰더라도 넣는다 (§3-11).

**정렬·순위 부여·최소 건수 필터·페이지·내 순위는 전부 JS 에서** 이 배열 위에 얹는다.
지표마다 SQL 을 따로 쓰지 않는 이유가 이것이다.

🔴 **캐시에는 필터 전 배열을 넣는다.** 최소 건수로 걸러낸 배열을 캐시하면 **미달 사용자의
`me` 를 만들 수 없다** — 그 사람의 참여 건수가 배열에서 사라지기 때문이다(§3-6 이 그 값을 쓴다).
필터는 요청마다 캐시된 원본 위에 얹는다.

### 3-4. 동점 처리

```text
1순위  해당 지표
2순위  정산 건수 많은 순     (표본이 큰 쪽이 위)
3순위  순수익 높은 순
4순위  userId 오름차순       ← 결정성 보장
```

마지막에 `userId` 가 없으면 같은 요청이 실행마다 다른 순서를 줄 수 있다. 순위 번호는 **표준
경쟁 순위**(1, 2, 2, 4)를 쓴다.

### 3-5. 최소 참여 건수

```text
DAILY 3건 · WEEKLY 10건 · SEASON 30건
```

미달자는 `items` 에서 빠진다. 하한값을 응답에 `minSettledBets` 로 실어 FE 가 화면에 그대로 적을
수 있게 한다 — 안 적으면 "왜 내가 없지" 가 문의로 온다.

순수익 랭킹에도 같은 하한을 건다. 순수익은 표본이 클수록 유리해서 하한이 덜 필요하지만,
**지표마다 하한이 다르면 "이 탭에서는 보이고 저 탭에서는 안 보이는" 사용자가 생긴다.**
설명 가능성을 택했다.

> ⚠️ 시즌 30건은 시연 데이터 규모에서 순위표를 통째로 비울 수 있다 (§7-2).

### 3-6. 🔴 `me` 는 세 갈래다 — `null` 하나로 뭉개지 않는다

여기가 이 설계에서 가장 틀리기 쉬운 자리다. `me` 를 "순위가 있으면 객체, 없으면 `null`" 로 두면
**FE 가 "몇 건 더 하면 순위에 드는지" 를 말할 수 없다.**

| 상황 | `me` |
|---|---|
| 비로그인, 또는 그 기간에 정산된 참여가 **0건** | `null` |
| 참여는 했지만 **최소 건수 미달** | `{ rank: null, settledBets: 2, hitBets: 1, … }` |
| 순위 있음 | `{ rank: 41, settledBets: 12, … }` |

즉 **`rank` 만 `null` 이 되고 통계는 살아 있다.** FE 는 `minSettledBets − me.settledBets` 로
"1건 더 참여하면 순위에 들어갑니다" 를 만든다 (-797 §3-4).

`me` 가 현재 페이지 안에 이미 있어도 그대로 싣는다 — 중복 표시를 피하는 것은 FE 의 판단이고,
서버가 페이지 내용에 따라 응답 모양을 바꾸면 그 규칙이 양쪽에 흩어진다.

### 3-7. 연속 적중 — 유일하게 다른 질의

`GROUP BY` 로 풀리지 않는다. 사용자별로 최근 정산 건부터 거슬러 올라가며 **처음 틀린 지점**을
찾아야 한다.

```sql
WITH judged AS (
  SELECT b."userId",
         (b."optionIndex" = e."winningOptionIndex") AS is_hit,
         ROW_NUMBER() OVER (PARTITION BY b."userId"
                            ORDER BY e."settledAt" DESC, b.id DESC) AS rn
  FROM bets b JOIN betting_events e ON e.id = b."eventId"
  WHERE b.status = 'CONFIRMED' AND e.status = 'SETTLED'
    AND e."winningOptionIndex" IS NOT NULL
),
first_miss AS (
  SELECT "userId", MIN(rn) AS miss_rn FROM judged WHERE NOT is_hit GROUP BY "userId"
)
SELECT j."userId", COALESCE(f.miss_rn - 1, MAX(j.rn))::int AS streak
FROM judged j LEFT JOIN first_miss f ON f."userId" = j."userId"
GROUP BY j."userId", f.miss_rn
```

`b.id DESC` 가 2차 정렬에 필요하다 — 같은 경기에서 정산된 건들은 `settledAt` 이 동일해서,
이것이 없으면 연속 길이가 실행마다 달라질 수 있다.

**기간 파라미터를 받지 않는다.** "현재 연속" 은 기간을 자르는 순간 뜻이 사라진다 (지난주로 자른
연속 적중은 무엇인가?). 그래서 별도 경로다.

#### 최근 5경기 폼(`recentForm`)이 같은 질의에서 공짜로 나온다

`judged` CTE 는 이미 사용자별로 **최신순 번호(`rn`)가 매겨진 적중/미적중 목록**이다.
`WHERE rn <= 5` 로 한 번 더 모으면 `["HIT","HIT","MISS","HIT","MISS"]` 가 그대로 나온다.
**같은 CTE 를 재사용하므로 스캔이 늘지 않는다.**

```sql
recent AS (
  SELECT "userId",
         array_agg(CASE WHEN is_hit THEN 'HIT' ELSE 'MISS' END ORDER BY rn) AS recent_form
  FROM judged WHERE rn <= 5 GROUP BY "userId"
)
```

⚠️ **`recentForm` 은 기간을 타지 않는다.** 이 질의에 기간 필터가 없기 때문이고, 의미상으로도
"최근 5경기" 는 일간·주간과 무관한 것이 자연스럽다. **일간 랭킹 화면에 어제 경기가 폼에 섞여
보인다** — 헷갈릴 수 있으므로 필드 설명에 적고, FE 도 라벨을 "최근 5경기" 로 둔다(기간명을
붙이지 않는다).

🔴 **그래서 `/rankings` 도 캐시 미스 때 질의가 2개다.** 집계 질의(§3-3)와 이 질의를 한 스냅샷에
합쳐 `(period)` 키로 함께 캐시한다 — 캐시 히트 시 요청당 DB 접근은 여전히 0 이다.

**하한은 `streak >= 2` 다.** 1은 "직전 한 번 맞혔다" 일 뿐이라 연속이 아니고, 이것을 안 걸면
한 번 참여해 맞힌 사람 전원이 순위표를 채운다. 동점은 `최근 정산 시각 늦은 순 → userId` 로 끊는다.

⚠️ **이 질의만 기간 필터가 없어 전체를 훑는다.** 시연 규모에서는 문제가 없지만 다른 질의와
비용 성격이 다르다는 것을 결과 문서에 적는다.

### 3-8. 구단 랭킹

3-3 의 집계를 `users.supportedTeam` 으로 다시 묶는다. **DB 를 다시 읽지 않는다** — 캐시된 배열을
팀으로 재집계할 뿐이다.

#### 🔴 "팀 적중률" 에 정의가 둘 있다. 둘 다 내려준다

이 계획서 초안이 §2 에서는 *"구단별 참여자 **평균** 적중률"*, §3-8 에서는 *"3-3 집계를 다시
묶는다"*(= 건수 가중) 라고 적어 서로 다른 말을 했다. **둘은 다른 값이다.**

```text
poolHitRate      Σ적중건 / Σ정산건        많이 베팅한 회원의 비중이 크다
memberAvgHitRate 회원별 적중률의 평균      회원 1인 1표
```

한 회원이 100건, 나머지 9명이 1건씩인 팀에서 두 값은 크게 갈린다. **어느 하나가 옳지 않으므로
둘 다 필드로 내려주고**, 기본 정렬만 `poolHitRate` 로 잡는다 (표본이 큰 쪽이 덜 흔들린다).
FE 가 나중에 다른 쪽으로 보여주고 싶어져도 서버를 다시 고치지 않는다. §7-5 에서 기본값을 묻는다.

#### 나머지 규칙

- `supportedTeam IS NULL` 인 회원(구단 칸이 생기기 전 가입자)은 **제외한다** — 미선택을 하나의
  팀처럼 세우면 없는 구단이 순위에 오른다
- 팀 하한은 **참여 회원 2명 이상 + 팀 정산 건수가 개인 하한과 동일** — 한 사람이 운 좋은 팀이
  1위가 되면 "구단 랭킹" 이 아니라 "그 사람 랭킹" 이다
- `me` 가 없다. 대신 응답에 `myTeam`(내 `supportedTeam` 코드)을 실어 FE 가 내 구단 행을
  강조할 수 있게 한다. 비로그인·미선택이면 `null`
- 팀 행에도 개인 행과 같은 재료를 싣는다 — `memberCount` · `settledBets` · `hitBets` ·
  `stakedPoint` · `payoutPoint` · `netProfitPoint` · `roi`. 전부 재집계라 비용이 0 이다

### 3-9. 엔드포인트와 응답

```text
GET /api/v1/rankings?metric=&period=&page=&size=
    metric  HIT_RATE(기본) | ROI | NET_PROFIT
    period  DAILY | WEEKLY(기본) | SEASON
GET /api/v1/rankings/streaks?page=&size=        ← period 없음
GET /api/v1/rankings/teams?period=              ← WEEKLY 기본
```

- 정의되지 않은 값·파라미터는 **400 `VALIDATION_FAILED`** 다. 전역 `ValidationPipe` 의
  `forbidNonWhitelisted: true`(`bootstrap.ts`)가 오타난 파라미터도 조용히 통과시키지 않는다
- 기본값을 서버가 갖는다. FE 가 기본값을 따로 들면 두 곳이 갈린다

```jsonc
{ "success": true, "data": {
  "items": [{
    "rank": 1,
    "userId": "12", "nickname": "…", "supportedTeam": "한화", "joinedAt": "2026-08-02T…Z",

    "settledBets": 14, "hitBets": 9, "missBets": 5, "hitRate": 0.643,

    "stakedPoint": "140000", "payoutPoint": "191000",
    "netProfitPoint": "51000", "roi": 0.364,
    "avgStakePoint": "10000",          // staked / settledBets
    "hitStakedPoint": "90000",         // 적중한 건들의 투입 합
    "bestPayoutPoint": "62000",        // 단건 최고 배당

    "streak": 3,                                        // 현재 연속 적중
    "recentForm": ["HIT","HIT","HIT","MISS","HIT"],     // 최신순 최대 5, 기간 무관
    "firstSettledAt": "2026-09-15T…Z", "lastSettledAt": "2026-09-18T…Z"
  }],

  "page": 1, "size": 20, "totalElements": 37, "totalPages": 2,

  "me": {
    "rank": null,                      // 미달이면 null, 통계는 살아 있다 (§3-6)
    "percentile": null,                // 순위 있을 때 0.12 = 상위 12%
    "nextRank": null,                  // 바로 위 순위의 행 (items 와 같은 스키마)
    "toRankedBets": 8,                 // 순위에 들기까지 남은 정산 건수
    "userId": "88", "settledBets": 2, "…": "…"
  },

  "minSettledBets": 10,
  "summary": {                         // 기간 전체 통계. 캐시 배열에서 계산 — DB 접근 없음
    "totalParticipants": 122,          // 하한 적용 전 참여자 수
    "rankedParticipants": 37,          // = totalElements
    "averageHitRate": 0.481,
    "medianHitRate": 0.470,
    "topHitRate": 0.643,
    "totalSettledBets": 1841,
    "totalStakedPoint": "18410000",
    "totalPayoutPoint": "17489500"
  },

  "periodStart": "2026-09-14T15:00:00Z",
  "periodEnd":   "2026-09-21T15:00:00Z",
  "asOf":        "2026-09-18T07:12:00Z"
}}
```

- `me` 를 봉투에 싣는 것은 `GET /users/{id}/claims` 가 `hitRate` 를 봉투에 싣는 것과 같은 선례다
- **금액 필드는 서비스가 `bigint` 로 반환하면 된다.** `ResponseInterceptor` 가 전역에서
  문자열로 직렬화한다 — DTO 에서 손으로 `.toString()` 하지 않는다. 다만 응답 DTO 의 **타입은
  `string`** 이어야 Swagger 와 FE 계약이 맞는다
- `hitRate` · `roi` 는 number. `hitRate` 가 `null` 이면 **"판정할 것이 없다"** 이고 `0` 은
  "다 틀렸다" 다 — 두 값을 섞지 않는다 (`claims.service.ts` 가 같은 구분을 쓴다)
- `asOf` 는 캐시 스냅샷 시각이다. FE 가 "19:42 기준" 을 적을 수 있다
- `me.nextRank` 는 **`items` 와 같은 스키마**다. 새 타입을 만들지 않아야 FE 가 metric 별 비교
  코드를 한 벌만 쓴다. 1위이거나 순위가 없으면 `null`
- 🔴 `walletAddress` 는 넣지 않는다 (§4-4)

### 3-10. 파일 목록

```text
be/src/modules/rankings/
  rankings.module.ts
  rankings.controller.ts          @OptionalAuth · @MaybeCurrentUser
  rankings.service.ts             캐시 · 정렬 · 순위 부여 · 페이지 · me
  rankings.query.ts               raw SQL 2종 (개인 집계 · 스트릭)
  rankings.service.spec.ts
  dto/list-rankings.query.dto.ts  metric · period · page · size
  dto/rankings-page.response.dto.ts

be/src/common/time/kst.ts         kstWeekStart 추가 (+ kst.spec.ts)
be/src/app.module.ts              RankingsModule 등록
be/test/rankings.e2e-spec.ts
```

**문서도 이 티켓의 산출물이다.**

| 문서 | 왜 |
|---|---|
| `be/src/modules/README.md` | 모듈마다 주요 엔드포인트 절이 있다. **`readme-routes.spec.ts` 가 "문서에 적힌 경로는 실재해야 한다" 를 검사**하므로 적으면 반드시 실제와 같아야 한다 |
| `docs/api_convention.md` §1 유저 플로우 표 | 랭킹은 정본에 없던 기능이다. 댓글(S15P21A503-723)이 같은 이유로 그 표에 자리를 만든 선례가 있고, `design_priority.md` §3-4 가 **"변경을 주도한 티켓이 설계 문서를 함께 갱신한다"** 고 정했다 |

### 3-11. 무엇을 넣고 무엇을 안 넣었는가

> 요청: *"있는데 안 쓰는 거랑 없어서 못 쓰는 건 많이 다르다."* 동의한다. 다만 **"전부" 안에는
> 비용이 0 인 것과 설계를 바꾸는 것이 섞여 있다.** 넣은 것과 안 넣은 것을 근거와 함께 남긴다.

#### ✅ 넣는다 — 추가 비용이 0 이다

| 묶음 | 필드 | 왜 공짜인가 |
|---|---|---|
| 집계 컬럼 | `hitStakedPoint` · `bestPayoutPoint` · `firstSettledAt` · `lastSettledAt` | **같은 스캔에 집계 함수만 더한다.** 행을 더 읽지 않는다 |
| 파생값 | `missBets` · `avgStakePoint` · `roi` · `netProfitPoint` | 이미 가진 값의 산술. `avgStakePoint`·`netProfitPoint` 는 **BigInt 연산이라 서버가 해 주는 편이 낫다** |
| 사용자 칸 | `joinedAt` | 이미 `users` 를 조인한다. "신규" 표시 재료 |
| 폼·연속 | `streak` · `recentForm` | §3-7 의 같은 CTE 에서 나온다 |
| 봉투 통계 | `summary.*` · `me.percentile` · `me.nextRank` · `me.toRankedBets` | **캐시된 전체 배열에서 계산한다. DB 접근이 아예 없다** |

`me.percentile` 과 `me.nextRank` 를 특히 권한다. *"상위 12%"* 와 *"40위 ○○○님을 0.8%p 차로
쫓는 중"* 은 이 화면의 재방문 동기를 직접 만드는 정보인데, 배열을 이미 들고 있어 **공짜다.**
나중에 필요해져서 추가하려면 응답 계약을 다시 여는 일이 된다.

#### ❌ 안 넣는다 — 이유가 다 다르다

| 안 넣는 것 | 이유 | 넣으려면 |
|---|---|---|
| **순위 변동 (`▲3`)** | 이전 시점의 **누적 순위**를 알아야 하는데 우리는 스냅샷을 저장하지 않는다. "어제 하루 성적 랭킹" 으로 대신하면 **다른 값이라 틀린 화살표**가 나간다 | 스냅샷 테이블이 전제다 (§6 에서 안 만들기로 한 것) |
| `walletAddress` · 이메일 · 전화 · 주소 | 공개 화면이다. 지갑은 특히 되돌릴 수 없다 (§4-4) | 넣지 않는다 |
| 포인트·마일리지 **잔액** | 순위와 무관한 재산 정보다 | 넣지 않는다 |
| `role` (관리자 여부) | 필요가 불분명한 신원 정보다. 관리자를 순위에서 뺄지는 §7-4 에서 결정하며, **빼기로 하면 FE 는 `role` 이 애초에 필요 없다** | §7-4 결정 후 재검토 |
| 참여한 **경기 목록** | 남의 베팅 내역 공개는 필드 추가가 아니라 **별도 정책 결정**이다 | 별도 티켓 |
| 닉네임 → **프로필 링크** | 🔴 **공개 프로필 엔드포인트가 없다.** `users.controller.ts` 가 `SelfOnlyGuard` 를 기본 적용하고 `@AllowOtherUsers()` 를 쓰는 곳이 하나도 없다 — 즉 지금 남의 프로필을 볼 방법 자체가 없다 | 공개 프로필 API 가 선행 (별도 티켓) |

**`recentForm` 의 길이 5** 도 판단이다. 전부 주면 사용자당 수백 건이 되어 응답이 커지고, 화면이
쓸 일도 없다. 5는 스포츠 서비스의 관행이고 §3-7 의 CTE 에서 `rn <= 5` 한 줄이다. 늘리려면
그 숫자만 바꾼다.

## 4. 함정과 대응

### 4-1. 🔴 `SUM()` 이 BigInt 로 오지 않는다

Postgres 의 `SUM(bigint)` 은 **`numeric`** 을 돌려준다. `$queryRaw` 로 받으면 Prisma 는 그것을
`Decimal` 로 넘긴다. `bigint` 를 기대한 코드가 `Decimal` 을 받아도 **예외가 나지 않고** 문자열
연결이나 잘못된 비교로 조용히 흘러간다.

→ `SUM(...)::bigint` 로 명시 캐스팅한다. `COUNT(*)` 도 `bigint` 이므로 `::int` 가 필요하다.
스펙에서 `typeof === 'bigint'` 를 단언해 고정한다.

⚠️ 이건 **응답 직렬화와 다른 문제다.** 직렬화는 인터셉터가 알아서 하지만(§3-9), 그 전에
서비스가 들고 있는 값의 타입이 틀리면 `payout − staked` 가 잘못 계산된다.

### 4-2. 수익률은 이 도메인에서 극단값이 나온다

정산은 parimutuel 이다 — `payout = amount × netPool / winnerPool`. 소수만 맞힌 경기의 배당은
수십 배가 된다. **최소 건수만 겨우 채우고 대박 1건이 터진 사람이 꾸준한 사람을 항상 이긴다.**

최소 건수 필터가 완화는 하지만 해결하지는 못한다. 이건 지표의 성질이다.
→ 서버가 할 일은 없고, **FE 가 적중률을 기본 탭으로 두는 것**이 대응이다. 서버도 `metric` 기본값을
`HIT_RATE` 로 둬서 같은 판단을 한 곳 더 박아 둔다 (§3-9).

### 4-3. ⚠️ 무승부 경기가 참여자 전원의 적중률을 끌어내린다

`settle.ts` 는 무승부일 때 `winningOptionIndex` 에 **`betting_options` 에 없는 번호**를 기록한다.
그러면 아무도 일치하지 않아 전원 미적중이 되고, `winnerPool = 0` 이라 전원 지급 0 이다.

즉 무승부 경기에 참여한 사람은 적중률과 수익률이 함께 떨어진다. 이 티켓은 기존 `/account`
규칙과 일치시키기 위해 **그대로 포함한다** (§7-3 에서 다시 묻는다).

### 4-4. 🔴 지갑 주소를 내보내면 되돌릴 수 없다

랭킹은 "누가 얼마 벌었는가" 를 전면에 세우는 화면이다. 여기에 `walletAddress` 가 함께 나가면
**닉네임과 온체인 전 거래 이력이 영구히 결합된다.** 한 번 나간 뒤에는 되돌릴 방법이 없다.

집계 질의는 `bets.walletAddress` 를 `SELECT` 하지 않고(`userId` 로 묶는다), 사용자 조회도
그 칸을 `select` 하지 않는다. e2e 에서 응답 본문에 `walletAddress` 키와 `0x` 로 시작하는 40자
hex 가 없음을 단언한다.

**⚠️ 그리고 §3-11 로 공개 범위가 한 단계 넓어졌다.** `stakedPoint` 하나였을 때와 달리
`avgStakePoint` · `bestPayoutPoint` · `hitStakedPoint` 까지 나가면 닉네임 옆에 **베팅 습관이
꽤 선명하게** 그려진다 — 얼마씩, 얼마나 자주, 얼마를 잃었는지.

이건 반대가 아니라 **한 번 짚고 넘어가는 보고**다. 판단 재료는 셋이다.

- 닉네임 공개는 이미 댓글에서 하고 있고, 이 서비스의 포인트는 **모의 포인트**다
- 랭킹이라는 기능 자체가 "누가 잘하는가" 를 공개하기로 한 결정이다
- 지갑·잔액·신원은 계속 막혀 있다 (§3-11)

세 필드가 불편하면 **빼는 비용도 0 이다** — SQL 컬럼과 DTO 필드 하나씩이다. 시연 대상이
실명에 가까운 닉네임을 쓴다면 그때 다시 볼 만하다.

### 4-5. 캐시가 정산 직후를 가린다

60초 캐시는 정산 직후 최대 60초 동안 옛 순위를 보여준다. 시연에서 "방금 맞혔는데 순위가
그대로" 로 보일 수 있다.

→ 캐시 키를 `(period)` 로 두고 TTL 을 짧게(60초) 유지한다. **그리고 그 사실을 숨기지 않는다** —
`asOf` 를 응답에 실어 화면이 기준 시각을 적게 한다(§3-9). 무효화 신호를 붙이는 것은 이 티켓에서
하지 않는다 — 인덱서와 결합이 생기고, 그 복잡도는 지금 데이터 규모에 맞지 않는다.

### 4-6. 캐시가 프로세스 메모리다

인스턴스가 늘면 인스턴스마다 다른 스냅샷을 들고 있어 사용자가 새로고침할 때마다 순위가
흔들릴 수 있다. 현재 배포는 단일 인스턴스라 문제가 없다. **결과 문서에 이 전제를 적는다.**

### 4-7. 닉네임 조인을 N+1 로 만들지 않는다

집계 결과에 닉네임·구단을 붙일 때 사용자별로 조회하면 N+1 이 된다.
→ 잘라낸 페이지의 `userId` 목록(+ `me` 의 `userId`)으로
`findMany({ where: { id: { in: [...] } } })` 를 한 번만 부른다. 페이지가 20건이므로 목록도 21개
이하다.

### 4-8. 🔴 복제한 판정 규칙이 원본과 갈라질 수 있다

§2-4 때문에 적중 판정 조건이 `claims` 와 `rankings` 두 곳에 산다. 한쪽만 고치면 **같은 사람의
적중률이 화면 두 곳에서 다르게 보이는데, 그것을 알려 주는 것이 아무것도 없다.**

→ 대응은 두 가지다.

1. e2e 가 **같은 사용자의 `/users/{id}/claims` `hitRate` 와 `SEASON` 랭킹 `hitRate` 가 같음**을
   단언한다 (§5). 규칙이 갈라지면 이 테스트가 깨진다
2. 양쪽 코드에 서로를 가리키는 주석을 남긴다 — "이 조건을 고치면 저기도 고친다"

공용 패키지로 올리는 방법도 있지만, 조건 한 덩어리 때문에 패키지를 만드는 것은 지금 규모에
과하다. 테스트로 묶는 편을 택한다.

## 5. 검증

| 단계 | 확인 방법 |
|---|---|
| **판정 규칙이 `/account` 와 같다** | 같은 사용자의 `/users/{id}/claims` `hitRate` == `SEASON` 랭킹 `hitRate` (e2e) — §4-8 의 안전망 |
| 취소 경기 제외 | `CANCELLED` 이벤트 픽스처가 분모에 안 들어감 (단위) |
| `QUEUED`·`REJECTED` 제외 | 같은 사용자의 미확정·거절 건이 분모에 안 들어감 (단위) |
| 최소 건수 필터 | 미달 사용자가 `items` 에 없음 (단위) |
| **`me` 세 갈래** | 미달 사용자의 `me.rank === null` 이고 `me.settledBets > 0` (e2e) — 통계가 살아 있어야 한다 |
| `me` 0건 | 그 기간 참여 0건인 로그인 사용자의 `me === null` (e2e) |
| 동점 결정성 | 같은 입력으로 2회 정렬 → 동일 순서 (단위) |
| 순위 번호 | 동점 2명 뒤 순위가 4 (표준 경쟁 순위) (단위) |
| 일간 경계 | `settledAt` 이 `14:59:59Z` / `15:00:00Z` 인 픽스처가 다른 날로 갈림 (단위) |
| 주간 경계 | 월요일 00:00 KST 직전/직후가 다른 주로 갈림 (단위) |
| BigInt 타입 | 집계 결과의 `staked` · `payout` 이 `typeof === 'bigint'` (단위) |
| 금액 직렬화 | 응답 JSON 의 `netProfitPoint` 가 문자열 (e2e) |
| 스트릭 | 적중·적중·미적중·적중 순서 픽스처 → `streak = 2` (단위) |
| 스트릭 하한 | `streak === 1` 인 사용자가 `items` 에 없음 (단위) |
| `recentForm` | 같은 픽스처로 `["HIT","HIT","MISS","HIT"]` (최신순, 6건 이상이면 5개로 잘림) (단위) |
| `me.percentile` | 122명 중 13위 → `0.10` 대 (경계 반올림 규칙 고정) (단위) |
| `me.nextRank` | 41위 사용자의 `nextRank.rank === 40` · 1위면 `null` (단위) |
| `summary` | `rankedParticipants === totalElements` · `totalParticipants >= rankedParticipants` (단위) |
| 공짜 칸 존재 | `avgStakePoint` · `bestPayoutPoint` · `hitStakedPoint` · `joinedAt` 이 응답에 있음 (e2e) — **"없어서 못 쓰는" 을 막는 것이 이 티켓의 요구사항이다** |
| 잘못된 파라미터 | `metric=FOO` · `pageSize=20` → 400 `VALIDATION_FAILED` (e2e) |
| 비로그인 | 200 + `me: null` (e2e) |
| 지갑 미노출 | 응답 본문에 `walletAddress` 키와 `0x` 주소가 없음 (e2e) |
| **모듈 경계** | `pnpm depcruise` — `rankings` → `claims` import 가 없음 |
| **README 정합성** | `pnpm test` 안의 `readme-routes.spec.ts` 가 새 절의 경로를 검증 |
| 마무리 | `pnpm lint` · `pnpm typecheck` · `pnpm test` · `pnpm depcruise` 각 1회 |

## 6. 하지 않을 것

- **스냅샷 테이블 · Prisma 모델 · 마이그레이션 · 스케줄러 워커** — 전부 만들지 않는다
- **온체인 반영 · 보상 지급 · NFT·마일리지 연동** — 랭킹은 순수 조회다 (CLAUDE.md §7)
- **레이트리밋 설정** — 전역 가드가 이미 적용된다. 라우트별 `@Throttle` 을 새로 붙이지 않는다
- **참여 수(개근) 랭킹** — 축 선정에서 빠졌다
- **과거 특정 날짜 랭킹 조회** — 현재 기간만 본다
- **관리자용 랭킹 관리 화면·API** — 요청 범위 밖
- **`claims.service.ts` 의 `computeHitStats` 리팩터링·공용 패키지 추출** — §4-8 대로 테스트로 묶는다
- **순위 변동(`▲3`)** — 이전 시점 누적 순위가 필요하고 그건 스냅샷 테이블이 전제다 (§3-11)
- **공개 프로필 API** — 닉네임 클릭이 갈 곳을 만드는 일이라 별도 티켓이다 (§3-11)
- **남의 베팅 내역 공개** — 필드 추가가 아니라 정책 결정이다 (§3-11)

## 7. 열린 질문

### 7-1. 시즌의 경계를 무엇으로 정의하는가

후보는 셋이다 — ① 올해 1월 1일 KST ② KBO 개막일 ③ 전체 누적(경계 없음). 현재 데이터가 전부
올해라 **셋의 결과가 같다.** 그래도 "시즌" 이라는 이름을 붙인 이상 정의는 있어야 한다.
상수 하나로 두고 주석에 근거를 적을 생각이며, 어느 쪽인지 확인이 필요하다.

### 7-2. 최소 건수 3 · 10 · 30 이 시연 데이터에서 순위표를 비우지 않는가

시즌 30건은 높아 보인다. 구현 착수 전에 실제 정산 건수를 세어 보고, 비면 3 · 5 · 10 으로 낮추는
것을 제안한다. **숫자를 바꾸면 FE 화면 문구도 함께 바뀐다** (-797).

### 7-3. 무승부 경기를 분모에 포함하는가

§4-3 대로 기존 `/account` 규칙과 맞추면 포함이고, 그러면 그날 참여자 전원의 적중률이 함께
떨어진다. 제외하면 더 "공정" 해 보이지만 `/account` 의 숫자와 랭킹의 숫자가 갈린다.
**일관성 쪽(포함)을 기본으로 잡았다.**

### 7-4. 관리자 계정을 랭킹에서 제외하는가

`role = 'ADMIN'` 인 계정도 베팅할 수 있다. 관리자가 결과 확정 권한을 가진 채 순위에 오르면
시연에서 설명하기 껄끄럽다. 다만 지금 관리자가 실제로 베팅하는지 확인하지 못했다 —
**제외하는 쪽이 안전해 보이지만 임의로 정하지 않고 묻는다.**

이 답이 §3-11 의 `role` 필드도 결정한다. **제외하기로 하면 FE 는 `role` 이 필요 없고**, 포함하면
관리자 표시를 위해 `isAdmin` 같은 최소 형태를 넣는 편이 낫다 (`role` 문자열 그대로는 불필요).

### 7-5. 구단 랭킹의 기본 정렬을 `poolHitRate` 로 하는가

§3-8 대로 두 정의를 **둘 다 내려주므로 나중에 바꾸는 비용은 0** 이다. 다만 화면의 기본이
무엇인지는 정해야 한다. 표본이 덜 흔들리는 `poolHitRate`(건수 가중)를 기본으로 잡았는데,
*"팬덤 랭킹"* 이라는 이름에는 1인 1표인 `memberAvgHitRate` 가 더 맞는다는 해석도 가능하다.

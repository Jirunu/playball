# S15P21A503-795 — 랭킹 집계 조회 API 구현

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-795](https://ssafy.atlassian.net/browse/S15P21A503-795) |
| 브랜치 | `feature/S15P21A503-795-ranking-api` |
| 계획서 | [S15P21A503-795-ranking-api.md](../../plan/backend/S15P21A503-795-ranking-api.md) |
| 짝 티켓 | [S15P21A503-797](https://ssafy.atlassian.net/browse/S15P21A503-797) (FE) |

조회 전용 `rankings` 모듈을 신설했다. **DB 를 새로 만들지 않는다** — 기존 `bets` · `betting_events` · `users` 를 raw SQL 로 집계해 캐시하고, 순위 계산은 전부 메모리에서 한다.

---

## 0. 개념 정리

| 말 | 뜻 |
|---|---|
| **지표(metric)** | 줄 세우는 기준. 적중률 · 수익률 · 순수익, 그리고 별도 경로의 연속 적중 |
| **기간(period)** | 일간 · 주간 · 시즌. 기준 시각은 **`event.settledAt`** 이다 — 베팅한 날이 아니라 **결과가 나온 날** |
| **판정된 참여** | `bet.status=CONFIRMED` ∧ `event.status=SETTLED` ∧ `winningOptionIndex IS NOT NULL`. 접수·거절 중인 건과 취소된 경기는 빠진다 |
| **스냅샷** | 기간별 집계 배열 한 벌. 60초 살아 있고, 그 사이 요청은 DB 를 다시 읽지 않는다 |
| **`me`** | 조회자 본인의 자리. **세 갈래**다 (§2-2) |

## 1. 구조

```text
be/src/modules/rankings/
  rankings.controller.ts      라우팅 + 도메인 → DTO 매핑. DB 를 모른다
  rankings.service.ts         캐시 · 스냅샷 · 조회자 구단 읽기
  rankings.query.ts           raw SQL 2벌 (집계 · 연속/폼)
  ranking-board.ts            🔴 순수 계산 — 정렬 · 순위 · 하한 · me · 요약 · 구단 재집계
  rankings.period.ts          period → [from, to) KST 경계
  dto/list-rankings.query.dto.ts
  dto/rankings.response.dto.ts
  ranking-board.spec.ts · rankings.period.spec.ts · rankings.service.spec.ts

be/src/common/time/kst.ts     kstWeekStart · kstNextWeekStart 추가
be/src/app.module.ts          RankingsModule 등록
be/src/modules/README.md      §7 rankings 절 추가
```

**요청 하나가 흐르는 길**

```text
GET /rankings?metric&period
  → controller   : 쿼리 검증(전역 ValidationPipe), 조회자 id 추출
  → service      : 스냅샷 확보 (캐시 히트면 DB 접근 0)
       ├ fetchAggregates(from, to)   기간별  · 캐시 키 = period
       └ fetchForms()                기간무관 · 캐시 1벌
  → ranking-board: 지표 파생 → 하한 필터 → 정렬 → 순위 → 페이지 → me → 요약
  → controller   : bigint → 문자열, Date → ISO
```

🔴 **순위 계산이 SQL 에 없다.** 동점 처리·하한·`me` 세 갈래가 전부 `ranking-board.ts` 의 순수 함수다. DB 를 띄우지 않고 단위 스펙으로 고정할 수 있어야 해서 그렇게 나눴다 — 랭킹에서 사람이 이의를 제기하는 지점이 전부 그 파일에 있다.

## 2. 그다음 코드

### 2-1. `ranking-board.ts` — 규칙이 사는 곳

- **적중 판정을 `claims` 에서 복제했다.** `be/.dependency-cruiser.cjs` 의 `no-cross-module-import` 가 `rankings → claims` 를 `error` 로 막는다. 그래서 `computeHitStats` 를 부르지 못하고 조건과 반올림 자릿수(`RATE_DIGITS = 4`)를 옮겨 적었다. **두 곳이 갈라지면 같은 사람의 적중률이 `/account` 와 랭킹에서 다르게 보인다** — 그 안전망이 §4 의 미작성 e2e 다.
- **동점은 지표 값만 본다.** 표시 순서를 정하는 tiebreak(정산 건수 → 순수익 → `userId`)까지 순위에 반영하면 동점이 영영 생기지 않는다. 표준 경쟁 순위(1, 2, 2, 4)가 나온다.
- 마지막 tiebreak 가 `userId` 인 것은 **결정성** 때문이다. 없으면 같은 요청이 실행마다 다른 순서를 줄 수 있다.
- `hitRate` 는 `null`(판정할 것이 없다)과 `0`(다 틀렸다)을 **구분한다.** `claims` 가 쓰는 구분과 같다.

### 2-2. 🔴 `me` 는 세 갈래다

| 상황 | 응답 |
|---|---|
| 비로그인 · 그 기간 참여 0건 | `me: null` |
| 참여는 했으나 하한 미달 | `{ rank: null, settledBets: 2, toRankedBets: 3, … }` — **통계가 살아 있다** |
| 순위 있음 | `rank` · `percentile` · `nextRank` |

가운데 갈래가 없으면 화면이 *"3건 더 참여하면 순위에 들어갑니다"* 를 만들 수 없다. 그래서 **캐시에는 하한 필터를 적용하기 전 배열을 넣는다** — 걸러낸 배열만 들고 있으면 미달자의 참여 건수가 사라진다.

### 2-3. `rankings.query.ts` — raw SQL 두 벌

- `SUM(...)::bigint` · `COUNT(*)::int` **캐스팅이 필수다.** Postgres 의 `SUM(bigint)` 은 `numeric` 이라 캐스팅 없이 받으면 Prisma 가 `Decimal` 을 넘기고, `payout - staked` 가 **예외 없이 조용히** 틀어진다.
- 집계 질의가 `users` 를 조인한다. 계획서 §4-7 은 페이지 20명만 따로 읽는 안이었는데, **구단 랭킹이 전체 참여자의 `supportedTeam` 을 필요로 해서** 여기서 한 번에 가져오는 쪽으로 바꿨다 (질의가 하나 줄어든다). 대신 닉네임·구단이 스냅샷에 갇혀 최대 60초 묵는다.
- 연속 적중과 최근 5경기 폼이 **같은 질의에서 나온다.** `judged` CTE 가 이미 사용자별 최신순 번호를 매기므로, 연속은 *"처음 틀린 자리 − 1"*, 폼은 `rn <= 5` 다. 스캔이 늘지 않는다.
- `ORDER BY e."settledAt" DESC, b."id" DESC` 의 둘째 칸이 필요하다. 같은 경기에서 정산된 건들은 `settledAt` 이 동일해 이것이 없으면 연속 길이가 실행마다 달라진다.

### 2-4. `rankings.service.ts` — 캐시

- **집계 캐시와 폼 캐시를 나눴다.** 폼 질의는 기간 필터가 없어 전체를 훑는 가장 비싼 질의다. 기간별 스냅샷에 같이 넣으면 같은 결과를 얻으려고 기간 수만큼 다시 돈다.
- ⚠️ **스탬피드 방지는 없다.** 동시에 들어온 캐시 미스는 각자 질의한다. 진행 중 프라미스를 들고 있어야 해서 넣지 않았다 — 조회 빈도가 낮다는 전제다.
- ⚠️ **캐시가 프로세스 메모리다.** 인스턴스가 늘면 새로고침마다 순위가 흔들릴 수 있다. 현재 배포는 단일 인스턴스.
- 연속 적중 랭킹은 시즌 스냅샷을 쓴다. 연속 길이 자체는 전 기간이지만 나머지 칸(적중률·투입·회수)은 집계 배열에서 오기 때문이다. **봉투의 기간은 그 시즌 구간**이고, `minSettledBets` 는 여기서 **연속 길이의 하한**(2)이다.

### 2-5. 🔴 구단 표기 흔들림을 흡수한다

`users.supportedTeam` 의 정본은 `@app/shared` 의 **축약 코드**(`'KIA'`)이고 가입 DTO 가 검증한다. 그런데 컬럼이 `VarChar` 라 DB 에 CHECK 가 없어 **정식명(`'KIA 타이거즈'`)이 실제로 들어가 있었다.**

그대로 문자열로 묶으면 같은 구단이 **두 줄로 갈라져** 각자 회원 수 하한에 걸려 둘 다 사라지거나 순위표에 같은 팀이 두 번 나온다. 둘 다 조용히 틀린다. → `buildTeamBoard` 가 `KBO_TEAMS` 로 정규화하고, 어느 구단도 아닌 값은 버린다. `myTeam` 도 같은 규칙을 탄다.

### 2-6. 팀 적중률은 **두 값**이다

```text
poolHitRate      Σ적중 / Σ정산      많이 베팅한 회원의 비중이 크다 (기본 정렬)
memberAvgHitRate 회원별 적중률 평균   회원 1인 1표
```

한 회원이 많이 베팅한 팀에서 크게 갈린다. 어느 하나가 옳지 않아 **둘 다 내려준다** — 화면이 어느 쪽을 쓰는지 열 제목에 드러내야 한다.

### 2-7. 최소 참여 건수를 낮췄다

계획서 초안은 3 · 10 · 30 이었다. **실제 데이터를 세어 보고 3 · 5 · 10 으로 내렸다** — `prisma/seed.ts` 가 베팅을 의도적으로 만들지 않아(*"누가 무엇을 했는가는 넣지 않는다"*) 판정된 참여가 0건에서 시작한다. 30건 하한은 시즌 순위표를 통째로 비운다.

## 3. 검증 결과

| 검사 | 결과 |
|---|---|
| `pnpm lint` | ✅ 통과 (be · fe · shared) |
| `pnpm typecheck` | ✅ 통과 (be · fe · shared · contracts) |
| `pnpm test` (be 단위) | ✅ **83 suites / 1836 tests 통과** — 기존 테스트 회귀 없음 |
| `pnpm depcruise` | ✅ 위반 없음 (422 modules, 1804 deps) |
| `readme-routes.spec.ts` | ✅ README §7 의 경로 3개가 실제 라우트와 일치 |

**랭킹 전용 단위 스펙 62개** — `ranking-board.spec.ts`(41) · `rankings.period.spec.ts`(8) · `rankings.service.spec.ts`(13). 고정한 것: 적중률 자릿수, `null` vs `0`, 표준 경쟁 순위, 동점 결정성, `me` 세 갈래, `percentile` · `nextRank`, KST 일·주 경계, 연속 하한, 구단 표기 정규화, 캐시 재사용, 폼 질의 1회.

### 🔴 raw SQL 을 실제 DB 에서 직접 확인했다

단위 스펙은 질의 모듈을 대역으로 바꾸므로 **SQL 자체는 한 줄도 실행되지 않는다.** 그래서 두 질의를 `psql` 로 직접 던졌다 (`infra-db-1`, 확정 베팅 37건).

- 집계 질의 → 3행 반환, `settledBets` · `staked` · `bestPayout` 등 전 칸 정상
- 연속/폼 질의 → `{HIT,MISS,HIT,HIT,MISS}` → `streak = 1`, `{MISS,…}` → `streak = 0`. 계산이 맞다

## 4. 아직 안 끝난 것 / 남은 위험

- **e2e 스펙(`be/test/rankings.e2e-spec.ts`)을 쓰지 않았다.** 계획서 검증표가 요구한 항목 중 이것이 빠졌고, **가장 중요한 한 줄이 여기 있다** — §2-1 의 복제된 적중 판정이 `claims` 와 갈라지는 것을 잡아 줄 *"같은 사용자의 `/users/{id}/claims` `hitRate` == 시즌 랭킹 `hitRate`"* 단언. 지금은 그 안전망이 없다.
- 지갑 미노출 단언도 e2e 몫이라 함께 빠졌다. 코드상 `walletAddress` 를 `SELECT` 하지 않는 것은 확인했으나 자동 검사는 없다.
- `docs/api_convention.md` §1 유저 플로우 표에 랭킹 경로를 **아직 안 넣었다** (계획서 §3-10 이 산출물로 잡아 둔 것).
- 계획서 두 곳이 구현과 다르다 — §4-7(사용자 조인 위치, §2-3 참고)과 §3-9(금액 문자열 변환을 인터셉터에 맡긴다고 썼으나 저장소 관례대로 서비스/컨트롤러에서 명시 변환). 계획서를 갱신해야 한다.
- 열린 질문 중 **관리자 계정 제외 여부**가 미정이다. 현재는 포함한다 (한 줄로 되돌릴 수 있다).
- `be/prisma/seed_rankings.ts` · `seed_team.ts` 는 **시연용 임시 스크립트**다. 커밋 대상이 아니며, 남길 거라면 이름·결정성(`Math.random()`)을 정리해야 한다.

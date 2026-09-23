# S15P21A503-855 · 유저테스트용으로 랭킹 노출 하한을 1건·1명으로 낮춘다

| | |
|---|---|
| 티켓 | [S15P21A503-855](https://ssafy.atlassian.net/browse/S15P21A503-855) · 작업 · `BE` `FE` · High · SP 2 |
| 브랜치 | `feature/S15P21A503-855-ranking-threshold-relax` (`develop` @ `fd664462`, 2026-09-22) |
| 담당 | 이예준 |
| 상위 에픽 | [S15P21A503-794](https://ssafy.atlassian.net/browse/S15P21A503-794) `[DEV] 4.0 사용자가 랭킹을 확인한다.` |
| 관련 | [-795](https://ssafy.atlassian.net/browse/S15P21A503-795) (랭킹 집계 API) · [-797](https://ssafy.atlassian.net/browse/S15P21A503-797) (랭킹 탭 화면) · [-856](https://ssafy.atlassian.net/browse/S15P21A503-856) (같은 화면의 타이머 버그, 별도 브랜치) |

**완료 기준**

1. 정산 1건만 있어도 개인 랭킹(적중률·수익률·순수익)에 행이 보인다
2. 1적중만 해도 연속 적중 랭킹에 행이 보인다
3. 응원 회원이 1명인 구단도 구단대결에 보인다
4. 하한을 단언하던 단위·e2e 테스트와 하한을 글자로 적는 곳(FE 문구 · Swagger 설명)이 새 값과 일치한다

---

## 1. 왜 이 작업이 필요한가

유저테스트 참가 인원이 6인 팀 + 소수 외부 인원이고, 각자 참여할 수 있는 경기 수도 몇 건이다.
지금 하한은 **주간 5건 · 시즌 10건**이라, 참가자가 한두 경기 참여해서는 순위표에 **자기 이름이 아예
안 나온다.** 구단대결은 더 심하다 — 같은 구단을 고른 사람이 2명 모여야 그 구단이 표에 오르는데,
참가자가 흩어지면 표 전체가 빌 수 있다.

하한 자체는 옳은 설계다. [`ranking-board.ts`](../../../be/src/modules/rankings/ranking-board.ts)의 주석이 적어 둔 대로,
*"한 사람이 운 좋은 팀이 1위가 되면 구단 랭킹이 아니라 그 사람 랭킹"* 이기 때문이다. 다만 **유저테스트
기간에는 표본의 신뢰도보다 "화면이 실제로 채워지는가"를 먼저 봐야 한다.**

> 유저테스트가 끝나고 실사용 데이터가 쌓이면 되돌릴 값이다. 그래서 **상수만 바꾸고 구조는 그대로 둔다**
> (환경변수 토글은 §6에서 접었다).

## 2. 현재 상태 — 하한이 걸려 있는 네 자리

| # | 위치 | 상수 | 현재 값 | 무엇을 막는가 |
|---|---|---|---|---|
| 1 | [`rankings.service.ts:49`](../../../be/src/modules/rankings/rankings.service.ts) | `MIN_SETTLED_BETS` | 일간 3 · 주간 5 · 시즌 10 | 정산 N건 미만인 사람이 개인 랭킹에서 빠진다 |
| 2 | [`ranking-board.ts:148`](../../../be/src/modules/rankings/ranking-board.ts) | `MIN_STREAK` | 2 | 1연승은 연속 적중 랭킹에 안 나온다 |
| 3 | [`ranking-board.ts:376`](../../../be/src/modules/rankings/ranking-board.ts) | `MIN_TEAM_MEMBERS` | 2 | 참여 회원 1명인 구단이 구단대결에서 빠진다 |
| 4 | 같은 파일 `buildTeamBoard` 의 `team.settledBets >= minSettledBets` | (#1 재사용) | 위와 같음 | 팀 **합산** 정산 건수도 #1 하한을 넘어야 한다 |

#1 을 1로 내리면 #4 는 자동으로 풀린다 — 참여 회원이 한 명이라도 있으면 합산 건수가 1 이상이다.

**세 하한이 글자가 되는 곳**

- #1·#2 는 응답 봉투의 `minSettledBets` 로 나가고, 화면이 그 값을 그대로 글자로 만든다
  ([`RankingsPage.tsx:296·335·336`](../../../fe/src/features/rankings/components/RankingsPage.tsx) — `정산 N건 이상` / `N연속 이상`).
  → **상수를 바꾸면 문구가 따라온다.**
- #3 은 **봉투에 실리지 않는다.** 두 곳이 `2` 를 글자로 박아 두었다.
  - [`RankingsPage.tsx:378`](../../../fe/src/features/rankings/components/RankingsPage.tsx) — 화면의 `회원 2명 이상 · 정산 N건 이상`
  - [`rankings.response.dto.ts:333`](../../../be/src/modules/rankings/dto/rankings.response.dto.ts) — Swagger 의 `**참여 회원 2명 이상**이라는 조건이 함께`
  → **상수만 바꾸면 화면과 API 문서가 둘 다 거짓말을 한다.** 함께 고쳐야 한다 (§5 함정 4).

## 3. 무엇을 할 것인가 — 파일 단위

### 3-1. `be/src/modules/rankings/rankings.service.ts`

`MIN_SETTLED_BETS` 를 세 기간 모두 `1` 로 내린다. 상수 위 JSDoc 이 *"계획서 초안은 3 · 10 · 30 이었는데
실제 데이터를 세어 보고 낮췄다"* 라고 적어 둔 자리에 **이번 완화의 이유와 되돌릴 조건**을 잇는다.
숫자만 바꾸고 주석을 두면 다음 사람이 3·5·10 을 근거로 읽는다.

### 3-2. `be/src/modules/rankings/ranking-board.ts`

- `MIN_STREAK` 을 `1` 로 내린다. 지금 JSDoc(143행)이 *"1은 직전 한 번 맞혔다 일 뿐이라 연속이 아니다"* 라고
  **바뀐 값과 정반대**를 말하므로 함께 고친다.
- `MIN_TEAM_MEMBERS` 를 `1` 로 내린다. *"한 사람이 운 좋은 팀이 1위가 되면 그 사람 랭킹"* 이라는 근거는
  여전히 맞으므로 지우지 않고, **유저테스트 동안 그 대가를 감수한다**는 것을 덧붙인다.

### 3-3. `be/src/modules/rankings/rankings.controller.ts`

204행 `봉투의 minSettledBets 는 여기서 **연속 길이의 하한**이다 (1연승은 연속이 아니다)` 에서 괄호 문장을
뺀다. 나머지 설명은 그대로 맞다.

### 3-4. `be/src/modules/rankings/dto/rankings.response.dto.ts`

333행 `TeamRankingsDto.minSettledBets` 설명의 `**참여 회원 2명 이상**` 을 `1명 이상` 으로 바꾼다.

### 3-5. `fe/src/features/rankings/components/RankingsPage.tsx`

378행 `` rule={`회원 2명 이상 · 정산 ${board.minSettledBets}건 이상`} `` 의 `2` 를 `1` 로 바꾼다.

> **`MIN_TEAM_MEMBERS` 를 봉투에 실어 하드코딩을 없애는 것이 옳지만 하지 않는다.** 응답 DTO·파서·타입
> 세 곳이 늘고, 이 티켓은 유저테스트가 끝나면 **되돌릴** 변경이다. 되돌릴 때 DTO 까지 되감는 것은
> 위험을 늘린다. 하드코딩이 남아 있다는 사실은 결과 문서에 적는다.

### 3-6. 테스트 — 새 값과 어긋나는 **다섯** 곳

| # | 파일·테스트 | 왜 깨지는가 | 어떻게 고치는가 |
|---|---|---|---|
| 1 | [`ranking-board.spec.ts:347`](../../../be/src/modules/rankings/ranking-board.spec.ts) `STREAK 는 연속 적중 순이고 1연승은 순위에 들지 않는다` | `MIN_STREAK = 1` 이라 `streak: 1` 인 1번이 **들어온다**. 기대값 `[2n, 3n]` → `[2n, 3n, 1n]` | 이름에서 뒷절을 떼고 기대값을 고친다. **`streak: 0` 은 여전히 빠진다**는 단언을 한 줄 더한다 — 하한이 1이어도 "지금 연속 중인 사람만"이라는 성질은 남는다 |
| 2 | [`ranking-board.spec.ts:416`](../../../be/src/modules/rankings/ranking-board.spec.ts) `참여 회원이 한 명뿐인 팀은 순위에서 빠진다` | `MIN_TEAM_MEMBERS = 1` 이라 두산이 **들어온다** | 단언을 뒤집고 이름을 `참여 회원이 한 명이어도 순위에 든다` 로 바꾼다. 원래 규칙과 되돌릴 이유를 주석으로 남긴다 |
| 3 | [`rankings.service.spec.ts:161`](../../../be/src/modules/rankings/rankings.service.spec.ts) `연속 1회는 순위에 들지 않는다` | 대역의 2번(`streak: 1`)이 **들어온다**. 기대값 `[1n]` → `[1n, 2n]` | 이름을 `연속 1회도 순위에 든다` 로 바꾸고 기대값을 고친다 |
| 4 | [`rankings.e2e-spec.ts:545`](../../../be/test/rankings.e2e-spec.ts) `expect(page.minSettledBets).toBe(2)` | `MIN_STREAK = 1` | `1` 로 바꾼다 |
| 5 | [`rankings.e2e-spec.ts:581`](../../../be/test/rankings.e2e-spec.ts) `회원이 한 명뿐인 구단은 빠진다` (감마 혼자인 LG) | LG 가 **들어온다** | 단언을 `toContain('LG')` 로 뒤집고 이름·주석을 바꾼다 |

> ⚠️ **처음 계획서는 여기를 세 곳으로 적었다.** `MIN_STREAK` 을 내리면 **연속 랭킹의 구성원이 바뀐다**는
> 것을 놓쳐 #1·#3 이 빠져 있었다. 하한 상수는 봉투 값뿐 아니라 **`isRankable` 의 필터**이기도 하다.

**바뀌지 않는 것 — 확인한 근거**

- `ranking-board.spec.ts` 의 나머지 하한 테스트는 `minSettledBets` 를 **인자로 직접 넘긴다**(헬퍼 기본값 3).
  상수와 무관하다.
- `rankings.service.spec.ts` 의 `기간에 맞는 하한을 적용한다` · `구단 랭킹도 기간 하한을 그대로 쓴다` 는
  `MIN_SETTLED_BETS.DAILY` 처럼 **상수를 참조**해 단언하므로 값이 바뀌어도 통과한다.
- e2e 씨앗은 알파·베타·감마가 각각 `SEASON_EVENTS = 12` 건이라 하한이 내려가는 방향으로는 안 빠진다.
  `rankedParticipants`·`totalParticipants` 가 둘 다 3 인 단언도 그대로다 (관리자는 역할로 빠지고
  베테랑은 시즌 창 밖이다).
- e2e 연속 랭킹의 씨앗 넷은 연속이 모두 3 이상이라 `MIN_STREAK` 이 내려가도 **구성원이 안 바뀐다.**
  순서 단언도 그대로다.
- `packages/test-vectors`·시드(`prisma/seed.ts`)·FE 목 어댑터에 하한을 박아 둔 곳은 없다 (grep 확인).

## 4. 검증

| # | 단계 | 확인 방법 |
|---|---|---|
| 1 | 단위 테스트 | `pnpm test` — `ranking-board.spec.ts` · `rankings.service.spec.ts` 통과 |
| 2 | e2e | 같은 명령의 e2e 구간에서 `rankings.e2e-spec.ts` 통과. **LG 가 구단 표에 들어오는지**를 직접 단언한다 |
| 3 | 실 API | 로컬 BE 에 `GET /api/v1/rankings?period=WEEKLY` → `minSettledBets` 가 `1`, `GET /rankings/teams?period=SEASON` → `memberCount: 1` 인 구단이 `items` 에 있다 |
| 4 | 화면 | 로컬 FE 랭킹 탭에서 `정산 1건 이상` · `1연속 이상` · `회원 1명 이상 · 정산 1건 이상` 문구 확인 |
| 5 | MR 직전 | `pnpm lint` · `pnpm typecheck` **각각 한 번** |

## 5. 함정과 대응

**1. `MIN_STREAK = 1` 이면 "연속 적중" 탭이 사실상 "직전 경기 적중자" 목록이 된다.**
기능적 문제는 없지만 탭의 뜻이 옅어지고, 화면 문구도 `1연속 이상`이라는 어색한 말이 된다.
→ 감수한다. 값을 그대로 싣는 구조라 별도 분기를 넣으면 되돌리기가 어려워진다. 유저테스트 한정이다.
**단, `streak: 0`(직전 경기를 틀림)은 여전히 빠진다** — 탭이 "아무나 다 나오는 표"가 되지는 않는다.

**2. `me` 의 "가운데 갈래"는 지표에 따라 갈린다 — 통째로 죽는 것이 아니다.**
[`ranking-board.ts` `buildMe`](../../../be/src/modules/rankings/ranking-board.ts) 는 `me` 를 세 갈래로 나눈다 — `null`(참여 0건) / `rank: null`(하한 미달, 통계는
살아 있음) / 순위 있음.

| 탭 | 가운데 갈래가 나오는가 |
|---|---|
| 적중률 · 수익률 · 순수익 | **안 나온다.** 집계에 줄이 있으면 정산이 최소 1건이고, 하한이 1이라 곧바로 순위에 든다 |
| 연속 적중 | **나온다.** 직전 경기를 틀린 사람은 `streak = 0 < 1` 이라 `rank: null` · `toRankedBets: 1` 이 된다 |

→ [`MyStandingCard.tsx:73`](../../../fe/src/features/rankings/components/MyStandingCard.tsx) 의 `N / M건 참여했습니다` + 진행 바는 **개인 세 탭에서만** 안 보이고,
연속 탭에서는 `0연속 적중 중입니다` / `1번 더 맞히면 순위에 들어갑니다` 로 살아 있다.
**코드를 지우지 않는다.** 되돌릴 값이라 다시 살아난다.

> ⚠️ 처음 계획서는 이 갈래가 "사실상 죽는다"고만 적었다. 연속 탭에서 살아 있다는 것을 놓쳤다.

**3. 구단대결의 1:1 대결판(`Duel`)은 팀이 2개 이상일 때만 그려진다.**
[`TeamBattleBoard.tsx:34`](../../../fe/src/features/rankings/components/TeamBattleBoard.tsx) 가 `champion`·`challenger` 둘 다 있을 때만 `<Duel>` 을 낸다.
→ 하한을 내리면 팀 수가 **늘어나므로** 이 분기는 더 잘 뜬다. 문제 없다. 참여 구단이 딱 1개인 순간에는
대결판 없이 목록만 나오는데, 이는 기존 동작 그대로다.

**4. `MIN_TEAM_MEMBERS` 는 봉투에 없어 두 곳이 `2` 를 글자로 박아 두었다.** (§2·§3-4·§3-5)
상수만 고치면 서버는 1명 구단을 내보내는데 **화면은 "회원 2명 이상 집계", Swagger 는 "참여 회원 2명
이상"** 이라고 적는다. 조용히 거짓말하는 조합이라 반드시 같이 고친다.

**5. 관리자 제외(`EXCLUDED_ROLE`)는 그대로다.**
하한을 내려도 관리자는 순위에 안 나온다. 유저테스트에서 관리자 계정으로 참여해 놓고 "내가 왜 없지"
하는 일이 생길 수 있다 — 테스트 안내에 적을 사항이지 코드에서 풀 것이 아니다.

## 6. 하지 않을 것

- **환경변수 토글을 만들지 않는다.** 재배포 없이 되돌릴 수 있다는 이점이 있지만, 설정 경로
  (`env.schema.ts`)·검증·문서가 함께 늘어난다. 루트 `CLAUDE.md` §2-2 의 *"요청받지 않은 유연성·설정
  옵션을 만들지 않는다"* 에 걸리고, 되돌리기는 이 커밋 하나 revert 로 충분하다. (착수 전에 확인받았다.)
- **`MIN_TEAM_MEMBERS` 를 응답 봉투에 싣지 않는다.** (§3-5)
- **`me` 의 세 갈래·`MyStandingCard` 의 진행 바를 지우지 않는다.** (§5-2)
- **캐시 TTL·자동 갱신 타이머는 건드리지 않는다.** 같은 화면이지만 [-856](https://ssafy.atlassian.net/browse/S15P21A503-856) 의 몫이고 브랜치가 다르다.
- **시드 데이터를 늘려 표를 채우지 않는다.** 유저테스트는 실제 참여를 보는 자리다.
- **[-795](https://ssafy.atlassian.net/browse/S15P21A503-795)·[-797](https://ssafy.atlassian.net/browse/S15P21A503-797) 의 계획서·결과 문서를 고치지 않는다.** 그때의 값을 적은 **기록**이다.

## 7. 열린 질문

없다. 갈리는 지점(연속 탭 포함 여부 · 상수 직접 수정 vs 환경변수 · 티켓 신규 생성)은 착수 전에 확인받았다.

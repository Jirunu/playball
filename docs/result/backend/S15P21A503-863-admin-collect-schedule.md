# S15P21A503-863 · 관리자가 경기 일정을 수동으로 수집하는 API

| | |
|---|---|
| 티켓 | [S15P21A503-863](https://ssafy.atlassian.net/browse/S15P21A503-863) · 작업 · `BE` · Medium · SP 2 · 5주차 스프린트 |
| 브랜치 | `feature/S15P21A503-863-admin-collect-schedule` (`develop` 기준) |
| 계획서 | [`docs/plan/backend/S15P21A503-863-admin-collect-schedule.md`](../../plan/backend/S15P21A503-863-admin-collect-schedule.md) |
| 담당 | 조은진 |
| 상위 에픽 | [S15P21A503-5](https://ssafy.atlassian.net/browse/S15P21A503-5) `[DEV] 1.1 관리자가 예측 주제를 생성할 수 있다.` |

**결과 한 줄** — `POST /api/v1/admin/kbo-games/collections` 를 열어, 자동 수집 잡과 **같은
절차를 06시 시각 게이트만 빼고** 원하는 날짜로 즉시 태울 수 있게 했다. 완료 기준 셋은 전부
채웠다. **실제 AI 서버를 물려 로컬에서 끝까지 태워 확인했다** (§3-4).

---

## 0. 개념 정리 — 이 문서에 계속 나오는 말

| 말 | 뜻 |
|---|---|
| **일정 수집 잡** | AI 서버에서 하루치 KBO 경기 일정을 받아 `kbo_games` 테이블에 넣는 백그라운드 작업 |
| **시각 게이트** | *"지금이 KST 06시를 지났는가"* 를 보고 아니면 아무것도 안 하는 검사. 워커 안에 있다 |
| **부팅 보충 실행** | 서버가 뜰 때 잡을 한 번 돌려 주는 것. 06시에 서버가 꺼져 있었던 경우를 메운다 |
| **멱등** | 같은 요청을 여러 번 보내도 결과가 한 번 보낸 것과 같다는 성질 |
| **`@db.Date`** | 시각 없이 날짜만 담는 DB 칸. 비교하려면 **UTC 자정 `Date`** 여야 한다 |

### 왜 이 API 가 필요했나

`kbo_games` 에 줄을 넣는 길이 **하나뿐**이었고, 그 하나가 두 겹으로 묶여 있었다.

```ts
if (kstHour(now) < SCHEDULE_COLLECT_HOUR_KST) return { saved: 0, skipped: 0 }; // ① 06시 전엔 안 한다
const date = kstDateString(now);                                              // ② 오늘치만 받는다
```

그래서 **테이블이 비어 있을 때 채울 방법이 서버 재기동뿐**이었고, 그마저 06시 전이면 게이트에
막혀 아무 일도 안 했다. 새벽에 DB 를 밀고 다시 띄우면 그날 경기가 여전히 0건이다.

[-862](https://ssafy.atlassian.net/browse/S15P21A503-862) 가 머지되면서 이 빈자리가 더 커졌다 —
그 API 는 `kbo_games` 에 **줄이 있어야** 목록이 나오고 이벤트를 만들 수 있는데, 정작 QA 시점에
그 줄을 만들 수단이 없었다.

## 1. 구조 — 무엇이 어디에 생겼나

```
be/src/modules/kbo-games/
  schedule-collect.worker.ts           [수정]  ← runOnce 를 게이트와 수집으로 가름
  schedule-collect.worker.spec.ts      [수정]  ← collectFor 블록 5건
  admin-kbo-games.controller.ts        [수정]  ← POST collections           (862 의 파일)
  admin-kbo-games.service.ts           [수정]  ← collectSchedule            (862 의 파일)
  admin-kbo-games.service.spec.ts      [신규]  ← 502 번역 전용 (§3-4)
  dto/
    collect-schedule.body.dto.ts       [신규]
    collect-schedule.response.dto.ts   [신규]

be/src/modules/README.md               [수정]  ← §11 에 경로 한 줄
be/test/schedule-collect.integration-spec.ts   [수정]  ← 수동 수집 블록 3건
be/test/admin-kbo-games.e2e-spec.ts            [수정]  ← 수동 수집 블록 8건
```

**새 파일은 셋뿐이다.** 컨트롤러·서비스·e2e 가 이미 862 에 있어서, 이 티켓은 거기에 얹혔다.

### 1-1. 입구가 둘, 수집 절차는 하나

```
                   ┌─ runOnce(now) ──────────┐
스케줄러 (06시 cron)│   06시 게이트 ✓          │
부팅 보충 실행      │   오늘 날짜 결정          │
                   └───────────┬─────────────┘
                               ↓
                        collectFor(gameDate)      ← 실제 수집. 게이트가 없다
                               ↑
관리자 API ────────────────────┘
   POST /admin/kbo-games/collections
   (요청이 정한 날짜)
```

**게이트와 날짜 결정만 `runOnce` 에 남고, 나머지는 통째로 `collectFor` 로 내려갔다.** AI 호출 ·
재시도 · 중복 키 경고 · 모르는 팀명 경고 · 경기별 저장 규칙이 전부 공유된다 — **수동 경로가
자동 경로와 같은 코드를 탄다.**

862 가 `createFor` 를 갈라낸 것과 같은 모양이다. 그쪽은 *실패를 삼키느냐 던지느냐* 가 갈리는
자리였고, 이쪽은 *시각을 보느냐 마느냐* 가 갈리는 자리다.

### 1-2. 완료 기준이 어디서 채워지나

| 완료 기준 | 채운 자리 |
|---|---|
| 1. `date`(생략 시 오늘)를 받아 수집하고 `saved`·`skipped` 를 돌려준다 | 컨트롤러 + 서비스 (§2-2 · §2-3) |
| 2. 수동 경로는 06시 게이트를 지나지 않는다 | **게이트가 `runOnce` 에만 남았다** (§2-1) |
| 3. 기존 스케줄러·부팅 보충 실행 동작이 안 바뀐다 | `runOnce` 의 겉모습·동작 유지 → **기존 스펙 무수정 통과** (§4) |

## 2. 코드 — 파일별로 무엇을 왜 그렇게 썼나

### 2-1. `schedule-collect.worker.ts` — 두 줄만 남기고 갈랐다

```ts
async runOnce(now: Date = new Date()): Promise<ScheduleCollectResult> {
  if (kstHour(now) < SCHEDULE_COLLECT_HOUR_KST) {
    return { saved: 0, skipped: 0 };
  }

  return this.collectFor(kstCalendarDate(now));
}
```

**완료 기준 2 가 이 모양 자체로 채워진다.** `collectFor` 는 `now` 를 받지 않아 **시각을 판정할
방법이 없다.**

#### 날짜를 문자열이 아니라 `Date` 로 받는다

같은 하루를 두 모양으로 쓴다 — AI 에 보낼 `"2026-09-22"` 문자열과, `@db.Date` 비교용 UTC
자정 `Date`. 예전 코드는 문자열을 먼저 만들고 그것을 `Date` 로 되돌렸다. **그 되돌림을 한 칸
위로 올렸다.**

수동 경로에는 검사가 하나 더 붙기 때문이다. `"2026-02-31"` 은 달력에 없는 날인데
`new Date()` 는 **던지지 않고 3월 3일로 굴러간다** — 막지 않으면 관리자가 요청한 날과 다른 날이
조용히 수집된다. 그 검사는 862 의 `toCalendarDate` 가 이미 하고, **검사하면서 `Date` 를 만들어
준다.**

```ts
// 지금 (서비스) — 검사한 결과를 그대로 넘긴다
collectFor(toCalendarDate(body.date));
```

```ts
// 문자열을 받게 했다면
toCalendarDate(body.date);   // ← 400 을 던지게 하려고만 부른다. 돌려준 Date 는 버린다
collectFor(body.date);       //   워커가 문자열을 Date 로 또 바꾼다
```

🔴 **아래쪽 첫 줄은 결과를 안 쓰는 줄이라 지워도 오류가 안 난다.** 지우는 순간 검사가 사라지고
엉뚱한 날이 조용히 수집되기 시작한다. `Date` 를 받으면 값을 넘겨야 하니 **지울 수가 없다.**

AI 가 쓰는 `YYYY-MM-DD` 는 `collectFor` 안에서 `gameDate.toISOString().slice(0, 10)` 로 되만든다.
문자열→`Date` 변환이 **`toCalendarDate` 한 곳에만 남았다.**

### 2-2. `admin-kbo-games.service.ts` — 하는 일은 셋뿐

```ts
const gameDate =
  body.date === undefined ? kstCalendarDate(new Date()) : toCalendarDate(body.date);

try {
  const result = await this.scheduleCollect.collectFor(gameDate);
  return { date: gameDate.toISOString().slice(0, 10), ...result };
} catch (error) {
  if (!(error instanceof AiError)) throw error;
  throw new AppException(ERROR_CODES.AI_UNAVAILABLE, HttpStatus.BAD_GATEWAY, ...);
}
```

① 날짜를 정하고 ② 워커를 부르고 ③ 실패를 HTTP 로 번역한다. **수집 규칙은 하나도 여기 없다.**

**스케줄러가 아니라 워커를 부른다.** 스케줄러의 `safeRun` 은 예외를 삼키고 아무것도 돌려주지
않아서, `saved`·`skipped` 를 응답에 실을 수 없다 — 완료 기준 1 이 깨진다.

**`WorkerStatusStore` 에 기록하지 않는다.** 헬스체크의 `scheduleCollect` 칸은 *"06시 잡이
돌았다"* 를 뜻한다. 수동 호출이 그 칸을 갱신하면 **그날 cron 이 실패한 것을 관리자의 손동작이
덮어 가린다.**

**`AI_UNAVAILABLE` 을 쓰는 것은 서버가 같기 때문**이다 — 일정 조회가 가는 곳이 경기 정보
서버(`ai:8000`)이고, 그 코드가 그 서버 전용이다(챗봇 서버는 다른 코드를 쓴다). 번역 모양은
`betting-event-ai.service.ts` 와 같게 뒀다. **새 오류 코드를 만들지 않았다.**

### 2-3. `admin-kbo-games.controller.ts` — 세 번째 경로

```
POST /api/v1/admin/kbo-games/collections
{ "date": "2026-09-23" }          ← 생략 가능

200 { "data": { "date": "2026-09-23", "saved": 5, "skipped": 0 } }
```

| 정한 것 | 왜 |
|---|---|
| **200** (862 의 생성은 202) | 돌려줄 때 **이미 DB 에 다 들어가 있다.** 862 는 체인이 채굴해야 끝나서 응답 시점에 결과가 없다 |
| 응답에 **`date`** 를 싣는다 | 생략하면 서버가 날짜를 정한다. `saved: 0 skipped: 0` 만으로는 *"휴식일"* 과 *"엉뚱한 날을 봤다"* 가 구별되지 않는다 |
| **바디**로 받는다 | 862 의 목록은 조회라 쿼리였지만 이쪽은 동작을 일으키는 경로다 |
| `CALENDAR_DATE` 를 **가져다 쓴다** | 같은 모듈 안에 세 번째 복제본을 만들면 형식 규칙이 바뀔 때 한 곳만 고쳐진다 |
| `@Post('collections')` 를 **앞에** 둔다 | 조각 수가 달라(1개 vs 2개) 실제로 충돌하지 않지만, 뒤에 두면 읽는 사람이 매번 *"`collections` 가 `gameId` 로 잡히나"* 를 확인한다 |
| **수집 상한 없음** | 이쪽이 하는 일은 *읽어서 upsert* 뿐이고 **되돌릴 수 없는 것이 하나도 없다**. 862 의 `TOO_EARLY` 는 온체인 이벤트가 되돌릴 수 없어서 있는 상한이다 |

### 2-4. 미래 날짜를 채워도 다른 잡이 깨어나지 않는다

상한을 두지 않기로 한 근거다. 후보 조건을 하나씩 확인했다.

| 잡 | 후보 조건 | 내일 경기가 걸리나 |
|---|---|---|
| 사전 정보 수집(-504) | `gameDate: kstCalendarDate(now)` | ❌ 그날이 되어야 후보다 |
| 이벤트 생성(-491) | `startsAt <= now + 6시간` | ❌ 시작 6시간 전에야 후보다 |
| 결과 요약(-494) | 어제 끝난 경기 | ❌ |
| 다음 날 06시 일정 수집 | 같은 유니크 키로 upsert | ⭕ **덮어쓰지만 같은 값이다** — 멱등 |

그리고 채운 줄이 862 의 목록에 어떻게 보이는지는 **날짜에 따라 갈린다.**

| 수집한 날짜 | 862 목록에서 | 왜 |
|---|---|---|
| 내일 이후 | `TOO_EARLY` | `gameDate > 오늘` 이 막는다 |
| 오늘 | 나머지 판정대로 (`creatable` 이 될 수 있다) | 상한에 걸리지 않는다 |
| 어제 이전 | `CLOSE_PASSED` (또는 `NOT_SCHEDULED`) | **`TOO_EARLY` 가 아니다** — 그 판정은 미래만 본다 |

**이 API 는 줄을 채울 뿐 상한을 열지 않는다.** 미리 채운 경기는 목록에 **보이되 만들 수는
없다.**

## 3. 검증 결과

전부 실제로 돌렸다.

| 명령 | 결과 |
|---|---|
| `pnpm --filter be test` | ✅ **91 suites / 2104 tests 통과** |
| `pnpm --filter be exec jest --config ./test/jest-e2e.json admin-kbo-games` | ✅ **27 tests 통과** (862 의 19 + 8) |
| `pnpm --filter be exec jest --config ./test/jest-e2e.json schedule-collect` | ✅ **13 tests 통과** (기존 10 + 3) |
| `pnpm depcruise` | ✅ no violations (456 modules, 1962 deps) |
| `pnpm typecheck` | ✅ be · fe · shared · contracts 전부 통과 |
| `pnpm lint` | ✅ 통과 (작업 중 나온 prettier 오류 2건은 신규 e2e 케이스라 `--fix` 로 정리했다) |
| `readme-routes.spec.ts` | ✅ README 에 적은 경로 셋이 실제 라우트와 일치 |

e2e·통합은 실 DB(`db-test`, 5443)로 돌렸다. **표의 숫자는 `develop` 최신(`50ae72f2`, 862 머지분
포함) 기준**이다 — 작업 중 862 가 머지되어 브랜치를 올린 뒤 다시 돌린 결과다(§5-1).

이 티켓이 더한 검사는 **단위 14건 · e2e 8건 · 통합 3건**이다 (862 시점 e2e 19 → 27,
통합 10 → 13).

### 3-1. 완료 기준 3 을 지키는 자리

**기존 스펙을 한 줄도 고치지 않았다.** `schedule-collect.worker.spec.ts` 의 시각 게이트 3건 ·
저장 5건 · 재시도 4건과 `schedule-collect.integration-spec.ts` 의 기존 10건이 **무수정으로
통과**한다. 이것이 *"기존 스케줄러·부팅 보충 실행 경로의 동작은 바뀌지 않는다"* 의 확인
방법이다.

### 3-2. 새로 넣은 검사 중 눈여겨볼 넷

- **🔴 바디를 아예 안 보내도 200** — `@Body()` 가 `undefined` 로 오면 `body.date` 에서 **500 이
  난다.** 관리자가 `curl -X POST <url>` 만 치는 것이 가장 흔한 사용법이라 그 자리를 막았다
- **정의되지 않은 칸은 400** — `date` 를 `dat` 으로 오타내면, 막지 않을 경우 **오늘이 수집되는데
  관리자는 요청한 날이 된 줄 안다**
- **오늘이 아닌 날짜로도 그 날짜의 행이 앉는다** (통합) — 유닛은 *"시킨 날짜로 AI 를 부르는가"*
  까지만 본다. `gameDate` 가 `@db.Date` 라 UTC 자정 값이 그대로 들어가는지는 DB 가 있어야 보인다
- **같은 날짜로 두 번 불러도 한 줄** (통합) — 관리자가 응답을 못 받고 다시 누르는 상황이다

### 3-3. 왜 서비스 스펙이 새로 생겼나

862 는 `admin-kbo-games.service.spec.ts` 를 만들지 않았다 — 판정은 `event-creation.rules.spec.ts`
가, 나머지는 e2e 19건이 덮어서 낄 자리가 없었다.

이 티켓에 **어느 쪽으로도 못 가는 칸이 하나** 생겼다. `AiError` → 502 번역이다.

| 어디로 못 가나 | 왜 |
|---|---|
| e2e | `.env.test` 가 `AI_ADAPTER=fallback` 이고 `FallbackAiAdapter.fetchSchedule` 은 **빈 일정을 돌려줄 뿐 던지지 않는다** |
| 워커 스펙 | HTTP 번역이 거기 없다 |

그래서 그 파일이 생겼고, **번역만 본다** (9건).

### 3-4. 손으로 끝까지 태웠다 — 실제 AI 서버로

**로컬에 AI 스택을 띄워 실제 KBO 일정을 수집했다.** 체인은 필요 없다(이 경로는 체인을 안 탄다).

```
BE(3000) ──> AI 서버(8000) ──> kbo-scraper(8020) ──> KBO 공식 일정
             ai/server              Selenium
```

`be/.env` 를 `AI_ADAPTER=http` · `AI_BASE_URL=http://localhost:8000` 으로 바꾸고 돌렸다.
**확인이 끝난 뒤 `fallback` 으로 되돌렸다.**

#### 내일(2026-09-23) — 줄을 채우고, 그래도 못 만든다

```
POST /api/v1/admin/kbo-games/collections   { "date": "2026-09-23" }
  → 200 { "date": "2026-09-23", "saved": 3, "skipped": 0 }        (2.35초)

GET /api/v1/admin/kbo-games?date=2026-09-23
  → KIA vs 두산   (잠실야구장)          creatable: false  reason: TOO_EARLY
  → NC vs KT      (수원KT위즈파크)       creatable: false  reason: TOO_EARLY
  → 롯데 vs 한화  (한화생명 볼파크)      creatable: false  reason: TOO_EARLY
```

🔴 **이 두 줄이 이 티켓의 전부다.** 수집 전에는 그날 실제 경기가 DB 에 없었고, 수집 뒤에는
**보이되 만들 수는 없다** — 862 의 상한이 그대로 산다.

#### 멱등 — 같은 날짜로 한 번 더

```
POST … { "date": "2026-09-23" }  → 200 { "saved": 3, "skipped": 0 }
GET  …?date=2026-09-23           → 행 수 4 (그대로)
```

두 번째도 `saved: 3` 이다 — 건너뛴 것이 아니라 **UPDATE 로 갔다.** 행은 늘지 않았다.

#### 오늘 — 바디 없이, 그리고 그 자리에서 `creatable: true`

```
POST /api/v1/admin/kbo-games/collections        (바디 없음)
  → 200 { "date": "2026-09-22", "saved": 4, "skipped": 0 }

GET /api/v1/admin/kbo-games
  → NC vs 삼성    (대구삼성라이온즈파크)   creatable: true
  → KT vs SSG     (인천SSG랜더스필드)      creatable: true
  → 롯데 vs 한화  (한화생명 볼파크)        creatable: true
  → 두산 vs 키움  (고척스카이돔)           creatable: true
```

**바디를 아예 안 보내도 오늘로 갔다**(가장 흔한 사용법이다). 그리고 새로 들어온 네 경기가
**그 자리에서 `creatable: true`** 다 — 줄을 채우자마자 862 로 이벤트를 만들 수 있는 상태가 된다.
**이 티켓과 862 가 이어지는 지점이 여기다.**

같은 목록에 시드 데이터의 다른 사유들(`CLOSE_PASSED` · `NOT_SCHEDULED` · `EVENT_EXISTS`)도
함께 나왔다 — 862 의 판정이 실물에서도 그대로 동작한다.

#### 입력 검증 · 가드

| 요청 | 결과 |
|---|---|
| `{"date":"2026-02-31"}` | 400 `VALIDATION_FAILED` — *"달력에 없는 날짜입니다."* · `details[0].field: "date"` |
| `{"dat":"2026-09-23"}` | 400 `VALIDATION_FAILED` — *"property dat should not exist"* |
| 토큰 없이 | 401 |

⚠️ **502 `AI_UNAVAILABLE` 은 손으로 확인하지 않았다.** AI 를 죽였다 살려야 하고 재시도
3회(최대 111초)를 기다려야 해서, `admin-kbo-games.service.spec.ts` 의 단위 검사로 뒀다.

## 4. 아직 안 끝난 것 / 남은 위험

### 4-1. ⚠️ AI 스택을 로컬에서 손으로 띄워야 한다

§3-4 의 확인은 **로컬 `be/.env` 를 `AI_ADAPTER=http` 로 바꾸고** AI 서버(8000)·스크래퍼(8020)를
직접 띄워서 했다. 확인이 끝난 뒤 `be/.env` 는 `fallback` 으로 되돌렸다.

로컬 기본값이 `fallback` 이라 **평소에는 이 경로가 `saved: 0` 만 돌려준다.** 다음 사람이
똑같이 확인하려면 §3-4 의 절차를 되풀이해야 한다 — `ai/dev-all.sh` 가 그 넷을 한 번에 띄운다.

### 4-2. ⚠️ CI 가 e2e·통합을 돌리지 않는다

`infra/jenkins/run-ci.sh` 는 `pnpm --filter be test`(단위)만 부른다. **§3 표의 2·3행은 로컬에서
손으로 돌려야 도는 검사다.**

### 4-3. 06시 cron 과 겹치면 500 이 날 수 있다 — 막지 않기로 했다

스케줄러의 `isRunning` 중복 진입 차단은 **스케줄러의 것이라 수동 경로에 적용되지 않는다.**
06시 회차(또는 부팅 보충 실행)와 수동 호출이 겹치면 같은 날짜를 동시에 upsert 하는데, 유니크
키가 부딪히면 P2002 가 500 으로 나갈 수 있다.

막지 않은 근거는 **겹치는 창이 하루 한 번 몇 초이고 최악이 500 한 번**이라는 것이다. 데이터는
같은 값을 쓰는 멱등 경로라 깨지지 않고, 관리자는 다시 누르면 된다. 막으려면 인메모리
플래그(다중 인스턴스에서 안 통한다)나 DB 락이 필요한데 **막는 코드가 막히는 사고보다 크다.**

실제로 부딪히면 그때 별도 티켓으로 P2002 를 409 로 매핑한다.

### 4-4. 🔴 AI 가 느리면 관리자가 504 를 받는다 — 서버는 수집을 끝까지 한다

최악의 소요가 `AI_SCHEDULE_TIMEOUT_MS`(35초) × `AI_RETRY_MAX_ATTEMPTS`(3) + 백오프(2초 + 4초)
≈ **111초**다. [`pred-block-prod.conf`](../../../infra/nginx/pred-block-prod.conf) 에
`proxy_read_timeout` 설정이 없어 **nginx 기본값 60초**가 먼저 끊는다.

**그래도 수집은 끝까지 진행된다.** 멱등이라 다시 눌러도 되고, 목록을 조회하면 결과가 보인다.
Swagger 설명에 이 사실을 적어 뒀다.

재시도를 수동 경로만 1회로 줄이는 대안은 **택하지 않았다** — 그러면 수동 경로와 cron 경로가
다른 코드가 되어 *"QA 가 확인한 것이 운영 경로"* 라는 전제가 깨진다. AI 가 정상이면 한 번에
수 초로 끝난다.

### 4-5. ⚠️ 이 API 를 부르는 FE 코드가 없다 — 소비자는 Swagger 다

티켓의 용도가 QA·테스트라 의도한 것이고 짝 FE 티켓도 세우지 않았다.

**prod Swagger 로 부를 수 있다.** Swagger 경로가 `api/v1/docs`(`be/src/main.ts` 의 `DOCS_PATH`)라
`pred-block-prod.conf` 의 `location /api/v1/` 프록시에 그대로 걸린다. 실제로 확인했다.

```
GET https://j15a503.p.ssafy.io/api/v1/docs   →   200  Swagger UI
```

🔴 **862 결과 문서 §4-2 의 서술이 틀렸다.** 그 문서는 *"`/api-docs` 가 프론트엔드로 가서 prod
에서는 Swagger 로 부를 수 없다"* 고 적었는데, **경로를 `/api-docs` 로 잘못 봤다.** 그 절의
`curl` 안내는 여전히 쓸 수 있지만 *"Swagger 가 안 된다"* 는 전제는 사실이 아니다.
별도 문서 정정 티켓이 필요하다.

⚠️ 다만 **prod Swagger 를 닫는 순간 이 API 를 누를 수단이 사라진다** — 그때는 `curl` 뿐이다.

### 4-6. 자동 수집이 실패한 것을 이 API 가 가려 주지는 않는다

`WorkerStatusStore` 에 기록하지 않기로 했으므로(§2-2), 관리자가 손으로 수집해도 헬스체크의
`scheduleCollect` 는 **여전히 그날 cron 이 실패했다고 말한다.** 의도한 동작이다 — 데이터가
채워진 것과 잡이 정상인 것은 다른 이야기다.

## 5. 이 티켓을 읽는 사람이 알아야 할 것

### 5-1. 862 브랜치 위에서 시작했다가 `develop` 으로 올렸다

862 MR 이 늦게 머지될 예정이라 **862 브랜치에서 따서 시작했다** — 이 티켓이 그 컨트롤러·서비스
위에 얹히기 때문이다(§1). 작업 중에 862 가 `develop` 에 들어와서(`50ae72f2`) 브랜치를 `develop`
최신으로 올렸다.

**결과적으로 `git-convention` 대로 `develop` 기준이고**, 쌓아 두는 데 따르던 제약(MR 시점을
862 에 맞추고 862 의 리뷰 수정을 따라가야 하는 것)은 사라졌다.

⚠️ 다만 **검증은 두 기준에서 한 번씩 돌았다** — 처음 통과시킨 뒤 `develop` 을 받아 다시 돌렸다.
§3 표의 숫자는 **`develop` 최신 기준**이다.

### 5-2. 862 와 이 티켓의 관계 한 줄

**862 는 "줄이 있을 때 이벤트를 만드는" API 고, 863 은 "그 줄을 만드는" API 다.** 둘 다 자동
잡의 시각 제약 하나씩만 면제하고 나머지는 그대로 태운다.

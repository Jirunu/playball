# S15P21A503-863 · 관리자가 경기 일정을 수동으로 수집하는 API

| | |
|---|---|
| 티켓 | [S15P21A503-863](https://ssafy.atlassian.net/browse/S15P21A503-863) · 작업 · `BE` · Medium · SP 2 · 5주차 스프린트 |
| 브랜치 | `feature/S15P21A503-863-admin-collect-schedule` (`develop` 기준) |
| 담당 | 조은진 |
| 상위 에픽 | [S15P21A503-5](https://ssafy.atlassian.net/browse/S15P21A503-5) `[DEV] 1.1 관리자가 예측 주제를 생성할 수 있다.` |
| 관련 | [-862](https://ssafy.atlassian.net/browse/S15P21A503-862) `[BE] 관리자가 경기를 지목해 베팅 이벤트를 생성하는 API` (**이 티켓이 얹히는 컨트롤러 — 머지 완료**) · [-490](https://ssafy.atlassian.net/browse/S15P21A503-490) (일정 수집 잡) · [-545](https://ssafy.atlassian.net/browse/S15P21A503-545) (일정 호출 재시도) |

**완료 기준**

1. `POST /api/v1/admin/kbo-games/collections` 가 `date`(생략 시 오늘 KST)를 받아 수집하고 `saved` · `skipped` 를 돌려준다
2. 수동 경로는 06시 시각 게이트를 지나지 않는다
3. 기존 스케줄러·부팅 보충 실행 경로의 동작은 바뀌지 않는다

---

## 1. 왜 이 작업이 필요한가

`kbo_games` 에 줄을 넣는 경로가 지금 **하나뿐**이고, 그 하나가 **하루 한 번 · 오늘 하루치**로 묶여 있다.

[`schedule-collect.worker.ts`](../../../be/src/modules/kbo-games/schedule-collect.worker.ts) 의
`runOnce` 는 두 줄로 대상을 고정한다.

```ts
if (kstHour(now) < SCHEDULE_COLLECT_HOUR_KST) return { saved: 0, skipped: 0 }; // 06시 게이트
const date = kstDateString(now);                                              // 오늘 하루치
```

그래서 **테이블이 비어 있을 때 채울 방법이 서버 재기동뿐이다** — 부팅 보충 실행
([`schedule-collect.scheduler.ts`](../../../be/src/modules/kbo-games/schedule-collect.scheduler.ts)
의 `onModuleInit`)이 유일한 수동 트리거인데, 그것도 **06시 전이면 게이트에 막혀 아무 일도
안 한다.** 새벽에 DB 를 밀고 다시 띄우면 그날 경기가 여전히 0건이다.

[-862](https://ssafy.atlassian.net/browse/S15P21A503-862) 를 붙이면 이 빈자리가 더 커진다.
그 API 는 `kbo_games` 에 **줄이 있어야** 목록이 나오고 이벤트를 만들 수 있는데, 정작 그 줄을
QA 시점에 만들 수단이 없다. 862 계획서 §2-5 가 *"임의 날짜를 채우는 수단은 863 이다"* 로
미뤄 둔 자리가 여기다.

날짜를 지정해 즉시 수집할 수 있게 한다. **잡이 하는 일은 그대로 두고 부르는 입구만 하나
더 낸다.**

## 2. 현재 상태

### 2-1. `runOnce` 가 하는 일 — 게이트 + 날짜 결정 + 수집

| 단계 | 코드 | 수동 경로에서 |
|---|---|---|
| 06시 게이트 | `kstHour(now) < SCHEDULE_COLLECT_HOUR_KST` | 🔵 **지나지 않는다 — 완료 기준 2** |
| 날짜 결정 | `kstDateString(now)` (오늘) | 🔵 **요청이 정한다** |
| AI 호출 + 재시도 | `retryAiCall(() => ai.fetchSchedule({ date }))` | 그대로 |
| 중복 키 · 모르는 팀명 경고 | `warnOnDuplicateKeys` · `warnOnUnknownTeams` | 그대로 |
| 경기별 저장 | `saveOne` × N → `{ saved, skipped }` | 그대로 |

**바꿀 것은 위의 두 줄뿐이다.** 아래 셋은 손대지 않는다.

### 2-2. 스케줄러가 쥐고 있는 두 가지 — 둘 다 수동 경로 밖이다

| | 무엇 | 수동 경로에서 |
|---|---|---|
| `isRunning` | 부팅 보충 실행과 cron 발화가 겹치지 않게 막는다 | **적용되지 않는다** (§7 열린 질문 1) |
| `WorkerStatusStore.recordSuccess('scheduleCollect')` | 헬스체크가 *"이 잡이 돌았다"* 를 읽는 자리 | **기록하지 않는다** (§5) |

수동 경로는 워커를 직접 부른다. 스케줄러를 부르면 `safeRun` 이 예외를 삼키고 `void` 를
돌려주므로 **`saved`·`skipped` 를 응답에 실을 수 없다** — 완료 기준 1 이 깨진다.

### 2-3. 실패는 그대로 위로 나온다

`runOnce` 는 예외를 삼키지 않는다(주석: *"AI 호출이 하루 한 번뿐이라 실패하면 할 일이
없다"*). 재시도는 `AI_RETRY_MAX_ATTEMPTS`(기본 3)까지 해 보고 끝내 실패하면 `AiError` 를
던진다. 지금은 스케줄러의 `catch` 가 받아 로그 한 줄로 끝나지만, **HTTP 경로에서는 번역이
필요하다** (§3-4).

### 2-4. 862 가 두고 간 것 — 이 티켓이 새로 만드는 껍데기는 없다

| 이미 있는 것 | 이 티켓이 쓰는 방식 |
|---|---|
| [`admin-kbo-games.controller.ts`](../../../be/src/modules/kbo-games/admin-kbo-games.controller.ts) (`admin/kbo-games` · `AdminGuard` · `@ApiBearerAuth()`) | **세 번째 경로**를 붙인다 |
| [`admin-kbo-games.service.ts`](../../../be/src/modules/kbo-games/admin-kbo-games.service.ts) | 메서드 하나를 더한다 |
| 같은 파일의 `toCalendarDate` | 달력에 없는 날짜를 400 으로 거른다 — **그대로 재사용**(§3-2) |
| `dto/list-kbo-games.query.dto.ts` 의 `CALENDAR_DATE` | 검증 정규식을 **가져다 쓴다**(§3-3) |
| [`be/test/admin-kbo-games.e2e-spec.ts`](../../../be/test/admin-kbo-games.e2e-spec.ts) (19건) | 케이스를 더한다 |
| `be/src/modules/README.md` §11 | 경로 목록에 한 줄 더한다 |

`KboGamesModule` 의 배선(`controllers`)도 이미 되어 있다.

### 2-5. 미래 날짜를 수집해도 다른 잡이 건드리지 않는다

내일 일정을 미리 넣으면 무엇이 깨우는지 확인했다 — **아무것도 안 깨운다.**

| 잡 | 후보 조건 | 내일 경기가 걸리나 |
|---|---|---|
| 사전 정보 수집(-504) | `gameDate: kstCalendarDate(now)` | ❌ 그날이 되어야 후보다 |
| 이벤트 생성(-491) | `startsAt <= now + 6시간` | ❌ 시작 6시간 전에야 후보다 |
| 결과 요약(-494) | 어제 끝난 경기 | ❌ |
| 다음 날 06시 일정 수집 | 같은 유니크 키로 upsert | ⭕ **덮어쓰지만 같은 값이다** — 멱등 |

### 2-6. 수집한 날짜가 862 의 목록에서 어떤 사유로 보이는가

이 티켓이 채운 줄을 실제로 읽는 쪽이 862 의 `GET /admin/kbo-games` 다. **채운다고 만들 수
있게 되는 것이 아니다.**

| 수집한 날짜 | 862 목록에서 | 왜 |
|---|---|---|
| 내일 이후 | `TOO_EARLY` | `gameDate > 오늘` 이 막는다 |
| 오늘 | 나머지 판정대로 (`creatable` 이 될 수 있다) | 상한에 걸리지 않는다 |
| 어제 이전 | `CLOSE_PASSED` (또는 `NOT_SCHEDULED`) | **`TOO_EARLY` 가 아니다** |

⚠️ 마지막 줄이 862 계획서 초안과 다르다. 구현 중에 판정이 `gameDate != 오늘` 이 아니라
`gameDate > 오늘` 로 **미래만 보게** 정정됐다(862 계획서 §2-4 의 정정 문단). 과거 날짜를
수집해 놓고 `TOO_EARLY` 를 기대하면 어긋난다 — 어제 경기가 막히는 진짜 이유는 마감이 지난
것이다.

**이 티켓은 그 상한을 열지 않는다.** 미리 채운 경기는 목록에 **보이되 만들 수는 없다**.

## 3. 무엇을 할 것인가

### 3-1. 파일

```
be/src/modules/kbo-games/
  schedule-collect.worker.ts              ← runOnce 를 게이트와 수집으로 가른다 (§3-2)
  schedule-collect.worker.spec.ts         ← 케이스 추가
  admin-kbo-games.controller.ts           ← POST collections 추가          (862)
  admin-kbo-games.service.ts              ← collectSchedule 추가           (862)
  admin-kbo-games.service.spec.ts         🆕 502 번역 전용 (§4-2)
  dto/
    collect-schedule.body.dto.ts          🆕
    collect-schedule.response.dto.ts      🆕

be/test/
  schedule-collect.integration-spec.ts    ← 케이스 추가
  admin-kbo-games.e2e-spec.ts             ← 케이스 추가                    (862)

be/src/modules/README.md                  ← §11 경로 목록에 한 줄          (862 가 만든 절)
```

새 파일은 셋이다 — DTO 둘과 서비스 스펙 하나.

### 3-2. `runOnce` 를 가른다 — 862 의 `createFor` 와 같은 모양

```
collectFor(gameDate: Date)       ← 실제 수집. 게이트가 없다
   ├── runOnce(now)              ← 06시 게이트 + 오늘 날짜를 정해서 부른다  (지금 동작 그대로)
   └── admin 서비스               ← 요청이 정한 날짜로 부른다
```

`runOnce` 에 남는 것은 **게이트와 날짜 결정 두 줄뿐**이다.

```ts
async runOnce(now: Date = new Date()): Promise<ScheduleCollectResult> {
  if (kstHour(now) < SCHEDULE_COLLECT_HOUR_KST) return { saved: 0, skipped: 0 };
  return this.collectFor(kstCalendarDate(now));
}
```

#### 날짜를 문자열이 아니라 `Date` 로 넘긴다

**같은 하루를 두 가지 모양으로 쓴다.** AI 에 보낼 때는 `"2026-09-22"` 문자열이 필요하고,
DB `@db.Date` 칸과 비교할 때는 UTC 자정 `Date` 가 필요하다. 지금 워커는 문자열을 먼저 만든
뒤 그것을 `Date` 로 되돌린다.

```ts
const date = kstDateString(now);                       // "2026-09-22"
const gameDate = new Date(`${date}T00:00:00.000Z`);    // 되돌린다
```

수동 경로에는 여기에 **검사**가 하나 더 붙는다. `"2026-02-31"` 처럼 달력에 없는 날짜가
들어와도 `new Date()` 는 오류를 내지 않고 **3월 3일로 슬쩍 넘어간다.** 그대로 두면 관리자가
요청한 날과 다른 날이 조용히 수집된다.

그 검사는 **862 가 이미 만들어 놨다.** `toCalendarDate(문자열)` 이 달력에 없는 날짜면 400 을
던지고, 멀쩡하면 `Date` 를 돌려준다. **검사와 변환을 한 번에 한다.**

그래서 `collectFor` 가 `Date` 를 받게 하면 이렇게 된다.

```ts
// 서비스: 검사하면서 변환된 값을 그대로 넘긴다
collectFor(toCalendarDate(body.date));
```

반대로 `collectFor` 가 문자열을 받게 하면 이렇게 된다.

```ts
toCalendarDate(body.date);   // ← 400 을 던지게 하려고만 부른다. 돌려준 Date 는 버린다
collectFor(body.date);       //   워커가 문자열을 Date 로 또 바꾼다
```

**아래쪽이 나쁜 이유**는 첫 줄이 *"이 함수가 던져 주기를 기대하며 부르는 줄"* 이기 때문이다.
결과를 안 쓰니 읽는 사람은 지워도 되는 줄로 오해하고, 지우면 **검사가 사라지는데 아무 오류도
안 난다.** 위쪽은 값을 넘겨야 하니 지울 수가 없다.

AI 에 보낼 문자열은 `collectFor` 안에서 `gameDate.toISOString().slice(0, 10)` 한 줄로 만든다.
**문자열 → `Date` 변환이 `toCalendarDate` 한 곳에만 남는다.**

`runOnce(now)` 의 겉모습과 동작은 그대로다 — 기존 스펙이 무수정 통과하는 것이 완료 기준 3 의
확인 방법이다(§4-3).

### 3-3. `POST /api/v1/admin/kbo-games/collections`

```
POST /api/v1/admin/kbo-games/collections
{ "date": "2026-09-23" }          ← 생략 가능. 생략하면 오늘 KST

200 { "data": { "date": "2026-09-23", "saved": 5, "skipped": 0 } }
```

- **200 이다.** 862 의 생성(202)과 다르다 — 저쪽은 체인이 채굴해야 끝나서 응답 시점에
  결과가 없지만, 이쪽은 **돌려줄 때 이미 DB 에 다 들어가 있다.**
- **응답에 `date` 를 싣는다.** 생략하면 서버가 날짜를 정하는데, `saved: 0 skipped: 0` 만으로는
  *"휴식일이라 0건"* 과 *"엉뚱한 날을 봤다"* 가 구별되지 않는다. 한 칸으로 그 구별이 끝난다.
- `date` 는 **바디**로 받는다. 862 의 목록은 조회라 쿼리였지만 이쪽은 동작을 일으키는 경로다.
  `forbidNonWhitelisted` 가 걸려 있어 오타 난 칸은 400 으로 막힌다.
- 검증 정규식은 862 의 `CALENDAR_DATE` 를 **가져다 쓴다.** 같은 모듈 안에 세 번째 복제본을
  만들지 않는다.
- 컨트롤러에서 `@Post('collections')` 를 `@Post(':gameId/betting-event')` **앞에** 둔다.
  경로 조각 수가 달라 실제로 충돌하지는 않지만, 파라미터 경로 뒤에 고정 경로를 두는 배치는
  읽는 사람이 매번 확인하게 된다.
- **수집 상한을 두지 않는다.** 862 는 `TOO_EARLY` 로 생성에 상한을 걸었지만, 이쪽이 하는 일은
  *읽어서 upsert* 뿐이고 §2-5 에서 미래 날짜가 다른 잡을 깨우지 않는 것을 확인했다.
  되돌릴 수 없는 것이 하나도 없으므로 막을 근거가 없다.

### 3-4. 실패 번역

| 상황 | 응답 |
|---|---|
| `date` 가 `YYYY-MM-DD` 가 아니다 · 정의되지 않은 칸 | 400 `VALIDATION_FAILED` |
| 달력에 없는 날짜(`2026-02-31`) | 400 `VALIDATION_FAILED` — 862 의 `toCalendarDate` 가 던진다 |
| 관리자가 아니다 | 401 · 403 — `AdminGuard` |
| AI 호출이 재시도까지 실패했다 (`AiError`) | 502 `AI_UNAVAILABLE` |

`AI_UNAVAILABLE` 은 **경기 정보 서버(`ai:8000`) 전용 코드**이고 일정 호출이 가는 서버가
바로 그곳이다([`codes.ts`](../../../be/src/common/errors/codes.ts) 의 주석 · 챗봇 서버는
다른 코드를 쓴다). 번역 모양은
[`betting-event-ai.service.ts`](../../../be/src/modules/betting-events/betting-event-ai.service.ts)
의 `AiError` → 502 와 같게 둔다.

**새 오류 코드를 만들지 않는다.**

### 3-5. 함께 고치는 것

- `be/src/modules/README.md` §11 에 경로 한 줄 — `readme-routes.spec.ts` 가 보는 자리다.
  862 가 같은 절을 고치므로 **충돌 지점이다**(§6 주의).
- `schedule-collect.worker.ts` 머리말에 *"부르는 입구가 둘"* 을 한 줄 적는다. 지금 그 파일은
  스케줄러만 자기를 부른다는 전제로 쓰여 있다.

## 4. 검증

### 4-1. 단위 — `schedule-collect.worker.spec.ts`

| 확인할 것 | 방법 |
|---|---|
| `collectFor` 에 게이트가 **없다** | KST 03시에 `collectFor` → AI 를 부르고 저장한다 |
| `collectFor` 가 받은 날짜를 그대로 쓴다 | `fetchSchedule({ date })` 인자와 저장된 `gameDate` 가 요청 날짜 |
| `runOnce` 의 게이트가 남아 있다 | 05시 → `{ saved: 0, skipped: 0 }` · AI 를 부르지 않는다 |
| 재시도가 수동 경로에도 걸린다 | AI 가 두 번 실패 후 성공 → `collectFor` 가 결과를 돌려준다 |

### 4-2. 단위 — `admin-kbo-games.service.spec.ts` 🆕

**862 는 이 파일을 만들지 않았다** — 판정은 `event-creation.rules.spec.ts` 가, 나머지는 e2e 19건이
덮어서 낄 자리가 없었다. 이 티켓에는 **어느 쪽으로도 못 가는 칸이 하나** 생긴다.

| 확인할 것 | 왜 여기여야 하나 |
|---|---|
| 워커가 `AiError` → 502 `AI_UNAVAILABLE` | 🔴 **e2e 로는 못 만든다.** `AI_ADAPTER=fallback` 인데 `FallbackAiAdapter.fetchSchedule` 은 빈 일정을 돌려줄 뿐 던지지 않는다. 워커 스펙에는 HTTP 번역이 없다 |
| `date` 생략 시 오늘 KST | 워커에 넘어간 인자로 본다 |

달력에 없는 날짜(400)는 862 의 `toCalendarDate` 를 그대로 타므로 e2e 에서 본다(§4-3).

### 4-3. 통합 · e2e

**실 DB(`db-test`, 5443)가 필요하다.**

| 파일 | 확인할 것 |
|---|---|
| `schedule-collect.integration-spec.ts` | 임의 날짜로 `collectFor` → **그 날짜의 행**이 생긴다 · 같은 날짜로 두 번 → 행 수가 늘지 않는다 |
| `schedule-collect.worker.spec.ts` (기존) | **무수정 통과** — 완료 기준 3 의 확인 방법 |
| `admin-kbo-games.e2e-spec.ts` (862 의 19건 옆에) | 비로그인 401 · 일반 사용자 403 · 정의되지 않은 칸 400 · 달력에 없는 날짜 400 · 성공 200 과 응답 모양 |

⚠️ **e2e 의 성공 케이스는 항상 `saved: 0, skipped: 0` 이다**
(`be/.env.test` 의 `AI_ADAPTER=fallback` · 862 의 e2e 와 같은 `AppModule` 을 그대로 띄운다).
그래서 **e2e 는 HTTP 계약(가드 · 검증 · 응답 모양)만 보고, 실제로 수집되는지는 통합
스펙**이 본다. 나누는 기준은 그 통합 스펙 머리말이 이미 정해 둔 것과 같다.

### 4-4. 손으로 한 번 태운다

862 가 로컬 체인으로 끝까지 태워 본 것과 같은 자리다. 이쪽은 체인이 필요 없다 — **AI 서버만
떠 있으면 된다**(`AI_ADAPTER=http`).

```
POST /admin/kbo-games/collections  { "date": "<내일>" }   → saved > 0
GET  /admin/kbo-games?date=<내일>                          → 그 경기들이 전부 TOO_EARLY
```

> ✅ **실행했다** (2026-09-22). `ai/server`(8000)와 `kbo-scraper`(8020)를 로컬에 띄우고
> `AI_ADAPTER=http` 로 돌렸다 — 결과는 결과 문서 §3-4 에 있다.

이 두 줄이 **이 티켓의 존재 이유(빈 테이블을 채운다)와 862 의 상한이 동시에 지켜지는 것**을
보인다. 결과 문서에 실제 출력을 남긴다.

### 4-5. 기존 것이 안 깨졌는지

| 확인할 것 | 방법 |
|---|---|
| 모듈 경계 | `pnpm depcruise` |
| README 경로 | `readme-routes.spec.ts` |
| 최종 | MR 직전 `pnpm lint` · `pnpm typecheck` 각 1회 |

⚠️ `infra/jenkins/run-ci.sh` 는 단위 테스트만 부른다. **§4-3 의 통합·e2e 는 로컬에서 손으로
돌려야 도는 검사다** — 돌린 명령과 결과를 결과 문서에 남긴다.

## 5. 하지 않을 것

- **스케줄러·cron 시각·재시도 설정을 바꾸지 않는다.** 06시 게이트는 `runOnce` 에 그대로 남는다
- **`WorkerStatusStore` 에 기록하지 않는다.** 헬스체크의 `scheduleCollect` 는 *"06시 잡이
  돌았다"* 를 뜻하는데, 수동 호출이 그 칸을 갱신하면 **그날 cron 이 실패한 것을 관리자의
  손동작이 덮어 가린다**
- **다른 잡(사전 정보 · 이벤트 생성 · 결과 요약)의 수동 트리거를 만들지 않는다.** 티켓 밖이다
- **날짜 범위·여러 날 수집을 만들지 않는다.** 완료 기준이 `date` 한 칸이다
- **미래·과거 날짜에 상한을 두지 않는다** (§3-3)
- **새 오류 코드를 만들지 않는다** (§3-4)
- **FE 화면을 만들지 않는다.** 862 와 같이 1차 소비자는 로컬 Swagger 다. ⚠️ **prod 에서는
  Swagger 로 부를 수 없다** — [`pred-block-prod.conf`](../../../infra/nginx/pred-block-prod.conf)
  의 `location` 이 둘뿐이라 `/api-docs` 가 프론트엔드로 간다(862 결과 문서 §4-2). prod 검증은
  `curl` 이고, 결과 문서에 그 명령을 남긴다
- **동시 실행 가드를 만들지 않는다** (§7 열린 질문 1)

## 6. 예상 커밋

1. `refactor: [S15P21A503-863] 일정 수집을 시각 게이트와 수집으로 분리`
2. `feat: [S15P21A503-863] 관리자 수동 일정 수집 API 추가`
3. `test: [S15P21A503-863] 수동 일정 수집 검증 추가`
4. `docs: [S15P21A503-863] 계획서·결과 문서 추가`

1 번은 862 의 파일을 건드리지 않는다. 2·3 번이 862 의 컨트롤러·서비스·e2e 위에 얹힌다.

> 📝 862 가 늦게 머지될 예정이라 **862 브랜치 위에서 시작했는데**, 작업 중에 862 가 `develop` 에
> 들어와서(`50ae72f2`) 브랜치를 `develop` 최신으로 올렸다. 결과적으로 컨벤션대로 `develop`
> 기준이고, 쌓아 두는 데 따르는 제약은 사라졌다.

## 7. 결정된 것 (원래 열린 질문)

> 둘 다 **권장안대로 확정했다** (2026-09-22). 구현이 이 결정을 따른다.

**1. 동시 실행 가드를 두지 않는다.**
수동 호출이 06시 cron·부팅 보충 실행과 겹치면 같은 날짜를 두 번 동시에 수집한다. 이때
`upsert` 가 같은 유니크 키를 두고 부딪혀 P2002 로 500 이 나갈 수 있다.

두지 않기를 권하는 근거는 **겹치는 창이 하루 한 번 몇 초이고, 최악이 500 한 번**이라는
것이다. 데이터는 같은 값을 쓰는 멱등 경로라 깨지지 않고, 관리자는 다시 누르면 된다.
막으려면 인메모리 플래그(다중 인스턴스에서 안 통한다)나 DB 락이 필요한데, **막는 코드가
막히는 사고보다 크다.**

> ⚠️ 이 500 가능성은 결과 문서의 *"남은 위험"* 에 적는다.

**2. 수동 경로에서도 AI 재시도를 그대로 쓴다.**
🔴 최악의 소요가 `AI_SCHEDULE_TIMEOUT_MS`(35초) × `AI_RETRY_MAX_ATTEMPTS`(3) + 백오프(2초 +
4초) ≈ **111초**다. `infra/nginx` 에 `proxy_read_timeout` 설정이 없어 **nginx 기본값 60초**가
걸리므로, AI 가 느릴 때 관리자는 **504 를 받는데 서버는 수집을 끝까지 한다.**

그래도 두기를 권하는 이유는 ① 재시도를 빼면 수동 경로와 cron 경로가 **다른 코드**가 되어
*"QA 가 확인한 것이 운영 경로"* 라는 전제가 깨지고, ② 멱등이라 504 를 받은 관리자가 목록을
다시 조회하면 결과를 확인할 수 있기 때문이다. **AI 가 정상이면 한 번에 수 초로 끝난다.**

> 택하지 않은 대안은 수동 경로만 `maxAttempts: 1` 로 부르는 것이었다(한 호출 35초 →
> 60초 안). 그쪽을 고르면 `collectFor` 가 재시도 설정을 인자로 받아야 해서, **두 경로가
> 같은 코드라는 성질**이 깨진다. 504 가 실제로 문제가 되면 그때 다시 꺼낸다.

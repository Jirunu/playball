# S15P21A503-614 · 경기 정보 워커 4종 실행 상태를 헬스체크에 노출 — 결과

| | |
|---|---|
| **티켓** | [S15P21A503-614](https://ssafy.atlassian.net/browse/S15P21A503-614) · `[BE]` · Medium |
| **브랜치** | `feature/S15P21A503-614-health-worker-status` (base `origin/develop` `3e0a62da`) |
| **계획서** | [`docs/plan/backend/S15P21A503-614-health-worker-status.md`](../../plan/backend/S15P21A503-614-health-worker-status.md) |
| **결과 한 줄** | `GET /api/v1/health` 가 **프로세스 기동 시각**과 **경기 정보 워커 4종의 회차 기록**을 함께 답한다. DB 질의는 늘지 않았고, 워커가 전부 실패해도 200 이다 |

---

## §0. 이 문서에 계속 나오는 말

| 말 | 뜻 |
|---|---|
| **워커** | 실제 일을 하는 클래스 (`PregameCollectWorker` 등). `runOnce()` 한 번이 하루치 일이다 |
| **스케줄러** | 그 워커를 **언제** 부를지 정하는 클래스. `@Cron` 으로 발화하고 예외를 삼킨다 |
| **회차** | 스케줄러가 워커를 한 번 부른 것. `runOnce()` 호출 하나 |
| **항목** | 그 회차가 다룬 **경기 한 건** |

🔴 **실패가 두 층에 있다.** 이 문서의 절반은 그 구분에 관한 것이다.

```
회차 층 : findMany 가 터진다 → 예외가 스케줄러까지 올라온다 → 회차 실패
항목 층 : 경기 한 건의 AI 호출이 터진다 → 워커가 삼킨다 → 회차는 성공, result.failed += 1
```

워커가 *"한 경기의 실패가 나머지를 막지 않는다"* 는 정책으로 짜여 있어 이렇게 갈린다.
**한 층만 세면 다른 층이 통째로 안 보인다.**

---

## §1. 구조 — 무엇이 어디에 생겼나

### 1-1. 파일

```
be/src/common/observability/
├── indexer-status.store.ts          (기존 · S15P21A503-457)
├── worker-status.store.ts           🆕 워커 4종의 회차 기록 + 프로세스 기동 시각
├── worker-status.store.spec.ts      🆕 단위 테스트 9건
└── observability.module.ts          ✏️ providers·exports 에 새 보관소 추가

be/src/common/health/
├── health.controller.ts             ✏️ 보관소 주입 + 응답에 두 칸 추가
├── health.response.dto.ts           ✏️ WorkerHealthDto · WorkersHealthDto 신설
└── health.controller.spec.ts        ✏️ 생성자 인자 3개 · 워커 칸 테스트 4건 추가

be/src/modules/kbo-games/
├── kbo-games.module.ts              ✏️ imports 에 ObservabilityModule
├── schedule-collect.scheduler.ts    ✏️ 회차 기록 2줄
├── pregame-collect.scheduler.ts     ✏️  〃
├── event-creation.scheduler.ts      ✏️  〃
└── result-summary-collect.scheduler.ts ✏️  〃

be/test/health.e2e-spec.ts           ✏️ describe 추가 (5건)
docs/ARCHITECTURE.md                 ✏️ health 엔드포인트 설명 갱신
```

**워커 파일은 하나도 안 건드렸다.** 관측만 더했고 일하는 방식은 그대로다.

### 1-2. 배선 — 값이 흐르는 길

```
        ObservabilityModule
        providers: [IndexerStatusStore, WorkerStatusStore]   ← 인스턴스가 여기서 하나씩 생긴다
        exports:   [IndexerStatusStore, WorkerStatusStore]
              ╱                                    ╲
     imports ╱                                      ╲ imports
  KboGamesModule                                  AppModule
   └ 스케줄러 4종                                    └ HealthController
       회차가 끝날 때마다                                요청마다
       recordSuccess / recordFailure  ──────────────→   snapshot()
                             같은 객체 하나 (프로세스 메모리)
```

🔴 **이 그림이 깨지는 방식이 조용하다.** `KboGamesModule` 이 `imports` 대신 제
`providers` 에 `WorkerStatusStore` 를 넣으면 **인스턴스가 갈라져** 헬스체크가 영원히 빈
값을 답하는데 **오류도 로그도 나지 않는다.** 이 티켓이 없애려는 *"조용한 실패"* 를 관측
코드가 똑같이 저지르는 셈이라, e2e 가 이 배선을 직접 확인한다(§3-2).

### 1-3. 응답 — 이렇게 나간다

```jsonc
{
  "db": "ok",
  "startedAt": "2026-09-18T00:00:00.000Z",     // 아래 건수의 기준점
  "indexer": { /* S15P21A503-457 · 그대로 */ },
  "workers": {
    "scheduleCollect":      { "lastRunAt": "2026-09-18T00:00:05.000Z",
                              "successCount": 1, "failureCount": 0,
                              "consecutiveFailures": 0, "lastRunFailedItems": null },
    "pregameCollect":       { "lastRunAt": "2026-09-18T03:00:00.000Z",
                              "successCount": 2, "failureCount": 0,
                              "consecutiveFailures": 0, "lastRunFailedItems": 5 },
    "eventCreation":        { "lastRunAt": "2026-09-18T07:35:00.000Z",
                              "successCount": 88, "failureCount": 3,
                              "consecutiveFailures": 3, "lastRunFailedItems": null },
    "resultSummaryCollect": { "lastRunAt": null,
                              "successCount": 0, "failureCount": 0,
                              "consecutiveFailures": 0, "lastRunFailedItems": null }
  }
}
```

### 1-4. 읽는 법

| 응답 모습 | 해석 | 다음에 볼 곳 |
|---|---|---|
| `lastRunAt: null` 인데 `startedAt` 은 한참 전 | **아예 안 돌았다.** 셋은 부팅 때 보충 실행하고 `eventCreation` 은 5분 주기라, 기동 5분 뒤 `null` 은 정상일 수 없다 | cron 등록 · DI 배선 |
| `lastRunAt` 최신 · `consecutiveFailures` ≥ 1 | **돌긴 도는데 매번 터진다** | 그 워커가 부르는 AI · 체인 |
| `lastRunAt` 최신 · 실패 0 · `lastRunFailedItems: 5` | **회차는 성공했는데 5경기를 못 채웠다** | AI 응답 품질 · 특정 경기 |
| `lastRunAt` 최신 · 전부 0 | **정상인데 할 일이 없었다** | 워커는 무죄 |

마지막 줄이 실질적으로 가장 중요하다. 지금까지는 *"워커가 문제인가"* 를 **배제할 방법이
없어서**, 아무 일도 안 일어났을 때 매번 워커부터 뒤져야 했다.

---

## §2. 코드 — 파일별로 무엇을 왜

### 2-1. `worker-status.store.ts` 🆕 — 메모리 보관소

457 의 `IndexerStatusStore` 와 같은 자리·같은 방식이다. *왜 `common/` 인지*, *왜 메모리인지*
는 그 파일이 설명하므로 되풀이하지 않았고, **이 보관소에만 있는 결정**만 적는다.

| 결정 | 이유 |
|---|---|
| 워커 결과 타입을 **그대로 싣지 않는다** | 넷이 전부 다르고(`{saved,skipped}` · `{collected,failed,empty}` · `{created,failed}` · `{collected,skipped,failed}`) **지금도 바뀐다** — -549 가 지난주 `empty` 를 더했다. 그대로 실으면 워커 내부 사정이 바뀔 때마다 **공개 응답 스키마가 흔들린다** |
| `lastRunFailedItems` 를 따로 둔다 | 회차 성공/실패만 세면 *"그날 경기 전부 AI 실패"* 가 정상 회차와 같아 보인다 (§0) |
| 실패한 회차는 그 값을 **`null` 로 지운다** | 세다 말았으므로 지난 회차 숫자를 남기면 **끝난 지 오래된 값을 지금 상태로 읽는다** |
| `startedAt` 을 같은 보관소가 든다 | 건수가 **누계**라 기준점 없이는 `successCount: 2` 가 *"오늘 두 번"* 인지 *"일주일에 두 번"* 인지 알 수 없다. 완료 기준에 기동 시각이 같이 들어간 이유가 이것이다 |
| `Date.now() - process.uptime() * 1000` 을 **한 번만** 계산 | 요청마다 계산하면 ms 단위로 흔들려 *"재시작했나"* 를 못 읽고, `new Date()` 는 프로세스가 아니라 **모듈**이 뜬 시각이다 |

상태는 기록할 때마다 객체를 통째로 갈아 끼운다. 그래서 `snapshot()` 이 얕은 복사 한 번으로
끝난다 — 안에 든 객체를 아무도 고치지 않기 때문이다.

### 2-2. 스케줄러 4종 — 각 2줄

이미 있던 `try/catch` 안에 기록만 끼웠다.

```ts
      const result = await this.worker.runOnce();
      // 🔴 로그 조건문 밖이다.
      this.status.recordSuccess('pregameCollect', result.failed);
      if (result.collected > 0 || result.failed > 0 || result.empty > 0) {
        this.logger.log(...);
      }
    } catch (error) {
      this.status.recordFailure('pregameCollect');
      this.logger.error(...);
```

🔴 **로그 조건문 밖에 둔 것이 요점이다.** 기존 로그는 *"실제로 무언가 한 회차"* 만 남기는데,
기록까지 그 조건에 묶으면 **0건으로 정상 종료한 회차가 흔적을 안 남겨 안 돈 것과
구별되지 않는다** — 이 티켓이 없애려는 상태가 그대로 남는다.

| 워커 | 넘기는 항목 수 |
|---|---|
| `scheduleCollect` | **없음** — 결과에 실패 칸이 없다. 0 을 적으면 *"한 건도 실패 안 했다"* 는 하지 않은 말이 된다 |
| `pregameCollect` | `result.failed`. **`empty` 는 섞지 않았다** — *"AI 가 불통"* 과 *"AI 는 답했는데 최근 전적이 없더라"* 는 다른 사건이고, -549 가 그 둘을 갈라 놓았다 |
| `eventCreation` · `resultSummaryCollect` | `result.failed` |

`isRunning` 에 막혀 되돌아간 호출은 기록하지 않는다. 그건 **돈 것이 아니다.**

### 2-3. `health.controller.ts` — 주입 하나, DB 질의 그대로

생성자 세 번째 인자로 보관소를 받고, `snapshot()` 의 `Date` 를 ISO 문자열로 옮겨 싣는다.
**질의는 기존 `indexerCursor.findFirst` 한 번뿐이다** — 이 경로는 `@SkipThrottle` 이라
모니터가 주기적으로 두드리므로, 여기에 질의를 더하면 그 빈도만큼 DB 로 간다.

### 2-4. `health.controller.spec.ts` — 기존 단언 한 줄 수정

```ts
// 전: expect(HealthController.length).toBe(2);
   후: expect(HealthController.length).toBe(3);
```

*"체인 포트를 주입받지 않는다"* 를 **생성자 인자 개수**로 못 박은 단언이다(-608).
숫자만 올리고 의도는 유지했으며, **무엇이 늘어서 3 이 됐는지**를 주석에 남겼다.

### 2-5. `docs/ARCHITECTURE.md`

엔드포인트 표의 health 행이 아직 `{ "db": "ok" }` 만 말하고 있었다 — 457·596 이 지나갔는데도
갱신되지 않은 줄이다. 같은 응답을 넓히는 김에 **인덱서 지표 · 워커 상태 · 200 유지 규칙**을
적었다.

---

## §3. 검증 결과

### 3-1. 실제로 돌린 명령

| 명령 | 결과 |
|---|---|
| `pnpm --filter be test` | ✅ **74 suites · 1662 tests 통과** |
| `pnpm --filter be test:e2e -- health.e2e-spec` | ✅ **8 tests 통과** (기존 3 + 신규 5) |
| `pnpm lint` | ✅ 통과 (be · shared · fe) |
| `pnpm typecheck` | ✅ 통과 (be · shared · fe · contracts) |
| `pnpm depcruise` | ✅ **위반 없음** (384 modules · 1639 dependencies) — `modules/kbo-games → common/observability` 가 규칙에 안 걸린다 |
| `pnpm dev` 실기동 후 `GET /health` | ✅ **실제 cron 발화까지 확인** — §3-3 |

### 3-2. 완료 기준 대조

| 완료 기준 | 어디서 확인했나 |
|---|---|
| 워커별 마지막 실행 시각 · 성공/실패 건수 · 연속 실패 횟수 | `health.controller.spec.ts` *"보관소에 남은 회차 결과가 그대로 실린다"* |
| 프로세스 기동 시각 | 같은 파일 *"기록이 없으면 워커 넷이 전부 안 돌았다로 나간다"* · `worker-status.store.spec.ts` *"기동 시각은 과거의 한 시점으로 고정된다"* |
| **전부 실패해도 200** | `health.controller.spec.ts` *"워커가 전부 실패해도 응답은 그대로 만들어진다"* + e2e 의 `readHealth()` 가 매번 200 을 단언한다 |
| **DB 질의가 늘지 않는다** | 유닛·e2e 양쪽에서 `findFirst` 호출 횟수 1 |
| **실행 기록 없음 ≠ 실패** | e2e 3단계 — ① 전부 `null`·0 → ② `runOnce` 를 던지게 하고 `handleCron()` → `failureCount: 1`·`consecutiveFailures: 1` → ③ 성공 회차 → `consecutiveFailures: 0`, `failureCount` 는 1 로 남음 |

e2e 는 **배선 검증을 겸한다.** 스케줄러가 쓴 값을 health 가 읽었다는 것이 곧 두 모듈이 같은
인스턴스를 본다는 뜻이다 — 목으로는 확인할 수 없는 부분이라 이 티켓에서 e2e 가 필수였다.

> ℹ️ e2e 로그에 `ERROR [PregameCollectScheduler] 경기 사전 정보 수집 실패` 가 찍힌다.
> **의도한 것이다** — 실패 경로를 만들려고 `runOnce` 를 던지게 한 테스트의 출력이다.

### 3-3. 실제 cron 발화 확인 — 로컬 서버 실기동

e2e 는 `NODE_ENV=test` 라 네 스케줄러의 `@Cron` 이 전부 `disabled` 이고 부팅 보충 실행도
건너뛴다(그게 없으면 e2e 중에 테스트 DB 로 줄이 들어가고 체인에 트랜잭션까지 나간다).
그래서 e2e 는 `handleCron()` 을 직접 부른다 — 시계가 진짜인지는 확인하지 못하는 방식이다.

**`eventCreation` 이 그 구멍을 정확히 메운다.** 넷 중 **이 워커만 부팅 보충 실행이 없어서**,
기록이 생겼다면 `*/5 * * * *` 이 실제로 발화한 것 말고는 설명이 없다.

`pnpm dev` 로 띄우고 관측한 값이다.

| 시각(UTC) | 관측 |
|---|---|
| `01:01:00.283` | `startedAt` — 프로세스 기동 |
| `01:01:05` | `scheduleCollect` · `pregameCollect` · `resultSummaryCollect` 에 기록. **`onModuleInit` 보충 실행** |
| 〃 | `eventCreation.lastRunAt: null` — 이 잡만 아직 안 돌았다 |
| **`01:05:00.008`** | **`eventCreation.lastRunAt` 이 채워졌다** — 5분 경계에 정확히 맞는다. 🔴 **실제 cron 발화** |

이 실기동이 두 가지를 더 보여 줬다.

- **0건 회차도 흔적을 남긴다.** 넷 다 `successCount: 1` 로 끝났는데 **서버 로그에는 워커 관련
  줄이 한 줄도 없다**(`경기 일정 수집|경기 사전 정보 수집|베팅 이벤트 생성|경기 결과 요약 수집`
  검색 결과 0건). 기존 로그는 무언가 한 회차만 남기기 때문이다 — 기록을 로그 조건문 밖에 둔
  판단(§2-2)이 실제로 그 차이를 만든다.
- **`lastRunFailedItems` 의 `null` 과 `0` 이 갈린다.** 같은 0건 회차인데
  `scheduleCollect` 만 `null` 이고(결과에 실패 칸이 없다) 나머지 셋은 `0` 이다.

> 부작용은 없었다. dev DB 에 오늘 경기 행이 없고, `SCHEDULED` 6건은 전부 과거라
> 이벤트 생성 후보 조건(`startsAt > now + 마감 리드타임`)에서 빠진다. `AI_ADAPTER=fallback`
> 은 빈 일정을 돌려준다 — 네 워커 모두 아무것도 쓰지 않고 0건으로 끝났다.

### 3-4. 확인하지 못한 것

- **실패·항목 실패 상태는 실기동으로 재현하지 않았다.** 로컬에서 네 워커가 전부 0건 성공이라
  실패 경로는 e2e 의 스파이로만 확인했다(§3-2).
- **배포 환경에서 실제 응답을 보지 못했다.** 로컬 검증까지다.

---

## §4. 남은 위험 · 하지 않은 것

| 항목 | 내용 |
|---|---|
| **프로세스 하나 분량이다** | 메모리 보관소라 API 컨테이너를 2개로 늘리면 각자 **자기가 처리한 회차만** 답한다. 지금은 컨테이너가 하나라 문제되지 않지만, 늘리는 날 이 숫자의 뜻이 바뀐다 |
| **재시작하면 0 부터** | 의도한 성질이다 — *"지금 계속 실패 중인가"* 를 답하려면 재시작 전 실패를 이어 세면 안 된다. `startedAt` 이 그 기준점을 같이 알려 준다 |
| **원인은 여전히 로그에 있다** | 이 응답은 *"무엇이 언제 몇 번 실패했나"* 까지만 답한다. `lastErrorMessage` 노출은 `/health` 가 **비인증 공개 경로**라 내부 정보가 새어 나갈 수 있어 이번 범위에서 뺐다 (2026-09-18 확인). 필요해지면 별도 티켓이다 |
| **임계 판단·경보 없음** | 숫자를 싣는 것까지가 서버의 몫이다 (457 이 세운 선). `/health/live` · `/health/ready` 분리도 이 티켓의 범위가 아니다 |
| **인덱서 외 다른 스케줄러는 그대로** | 릴레이어·리오그는 이 구조를 재사용하면 되지만 이번에 건드리지 않았다 |
| **스토리포인트 미기입** | 티켓의 SP 칸이 비어 있다. 형제 티켓(-749 · -751)도 전부 비어 있어 **이 프로젝트에서 실제로 쓰이지 않는 필드로 보인다.** 임의로 채우지 않았다 |

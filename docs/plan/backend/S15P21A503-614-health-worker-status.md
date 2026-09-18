# S15P21A503-614 · 경기 정보 워커 4종 실행 상태를 헬스체크에 노출

> **기준 커밋**: `3e0a62da` (`origin/develop`, 2026-09-18 fetch 후 대조). 아래 경로·줄번호는 전부 이 커밋 기준이다.
> **착수 시점**: 계획서 확인 시점에 [S15P21A503-751](https://ssafy.atlassian.net/browse/S15P21A503-751) 이 아직 `develop` 에 머지되지 않았으나, 751 은 `event-creation.worker.ts` 와 그 스펙만 건드리고 이 티켓은 그 파일을 안 건드려 **겹치는 줄이 없다.** 그래서 기다리지 않고 `origin/develop` 에서 바로 땄다.

| | |
|---|---|
| **티켓** | [S15P21A503-614](https://ssafy.atlassian.net/browse/S15P21A503-614) · Medium · **SP 미지정** · 4주차 스프린트 |
| **브랜치** | `feature/S15P21A503-614-health-worker-status` (base: 751 머지 후의 `origin/develop`) |
| **담당** | 조은진 · `BE` |
| **상위 에픽** | [2 · \[DEV\] 개발 관련 기본 세팅 준비](https://ssafy.atlassian.net/browse/S15P21A503-2) |
| **관련** | [S15P21A503-457](https://ssafy.atlassian.net/browse/S15P21A503-457) (health 에 인덱서 지표 노출 · 완료) — 이 티켓이 그 구조를 그대로 한 번 더 쓴다 |
| **완료 기준** | health 응답에 워커별 **마지막 실행 시각 · 성공/실패 건수 · 연속 실패 횟수** 와 **프로세스 기동 시각**이 담긴다 · 워커가 전부 실패해도 **200** 을 유지한다 · **DB 질의가 늘지 않는다** · **실행 기록 없음** 과 **실패** 가 응답에서 갈리는지 e2e 로 확인한다 |

---

## 1. 왜 이 작업이 필요한가

경기 정보 워커 4종은 **실패를 로그로만 남긴다.** 네 스케줄러 모두 `try/catch` 로 예외를
삼키고 `logger.error` 를 찍는데([schedule-collect:95](../../../be/src/modules/kbo-games/schedule-collect.scheduler.ts#L95) ·
[pregame-collect:105](../../../be/src/modules/kbo-games/pregame-collect.scheduler.ts#L105) ·
[event-creation:58](../../../be/src/modules/kbo-games/event-creation.scheduler.ts#L58) ·
[result-summary-collect:110](../../../be/src/modules/kbo-games/result-summary-collect.scheduler.ts#L110)),
**배포 환경에 그 로그를 꺼내 볼 수단이 없다.**

DB 를 봐도 답이 안 나온다. `kbo_games` 에는 **성공한 결과물만** 남으므로, 오늘 줄이 없을 때

- 잡이 아예 안 돌았다 (cron 등록 실패 · 프로세스가 그 시각에 죽어 있었다)
- 돌았는데 실패했다 (AI 서버 불통 · 체인 전송 실패)
- 돌았고 정상인데 할 일이 없었다 (그날 경기가 없다)

셋이 **밖에서 완전히 같은 모습**이다. 457 이 인덱서에서 없앤 *"조용한 실패"* 가 경기
파이프라인에는 그대로 남아 있다.

### 왜 지금인가

이 파이프라인이 서면 **사용자가 볼 이벤트 자체가 안 생긴다.** 06시 일정 수집이 실패하면
12시 사전 정보 수집은 후보 0건으로 조용히 끝나고, 5분마다 도는 이벤트 생성 잡도 만들 경기가
없어 조용히 끝난다([kbo-games.module.ts](../../../be/src/modules/kbo-games/kbo-games.module.ts) 머리말의
*"이어 주는 것은 DB 지 코드가 아니다"*). 한 곳이 멈추면 뒤가 전부 **정상적으로 0건**이 된다.

---

## 2. 현재 상태

### 2-1. 이미 있는 것 — 457 이 깔아 둔 구조

| 조각 | 위치 | 하는 일 |
|---|---|---|
| 메모리 보관소 | [`indexer-status.store.ts`](../../../be/src/common/observability/indexer-status.store.ts) | 인덱서가 쓰고 health 가 읽는 런타임 값 |
| 인스턴스 공유 모듈 | [`observability.module.ts`](../../../be/src/common/observability/observability.module.ts) | `providers` 를 양쪽에 따로 넣으면 **다른 인스턴스**가 생겨 health 가 영원히 `null` 을 답한다 |
| 응답 | [`health.response.dto.ts`](../../../be/src/common/health/health.response.dto.ts) · [`health.controller.ts`](../../../be/src/common/health/health.controller.ts) | `{ db, indexer }` |

**이 티켓은 새 구조를 만들지 않는다. 같은 구조를 워커용으로 한 벌 더 놓는다.**

### 2-2. 확인한 것

| 확인한 것 | 결과 | 근거 |
|---|---|---|
| 회차의 경계가 어디인가 | **스케줄러** — 워커가 아니다 | `EventCreationWorker` 가 `PregameCollectWorker.runOnce()` 를 **직접 부른다**. 워커에서 기록하면 그 내부 호출이 사전 정보 워커의 통계를 오염시킨다 |
| 네 워커의 결과 타입이 같은가 | **다르다** | `{saved,skipped}` · `{collected,failed,empty}` · `{created,failed}` · `{collected,skipped,failed}` |
| 그 타입이 안정적인가 | **아니다** | 바로 지난주 [-549](https://ssafy.atlassian.net/browse/S15P21A503-549) 가 `PregameCollectResult` 에 `empty` 를 더했다 |
| 기동 후 언제 첫 기록이 생기나 | **늦어도 5분** | 셋은 `onModuleInit` 에서 보충 실행하고, `event-creation` 은 5분 주기다 |
| health 가 200 을 지켜야 하나 | **지켜야 한다** | 컨테이너 헬스체크가 `r.ok` 만 본다 — [compose.yml:29](../../../infra/compose/compose.yml#L29) |
| health 에 상한(throttle)이 있나 | **없다** (`@SkipThrottle`) | [health.controller.ts:45](../../../be/src/common/health/health.controller.ts#L45) |
| FE 가 health 를 읽나 | **안 읽는다** | `fe/src` 에 `/health` 호출 없음 |
| 모듈 경계 위반인가 | **아니다** | `.dependency-cruiser.cjs` 의 규칙 4종 어디에도 `modules → common` 금지가 없다. `indexer` 가 이미 같은 방향으로 쓴다 |

### 2-3. 이 변경이 깨뜨리는 기존 테스트 — 한 줄

```
be/src/common/health/health.controller.spec.ts:257   expect(HealthController.length).toBe(2)
```

체인 포트를 주입받지 않는다는 것을 **생성자 인자 개수**로 못 박은 단언이다([-608](https://ssafy.atlassian.net/browse/S15P21A503-608)).
보관소를 하나 더 주입하면 3 이 된다. **숫자만 고치고 의도는 유지한다** — 주석에 "체인
포트가 아니라 보관소 둘" 이라는 것을 남긴다.

---

## 3. 무엇을 할 것인가

### 3-1. `be/src/common/observability/worker-status.store.ts` — 신규

`IndexerStatusStore` 와 같은 자리, 같은 모양의 메모리 보관소.

```ts
export type WorkerKey =
  | 'scheduleCollect' | 'pregameCollect' | 'eventCreation' | 'resultSummaryCollect';

export interface WorkerStatusSnapshot {
  lastRunAt: Date | null;            // 성공·실패를 가리지 않는다
  successCount: number;              // 예외 없이 끝난 회차 수
  failureCount: number;              // 예외로 끝난 회차 수
  consecutiveFailures: number;       // 성공 한 번이 0 으로 되돌린다
  lastRunFailedItems: number | null; // 마지막 회차가 실패한 경기 수. 세지 않는 워커는 null
}
```

- API 는 `recordSuccess(key, failedItems?)` · `recordFailure(key)` · `snapshot()` 셋.
- **`startedAt` 도 이 보관소가 들고 있다.** 생성자에서 `new Date(Date.now() - process.uptime() * 1000)`
  로 한 번 계산해 고정한다. 요청마다 계산하면 같은 값이 ms 단위로 흔들리고, DI 시각을
  쓰면 *프로세스* 기동이 아니라 *모듈* 기동이 된다.

**왜 워커 결과 타입을 그대로 싣지 않나**: §2-2 대로 넷이 다르고 지금도 바뀌는 중이다.
응답 DTO 가 그것을 따라가면 워커 내부 사정이 바뀔 때마다 **공개 응답 스키마가 흔들린다.**
회차 단위로 평평하게 눕히고, 항목 실패만 숫자 하나로 받는다.

**왜 `lastRunFailedItems` 가 따로 필요한가**: 회차 성공/실패만으로는 *"돌았는데 그날 경기
전부가 AI 실패"* 를 못 잡는다. 그 회차는 예외 없이 `failed=8` 을 돌려주고 끝나므로
성공으로 집계되고, DB 에는 아무것도 안 남는다 — **이 티켓이 없애려는 바로 그 구멍이다.**
`ScheduleCollectResult` 에는 `failed` 가 없어 그 워커만 `null` 이고, 이는 *"0건 실패"* 가
아니라 *"이 워커는 항목 단위 실패를 세지 않는다"* 는 뜻이다.

### 3-2. `be/src/common/observability/observability.module.ts`

`providers` · `exports` 에 `WorkerStatusStore` 를 더한다. 파일 머리말의 *"인스턴스를 하나로
묶기 위해 존재한다"* 는 설명이 그대로 적용되므로 되풀이하지 않는다.

### 3-3. 스케줄러 4개 — 각 3줄

`ObservabilityModule` 에서 보관소를 주입받고, 이미 있는 `try/catch/finally` 안에서 기록한다.

| 파일 | 넣는 자리 |
|---|---|
| [`schedule-collect.scheduler.ts`](../../../be/src/modules/kbo-games/schedule-collect.scheduler.ts#L83) | `safeRun` 의 `try` 끝 · `catch` |
| [`pregame-collect.scheduler.ts`](../../../be/src/modules/kbo-games/pregame-collect.scheduler.ts#L89) | 〃 |
| [`result-summary-collect.scheduler.ts`](../../../be/src/modules/kbo-games/result-summary-collect.scheduler.ts#L96) | 〃 |
| [`event-creation.scheduler.ts`](../../../be/src/modules/kbo-games/event-creation.scheduler.ts#L46) | `handleCron` 의 `try` 끝 · `catch` (이 스케줄러만 `safeRun` 이 없다) |

- 기록은 **로그 조건문 밖**에 둔다. 지금 로그는 `result.created > 0 || …` 일 때만 찍는데,
  그 조건에 묶으면 *"0건으로 정상 종료"* 가 성공으로 안 잡혀 `lastRunAt` 이 안 움직인다.
- `isRunning` 에 막혀 되돌아간 회차는 **기록하지 않는다.** 그건 돈 것이 아니다.
- `recordSuccess('pregameCollect', result.failed)` 처럼 `failed` 가 있는 셋만 인자를 준다.

### 3-4. `be/src/modules/kbo-games/kbo-games.module.ts`

`imports` 에 `ObservabilityModule` 을 더한다. 🔴 스케줄러마다 `providers` 로 넣으면 안 된다 —
**네 개의 서로 다른 인스턴스**가 생겨 health 는 영원히 빈 값을 답하고, 오류는 안 난다.

### 3-5. `be/src/common/health/health.response.dto.ts`

- `WorkerHealthDto` 신설 (위 5개 필드). `null` 의 뜻을 `IndexerHealthDto` 와 같은 강도로 적는다.
- `WorkersHealthDto` 신설 — 네 키를 가진 컨테이너. Swagger 가 중첩 객체를 그리려면 클래스가 필요하다.
- `HealthResponseDto` 에 `startedAt: string`(ISO) 과 `workers: WorkersHealthDto` 추가.
  `startedAt` 설명에 **"성공/실패 건수는 이 시각 이후의 누계"** 라고 적는다 — 기준 시각이
  없으면 건수는 해석할 수 없는 숫자다. 완료 기준에 기동 시각이 같이 들어간 이유가 이것이다.

### 3-6. `be/src/common/health/health.controller.ts`

- 생성자에 `WorkerStatusStore` 추가 (세 번째 인자).
- `workers` 를 `snapshot()` 에서 만들어 응답에 싣는다. **DB 질의는 그대로 한 번**
  (`indexerCursor.findFirst`) — 완료 기준의 *"DB 질의는 늘지 않는다"* 가 이 뜻이다.
- 클래스 주석의 *"인덱서가 밀려도 200"* 문단에 워커도 같은 규칙이라는 한 줄을 붙인다.

### 3-7. `docs/ARCHITECTURE.md:177`

```
| `GET` | `/api/v1/health` | 공개 | DB 연결까지 확인 (`{ "db": "ok" }`) |
```

457·596 이 지나갔는데도 이 줄은 아직 `{ "db": "ok" }` 만 말한다. **이번에 같은 응답을
넓히므로 이 줄도 같이 고친다** — 인덱서 지표와 워커 상태를 함께 싣는다고 한 문장으로 적는다.
(범위 밖으로 새는 것이 아니라, 지금 바꾸는 바로 그 엔드포인트의 설명이다.)

---

## 4. 검증

| 단계 | 확인 방법 |
|---|---|
| 보관소 단위 | `worker-status.store.spec.ts` 신규 — 키별 격리(A 의 실패가 B 를 안 건드린다) · 성공이 `consecutiveFailures` 를 0 으로 되돌린다 · 기록 전 스냅샷이 `lastRunAt: null`, 0, 0, 0, `null` |
| 컨트롤러 단위 | `health.controller.spec.ts` — 새 보관소를 넣어 `workers` 가 실린다. §2-3 의 `length` 단언을 3 으로 |
| **실행 기록 없음 ≠ 실패** | `health.e2e-spec.ts` 에 describe 추가 — ① 부팅 직후 `lastRunAt: null` · 건수 0 → ② 워커 `runOnce` 를 던지게 스파이하고 스케줄러 `handleCron()` 을 직접 호출 → `lastRunAt` 이 채워지고 `failureCount: 1`, `consecutiveFailures: 1` → ③ 성공시켜 한 번 더 → `consecutiveFailures: 0` |
| 전부 실패해도 200 | 위 ② 상태에서 응답 코드가 200 인지 단언 |
| 배선(인스턴스 공유) | 위 e2e 가 그 자체로 검증이다 — 스케줄러가 쓴 값을 health 가 읽으면 같은 인스턴스다. **유닛 목으로는 확인할 수 없다** |
| DB 질의 증가 없음 | `PrismaService` 스파이로 `indexerCursor.findFirst` 1회 · 워커 조회 0회 |
| 정적 검사 | MR 직전 `pnpm lint` · `pnpm typecheck` 각각 한 번 |
| 모듈 경계 | `pnpm depcruise` — `modules/kbo-games → common/observability` 가 규칙에 안 걸리는지 실제로 확인 |

⚠️ e2e 는 **실 DB(`db-test`, 5443)** 가 필요하다. `health.e2e-spec.ts` 머리말에 절차가 있다.
e2e 환경은 `NODE_ENV=test` 라 cron 이 `disabled` 이므로, 스케줄러를 **직접 불러서** 기록을 만든다.

---

## 5. 하지 않을 것

- **임계 판단·경보.** 숫자를 싣는 것까지가 서버의 몫이다 (457 이 세운 선). `/health/live` 와
  `/health/ready` 를 가르는 것도 여기가 아니다.
- **워커 실패를 5xx 로.** 컨테이너 헬스체크가 `r.ok` 만 보므로([compose.yml:29](../../../infra/compose/compose.yml#L29))
  AI 서버 하나가 죽으면 **API 컨테이너가 롤백된다.**
- **실행 이력을 DB 에 적재.** 완료 기준이 *"DB 질의는 늘지 않는다"* 다. 쓰기를 더하면
  DB 가 죽은 상황에서 정작 실패를 못 센다(`IndexerStatusStore` 머리말의 표와 같은 이유).
- **워커 결과 타입(`saved`·`empty`·`skipped` …)을 응답에 그대로 노출.** §3-1.
- **인덱서·릴레이어·리오그 스케줄러까지 확대.** 인덱서는 457 이 이미 덮었고, 나머지는 이
  티켓의 범위가 아니다. 필요하면 이 구조를 재사용하는 별도 티켓이다.
- **마지막 오류 메시지(`lastErrorMessage`) 노출.** 원인까지 밖에서 보려면 필요하지만,
  `/health` 는 **비인증 공개 경로**라 오류 문자열에 섞인 내부 정보가 그대로 나간다.
  2026-09-18 에 이번 범위에서 빼기로 확인했다. 필요해지면 별도 티켓이다.
- **워커 로그 문구·실행 주기·재시도 정책 변경.** 관측만 더한다.
- **FE 변경.** health 를 읽는 화면이 없다.

---

## 6. 열린 질문

### Q1. `successCount` · `failureCount` 의 단위 — **회차**로 간다 (확인 요청)

완료 기준의 *"성공/실패 건수"* 는 두 가지로 읽힌다.

| 해석 | 뜻 | 문제 |
|---|---|---|
| **A. 회차 (제안)** | 스케줄러가 돈 횟수 | 네 워커에 똑같이 적용된다. `consecutiveFailures` 와 단위가 맞는다 |
| B. 항목 | 처리한 경기 수 | `schedule-collect` 에는 `failed` 개념이 아예 없어 넷을 같은 표로 못 만든다 |

**A 로 가되, B 가 답하던 것을 `lastRunFailedItems` 하나로 남긴다**(§3-1). 다르게 원하면
여기서 말해 달라.

### Q2. SP 가 비어 있다

`jira-convention` 은 스토리포인트를 필수로 본다. **SP 2** 를 제안한다 — 새 파일 1개,
기존 파일 7개에 각 3~10줄, 새 구조 설계가 없다(457 의 구조를 그대로 재사용). 착수 전에
티켓에 채워 넣겠다.

### Q3. 4주차 스프린트가 오늘(2026-09-18 18:00 KST) 끝난다

티켓이 그 스프린트에 들어 있는데 착수는 751 머지 이후다. **5주차로 옮길지** 확인이 필요하다.

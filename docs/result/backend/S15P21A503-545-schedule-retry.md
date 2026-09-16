# S15P21A503-545 결과 — 경기 일정 조회 실패를 같은 회차에서 재시도한다

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-545](https://ssafy.atlassian.net/browse/S15P21A503-545) [BE] 경기 일정 수집 AI 호출 재시도·백오프 |
| 브랜치 | `feature/S15P21A503-545-schedule-retry` (base `origin/develop` = `7f1a049`) |
| 계획서 | [`docs/plan/backend/S15P21A503-545-schedule-retry.md`](../../plan/backend/S15P21A503-545-schedule-retry.md) |
| 결과 | AI `fetchSchedule` 호출 **두 자리**를 지수 백오프로 최대 3회 다시 부른다. 일시적 502 뒤 그날 일정이 정상 수집되는 것을 실제로 확인했다 |

---

## 0. 개념 정리

이 문서에 계속 나오는 말부터 잡는다.

| 말 | 뜻 |
|---|---|
| **일정 수집 잡** | 매일 06시(KST)에 도는 `ScheduleCollectWorker`. AI에게 *오늘* 경기 목록을 받아 `kbo_games` 에 넣는다 |
| **복기 수집 잡** | 매일 자정에 도는 `ResultSummaryCollectWorker`. *어제* 끝난 경기의 AI 복기를 `ai_contents` 에 넣는다 |
| **`fetchSchedule`** | AI 의 `GET /api/schedule?date=…` 를 부르는 포트 메서드. **두 잡이 모두 부른다** |
| **`retryAiCall`** | -546 이 만든 공용 재시도 유틸. `AiError` 만 다시 부르고 대기가 시도마다 2배가 된다 |
| **회차** | 잡이 한 번 도는 것. cron 발화 1회 또는 부팅 보충 실행 1회 |
| **부팅 보충 실행** | 서버가 뜰 때 스케줄러가 회차를 한 번 돌리는 것. cron 시각에 서버가 꺼져 있었던 경우를 메운다 |

## 1. 왜 이 작업이 필요했나

일정 수집 잡은 06시에 `fetchSchedule` 을 **하루 한 번** 부르고, 그 한 번이 실패하면 회차를
포기했다. 그런데 이 잡에서는 대가가 유독 크다.

```
fetchSchedule 실패
 └─ kbo_games 에 오늘 줄 없음
     ├─ 이벤트 생성 워커(-491) 후보 0건  → 🔴 그날 베팅이 하나도 열리지 않는다
     └─ 사전 정보 수집(-504, 12시) 후보 0건
```

복구 경로가 **서버 재기동뿐**이었다. cron 은 다음 날 06시까지 다시 발화하지 않는다. 06시
장애를 아침에 발견하면 08시 이벤트 생성은 이미 지나가 있다.

**공용 재시도 유틸은 이 티켓에서 만들지 않았다** — -546(복기 생성 재시도)이 먼저 착수되면서
`be/src/clients/ai/ai-retry.ts` 와 env 두 칸을 이미 만들어 두었다. 이 티켓이 한 일은 **부르는
자리를 더한 것**이다.

## 2. 구조 — 무엇이 어디에 생겼나

### 2-1. 새 파일은 없다

```
be/src/
├─ clients/ai/
│   ├─ ai-retry.ts                                  ← -546 이 만든 것. 손대지 않았다
│   └─ ai.port.ts                                   ← 손대지 않았다
├─ modules/kbo-games/
│   ├─ schedule-collect.worker.ts        (수정)      ← ① 06시 일정 수집
│   ├─ schedule-collect.worker.spec.ts   (수정)      ← 재시도 4건 추가
│   ├─ result-summary-collect.worker.ts  (수정)      ← ② 자정 복기 수집의 일정 호출
│   └─ result-summary-collect.worker.spec.ts (수정)  ← 기존 1건을 2건으로 교체
└─ common/config/env.schema.ts           (주석만)
```

문서 쪽은 [`S15P21A503-546-recap-retry.md`](./S15P21A503-546-recap-retry.md) 세 자리를 고쳤다
(§5-2).

### 2-2. 감싼 자리 — 두 잡에 하나씩

**`fetchSchedule` 을 부르는 곳이 저장소에 두 군데뿐이고, 둘 다 감쌌다.**

```
① ScheduleCollectWorker.runOnce          (06시)
   06시 게이트
   └─ fetchSchedule          ←──── 최대 3회, 2s → 4s 백오프   ★ 이 티켓의 본래 대상
      warnOnDuplicateKeys                ← 감싸지 않음
      경기마다 saveOne (upsert)          ← 감싸지 않음

② ResultSummaryCollectWorker.runOnce     (자정)
   후보 조회 (DB)                        ← 감싸지 않음
   └─ fetchSchedule          ←──── 최대 3회                   ★ 이 티켓이 추가로 막은 자리
      경기마다 collectOne
       └─ createRecap        ←──── 최대 3회 (-546 이 이미 감쌌다)
```

감싼 것은 **AI 호출 한 줄씩**이다. 중복 경고·upsert·zod 검증·INSERT 는 밖에 뒀다 — 다시 해도
결과가 같고, 안에 넣으면 그것들까지 세 번씩 돈다.

### 2-3. 왜 ②까지 이 티켓에서 했나

티켓 본문이 *"함께 감쌀지 판단한다"* 로 넘긴 자리다. **포함으로 결정했다** (계획서 §7-1).

②의 `fetchSchedule` 은 단순히 종료 여부만 보는 호출이 아니라 🔴 **최종 점수의 유일한
출처**다. `kbo_games` 에 점수 칸이 없고, `status` 도 `SCHEDULED` 로 굳는다 — 일정 수집 잡이
06시에 *그날* 날짜만 받고 지난 날짜를 다시 받지 않기 때문이다(-548 이 고치지 않기로 확정).

그래서 ②가 실패하면 후보를 아무리 골라 놨어도 `createRecap` 을 **한 번도 못 부른다.**
-546 이 범위 밖으로 두고 후속 후보로 보고한 자리이고, 고치는 데 필요한 것은 호출 한 줄과
스펙 1건이었다.

### 2-4. 재시도 정책은 두 잡이 공유한다

새 env 를 만들지 않았다. -546 이 만든 두 칸을 그대로 쓴다.

| env | 기본값 | 뜻 |
|---|---|---|
| `AI_RETRY_MAX_ATTEMPTS` | 3 | 한 AI 호출의 최대 시도 횟수. `1` 이면 재시도 없음 |
| `AI_RETRY_BASE_DELAY_MS` | 2000 | 첫 재시도까지의 대기. 시도마다 2배 (2s → 4s) |

**잡별로 나누지 않았다.** 이제 이 두 칸이 AI 호출 **세 자리**(①일정 · ②일정 · 복기 생성)를
동시에 움직인다. 사전 정보 수집(-547)이 아직 안 쓰는 마지막 잡이다.

> 📝 2026-09-16 추기 — [-547](./S15P21A503-547-pregame-retry.md) 이 그 마지막 자리를 채웠다.
> 지금은 **네 자리**가 같은 두 칸을 쓴다.

## 3. 코드 — 파일별로

### 3-1. `schedule-collect.worker.ts` — 이 티켓의 본체

-546 의 `ResultSummaryCollectWorker` 와 **같은 3단 모양**으로 맞췄다. 두 잡이 같은 env 를 쓰는데
읽는 방식이 다르면 나중에 한쪽만 고쳐진다.

```ts
/** 일정 호출 하나의 인내심. 회차마다 같은 값이라 한 번만 읽는다. */
private readonly retry: AiRetryOptions;

constructor(
  private readonly prisma: PrismaService,
  @Inject(AI_PORT) private readonly ai: AiPort,
  config: ConfigService<Env, true>,          // ← 더한 것
) {
  this.retry = {
    maxAttempts: config.get('AI_RETRY_MAX_ATTEMPTS', { infer: true }),
    baseDelayMs: config.get('AI_RETRY_BASE_DELAY_MS', { infer: true }),
  };
}
```

호출부:

```ts
const schedule = await retryAiCall(
  () => this.ai.fetchSchedule({ date }),
  this.retry,
  (attempt, delayMs, error) =>
    this.logger.debug(
      `경기 일정 조회 재시도 — ${date} ${attempt}회차 실패, ${delayMs}ms 뒤 다시 시도 ` +
        `(${error.message})`,
    ),
);
```

🔴 **끝내 실패하면 여전히 그대로 throw 한다.** -490 이 *"AI 호출이 하루 한 번뿐이라 실패하면
할 일이 없다"* 며 예외를 삼키지 않기로 한 설계를 바꾸지 않았다. **바뀐 것은 몇 번 만에
포기하는가뿐이다.**

로그가 두 층인 것도 -546 과 같다 — 넘긴 실패는 `DEBUG`, 끝내 실패한 회차만 스케줄러의
`ERROR` 다. 재시도마다 `ERROR` 를 남기면 실패한 회차 수를 셀 수 없게 된다.

`ConfigModule` 은 `app.module.ts` 에서 `isGlobal: true` 라 모듈 배선은 건드릴 것이 없었다.

### 3-2. `result-summary-collect.worker.ts` — 복기 잡의 일정 호출

`this.retry` 가 이미 그 클래스에 있어 **호출을 감싸는 것이 전부**였다.

```ts
// 🔴 이 호출이 최종 점수의 유일한 출처다 (S15P21A503-545). 머리말 참고.
const schedule = await retryAiCall(
  () => this.ai.fetchSchedule({ date }),
  this.retry,
  (attempt, delayMs, error) => this.logger.debug(...),
);
```

클래스 주석에 절을 하나 더하고, `this.retry` 주석을 *"복기 호출 하나의 인내심"* 에서
*"AI 호출 하나의 인내심. 일정·복기 두 호출이 같은 값을 쓴다"* 로 고쳤다.

⚠️ **회차당 1회라는 -494 의 전제는 유지된다.** 성공하면 여전히 한 번이고, 늘어나는 것은
실패했을 때의 재호출뿐이다. 끝내 실패하면 여전히 회차를 통째로 포기한다 — 그 응답이 없으면
어느 경기도 판정할 수 없기 때문이다.

### 3-3. `env.schema.ts` — 주석만

값은 그대로다. `AI_RETRY_MAX_ATTEMPTS` 주석이 *"-545 · -547 이 같은 값을 쓸 자리다"* 라고
미래형으로 적혀 있던 것을 현재 상태로 고치고, 일정 호출의 최악 소요를 적었다.

```
일정 호출은 한 회차 최악이 35초(AI_SCHEDULE_TIMEOUT_MS) × 3 + 백오프 6초 = 111초다.
```

### 3-4. 스펙 두 개

**`schedule-collect.worker.spec.ts`** — `createWorker` 에 `ConfigService` 스텁을 더하면서
**기본값을 `maxAttempts: 1` 로 두었다.** 기존 14건이 *"이 티켓 이전 동작"* 을 지키는 기준선으로
남고, 새 `describe('재시도')` 만 3회로 올린다. 간격은 0 이라 가짜 타이머가 필요 없다 — 간격
자체는 `ai-retry.spec.ts` 가 본다. -546 스펙과 같은 선택이다.

| 무엇을 | 왜 |
|---|---|
| 1회 실패 뒤 복구 → `saved: 1` · 호출 2회 | **완료 기준 그 자체** |
| 소진 → 호출 3회 · `AiError` throw · `upsert` 0회 | 끝내 실패하면 -490 의 동작 그대로 |
| `TypeError` → 호출 **1회** | `retryAiCall` 계약이 이 자리에서도 유지되는가 |
| 정상 회차 → 호출 **1회** | 재시도 장치가 정상 경로를 건드리지 않는가 |

**`result-summary-collect.worker.spec.ts`** — -546 이 넣어 둔 *"일정 호출은 재시도 대상이
아니다 — 회차당 1회 그대로"* 한 건이 **이 변경으로 의도적으로 깨진다.** 지우지 않고 **두
건으로 교체**했다.

| 바꾼 것 | |
|---|---|
| ~~일정 호출은 재시도 대상이 아니다~~ | 그 티켓의 범위 가정이었다. -545 가 뒤집었다 |
| → 일정 호출이 1회 실패해도 복구해 복기를 만든다 | `scheduleCalls` 2 · `recapCalls` 1 · `collected: 1` |
| → 일정 호출이 소진하면 여전히 회차를 통째로 포기한다 | `scheduleCalls` 3 · `recapCalls` 0 · `AiError` |

`maxAttempts: 1` 로 도는 *"일정 호출이 실패하면 회차를 통째로 포기한다"* 기존 1건은 그대로
통과한다 — 기준선이 살아 있다.

## 4. 검증 결과

### 4-1. 자동

| 명령 | 결과 |
|---|---|
| `pnpm --filter be exec jest …worker.spec.ts` (두 스펙) | **44 passed** / 2 suites |
| `pnpm --filter be test` | **1310 passed** / 65 suites |
| `pnpm --filter be test:e2e` | **856 passed** · 44 skipped · 3 todo / 45 of 50 suites |
| `pnpm lint` | 통과 (be · shared · fe) |
| `pnpm typecheck` | 통과 (be · shared · fe · contracts) |

lint·typecheck 는 MR 직전에 각각 한 번만 실행했다.

### 4-2. 수동 확인 (2026-09-16)

로컬 기본값(`AI_ADAPTER=fallback`)으로는 **실패를 만들 수 없다.** 그래서 -546 이 쓴 방식대로
가짜 AI 서버를 하나 띄웠다.

| | |
|---|---|
| 트리거 | 스케줄러의 **부팅 보충 실행**. `pnpm dev` 기동이 곧 회차 1회다 (확인 시각 09:33 KST — 06시 게이트 통과) |
| 스텁 | `GET /api/schedule` 하나. 실패 횟수를 env 로 조절 |
| env | `AI_ADAPTER=http` · `AI_BASE_URL=http://127.0.0.1:18080` · `AI_RETRY_BASE_DELAY_MS=500` (로그를 빨리 보려고 낮췄다) |

| 시나리오 | 스텁 동작 | 결과 |
|---|---|---|
| **복구** | #1 → 502, #2 → 200 | 스텁에 **2회** 도착 · `DEBUG` **1줄** · **`ERROR` 없음** · `saved=1` · `kbo_games` 에 줄 생성 |
| **전멸** | 전부 502 | 스텁에 **3회** 도착 · `DEBUG` **2줄** · `ERROR` **1줄** · **줄 생성 없음** |

복구 시나리오의 실제 로그다.

```
[fake-ai] GET /api/schedule #1 date=2026-09-16
[fake-ai] GET /api/schedule #2 date=2026-09-16

DEBUG [ScheduleCollectWorker] 경기 일정 조회 재시도 — 2026-09-16 1회차 실패, 500ms 뒤 다시 시도 (… HTTP 502 …)
LOG   [ScheduleCollectScheduler] 경기 일정 수집 — saved=1 skipped=0
```

```sql
select "gameDate"::date, "awayTeam", "homeTeam", status, stadium from kbo_games where "gameDate" = '2026-09-16';
-- 2026-09-16|두산|LG|SCHEDULED|잠실야구장
```

전멸 시나리오. **백오프가 500 → 1000 으로 두 배가 되는 것이 보인다** (기본값 2000 이면
2000 → 4000).

```
[fake-ai] GET /api/schedule #1  #2  #3

DEBUG [ScheduleCollectWorker] 경기 일정 조회 재시도 — 2026-09-16 1회차 실패, 500ms 뒤 다시 시도 (… HTTP 502 …)
DEBUG [ScheduleCollectWorker] 경기 일정 조회 재시도 — 2026-09-16 2회차 실패, 1000ms 뒤 다시 시도 (… HTTP 502 …)
ERROR [ScheduleCollectScheduler] 경기 일정 수집 실패
```

```sql
select count(*) from kbo_games where "gameDate" = '2026-09-16';  -- 0
```

확인한 것은 **시도 횟수 · 지수 백오프 · 로그 두 층 · 저장 여부** 넷이다.

확인에 쓴 `be/.env` 와 DB 줄은 **전부 원복했다.** 스텁 스크립트는 저장소에 넣지 않았다
(스크래치패드에만 있다).

### 4-3. 그래도 실행하지 못한 검증

- **복기 잡(②)의 수동 확인.** 스펙 2건으로만 확인했다. 후보를 만들려면 어제 경기 줄에 요약
  없는 이벤트를 붙여야 하는데, ①과 같은 `retryAiCall` 한 겹이고 로그·동작이 같아 자동 검증에
  맡겼다 — **자동 검증이 실물을 대신한 자리다.**
- **실 AI·스크래퍼와의 계약.** 스텁은 응답 모양만 흉내 낸다. **진짜 첫 통합 검증은 실제 06시
  회차다.**
- **타임아웃 경로.** 스텁이 즉시 502 를 주므로 35초를 소진하는 경로는 안 돌았다. §5 의
  "최악 111초" 는 계산값이지 측정값이 아니다.

## 5. 아직 안 끝난 것 · 남은 위험

### 5-1. 남은 위험

| | |
|---|---|
| **회차가 최악 111초까지 는다** | 35초 × 3 + 백오프 6초. 06시 발화 → 06:02 종료라 **08시 이벤트 생성까지 여유는 그대로다.** 다만 **`onModuleDestroy` 대기가 35초 → 111초**로 늘어 배포 시 종료가 그만큼 길어질 수 있다 |
| **복기 잡 회차가 그만큼 더 길어진다** | 일정 호출 최악 111초가 -546 이 계산한 경기별 최악 18분 위에 얹힌다 |
| **AI 컨테이너가 통째로 내려가면 못 넘긴다** | 재시도가 노리는 것은 순간 장애(스크래퍼·LLM)다. 저쪽이 죽어 있으면 6초 안에 복구되지 않는다 — 그건 여전히 **부팅 보충 실행**의 몫이다 |
| **404(모르는 팀명)도 3번 부른다** | `AiError` 에 분류가 없어 가려낼 수 없다. -546 이 *"분기하지 않는 값으로 분류를 만들지 않는다"* 로 정리한 결정을 뒤집지 않았다 |
| **잡별 재시도 설정이 없다** | 이제 env 두 칸이 AI 호출 세 자리를 동시에 움직인다. 한쪽만 조정하고 싶어지는 날 나눠야 한다 |

### 5-2. 이 티켓이 함께 고친 문서

-546 결과 문서가 *"일정 호출에는 재시도가 없다 — 후속 티켓 후보로 보고한다"* 로 남긴
자리 세 곳을 고쳤다. 고치지 않으면 **닫힌 위험이 열린 채로 남는다.**

| 위치 | 무엇 |
|---|---|
| §1-1 다이어그램 | `🔴 감싸지 않음` → `감싸지 않음 → -545 가 감쌌다` + 추기 |
| §1-2 표 | `일정 호출 실패` ❌ → `❌ → ✅` |
| §4 남은 위험 첫 줄 | 🔴 → ✅ **닫힘 (2026-09-16)**, 이 문서로 링크 |

### 5-3. 범위 밖으로 둔 것

| | |
|---|---|
| ✅ ~~**사전 정보 수집(-504)의 재시도**~~ — **닫혔다 (2026-09-16)** | 별도 티켓 **-547** 이 있었고, **[그 티켓이 같은 `retryAiCall` 로 닫았다](./S15P21A503-547-pregame-retry.md).** 감싼 자리가 `collectOne` 안이라 정오 잡과 이벤트 생성 워커가 함께 덮인다 |
| **AI 가 BE 가 준 점수를 검증하지 않는 것** | 복기 생성에서 점수는 **LLM 프롬프트 입력으로만** 쓰이고 BE→AI→스크래퍼→LLM 어디에서도 대조되지 않는다. 스크래퍼는 박스스코어 페이지에서 스코어보드 XHR 을 이미 받는데 구장명만 꺼내 쓴다. **BE 가 틀린 점수를 넘기면 점수와 이벤트가 모순된 복기가 그대로 저장된다.** 재시도와 무관한 별개 사안이라 손대지 않았다 — **AI 파트와 논의할 후속 후보로 보고한다** |
| **`kbo_games` 가 `FINISHED` 로 갱신되지 않는 것** | -548 이 고치지 않기로 확정했다. 이 티켓이 그 결정에 기대고 있다 (§2-3) |

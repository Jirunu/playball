# S15P21A503-490 — KBO 경기 일정 수집 잡 결과

- 티켓: [S15P21A503-490](https://ssafy.atlassian.net/browse/S15P21A503-490) — [BE] KBO 경기 일정 수집 잡
- 브랜치: `feature/S15P21A503-490-schedule-collect-job` ← `develop` (`0d3d4716`)
- 계획서: [`docs/plan/backend/S15P21A503-490-schedule-collect-job.md`](../../plan/backend/S15P21A503-490-schedule-collect-job.md)
- 상위 에픽: [S15P21A503-5](https://ssafy.atlassian.net/browse/S15P21A503-5) — [DEV] 1.1 관리자가 예측 주제를 생성할 수 있다.

**한 줄 결과**

매일 KST 06시(+부팅 보충)에 AI 서버에서 당일 경기 일정을 받아 `kbo_games` 에 upsert 하는
백그라운드 잡을 넣었다. 완료 기준 둘(중복 없음 · 취소 구분)은 실 DB 통합 스펙이 행 수를 세어
확인한다. 스키마 변경은 없다.

---

## 0. 개념 정리

이 문서에 계속 나오는 말부터 잡는다.

| 용어 | 뜻 |
|---|---|
| **KBO 파이프라인** | 경기 정보가 화면의 베팅 이벤트가 되기까지의 3단 흐름. 이 티켓은 첫 칸이다 |
| **`kbo_games`** | 경기 한 줄 = 이 테이블 한 행. `(gameDate, awayTeam, homeTeam)` 이 유니크 키다 |
| **수집 잡 / 워커** | HTTP 요청 없이 타이머로만 도는 코드. 컨트롤러가 없다 |
| **시각 게이트** | "지금 수집해도 되는 시각인가" 판정. cron 과 부팅 보충 실행이 **같은 판정**을 지난다 |
| **부팅 보충 실행** | 서버가 06시에 꺼져 있었으면 그날 몫을 잃으므로, 뜰 때 한 번 더 부르는 것 |
| **포트 / 어댑터** | `AiPort` 는 인터페이스, `HttpAiAdapter`·`FallbackAiAdapter` 가 구현체. `AI_ADAPTER` env 가 고른다 |
| **upsert** | 있으면 UPDATE, 없으면 INSERT. 유니크 키가 있어야 성립한다 — **멱등성의 근거** |
| **멱등성** | 같은 입력으로 여러 번 실행해도 결과가 같은 성질. 완료 기준 ① 이 이것이다 |

파이프라인 전체 그림:

```
매일 06시   일정 수집(-490)      kbo_games 에 오늘 경기를 넣는다     ← 이 티켓
매일 12시   사전 정보 수집(-504)  ai_contents 에 PRE_INFO 를 넣는다   ← 머지됨
경기 6h 전  이벤트 생성(-491)     온체인 이벤트를 만든다              ← 아직 없다
```

**두 잡은 서로를 부르지 않는다.** 06시 잡이 줄을 넣고, 12시 잡이 그 줄을 후보로 집는다 —
이어 주는 것은 DB 지 코드가 아니다. 06시가 실패해도 12시는 후보 0건으로 조용히 끝난다.

---

## 1. 구조 — 무엇이 어디에 생겼는지

```
be/
├── prisma/schema.prisma                         (수정) KboGame.status 주석 정정
├── .env.example                                 (수정) AI_SCHEDULE_TIMEOUT_MS 기재
├── src/
│   ├── common/config/env.schema.ts              (수정) AI_SCHEDULE_TIMEOUT_MS 추가
│   ├── clients/ai/
│   │   ├── ai.port.ts                           (수정) fetchSchedule 계약 + 3개 타입
│   │   ├── ai.module.ts                         (수정) 새 타임아웃 주입
│   │   └── adapters/
│   │       ├── http-ai.adapter.ts               (수정) fetchSchedule 구현 + GET 공통화
│   │       └── fallback-ai.adapter.ts           (수정) fetchSchedule → 빈 목록
│   └── modules/kbo-games/
│       ├── kbo-games.constants.ts               (수정) SCHEDULE_COLLECT_HOUR_KST = 6
│       ├── kbo-games.module.ts                  (수정) 새 워커·스케줄러 등록
│       ├── schedule-collect.worker.ts           ★ 신규 — 판단이 전부 여기 있다
│       └── schedule-collect.scheduler.ts        ★ 신규 — 타이머만
└── test/
    └── schedule-collect.integration-spec.ts     ★ 신규 — 실 DB, 완료 기준 검증
```

### 1-1. 한 회차가 흐르는 길

```
Cron('0 6 * * *', Asia/Seoul)  ─┐
                                ├─→ ScheduleCollectScheduler.safeRun()
onModuleInit (부팅 보충 실행)   ─┘        │  (중복 진입 차단 · 예외 삼킴 · 로그)
                                          ↓
                              ScheduleCollectWorker.runOnce(now)
                                          │
              ┌───────────────────────────┤
              │  ① 시각 게이트: KST 06시 전이면 즉시 반환
              │  ② AiPort.fetchSchedule({ date })        ← AI 서버가 유일한 다리
              │  ③ 더블헤더 경고 (같은 팀 조합 2회)
              │  ④ 경기마다 검증 → 저장
              └───────────────────────────┘
                                          ↓
                                   kbo_games (upsert)
```

### 1-2. 경기 한 건이 갈리는 세 갈래

**이 표가 이 티켓의 핵심이다.** AI 가 준 값을 그대로 믿으면 안 되는 자리가 둘이라 갈래가 셋이다.

| 조건 | 하는 일 | 결과 |
|---|---|---|
| `status` 가 `KBO_GAME_STATUSES` 밖 | 저장하지 않고 `warn` | `skipped` |
| `startsAt` 이 `null` · **줄이 이미 있음** | `updateMany` 로 `status` 만 갱신 | `saved` |
| `startsAt` 이 `null` · **줄이 없음** | 만들지 않고 `warn` | `skipped` |
| 그 외 (정상) | 유니크 키로 `upsert` | `saved` |

### 1-3. 왜 그 두 자리를 못 믿는가

**① 상태값.** AI 의 변환표는 3종뿐이고 **모르는 값은 한글 원본을 그대로 통과시킨다.**

```python
# ai/server/src/kbo_ai_server/routers/schedule.py
_STATUS_KO_TO_EN = {"예정": "SCHEDULED", "완료": "FINISHED", "취소": "CANCELLED"}
status=_STATUS_KO_TO_EN.get(g["status"], g["status"])   # ← 기본값이 원본이다
```

`kbo_games.status` 는 `VARCHAR(20)` 이라 DB 도 안 막는다. 한글이 들어가면 이벤트 생성
워커(-491)가 그 경기를 `SCHEDULED` 로도 `CANCELLED` 로도 못 보고 **조용히 지나친다.**
에러는 하나도 안 난다 — 그 경기만 영영 베팅이 안 열린다. 그래서 저장 전에 거른다.

**② 시작 시각.** AI 는 시각이 없거나 `HH:MM` 이 아니면(취소·미정) `null` 로 비운다. 그런데
`KboGame.startsAt` 은 `NOT NULL` 이다.

### 1-4. 상태 변환의 주체가 AI 로 옮겨졌다 (문서 정정 2건)

티켓이 지목한 대로 어긋난 서술 두 곳을 같이 고쳤다.

| 자리 | 전 | 후 |
|---|---|---|
| `be/prisma/schema.prisma` `KboGame.status` 주석 | "스크래퍼의 한글 3종을 **수집 잡이 변환해** 넣는다" | 변환은 AI 가 하고, 수집 잡은 **검증**한다 |
| `docs/result/backend/S15P21A503-488-kbo-game-table.md` | "**변환은 -490 이 한다**" | 2026-09-11 정정 블록을 덧붙였다 |

원래 -488 이 계획할 때는 BE 가 변환하기로 했는데, -498 이 들어오면서 AI 쪽으로 갔다. BE 에
변환표를 두면 팀명 정규화와 같은 문제가 생긴다 — **표가 두 곳에 생기고 한쪽만 갱신된다.**

---

## 2. 코드 — 파일별로 무엇을 왜 그렇게 썼는지

### 2-1. `ai.port.ts` — `status` 를 좁히지 않은 것이 결정이다

```ts
export interface ScheduleGame {
  awayTeam: string;
  homeTeam: string;
  startsAt: Date | null;
  status: string;      // ← KboGameStatus 가 아니다
}
```

`status: KboGameStatus` 로 좁히는 것이 자연스러워 보이지만 **거짓말이 된다.** AI 가 흘려보낸
한글이 타입 시스템 안에서 `KboGameStatus` 행세를 하며 DB 까지 흘러가고, 컴파일러는 아무것도
막지 못한 채 "검증했다" 는 착각만 남는다. 넓게 받아서 **값을 저장하는 쪽이 좁힌다.**

`away_score`·`home_score` 는 포트까지 올리지 않았다 — `kbo_games` 에 저장할 칸이 없다.

### 2-2. `http-ai.adapter.ts` — 어디서 막고 어디서 통과시키나

zod 스키마의 판단이 칸마다 다르다.

```ts
const scheduleResponseSchema = z.object({
  date: z.string(),
  games: z.array(z.object({
    away_team: z.string(),
    home_team: z.string(),
    starts_at: z.string().nullable(),   // 값 없음은 정상
    status: z.string(),                 // 모르는 값도 통과시킨다
  })),
});
```

**`status` 를 여기서 `z.enum` 으로 막지 않은 이유**가 중요하다. 어댑터는 응답 **전체**를
버리거나 통과시키는 수밖에 없다. 모르는 상태 하나 때문에 그날 일정을 통째로 버리면 **멀쩡한
나머지 4경기까지 사라진다.** 경기 단위로 걸러야 하므로 워커가 한다.

`starts_at` 은 파싱 실패도 `null` 로 눕힌다:

```ts
function toStartsAt(raw: string | null): Date | null {
  if (raw === null) return null;
  const parsed = new Date(raw);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}
```

`new Date('미정')` 은 던지지 않고 `Invalid Date` 를 돌려준다. 통과시키면 Prisma 가 저장
시점에 던지거나 이상한 값이 DB 에 들어간다. 시각을 못 준 것과 못 읽는 시각을 준 것은
**BE 입장에서 대응이 같다** — 둘 다 이벤트를 만들 수 없다.

`fetchPregameBrief` 와 겹치던 "타임아웃 GET → 상태 확인 → JSON 파싱" 을 `getJson` 하나로
모았다. 두 번째 호출이 생겨 실제로 두 번 쓰이는 코드가 됐다 (한 번 쓰는 추상화가 아니다).

### 2-3. `AI_SCHEDULE_TIMEOUT_MS` — env 를 또 만든 이유

기존 둘 중 어느 쪽도 못 쓴다.

| env | 값 | 왜 못 쓰나 |
|---|---|---|
| `AI_TIMEOUT_MS` | 3초 | AI 가 kbo-scraper 를 부를 때 **저쪽 타임아웃이 30초**다. 스크래퍼가 느린 날 3초에서 잘려 그날 일정이 통째로 빈다 |
| `AI_PREGAME_TIMEOUT_MS` | 60초 | LLM 추출용이다. 재사용하면 이름이 거짓말이 되고, 한쪽을 조정할 때 다른 쪽이 딸려 움직인다 |

`35000` = 저쪽 30초 + 왕복 여유. `AI_TIMEOUT_MS` 와 `AI_PREGAME_TIMEOUT_MS` 를 나눠 둔 것과
같은 이유로 나눴다.

### 2-4. `schedule-collect.worker.ts` — 시각 판정이 워커에 있는 이유

```ts
async runOnce(now: Date = new Date()): Promise<ScheduleCollectResult> {
  if (kstHour(now) < SCHEDULE_COLLECT_HOUR_KST) {
    return { saved: 0, skipped: 0 };
  }
  ...
}
```

부르는 곳이 둘이다 — cron(매일 06시)과 부팅 보충 실행(아무 때나). cron 만 있으면 게이트가
필요 없지만 보충 실행은 03시에도 15시에도 일어난다. **"지금 수집해도 되나" 는 부르는 쪽이
누구든 성립해야 하는 전제**라 워커가 판정한다. 스케줄러는 타이머라 단위 테스트가 닿지 않는데,
이 판정은 틀리기 쉬운 로직이다 — `now` 를 인자로 받는 이유가 그것이다.

`SCHEDULE_COLLECT_HOUR_KST = 6` 하나를 **cron 표현식과 게이트가 같이 본다.** 둘로 나눠 두면
"cron 은 6시에 도는데 게이트는 7시라 아무 일도 안 일어나는" 조합이 조용히 만들어진다.

**06시인 이유는 -504 의 12시와 성격이 다르다.** 저쪽은 "뉴스가 정오에 뜬다" 는 데이터 사정,
이쪽은 리드타임 제약이다 — 주말 낮경기(14시)의 이벤트 생성 시각이 6시간 전인 08시라, 일정이
그보다 앞서 들어와 있어야 한다.

#### `startsAt` 이 `null` 일 때 (계획서 Q1 결정)

```ts
if (game.startsAt === null) {
  const { count } = await this.prisma.kboGame.updateMany({
    where: { gameDate, awayTeam: game.awayTeam, homeTeam: game.homeTeam },
    data: { status: game.status },      // 시각은 건드리지 않는다
  });
  if (count === 0) { /* warn 후 skipped */ }
  return 'saved';
}
```

**스키마를 nullable 로 바꾸지 않았다.** `startsAt` 은 -491 이 "6시간 전" 을 재는 기준이라
`null` 이면 어차피 이벤트를 못 만든다 — 넣어 두고 못 쓰는 칸이 된다. 머지된 스키마를 건드리는
값을 치르면서 돌려받는 것이 없다.

대신 **이미 있는 줄이면 상태만 갱신한다.** 이것이 이 갈래의 존재 이유다. 그냥 건너뛰면 이미
베팅 이벤트가 붙은 경기가 취소돼도 DB 가 `SCHEDULED` 로 남는데, 바로 그 조합(취소된 경기 +
`OPEN` 인 이벤트)을 찾는 것이 -495 다. 시각을 덮지 않는 것도 의도다 — 언제 열려 있던 경기였는지가 사라지면 안 된다.

#### 갱신하는 칸이 둘뿐인 이유

```ts
update: { startsAt: game.startsAt, status: game.status },
```

`bettingEventId` 는 **인덱서 소유**다. 여기서 덮으면 이미 만들어진 온체인 이벤트와의 연결이
끊긴다. 우천으로 시각이 바뀌거나 경기가 끝나면 움직이는 것은 이 둘뿐이다.

#### 더블헤더 경고 (계획서 Q3 결정)

유니크 키가 `(gameDate, awayTeam, homeTeam)` 이라 **더블헤더 2차전은 1차전을 덮어쓰고 조용히
사라진다.** KBO 가 편성하지 않아 지금은 부딪히지 않지만, 규정이 바뀌면 아무도 줄 수를 세어
보지 않아 눈에 띄지 않는 실패가 된다. -488 결과 문서가 이 경고를 여기 두자고 남긴 자리다.

### 2-5. `schedule-collect.scheduler.ts` — 타이머만 있다

`PregameCollectScheduler`(-504)와 같은 모양이다. 판단은 전부 워커에 있고 여기는 cron 등록 ·
부팅 보충 실행 · 중복 진입 차단 · 예외 삼킴만 한다.

`disabled: process.env.NODE_ENV === 'test'` 를 `ConfigService` 가 아니라 `process.env` 로 보는
이유는 **데코레이터 등록이 DI 보다 먼저** 일어나기 때문이다. 이게 없으면 e2e 가 하필 06시에
돌 때 테스트 DB 에 줄이 생긴다.

부팅 시 `await` 하지 않는다 — AI 서버가 안 떠 있으면 타임아웃 35초를 부팅 경로에서 그대로
먹는다. 종료는 `onModuleDestroy` 가 받는다.

### 2-6. `fallback-ai.adapter.ts` — 경기를 지어내지 않았다 (계획서 Q2 결정)

```ts
fetchSchedule(params: FetchScheduleParams): Promise<DailySchedule> {
  return Promise.resolve({ date: params.date, games: [] });
}
```

사전 정보와 판단이 갈린다. 저쪽은 팀명이 **인자로 들어오니** "그 경기의 값 없음" 을 흉내낼 수
있지만, 일정은 **경기 목록 자체가 응답**이라 흉내내려면 없는 팀·없는 경기를 지어내야 한다.
그러면 로컬에서 본 `kbo_games` 가 실제와 달라지고, 시드 스크립트가 할 일을 어댑터가 한다.

`games: []` 는 휴식일과 같은 모양이라 워커가 이미 정상 경로로 다루는 값이다 —
`AI_ADAPTER=fallback` 인 로컬은 "매일이 휴식일" 인 셈이다. **대가**: 로컬에서 `kbo_games` 가
비어 있어 -504·-491 을 실제 데이터로 붙여 볼 수 없다. `AI_ADAPTER=http` + `ai` 컨테이너가
필요하다.

---

## 3. 검증 결과

### 3-1. 실제로 돌린 명령

| 명령 | 결과 |
|---|---|
| `pnpm lint` | ✅ 통과 (`packages/shared` · `be`) |
| `pnpm typecheck` | ✅ 통과 (`be` · `fe` · `contracts` · `packages/shared`) |
| `pnpm test` | ✅ 단위 1075 통과 · e2e **758 통과** / 29 skipped / 6 todo |
| `pnpm depcruise` | ✅ 위반 없음 (307 모듈 · 1272 의존성) |

> e2e 의 29 skipped 는 `rpc-*.integration-spec.ts` 3개 — 라이브 RPC 가 없으면 건너뛰는
> **기존** 스펙이고 이 티켓과 무관하다. 새 통합 스펙은 실 DB(5443)에서 8건 모두 돌았다.

`pnpm lint` 가 `prisma generate` 를 먼저 돌리는데, 생성물(`be/src/generated/`)은 `.gitignore`
대상이라 커밋에 들어가지 않는다. 스키마 변경이 **주석뿐**이므로 마이그레이션도 필요 없다.

### 3-2. 완료 기준 대조

| 완료 기준 | 어디서 확인하나 | 결과 |
|---|---|---|
| **같은 날 여러 번 실행해도 경기가 중복되지 않는다** | 통합 — 두 번 돌려 `count()` 가 1 | ✅ |
| | 통합 — 시각이 바뀌어도 `count()` 가 1 (우천 지연) | ✅ |
| | 유닛 — 두 회차의 `upsert` where 가 동일 | ✅ |
| **취소된 경기가 상태로 구분된다** | 통합 — `SCHEDULED` → `CANCELLED` 로 갱신된 행 | ✅ |
| | 통합 — `startsAt: null` 인 취소도 기존 줄에 반영 | ✅ |
| | 유닛 — `CANCELLED`·`FINISHED` 가 그대로 저장 | ✅ |

### 3-3. 테스트 갈라놓은 기준

| 보는 것 | 어디 |
|---|---|
| 어떤 인자로 무엇을 부르는가 · 시각 게이트 · 경고 문구 | `src/modules/kbo-games/schedule-collect.worker.spec.ts` (14건) |
| **실제 행 수** · DB 에 한글이 안 들어갔는가 · 유니크 키가 UPDATE 로 만드는가 | `test/schedule-collect.integration-spec.ts` (8건) |
| snake_case → 도메인 변환 · `Invalid Date` · HTTP 400/502 · 타임아웃 분리 | `src/clients/ai/adapters/http-ai.adapter.spec.ts` (+9건) |
| 폴백이 빈 목록을 준다 | `src/clients/ai/adapters/fallback-ai.adapter.spec.ts` (+1건) |

"모르는 상태값" 을 양쪽에서 보는 것은 의도다. 유닛은 *저장 호출이 없다*까지만 보이고,
**DB 에 한글이 실제로 안 들어갔는지**는 행을 봐야 안다.

---

## 4. 아직 안 끝난 것 · 남은 위험

### 4-1. 실행하지 못한 검증

| 못 한 것 | 왜 | 어떻게 확인하나 |
|---|---|---|
| **실제 AI 서버에 붙여 보기** | `ai` 컨테이너 + kbo-scraper 가 같이 떠 있어야 한다. 이 티켓이 통제하지 못하는 조건이다 | `AI_ADAPTER=http`, `AI_BASE_URL=http://localhost:8000` 로 두고 서버를 띄운 뒤 부팅 로그의 `경기 일정 수집 — saved=N` 을 본다 |
| **cron 이 06시에 실제로 발화하는지** | 스케줄러는 타이머라 단위 테스트가 닿지 않는다 (`-504` 도 같다) | 부팅 보충 실행 경로가 같은 `runOnce` 를 지나므로 게이트는 검증됐다. 발화 자체는 하루 기다려야 보인다 |
| **실 스크래퍼가 취소 경기에 `time` 을 주는지** | 데이터를 못 봤다. `null` 로 올 수 있다는 것만 AI 코드로 확인했다 | 운영에서 `시작 시각 없는 신규 경기` 경고가 뜨는지 본다 |

### 4-2. 남은 위험

| 위험 | 내용 |
|---|---|
| **사전 공지된 취소 경기가 DB 에 없다** | Q1 결정의 대가다. 시각 없이 처음부터 취소로 오는 경기는 줄이 안 생긴다. 이벤트를 만들 이유도 없는 경기지만, **-495 의 "취소 경기 목록" 에는 안 잡힌다.** -495 가 그 경기까지 보여 줘야 한다면 그 티켓에서 nullable 결정을 다시 꺼내야 한다 |
| **하루 한 번뿐이라 장중 변경을 못 잡는다** | 06시 이후에 취소되거나 시각이 바뀌면 그날은 반영되지 않는다. 티켓이 요구한 범위가 "당일 1회" 다. 필요하면 주기 실행이나 -491 쪽 재조회를 별도 티켓으로 판다 |
| **`AI_ADAPTER=fallback` 로컬에서 파이프라인이 안 보인다** | Q2 결정의 대가다. `kbo_games` 가 비어 있어 -504·-491 을 실제 데이터로 붙여 볼 수 없다. 시드 스크립트가 제자리다 |
| **더블헤더** | 유니크 키가 구분하지 못하는 것은 그대로다. 이 티켓이 더한 것은 **경고**뿐이다 — 실제로 편성되면 `gameNo` 컬럼이 필요하다 |
| **점수를 저장하지 않는다** | AI 가 `away_score`·`home_score` 를 주지만 `kbo_games` 에 칸이 없어 버린다. 쓰는 화면이 생기면 컬럼과 함께 별도 티켓 |

### 4-3. 보고만 하고 고치지 않은 것

`kstHour` 함수가 `pregame-collect.worker.ts` 와 `schedule-collect.worker.ts` 에 **같은 모양으로
두 번** 있다. 공용 모듈로 빼지 않은 것은 남의 티켓 파일을 건드리게 되기 때문이다 (CLAUDE.md
§2-3 최소 변경). 세 번째 잡(-491)이 들어올 때 빼는 것이 맞다.

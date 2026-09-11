# S15P21A503-504 — 경기 사전 정보 수집 잡 결과

- 티켓: [S15P21A503-504](https://ssafy.atlassian.net/browse/S15P21A503-504) — **[BE] 경기 사전 정보 수집 잡**
- 브랜치: `feature/S15P21A503-504-pregame-collect-job` ← `develop` (`7c67ac6`)
- 계획서: [`docs/plan/backend/S15P21A503-504-pregame-collect-job.md`](../../plan/backend/S15P21A503-504-pregame-collect-job.md)
- 담당: 조은진 · 스토리 포인트 3 · 3주차 스프린트 · 상위 에픽 [S15P21A503-93](https://ssafy.atlassian.net/browse/S15P21A503-93)

**한 줄 결과** — 매일 KST 정오에 그날 경기의 사전 정보를 AI 서버에서 받아 `ai_contents` 에
경기당 한 줄로 채우는 잡이 생겼다. 그 과정에서 **백엔드가 AI 서버를 부르는 첫 통로**
(`clients/ai` 포트)와 **저장소의 첫 cron 스케줄러**(`@nestjs/schedule`)가 함께 들어왔다.

---

## 0. 개념 정리 — 이 문서에 계속 나오는 말

| 말 | 뜻 |
|---|---|
| **사전 정보** | 경기 전 양 팀의 순위·최근 5경기·상대전적·뉴스 요약. **사실 정보만** 담는다 — 승패 예측은 이 프로젝트에서 금지다 (CLAUDE.md §7) |
| `kbo_games` | KBO 경기 한 건 = 한 줄. 베팅 이벤트보다 먼저 생긴다 ([-488](./S15P21A503-488-kbo-game-table.md)) |
| `ai_contents` | AI 가 만든 글을 담는 테이블. `type='PRE_INFO'` 줄이 사전 정보다 ([-486](./S15P21A503-486-ai-contents-keys.md)) |
| **파생 칸** (`gameKey`) | `gameId` 를 복사해 둔 값. UNIQUE 를 성립시키려고만 존재하고 **애플리케이션이 채운다** |
| **포트 / 어댑터** | 외부 경계를 인터페이스(포트)로 두고 구현체(어댑터)를 DI 로 갈아 끼우는 구조. `be/src/clients/README.md` |
| **워커 / 스케줄러** | 워커는 *한 번 실행*(`runOnce`)만 안다. 스케줄러는 *언제 부를지*만 안다 |

---

## 1. 무엇이 왜 필요했나

KBO 자동 파이프라인은 셋으로 나뉜다. 가운데가 이 티켓이다.

```
매일 06시   일정 수집(-490)      kbo_games 에 오늘 경기를 넣는다     ← 아직 없다
매일 12시   사전 정보 수집(-504)  ai_contents 에 PRE_INFO 를 넣는다   ← 이 티켓
경기 6h 전  이벤트 생성(-491)     온체인 이벤트를 만든다              ← 아직 없다
```

**왜 하필 정오인가.** `GET /api/pregame` 은 그날 기사를 모아 LLM 으로 요약한다. 선발 발표·
라인업 기사가 정오 무렵에 뜨므로 아침에 받으면 전날 내용만 남는다. 그리고 **경기당 한 번만
만들어지므로 그 빈약한 내용이 그대로 굳는다.** 시각이 이 잡의 존재 이유다.

**왜 미리 채우나.** 사전 정보 한 번은 순위표 조회 30초 + 최근 5경기 20초 ×2 + 뉴스 2회 +
LLM 추출 2회다. 이벤트 생성 워커가 이걸 안에서 돌리면 **경기 6시간 전에 시작돼야 할 배팅이
수십 초씩 밀린다.** 미리 채워 두면 생성 워커는 이미 있는 줄을 보고 그냥 넘어간다.

---

## 2. 구조 — 무엇이 어디에 생겼나

### 2-1. 데이터가 흐르는 길

```
                  ┌──────────────────────────┐
      cron 12:00 ─┤ PregameCollectScheduler  │
      부팅 1회   ─┤  (언제 부를지만 안다)      │
                  └────────────┬─────────────┘
                               │ runOnce(now)
                  ┌────────────▼─────────────┐        ┌──────────────┐
                  │ PregameCollectWorker     │───────▶│  AiPort      │
                  │  ① 정오 게이트            │        │  http │ fallback
                  │  ② 후보 경기 조회          │        └──────┬───────┘
                  │  ③ 경기마다 조회·저장      │               │ GET /api/pregame
                  └───┬──────────────────┬───┘               ▼
                      │ 읽기              │ 쓰기          AI 서버 (FastAPI)
                 ┌────▼─────┐      ┌─────▼───────┐
                 │ kbo_games │      │ ai_contents │  type=PRE_INFO
                 └───────────┘      └─────────────┘  gameId·gameKey
```

### 2-2. 새 파일

```
be/src/clients/ai/                        ← AI 포트 (이 티켓이 처음 연다)
├── ai.port.ts                            AiPort · AI_PORT · AiError · PregameBrief
├── ai.module.ts                          AI_ADAPTER 스위치
├── ai.module.spec.ts
└── adapters/
    ├── http-ai.adapter.ts                실제 HTTP + zod 검증 + a/b ↔ 원정/홈 변환
    ├── http-ai.adapter.spec.ts
    ├── fallback-ai.adapter.ts            고정 응답 ("정보 없음")
    └── fallback-ai.adapter.spec.ts

be/src/modules/kbo-games/                 ← KBO 경기 파이프라인 (컨트롤러 없음)
├── kbo-games.module.ts
├── kbo-games.constants.ts                COLLECT_HOUR_KST · EVENT_CREATION_LEAD_MS
├── pregame-collect.worker.ts             runOnce()
├── pregame-collect.worker.spec.ts
└── pregame-collect.scheduler.ts          @Cron + 부팅 보충

be/test/pregame-collect.integration-spec.ts   실 DB 로 멱등성 확인
```

### 2-3. 고친 파일

| 파일 | 무엇을 |
|---|---|
| `be/package.json` · `pnpm-lock.yaml` | `@nestjs/schedule` 추가 (§3-5) |
| `be/src/app.module.ts` | `ScheduleModule.forRoot()` · `KboGamesModule` 등록 |
| `be/src/common/config/env.schema.ts` | `AI_PREGAME_TIMEOUT_MS` 추가 · `http` 면 `AI_BASE_URL` 필수 refine |
| `be/.env.example` | 위 둘 설명, `AI_ADAPTER` 두 값의 뜻 |
| `be/src/clients/README.md` | 포트 표의 `ai` 행을 채우고 절 하나 추가 |

**스키마는 바꾸지 않았다** — `-486`·`-488` 이 만들어 둔 자리에 넣기만 한다. `pnpm migrate` 는
이 티켓의 실행 대상이 아니다.

---

## 3. 코드 — 무엇을 왜 그렇게 썼나

### 3-1. `ai.port.ts` — 메서드 하나, 실패 분류 없음

```ts
interface AiPort {
  fetchPregameBrief(params: { awayTeam: string; homeTeam: string }): Promise<PregameBrief>;
}
```

**챗봇(`askQuestion`)을 넣지 않았다.** 부를 쪽이 `-182` 이고 아직 없다. 그 티켓 계획서
§4-3 이 *"사전 정보 메서드는 실제로 부르는 -504 가 함께 더한다"* 로 이미 나눠 두었다.

**`AiError` 에 `failure` 분류가 없다.** `chain` 포트들과 다른 선택이라 근거를 남긴다 —
저쪽은 호출자가 실제로 분기하지만(`NONCE_CONFLICT` 는 재시도, `REVERTED` 는 안 함),
여기는 **연결 실패든 404 든 5xx 든 대응이 같다**(저장하지 않고 다음 실행에 재시도).
분기하지 않는 값으로 분류를 만들지 않는다. 상태 코드는 `message` 에 실어 로그로 구분한다.

> 원래는 404(순위표에 없는 팀명)를 `TEAM_UNKNOWN` 으로 세울 생각이었다. 근거가 *"팀이 신규
> 창단·개명되면 영구 실패"* 였는데 **담당자 판단으로 그 상황은 지금 고려 대상이 아니다.**
> 근거가 빠지면 분류가 남을 이유가 없다. 분류가 실제로 필요한 곳은 실패를 HTTP 응답으로
> 바꿔야 하는 `-182` 이고, 그 티켓이 더한다.

### 3-2. `http-ai.adapter.ts` — a/b 를 원정/홈으로 되돌린다

AI 는 `team_a`·`news_summary_a` 처럼 a/b 로 준다. 어댑터가 보낼 때 `awayTeam → team_a` 로
맞추고 받을 때 `*_a → away` 로 되돌린다. `clients/README.md` 의 *"정규화는 어댑터 안에서
끝낸다"* 그대로다 — **호출자와 `-182` 가 a/b 가 누구였는지 다시 따지지 않는다.**

> ⚠️ 이 변환이 뒤집히면 두 팀 정보가 서로 바뀐 채로 저장되고, **경기당 한 번만 저장되므로
> 그대로 굳는다.** 화면에 나가기 전까지 아무도 모른다. 단위 스펙이 이것부터 본다.

**응답을 zod 로 검증한다** (계획서에 없던 것, §4-2). 형식이 어긋난 채 통과하면 `undefined`
가 섞인 JSON 이 저장되고 같은 이유로 굳는다. 여기서 던져 저장을 막고 다음 실행에 다시
시도하게 한다. `zod` 는 이미 있는 의존성이라 새로 들이지 않았다.

**값은 문자열 그대로 둔다.** AI 가 `"3"` · `"0.583"` 으로 주고 `-182` 가 화면에 그대로 뿌릴
값이라, 숫자로 파싱하면 BE 가 뜻을 재해석하는 것이 된다.

타임아웃은 `AbortSignal.timeout` 이다. 발화하면 `fetch` 가 거절하므로 연결 실패와 같은
자리에서 잡힌다 — 둘의 대응이 같아 나누지 않는다.

### 3-3. `fallback-ai.adapter.ts` — 던지지 않는다

`.env`·`.env.test` 기본값이 `AI_ADAPTER=fallback` 이다. 모든 문자열이 `"정보 없음"` 인 고정
응답을 준다. **그 값도 그대로 저장된다.**

저장소에 이미 관행이 있고 그 관행을 따랐다.

| 관행 | 근거 |
|---|---|
| 실제가 아닌 어댑터는 던지지 않는다 | `MockAdminTxAdapter`·`MockChainAdapter` — 실패는 `failNext()` 로 테스트가 주입할 때만 |
| 그 값이 실제로 DB 에 저장된다 | `.env` 기본이 `CHAIN_ADAPTER=mock` 이고 가짜 `txHash` 가 `point_transactions` 에 들어간다 |
| 기본값은 "로컬 개발이 멈추지 않는 쪽" | `mock-finality.adapter.ts` — *"기본이 `FINAL` 인 것이 mock 에서 옳다. 기본을 `PENDING` 으로 두면 로컬 개발에서 충전이 영원히 확정되지 않는다"* |

던지게 하면 `AI_ADAPTER=fallback` 인 로컬에서 `ai_contents` 에 아무것도 안 생겨 `-182`·`-323`
을 붙여 볼 수 없다. 내용 품질을 판정하는 쪽(*"안내 문구면 저장하지 않는다"*)은 `-494` 의
완료 기준이지 이 티켓 것이 아니다.

> 목들과 다른 점 하나는 알고 넘어간다 — 가짜 `txHash` 는 운영 부산물이지만 `"정보 없음"` 은
> `-182` 를 거쳐 **화면에 보이는 내용**이다. 운영은 `http` 이므로 받아들인다.

### 3-4. `pregame-collect.worker.ts` — 완료 기준이 여기 있다

**① 정오 게이트**

```ts
if (kstHour(now) < COLLECT_HOUR_KST) return { collected: 0, failed: 0 };
```

**② 후보 조회 — 네 조건**

| 조건 | 무엇을 지키나 |
|---|---|
| `gameDate = 오늘(KST)` | "오늘 경기". `gameDate` 가 KST 달력 DATE 라 시각 계산이 필요 없다 |
| `status = 'SCHEDULED'` | 취소·종료 경기 제외 |
| `startsAt - 6시간 > now` | **"생성이 12시보다 이른 경기는 건너뛴다"** — 생성 워커가 그 자리에서 채운다 |
| `aiContents: { none: { type: 'PRE_INFO' } }` | **"이미 채워진 경기는 건너뛴다"** |

**③ 저장 — 파생 칸을 잊지 않는다**

```ts
await this.prisma.aiContent.create({
  data: { type: 'PRE_INFO', gameId: game.id, gameKey: game.id, content: JSON.stringify(brief) },
});
```

- **`gameKey` 를 같이 넣는다.** 빠뜨리면 기본값 `0` 이 들어가 UNIQUE 가 무의미해진다.
  `-486` 결과 문서 §5-2 가 지목하고 `-263` 이 `eventKey` 로 실제로 밟은 함정이다.
- **`eventId` 는 채우지 않는다.** 한 줄에 두 키를 다 채우면 DB 가 막지 못한다.
- **`create` 를 쓰고 `P2002` 를 삼킨다.** `upsert` 가 아닌 이유는 완료 기준이 *"경기당 한 번"*
  이기 때문이다 — 두 번째 실행이 기존 줄을 덮으면 안 된다. 사이에 낀 경합은 DB 가 막고,
  그건 실패가 아니라 "이미 채워짐" 이라 `failed` 로 세지 않는다.

**순차로 부른다.** 한 건이 수십 초지만 하루 5건 안팎이고, 병렬로 던지면 AI 서버의 뉴스 API
와 LLM 을 동시에 때린다. **한 경기의 실패가 나머지를 막지 않는다** — 경기마다 따로 잡는다.

### 3-5. `pregame-collect.scheduler.ts` — 저장소의 첫 cron

```ts
@Cron(`0 ${COLLECT_HOUR_KST} * * *`, {
  name: 'pregame-collect',
  timeZone: 'Asia/Seoul',
  waitForCompletion: true,
  disabled: process.env.NODE_ENV === 'test',
})
```

**기존 스케줄러 넷(`charge-mint` 등)과 다르다.** 저쪽은 `setInterval` 주기 폴링이고 이쪽은
**벽시계 시각**이 요구사항이다. 그래서 이 티켓이 `@nestjs/schedule` 을 도입했다 —
원래 `-490` 이 도입하기로 했으나 그 티켓이 막혀 있어 순서가 바뀌었다. `-490`·`-494` 는
이제 배선만 하면 된다. **기존 넷은 그대로 둔다** — 주기 폴링이라 cron 으로 바꿀 이유가 없다.

**`timeZone` 을 명시한다.** 주지 않으면 서버 TZ 를 따라가고, 배포 컨테이너가 UTC 면 KST
21시에 돈다. 스키마 머리말이 *"모든 시각은 `Timestamptz`"* 를 못 박은 것과 같은 함정이다.

**시각이 두 군데서 걸리는데 상수는 하나다.** cron 발화 시각과 워커의 게이트가
`COLLECT_HOUR_KST` 하나를 본다. 따로 두면 *"cron 은 12시에 도는데 게이트는 13시라 아무 일도
안 일어나는"* 조합이 조용히 만들어진다.

**부팅 보충 실행** — cron 은 서버가 정오에 내려가 있으면 그날을 통째로 잃는다. 그래서
`onModuleInit` 에서 한 번 부른다. **보충용 분기를 따로 두지 않았다** — 워커의 게이트가 그대로
답을 준다.

| 부팅 시각(KST) | 게이트 | 결과 |
|---|---|---|
| 09:00 | 막는다 | 아무것도 안 한다. 정오에 cron 이 돈다 (뉴스가 안 떴으니 이게 맞다) |
| 15:00 | 통과 | 그날 몫을 지금 집는다 |
| 15:00 (이미 채워짐) | 통과 | 후보 0건. 멱등성이 막는다 |

**보충 실행을 `await` 하지 않는다** (계획서에 없던 판단). 한 회차가 경기 수 × 수십 초라,
기다리면 그동안 HTTP 서버가 뜨지 않는다. `charge-mint` 등은 틱이 짧아 기다리지만 성격이
다르다. 종료는 `onModuleDestroy` 가 받는다.

**테스트 가드는 `disabled` 로 끝났다.** 계획서는 핸들러 첫 줄에도 가드를 두겠다고 했는데,
`CronOptions.disabled` 가 **등록 자체를 막으므로** 그쪽이 낫다. 데코레이터는 DI 보다 먼저
평가돼 `ConfigService` 를 못 쓰므로 `process.env` 를 직접 본다 — `app.module.ts` 의
`ignoreEnvFile` 이 같은 이유로 같은 모양이다. 이게 없으면 e2e 가 하필 KST 정오에 돌 때
테스트 DB 에 줄이 생긴다.

### 3-6. `env.schema.ts` — 타임아웃을 나눈 이유

`AI_PREGAME_TIMEOUT_MS` (기본 60000) 를 **새로 만들었다.** 기존 `AI_TIMEOUT_MS`(3000)로는
이 호출이 끝나지 않고, 그 값을 60초로 올리면 `-182` 의 챗봇이 60초짜리 사용자 요청이 된다.
**한쪽은 백그라운드 잡, 한쪽은 화면이 기다리는 요청**이라 한 값으로 덮을 수 없다.
"요청받지 않은 설정 옵션" 이 아니라 다른 값이 실제로 필요한 자리다.

`AI_ADAPTER=http` 면 `AI_BASE_URL` 이 필수라는 refine 도 넣었다. 없으면 부팅은 되고 **첫
수집에서야 터지는데, 그때는 정오라 아무도 안 보고 있다.** `CHAIN_ADAPTER=rpc` 의 필수값들과
같은 처리다.

---

## 4. 계획과 달라진 것

| | 계획 | 실제 | 왜 |
|---|---|---|---|
| `@nestjs/schedule` 버전 | (안 적음) | **6.1.3** | 최신 `12.0.1` 은 `"type": "module"` **ESM 전용**이라 CJS 인 이 저장소의 jest 가 파싱하지 못한다 (`SyntaxError: Unexpected token 'export'`, e2e 23개 실패). 6.x 는 CJS 이고 peer 가 Nest 11 을 받는다. **쓰는 옵션 4개(`name`·`timeZone`·`waitForCompletion`·`disabled`)가 모두 있어 코드는 그대로다** |
| 테스트 가드 | 핸들러 첫 줄 + `onModuleInit` | **`disabled` 옵션 + `onModuleInit`** | 등록 자체를 막는 쪽이 낫다 (§3-5) |
| 부팅 보충 실행 | (안 적음) | **`await` 하지 않는다** | 기다리면 그동안 HTTP 서버가 안 뜬다 (§3-5) |
| AI 응답 검증 | (안 적음) | **zod 로 검증** | 형식이 어긋난 채 저장되면 경기당 한 번 규칙 때문에 굳는다 (§3-2) |
| `@Cron` 의 `runOnInit` | "있으면 쓰고 보고한다" | **없다** | `CronOptions` 에 그런 필드가 없다. 계획대로 `onModuleInit` 을 썼다 |
| `kbo-games.constants.ts` | 폴링 주기도 담는다 | 담지 않는다 | cron 으로 결정돼 폴링 주기가 사라졌다 |

---

## 5. 검증 결과

### 5-1. 자동 검증 — 전부 실제로 돌렸다

| 명령 | 결과 |
|---|---|
| `pnpm lint` | ✅ exit 0 (`@app/shared` · `be`) |
| `pnpm typecheck` | ✅ exit 0 (`contracts` · `@app/shared` · `be` · `fe`) |
| `pnpm depcruise` | ✅ `no dependency violations found` (294 modules, 1214 dependencies) |
| `pnpm test` | ✅ 전 묶음 통과 (아래) |

| 묶음 | 결과 |
|---|---|
| `@app/shared` | 4 suites · **58 tests passed** |
| `contracts` (hardhat) | **196 passing** |
| `be` 단위 | 52 suites · **996 tests passed** |
| `be` e2e | 37 passed / 3 skipped · **725 passed**, 29 skipped, 6 todo |

e2e 의 skip 3건은 이 변경과 무관하다 — `rpc-chain`·`rpc-claim`·`rpc-withdrawal` 로, 실제
체인이 붙어 있지 않으면 `describe.skip` 으로 넘어가는 기존 조건부 suite 다.

이 티켓이 더한 것은 **단위 21건 + 통합 5건**이다.

### 5-2. 완료 기준 대조

| 완료 기준 | 어디서 확인했나 |
|---|---|
| **경기당 한 번만 만들어진다** | `pregame-collect.integration-spec.ts` — 실 DB 에 경기를 심고 `runOnce` 를 **두 번** 돌려 `ai_contents` 가 1행인지 셌다. 두 번째 실행은 AI 를 부르지 않는다(`ai.calls === 1`) |
| **이미 채워진 경기는 건너뛴다** | 위 + 단위 스펙(조회 조건에 `aiContents: { none: ... }` 이 실제로 들어가는가) |
| 생성이 정오보다 이른 경기는 건너뛴다 | 통합 — 시작 시각을 KST 17:00 으로 바꾸면 후보에서 빠진다 |
| 취소된 경기는 건너뛴다 | 통합 |
| 정오 전에는 수집하지 않는다 | 단위 — KST 11:59 에는 **조회조차 하지 않는다** |
| 한 경기 실패가 나머지를 막지 않는다 | 단위 — 첫 경기 실패 후 둘째가 저장되고 `{collected:1, failed:1}` |
| 파생 칸 `gameKey` 가 채워진다 | 통합 — 실제 행의 `gameKey === gameId`, `eventId IS NULL`, `eventKey === 0` |

### 5-3. 테스트 환경에서 cron 이 안 도는지 — 계획서 검증 8번

```
pnpm test 뒤  test DB(5443)  SELECT count(*) FROM ai_contents;  →  0
```

`ScheduleModule` 을 등록하면 모든 e2e 부팅에 이 잡이 딸려 붙으므로 확인이 필요했다.
e2e 37 suites 가 `AppModule` 을 띄우고도 0행이다.

### 5-4. 수동 확인 — 실제 부팅 경로로 돌렸다 (2026-09-11 10:09, KST)

테스트는 `runOnce` 를 직접 부른다. **cron 배선과 부팅 보충 실행이 실제 프로세스에서 물렸는지는
그걸로 안 보여서** 계획서 §5-2 절차대로 서버를 세 번 띄웠다. 마침 실행 시각이 **오전 10시**
라 정오 전이어서, 게이트가 막는 쪽과 여는 쪽을 한 번에 볼 수 있었다.

**두 번에 나눠 돌렸다** — 처음엔 `ai/.env` 가 없어 `AI_ADAPTER=fallback` 으로(1~3회차),
키를 받은 뒤 **실제 AI 서버를 붙여**(4~5회차) 다시 돌렸다.

`kbo_games` 에 오늘 경기 한 줄을 심었다 (두산 vs LG · KST 18:0x 시작 → 생성 시각이 아직
안 지났다 · `SCHEDULED`).

#### 1~3회차 — `AI_ADAPTER=fallback`

| 회차 | `COLLECT_HOUR_KST` | 기대 | 실제 |
|---|---|---|---|
| 1 | **12** (그대로) | 게이트가 막는다 | 수집 로그 없음 · `ai_contents` **0행** ✅ |
| 2 | **0** (임시) | 부팅 보충 실행이 즉시 집는다 | `LOG [PregameCollectScheduler] 경기 사전 정보 수집 — collected=1 failed=0` ✅ |
| 3 | **0** (그대로) · 재기동 | 완료 기준 — 두 번째는 안 만든다 | 수집 로그 없음(후보 0건) · **여전히 1행** ✅ |

**1회차가 "안 부른 것" 이 아니라 "게이트가 막은 것" 이라는 근거**는 2회차다. 상수 한 줄만
바꾸자 같은 부팅 경로에서 수집이 일어났다.

저장된 행: `gameKey = gameId = 4`(파생 칸이 기본값 0 으로 안 들어갔다) · `eventId` NULL ·
`eventKey` 0 · `content` 는 JSON 으로 파싱되고 `away.team="두산"`·`home.team="LG"`.
나머지 칸은 폴백이라 전부 `"정보 없음"`·`null`.

#### 4~5회차 — **실제 AI 서버** (`AI_ADAPTER=http`)

`ai/.env` 를 받은 뒤 다시 돌렸다. **`dev-all.sh` 는 쓰지 않았다** — 그 스크립트가 함께 띄우는
`kbo-web-prototype` 이 **포트 3000 을 잡아 백엔드와 충돌한다.** 필요한 둘만 띄웠다.

| 서비스 | 기동 | 비고 |
|---|---|---|
| kbo-scraper (8020) | `uv run --with-requirements requirements.txt python schedule_server.py` | 시스템 python 에 `bs4` 가 없어 `uv` 로 물렸다 |
| AI 서버 (8000) | `uv run uvicorn kbo_ai_server.main:app --port 8000` | — |

먼저 엔드포인트를 직접 한 번 불러 기준을 잡았다 — `GET /api/pregame?team_a=두산&team_b=LG`
→ **HTTP 200, 15초**. `AI_PREGAME_TIMEOUT_MS` 기본 60초 안에 들어온다(3초였으면 못 끝났다).

| 회차 | 기대 | 실제 |
|---|---|---|
| 4 | 실 데이터로 한 줄 저장 | `collected=1 failed=0` ✅ |
| 5 | 재기동해도 안 만들고 **AI 를 다시 안 부른다** | 수집 로그 없음 · 1행 유지 · AI 서버 액세스 로그의 `/api/pregame` 이 **총 2회**(직접 curl 1 + 4회차 1)로 **5회차는 0회** ✅ |

저장된 행 (4회차 뒤):

```
 id |   type   | gameId | gameKey | eventId | eventKey | content_len
  8 | PRE_INFO |      5 |       5 |  (null) |        0 |         484
```

```json
"away": { "team": "두산", "rank": "5", "wins": "63", "losses": "59", "draws": "4",
          "winRate": "0.516", "gamesBehind": "11",
          "headToHead": "4승 1무 10패", "recentForm": "최근 5경기 2승 3패",
          "newsSummary": "관련 뉴스 없음" },
"home": { "team": "LG", "rank": "3", ... "headToHead": "10승 1무 4패",
          "recentForm": "최근 5경기 1승 4패",
          "newsSummary": "LG 트윈스가 최근 5경기에서 1승 4패를 기록하며 3위에 …" }
```

**원정/홈 매핑이 맞다는 결정적 근거가 상대전적이다** — 두산 `4승 1무 10패` 와 LG
`10승 1무 4패` 가 정확히 거울상이고, 순위(두산 5위·LG 3위)도 직접 호출 결과와 일치한다.
**뒤집혔다면 두 값이 서로 바뀌어 보였을 것이다.** 이것으로 §3-2 의 a/b → 원정/홈 변환이
실 데이터에서 확인됐다.

> `newsSummary` 는 양 팀에 사실 정보만 담겼고 승패 예측·추천 표현이 없다 (CLAUDE.md §7).
> 두산 쪽이 `"관련 뉴스 없음"` 인 것은 AI 서버의 폴백 문구다 — BE 가 만든 값이 아니다.

**뒷정리** — 상수를 12 로, `be/.env` 를 `AI_ADAPTER=fallback` 으로 되돌렸다(`AI_BASE_URL`
줄도 지웠다). 심은 줄은 `ai_contents` → `kbo_games` 순으로 지웠다 (`gameId` 가 `Restrict` 라
순서가 중요하다). 서버 셋(3000·8000·8020)을 모두 내렸고 dev DB 는 양쪽 0행으로 돌아왔다.
`uv` 가 만든 `ai/server/.venv` 는 `.gitignore` 에 이미 걸려 있다. **임시 값이 커밋에 섞이지
않았다.**

> 1·2·3 회차 로그에 `ERROR [IndexerScheduler] 틱 실패` 와 `connect ECONNREFUSED 127.0.0.1:8545`
> 가 함께 찍혔다. **로컬 체인이 안 떠 있어서 나는 것으로 이 티켓과 무관하다.**

### 5-5. 도중에 만난 것 — 이 변경 때문이 아닌 실패 하나

첫 `pnpm lint` 에서 `be/src/balance/ledger.ts` 3건이 났다 (`SERVER_REJECT_REASONS[0].code`
— *"Unsafe member access [0] on a type that cannot be resolved"*). **내 변경과 무관하다** —
`@app/shared` 의 `dist` 가 낡아서 방금 머지된 `-458`(`SERVER_REJECT_REASONS`)을 못 찾은
것이다. `pnpm --filter @app/shared build` 후 사라졌다. `-488` 결과 문서 §6 이 적어 둔
*"공유 패키지를 건드렸다면 빌드를 먼저"* 와 같은 함정이고, **이번에는 남이 건드린 것을
pull 해 온 경우**라 더 눈에 안 띈다.

---

## 6. 아직 안 끝난 것 · 남은 위험

### 6-1. 실행하지 못한 검증 — **하나 남았다**

수동 확인은 §5-4 에서 **했다.** 부팅 보충 실행 · 시각 게이트 · 후보 선별 · 저장 · 멱등성 ·
**실제 AI 서버 연동**까지 실제 프로세스에서 도는 것을 확인했다. 남은 것은 하나다.

**`@Cron` 이 KST 정오에 실제로 발화하는 것은 못 봤다.** §5-4 가 확인한 것은 **부팅 보충
실행** 경로다. 둘은 같은 `runOnce` 로 들어가므로 로직은 같지만, **데코레이터 등록이 실제로
정시에 트리거되는지**는 정오를 기다려야 보인다. 확인된 것은 `ScheduleModule` 이 부팅 로그에
올라온다는 것까지다.

- 발화 자체가 안 되면 **매일 정오 몫이 통째로 빠지는데, 부팅 보충 실행이 그걸 가려 준다** —
  서버를 재배포하는 날에는 정상으로 보인다. 조용한 실패라 다음 정오에 로그를 한 번 봐야 한다.
- 볼 곳: `LOG [PregameCollectScheduler] 경기 사전 정보 수집 — collected=N`.
  단, **`kbo_games` 가 0행이면 후보가 없어 로그도 안 남는다**(아래 6-2).

### 6-2. 남는 위험

| | |
|---|---|
| **`kbo_games` 가 아직 0행이다** | 줄을 넣는 `-490` 이 미착수라 **실제 데이터로 도는 모습을 볼 수 없다.** 이 잡은 매일 정오에 깨어나 후보 0건을 보고 조용히 끝난다. `-488` 이 겪은 것과 같은 상황이다 |
| **`fallback` 로 저장된 `"정보 없음"` 은 다시 채워지지 않는다** | 완료 기준이 "경기당 한 번" 이라 그렇다. 로컬 한정이고(운영은 `http`), 지우려면 해당 `ai_contents` 행을 지우면 된다 |
| **AI 응답 형식이 바뀌면 zod 가 던진다** | 조용히 이상한 값이 저장되는 것보다 낫지만, **AI 파트가 필드를 바꾸면 수집이 매일 실패한다.** 로그에는 남는다. 지금 계약은 8필드이고 `-497`(부상자 제거)은 **이미 반영돼 있다** — `-182` 계획서 §3-1 이 적은 `key_absence_*`·`notable_facts_*` 는 응답에 없다 |
| **한 경기가 최대 60초를 잡는다** | 5경기면 최대 5분. `waitForCompletion` 과 중복 진입 차단이 겹침을 막지만, 그동안 다음 cron 이 건너뛰어질 수 있다 (하루 한 번이라 실제로는 겹치지 않는다) |

### 6-3. 이 티켓이 일부러 하지 않은 것

- **사전 정보를 읽어 주는 API** — `-182`. 이 티켓은 쓰기만 한다.
- **챗봇 포트 메서드** — `-182` 가 `AiPort` 에 더한다.
- **`RESULT_SUMMARY`** — `-494`.
- **기존 스케줄러 넷을 cron 으로 이전** — 주기 폴링이라 바꿀 이유가 없다.
- **`ai_contents.type` 을 `@app/shared` 상수로 승격** — 쓰는 쪽이 아직 이 티켓 하나다.
  `-494` 가 들어와 둘이 되면 그때 올린다.
- **AI 서버(`ai/`) 수정** — 다른 파트 영역이다.

### 6-4. 이 티켓과 별개로 발견한 것 (보고만)

- **`ai/dev-all.sh` 는 백엔드와 같이 쓸 수 없다.** 함께 띄우는 `kbo-web-prototype` 이
  **포트 3000** 을 잡는데 NestJS 기본 포트와 같다. AI 연동을 로컬에서 확인할 때는
  scraper(8020) 와 AI 서버(8000) 둘만 띄워야 한다. 스크립트에 주석이 없어 다음 사람이
  그대로 밟는다.
- **kbo-scraper 는 시스템 python 으로 안 뜬다** (`ModuleNotFoundError: bs4`).
  `uv run --with-requirements requirements.txt python schedule_server.py` 로 우회했다.
  `ai/server` 는 `uv run` 이 `pyproject.toml`·`uv.lock` 을 보고 알아서 깔지만 scraper 에는
  그 정의가 없고 `requirements.txt` 뿐이다.
- `docs/plan/backend/S15P21A503-496-relay-api.md` 가 untracked 로 남아 있다. `-488` 계획서와
  같은 종류의 누락으로 보이는데 **이 티켓에서 확인받은 범위가 아니라 건드리지 않았다.**
- **작업 중 다른 세션이 만든 것으로 보이는 파일들이 나타났다** — `docs/ai_api_contract.md` ·
  `docs/plan/backend/S15P21A503-515-ai-api-contract.md` (untracked) 와 `docs/api_convention.md`
  (수정됨). `-515` 가 **AI API 계약**을 다루는 것으로 보여 이 티켓이 연 `clients/ai` 포트와
  겹칠 여지가 있다. **손대지 않았고 커밋에도 넣지 않았다.**
- `contracts/deployments/31337.json` 이 로컬에서 수정돼 있다(로컬 체인 재배포 산출물).
  이 티켓과 무관해 커밋에 넣지 않는다.

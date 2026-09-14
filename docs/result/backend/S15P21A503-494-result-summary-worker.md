# S15P21A503-494 결과 — 어제 끝난 경기의 AI 복기를 자정에 일괄 생성한다

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-494](https://ssafy.atlassian.net/browse/S15P21A503-494) [BE] 종료된 경기의 AI 요약 자정 일괄 생성 워커 |
| 브랜치 | `feature/S15P21A503-494-result-summary-worker` (base `origin/develop` = `2317e53`) |
| 계획서 | [`docs/plan/backend/S15P21A503-494-result-summary-worker.md`](../../plan/backend/S15P21A503-494-result-summary-worker.md) |
| 담당 | 조은진 |

**한 줄 결과** — 매일 00:00 KST 에 도는 백그라운드 잡을 하나 더했다. 어제 경기 중 베팅 이벤트가
붙어 있고 아직 요약이 없는 것을 골라, AI 서버에서 복기 문단을 받아 `ai_contents` 에 넣는다.
**같은 변경으로 "요약은 정산된 이벤트에만 있다" 고 적혀 있던 서술을 11파일에서 정정했다.**

---

## 0. 개념 정리 — 이 문서에 계속 나오는 것들

| 말 | 뜻 |
|---|---|
| **복기 (recap / result summary)** | 끝난 경기를 3~5문장 한 문단으로 서술한 AI 산출물. 결승타·홈런·실책 같은 **박스스코어 사실**만 담는다. 승패 예측이나 평가가 아니다 |
| **`ai_contents`** | AI 산출물을 한 줄씩 담는 테이블. `type` 으로 종류를 가른다 — 경기 전 정보는 `PRE_INFO`, 복기는 `RESULT_SUMMARY` |
| **`kbo_games`** | 수집한 KBO 경기 일정 한 줄. 인덱서가 베팅 이벤트와 연결되면 `bettingEventId` 가 채워진다 |
| **워커 / 스케줄러** | 이 저장소의 백그라운드 잡 관례. **워커**가 "한 회차에 할 일" 을 담고(단위 테스트 대상), **스케줄러**가 그것을 cron 으로 부른다(타이머라 테스트 없음) |
| **AI 서버** | `ai/server` 의 FastAPI. BE 는 KBO 스크래퍼에 직접 닿지 못하고 이 서버가 유일한 다리다 |
| **정산 (settlement)** | 관리자가 경기 결과를 온체인에 확정하는 것. **이 티켓의 핵심은 복기가 그것과 무관해졌다는 것이다** |

### 무엇이 바뀐 것인가 — 한 문장

**원래는 "관리자가 정산하면 그때 복기를 만든다" 였는데, "경기 다음 날 자정에 일괄로 만든다" 가 됐다.**

바뀐 이유가 둘이다.

1. 정산 API 는 **온체인 전송 접수증만 돌려주는 자리**다. 박스스코어 스크래핑 + LLM 이라 수 초가
   걸리는 호출을 그 경로에 매달 수 없다.
2. **정산되지 않은 경기에도 복기가 있어야 한다.** 관리자가 결과 확정을 잊거나 늦추면 그 경기는
   복기를 영영 못 받는데, 복기는 예측·정산과 무관한 사실 정보다.

---

## 1. 구조 — 무엇이 어디에 생겼나

```
be/
├── .env.example                                       (수정) AI_RECAP_TIMEOUT_MS 기재
├── src/
│   ├── common/config/env.schema.ts                    (수정) AI_RECAP_TIMEOUT_MS 추가
│   │
│   ├── clients/ai/                                    ← AI 서버 연동 계층
│   │   ├── ai.port.ts                                 (수정) createRecap 메서드 · ScheduleGame 에 점수 두 칸
│   │   ├── ai.module.ts                               (수정) 복기 타임아웃 주입
│   │   └── adapters/
│   │       ├── http-ai.adapter.ts                     (수정) POST /api/recap 구현 · 일정 응답 점수 수용
│   │       └── fallback-ai.adapter.ts                 (수정) createRecap — 유일하게 던지는 메서드
│   │
│   └── modules/kbo-games/                             ← KBO 경기 파이프라인 (잡 넷)
│       ├── kbo-games.constants.ts                     (수정) RESULT_SUMMARY_COLLECT_HOUR_KST
│       ├── result-summary-collect.worker.ts           ★ 신규  한 회차에 할 일
│       ├── result-summary-collect.scheduler.ts        ★ 신규  cron 00:00 KST + 부팅 보충 실행
│       └── kbo-games.module.ts                        (수정) provider 둘 등록 · 하루 흐름 표
```

### 1-1. 하루의 흐름 — 이 잡이 어디에 끼어드나

기존 잡 셋에 **넷째**가 붙었다. 넷을 이어 주는 것은 코드가 아니라 **DB** 다.

```
06:00   일정 수집(-490)        AI 일정 → kbo_games                    "오늘" 경기
12:00   사전 정보 수집(-504)   AI 사전정보 → ai_contents(PRE_INFO)    "오늘" · gameId 로 매달린다
5분마다 이벤트 생성(-491)      온체인 createEvent → kbo_games.bettingEventId
──────────────── 경기가 열리고, 끝난다 ────────────────
00:00   결과 요약 수집(-494)   AI 복기 → ai_contents(RESULT_SUMMARY)  "어제" · eventId 로 매달린다
```

**넷 중 이 잡만 "어제" 를 본다.** 그래서 이 잡에만 시각 게이트가 없다 (§2-4).

### 1-2. 한 회차가 하는 일

```
후보를 DB 에서 고른다
  kbo_games  WHERE game_date = 어제(KST)
             AND   betting_event_id IS NOT NULL     ← 요약을 매달 자리가 있어야 한다
             AND   그 이벤트에 RESULT_SUMMARY 가 없다
  → 0건이면 AI 를 부르지 않고 끝낸다 (휴식일 · 비시즌 · 이미 다 채움)

종료 여부와 점수는 일정 응답으로 판정한다
  GET /api/schedule?date=어제   ← 회차당 딱 한 번
  (원정팀, 홈팀) 으로 후보와 맞춘다

경기마다 순차로
  일정에 없다              → 건너뛴다 (경고 로그)
  status !== FINISHED      → 건너뛴다 (경고 로그)
  점수 중 하나라도 null     → 건너뛴다 (경고 로그)   🔴 0 으로 메우지 않는다
  그 외                    → POST /api/recap → ai_contents INSERT
                             502 · 타임아웃  → 저장하지 않는다 (경고 로그). 다시 시도하지 않는다
                             P2002          → 이미 있다. 넘어간다 (실패가 아니다)
```

### 1-3. 두 AI 산출물의 키가 다르다

이 티켓에서 제일 틀리기 쉬운 자리라 먼저 그려 둔다.

| | 사전 정보 `PRE_INFO` | 복기 `RESULT_SUMMARY` |
|---|---|---|
| 몇 개냐 | **경기**마다 하나 | **이벤트**마다 하나 |
| 매다는 칸 | `ai_contents.gameId` | `ai_contents.eventId` |
| 파생 키 | `gameKey = gameId`, `eventKey = 0` | `eventKey = eventId`, `gameKey = 0` |
| "이미 있나" 조회 | `kboGame.aiContents` | `kboGame.bettingEvent.aiContents` ← **한 단계 더 건넌다** |

`ai_contents` 의 `@@unique([type, eventKey, gameKey])` 가 "하나" 를 DB 차원에서 지킨다.
파생 칸 `eventKey` 는 애플리케이션이 채워야 한다 — 빠뜨리면 기본값 `0` 이 들어가 **UNIQUE 가
무의미해진다.**

---

## 2. 코드 — 파일별로 무엇을 왜 그렇게 썼나

### 2-1. `ai.port.ts` — 점수 두 칸을 포트까지 올렸다

`ScheduleGame` 에 `awayScore: number | null` · `homeScore: number | null` 을 더했다.

**이 두 칸은 지금까지 의도적으로 버려지고 있었다.** `http-ai.adapter.ts` 의 주석이
*"점수 두 칸은 받지 않는다. `kbo_games` 에 저장할 칸이 없어 포트까지 올릴 이유가 없다"* 고
적어 두었다. **이번에 이유가 생겼다** — 이 잡이 종료 여부와 점수를 이 응답으로만 판정한다.
그 주석은 지웠다. 남겨 두면 코드와 반대되는 설명이 된다.

일정 수집 잡(-490)은 이 칸을 그냥 안 본다. **그 잡의 코드는 한 줄도 안 바꿨다.**

`createRecap(params): Promise<GameRecap>` 도 더했다. 점수 두 칸이 **옵셔널이 아니다** — AI 의
`RecapRequest` 가 `int` 로 받아 그대로 스크래퍼의 `/boxscore` 에 넘긴다. 점수를 모르는 경기는
부르지 않는 것이 맞다.

### 2-2. `http-ai.adapter.ts` — 점수는 `.nullable()`, `.nullish()` 가 아니다

```ts
away_score: z.number().nullable(),
home_score: z.number().nullable(),
```

같은 스키마의 `starts_at` 은 `.nullable()`, `teamRankSchema` 의 칸들은 `.nullish()` 다. 갈리는
기준은 **AI 가 그 키를 항상 실어 보내는가**다. `GameInfo` 의 점수 두 칸은 pydantic 기본값에
기대지 않고 **라우터가 명시로 채우므로**, 키가 빠졌다면 그건 계약 위반이 맞다. `.nullish()` 로
받아 `null` 로 눕히면 **끝난 경기가 조용히 "점수 없음" 이 되어 건너뛰어진다** — 재시도가 없어
그 경기는 영영 복기를 못 받는다.

### 2-3. `fallback-ai.adapter.ts` — 여기서만 던진다

이 어댑터는 *"던지지 않는다"* 가 존재 이유인 클래스다(AI 서버 없이 백엔드가 떠야 한다).
**`createRecap` 만 예외로 던진다.**

다른 셋과 갈리는 이유는 **복기에 "값 없음" 모양이 없기** 때문이다.

| | 값 없음을 어떻게 흉내내나 |
|---|---|
| 사전 정보 | 팀명만 싣고 나머지 `null` — 실제 응답의 값 없음 모양과 같다 |
| 일정 | `games: []` — 휴식일과 같은 모양이라 워커가 이미 정상 경로로 다룬다 |
| 질의응답 | AI 의 보류 문구와 **같은 문자열** |
| **복기** | **없다.** `summary` 는 필수 문자열이라 무엇을 넣든 지어낸 문장이다 |

그리고 그 문장은 `ai_contents` 에 이벤트당 한 번 쓰이고 **영구히 남는다.** AI 가 스크래퍼의 실패
안내 문구를 200 대신 502 로 바꿔 주는(-499) 이유를 어댑터가 되살리는 셈이 된다.

실제로는 **닿지 않는 경로다.** `fetchSchedule` 이 `games: []` 를 주므로 `AI_ADAPTER=fallback` 인
로컬에서 이 워커는 후보를 하나도 판정하지 못한다. 그래도 던져 두는 편이 조용히 거짓을 넣는
것보다 낫다.

### 2-4. `result-summary-collect.worker.ts` — 판정 세 겹

#### 왜 `kbo_games.status` 를 안 보나

**그걸로 고르면 대상이 0건이다.** 일정 수집 잡(-490)은 06시에 **그날 날짜만** 받고 지난 날짜를
다시 받지 않는다. 그래서 저녁에 경기가 끝나도 그 줄은 `SCHEDULED` 로 남고, 아무도 `FINISHED`
로 갱신하지 않는다.

그래서 **후보는 DB 에서 고르고 종료 여부는 일정 응답으로 판정한다.** 끝난 경기가 `SCHEDULED`
로 남는 것 자체는 -490 쪽 구멍이고, 여기서 고치면 종료 판정이 두 곳으로 갈린다 (§5).

#### 🔴 점수가 없으면 0 으로 메우지 않는다

이 파일에서 제일 비싼 자리다.

```
0 으로 메운다  →  0:0 짜리 복기가 만들어진다
              →  이벤트당 한 줄이라 덮어쓰기가 없다
              →  재시도도 없다
              →  틀린 요약이 영구히 화면에 나간다
```

그래서 상태와 점수를 **둘 다** 본다. 스크래퍼에서 `완료` 는 점수 유무에서 파생되므로 사실상
같은 조건이지만, 한쪽이 어긋나는 날의 대가가 위와 같아서 겹쳐 둔다.

#### 일정 호출 실패는 회차를 통째로 포기한다

경기 단위 실패는 격리하지만(한 경기의 502 가 나머지를 막지 않는다) **일정 호출만은 다르다.**
그 응답이 없으면 어느 경기도 판정할 수 없어, 경기마다 같은 실패를 반복해 봐야 로그만 늘어난다.
`event-creation.worker.ts` 가 관리자 계정이 없을 때 하는 것과 같은 모양이다.

#### 저장 직전에 한 번 더 검증한다

```ts
const content = resultSummaryContentSchema.parse(recap);
```

어댑터가 이미 zod 로 검증한 값이라 형식이 어긋날 리 없다. 그런데도 한 번 더 막는 이유는
**읽는 쪽(-492)이 파싱에 실패하면 500 이 나고 그 줄은 고칠 기회가 없기** 때문이다. 쓰는 쪽과
읽는 쪽이 같은 스키마(`common/ai-content-types.ts`)를 본다.

### 2-5. `result-summary-collect.scheduler.ts` — 부팅 보충 실행을 **둔다**

형제 셋과 같은 모양이다. cron + `onModuleInit` 보충 실행 + `isRunning` 중복 차단 +
`onModuleDestroy` 대기. 보충 실행을 `await` 하지 않는 것도 같다.

> **계획 초안은 보충 실행을 빼는 것이었고, 검토 끝에 넣는 쪽으로 뒤집었다.**
>
> 뺄 이유로 들었던 것은 *"보충 실행은 사실상 재시도다"* 였는데, 티켓이 재시도를 뺀 **이유**를
> 다시 보면 *"대상이 어제 하루로 고정되고 일정 호출이 1회로 끝난다"* 이고 **보충 실행은 그
> 둘을 그대로 지킨다.** 후보 조건이 *"요약이 없는 경기"* 라 한 번 채워지면 그 뒤 재기동은
> 후보 0건으로 끝나고 **일정 API 조차 부르지 않는다.**
>
> 반대로 빼면 손해가 크다 — 재시도가 없는 상태에서 자정에 서버가 내려가 있으면 **그날 복기가
> 영구히 없다.**

**시각 게이트가 없다.** 형제 둘은 대상이 *오늘* 이라 "지금 수집해도 되나" 가 성립하지만
(정오 전에 받으면 전날 뉴스가 굳는다), 이 잡의 대상은 **어제**라 언제 불러도 이미 끝난 날이다.

### 2-6. `AI_RECAP_TIMEOUT_MS` — env 를 또 만든 이유

기존 셋 중 어느 것도 재사용할 수 없었다.

| | 값 | 왜 안 되나 |
|---|---|---|
| `AI_TIMEOUT_MS` | 15s | 챗봇용. 박스스코어 + LLM 을 못 끝낸다 |
| `AI_SCHEDULE_TIMEOUT_MS` | 35s | 스크래핑 한 번짜리 |
| `AI_PREGAME_TIMEOUT_MS` | 60s | **AI 쪽 상한과 같은 값이다** |

마지막 줄이 핵심이다. `routers/recap.py` 가 `httpx` 30초짜리 호출을 **둘 연달아** 한다
(박스스코어 → 복기 생성). AI 자신의 최악이 60초라, 여기에 60초를 걸면 **AI 가 502 를 돌려주기
직전에 BE 가 먼저 끊는다.** 이 잡은 재시도하지 않아 **로그가 유일한 흔적**이라, 실패 원인이
타임아웃으로 뭉개지는 것에 값을 치를 이유가 있다. 기본 70000 = 저쪽 60초 + 왕복 여유.

---

## 3. 거짓말이 된 서술 정정 — 11파일

이 티켓 작업의 절반이다. **동작은 하나도 안 바뀌고 문장만 바뀐다.**

티켓은 다섯 곳을 지목했지만, *"문서 정합성을 최대한 챙기자"* 는 결정(2026-09-11)에 따라 저장소를
전수 조사했다 (`RESULT_SUMMARY` · `result-summary` · `사후 요약` · `복기` · `정산` 교차 grep).

| 파일 | 무엇이 거짓이 됐나 |
|---|---|
| `docs/ai_api_contract.md` §2-4 · §2-5 · §3 · §4-3 | `game !== null AND status === 'SETTLED'` 일 때 부르라고 되어 있었다. **FE 가 이 문서를 보고 구현한다** — 이대로면 정산 전 이벤트의 복기가 저장돼 있는데도 화면이 안 부른다. "다음 주기에 재시도한다" 도 함께 정정 |
| `docs/api_convention.md` | 경로 표의 "1.3 **정산 후** 요약" → "1.3 경기 요약" |
| `common/ai-content-types.ts` | `RESULT_SUMMARY_TYPE` — "정산 후 경기 복기" |
| `common/errors/codes.ts` | `RESULT_SUMMARY_NOT_READY` — "**정산 전에는 이것이 정상 응답이다**" |
| `betting-event-ai.service.ts` | *"워커가 `SETTLED` 인 이벤트에만 줄을 넣으므로 줄의 존재가 곧 정산 완료다"* — **결론은 여전히 맞지만 근거가 사라졌다.** 서비스가 정산 여부를 안 보는 이유가 "줄이 곧 정산 증거라서" 가 아니라 "복기가 정산과 무관해서" 로 바뀌었다 |
| `betting-event-ai.controller.ts` | Swagger 설명 — FE 가 보는 문서라 위 계약과 같은 방향으로 |
| `dto/betting-event-detail.response.dto.ts` · `dto/result-summary.response.dto.ts` | 같은 문장 |
| `betting-event-ai.service.spec.ts` · `test/betting-event-detail.e2e-spec.ts` | 근거 주석만 고쳤다. **`-492` 완료 기준 인용은 그대로 뒀다** — 그 시점 티켓의 원문이고, 테스트가 검증하는 동작(줄이 없으면 404)은 안 바뀐다 |

⚠️ **`docs/plan/`·`docs/result/` 의 과거 문서는 고치지 않았다.** 그 시점의 기록이다.

---

## 4. 검증 결과

| 명령 | 결과 |
|---|---|
| `pnpm typecheck` | ✅ 통과 (be · fe · contracts · shared) |
| `pnpm lint` | ✅ 통과 |
| `pnpm test` | ✅ shared 58 · contracts 전체 · be 단위 **1210** · be e2e **780 passed** (29 skipped · 6 todo) |
| `pnpm depcruise` | ✅ 위반 없음 (332 모듈 · 1383 의존성) |

e2e 의 skip 29건은 **이 티켓과 무관한 기존 건이다** — 로컬 체인이 떠 있어야 도는
`rpc-chain` · `rpc-claim` · `rpc-withdrawal` 세 스펙이 `describe.skip` 으로 넘어간다
(S15P21A503-463 이 다루는 주제다).

### 새로 쓴 테스트

**`result-summary-collect.worker.spec.ts`** (신규) — 판정 분기를 전부 본다.

| 무엇을 | 왜 |
|---|---|
| 후보 조건에 `status` 가 **없는지** | 걸면 대상이 0건이 된다 |
| 요약 존재 확인이 `bettingEvent.aiContents` 축인지 | `gameId` 축으로 하면 **매 회차가 전부 다시 만든다** |
| 후보 0건이면 AI 미호출 | 휴식일에 스크래퍼를 깨우지 않는다 |
| 자정 이후 부팅해도 같은 "어제" | 보충 실행이 시각에 흔들리지 않는다 |
| 안 끝남 · 모르는 상태값 · 점수 null(3종) · 일정에 없음 | 🔴 만들면 안 되는 경기에 만들지 않는다 |
| 일정 실패 시 회차 포기 | 예외가 스케줄러까지 올라간다 |
| `eventId`/`eventKey` 저장, `gameId` 없음 | 파생 칸을 빠뜨리면 UNIQUE 가 죽는다 |
| 한 경기의 502 가 나머지를 안 막음 | 3경기 중 2번째 실패 → `collected: 2, failed: 1` |
| `P2002` 는 `failed` 가 아니라 `skipped` | "이벤트당 한 번" 이 실패가 아니다 |

**`http-ai.adapter.spec.ts`** (수정) — 일정 점수 파싱 2건(정상 · 키 누락 시 던짐), `createRecap`
4건(요청 본문 snake_case · 502 → `AiError` · 전용 타임아웃 · 응답 형식).

**`fallback-ai.adapter.spec.ts`** (수정) — `createRecap` 만 던지는지.

### 기존 테스트 더블 보수

`AiPort` 에 메서드가 하나 늘어 **구현체를 `implements` 한 더블 다섯이 컴파일에서 깨졌다.**
`ScheduleGame` 리터럴도 점수 두 칸이 필요해졌다. 전부 스텁만 더했고 **검증 내용은 안 바꿨다.**

```
src/modules/kbo-games/schedule-collect.worker.spec.ts
src/modules/kbo-games/pregame-collect.worker.spec.ts
test/schedule-collect.integration-spec.ts
test/pregame-collect.integration-spec.ts
test/event-creation.integration-spec.ts
```

---

## 5. 아직 안 끝난 것 · 남은 위험

### 실행하지 못한 검증

**실제 복기 문단 한 줄을 눈으로 보지 못했다.** `ai` + `kbo-scraper` 컨테이너가 떠 있고 실제 KBO
사이트 스크래핑이 돌아야 하는데, `AI_ADAPTER=fallback` 인 로컬에서는 일정이 `games: []` 라
**워커가 후보를 하나도 판정하지 못한다.** AI 엔드포인트 쪽 동작 확인은 -499 가 이미 했다.

→ **처음 실제로 도는 자정 회차가 사실상의 첫 통합 검증이다.** 그날 로그를 봐야 한다.

### 티켓의 "확인 필요" 는 코드로 해소했다

> *"일정 API 가 지난 날짜에도 종료 상태와 점수를 채워 주는지 검증된 적이 없다.
> 재시도가 없어서 이게 비어 오면 매일 전멸한다."*

`ai/kbo-scraper/schedule_server.py` 를 읽어 확인했다.

1. `GET /schedule/{date}` 는 그 날짜가 아니라 **그 달 페이지를 통째로 긁어** 날짜로 거른다.
   어제는 지난 날짜라 KBO 월간 일정표에 점수가 찍혀 있다.
2. 상태 `완료` 가 **점수 유무에서 파생된다** (`elif game["awayScore"] is not None`). `FINISHED`
   로 왔다는 것과 점수가 둘 다 있다는 것은 같은 사실이다.
3. 월 캐시 TTL 이 **120초**라, 06시 일정 수집이 채운 캐시가 자정까지 남을 수 없다.

**"매일 전멸" 시나리오는 성립하지 않는다.**

### 남은 위험

| | |
|---|---|
| **재시도가 없다** | 502 한 번이면 그 경기는 복기 없이 남는다. 되살릴 경로가 **손으로 `ai_contents` 에 넣는 것뿐**이다. 로그가 유일한 신호이므로 자정 회차의 `failed` 로그를 봐야 한다 |
| **자정을 넘겨 끝나는 경기** | *"KBO 경기는 자정을 넘겨 끝나지 않는다"* 를 전제로 00:00 을 골랐다(담당자 확정). 전제가 깨지면 그 경기는 일정에 `예정`·점수 없음으로 와서 건너뛰어지고 영영 복기가 안 생긴다. **다행히 틀린 복기가 저장되지는 않는다.** 고칠 값은 `RESULT_SUMMARY_COLLECT_HOUR_KST` 하나다 |
| **더블헤더** | 일정 응답과 DB 를 `(원정, 홈)` 으로 맞추므로 같은 조합이 하루에 둘이면 1차전만 맞춰진다. `kbo_games` 의 유니크 키가 이미 같은 한계를 갖고 있어 **새로 생긴 구멍은 아니다** (-490 이 경고 로그를 남긴다) |
| **`kbo_games.status` 가 끝난 경기에도 `SCHEDULED`** | -490 쪽 구멍이다. 이 티켓에서 고치지 않았다 — 고치면 종료 판정이 두 곳으로 갈린다. **2026-09-14 에 따져 본 결과 고치지 않기로 확정했다** ([-548](https://ssafy.atlassian.net/browse/S15P21A503-548)) — 읽는 곳 넷이 이미 전부 안전하다. 워커 둘(`event-creation` · `pregame-collect`)은 `startsAt` 창이 끝난 경기를 막고, 상세 응답의 `game.status` 는 FE 가 같은 응답의 `startsAt` 으로 대체할 수 있으며, `-495` 는 **우천취소가 당일 저녁에 결정돼 하루 1회 수집으로는 적시성을 못 맞추므로** 어차피 일정을 다시 읽어야 한다 |
| **`routers/schedule.py` 의 직접 인덱싱** | `g["awayScore"]` 를 `.get()` 없이 읽는다. 스크래퍼가 그 키를 빠뜨리면 500 이다. 지금 스크래퍼는 항상 채우므로 문제는 아니고, **AI 파트 파일이라 손대지 않고 보고만 한다** |

### 완료 기준 대비

| 완료 기준 | |
|---|---|
| 자정 실행 한 번에 어제 끝난 경기가 일괄 처리된다 | ✅ (실 환경 회차는 아직 안 돌았다) |
| 이벤트당 요약은 한 번만 생성된다 | ✅ 후보 조건 + DB `@@unique` + `P2002` 처리 |
| 실패(502·타임아웃·점수 없음·아직 안 끝남)한 경기는 저장하지 않고 로그만 남긴다 | ✅ |
| "거짓말이 된 서술 넷" 이 함께 정정된다 | ✅ **넷이 아니라 11파일이었다** (§3) |

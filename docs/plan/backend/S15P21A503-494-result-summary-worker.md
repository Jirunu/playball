# S15P21A503-494 계획 — 자정에 어제 끝난 경기의 AI 복기를 일괄 생성하는 워커

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-494](https://ssafy.atlassian.net/browse/S15P21A503-494) [BE] 종료된 경기의 AI 요약 자정 일괄 생성 워커 |
| 브랜치 | `feature/S15P21A503-494-result-summary-worker` (base `origin/develop` = `2317e53`) |
| 담당 | 조은진 |
| 상위 에픽 | [S15P21A503-93](https://ssafy.atlassian.net/browse/S15P21A503-93) 1.3 사용자가 한 배팅을 선택하여, 배팅에 대한 상세 정보를 확인한다 |
| 선행 | [S15P21A503-499](https://ssafy.atlassian.net/browse/S15P21A503-499) (AI `POST /api/recap` · `/api/schedule` 점수 두 칸 — **develop 반영 완료**) · [S15P21A503-492](https://ssafy.atlassian.net/browse/S15P21A503-492) (읽기 API · 완료) |
| 사양 | [`docs/ai_api_contract.md`](../../ai_api_contract.md) §2-4 · §2-5 |

**완료 기준** (티켓 원문)
> 자정 실행 한 번에 어제 끝난 경기의 이벤트가 일괄 처리되고, 이벤트당 요약은 한 번만 생성된다.
> 실패(502·타임아웃·점수 없음·아직 안 끝남)한 경기는 저장하지 않고 로그만 남긴다.
> 위 "거짓말이 된 서술 넷" 이 함께 정정된다.

---

## 1. 왜 이 작업이 필요한가

이벤트 상세 화면의 AI 영역은 넷인데, **사후 요약만 읽는 쪽(-492)만 있고 쓰는 쪽이 없다.**

```
사전 정보   수집 잡(-504)이 쓴다   →  조회 API(-182)가 읽는다        ✅
챗봇        저장하지 않는다        →  조회 API(-182)가 AI 를 부른다  ✅
중계        저장하지 않는다        →  조회 API(-496)가 AI 를 부른다  ✅
사후 요약   ❌ 아무도 안 쓴다      →  조회 API(-492)가 읽는다        ← 항상 404
```

`GET /betting-events/{id}/result-summary` 는 지금 **어떤 이벤트에서도 404 만 낸다.**
`ai_contents` 에 `type='RESULT_SUMMARY'` 인 줄을 넣는 코드가 저장소에 하나도 없기 때문이다.
이 워커가 그 자리다.

### 왜 정산 시점이 아니라 자정인가 (2026-09-11 트리거 변경)

원래 설계는 *"관리자가 결과를 확정(정산)하면 그때 요약을 만든다"* 였다. 두 가지가 이 설계를 깼다.

1. **정산 API 는 온체인 전송 접수증만 돌려주는 자리다.** 박스스코어 스크래핑 + LLM 이라 수 초가
   걸리는 호출을 그 경로에 매달 수 없다.
2. **정산되지 않은 경기에도 요약이 있어야 한다.** 관리자가 결과 확정을 잊거나 늦추면 그 경기는
   요약을 영영 못 받는다. 요약은 예측·정산과 무관한 **사실 정보**라 정산을 기다릴 이유가 없다.

그래서 트리거가 **매일 00:00 KST 스케줄 한 번**이 되고, 대상은 `betting_events.status` 가 아니라
**"어제 끝난 경기"** 로 바뀐다. 이 변경이 기존 서술 여럿을 거짓말로 만들며, 그 정정이 이 티켓의
절반이다 (§4-7).

### 재시도하지 않는다 (2026-09-11 결정)

한 번 실패한 경기는 요약 없이 남는다. 그 대가로 **대상이 "어제 하루" 로 고정되어 일정 호출이
1회로 끝난다.** 재시도를 넣으면 대상이 "요약 없는 모든 과거 경기" 로 열리고, 날짜마다 일정을
불러야 하며, 영영 성공하지 못하는 경기(점수를 못 받는 경기)를 매일 다시 때리게 된다.
**로그가 유일한 흔적**이라 실패 로그를 경기 단위로 남기는 것이 그만큼 중요해진다.

---

## 2. 현재 상태 — 무엇이 있고 무엇이 없나

### 있는 것

| | 어디 |
|---|---|
| `ai_contents` 에 `RESULT_SUMMARY` 를 저장하는 **키 규약과 zod 스키마** | `be/src/common/ai-content-types.ts` — `RESULT_SUMMARY_TYPE`, `resultSummaryContentSchema` (`-492` 가 미리 깔아 둔 것) |
| 읽는 쪽 전부 | `betting-event-ai.service.ts` 의 `getResultSummary` · `GET /betting-events/{id}/result-summary` · `RESULT_SUMMARY_NOT_READY` |
| 이벤트당 한 줄을 **DB 가 지킨다** | `schema.prisma` 의 `AiContent @@unique([type, eventKey, gameKey])`. `eventKey = eventId` · `gameKey = 0` |
| 이벤트가 붙은 경기를 찾는 축 | `KboGame.bettingEventId @unique` · `BettingEvent.aiContents` 역관계 |
| **AI 쪽 엔드포인트 둘 다 구현돼 있다** | `ai/.../routers/recap.py` (`POST /api/recap`, 실패를 502 로 바꿔 준다) · `routers/schedule.py` (`away_score`·`home_score` 를 이미 실어 준다) |
| 같은 모듈의 잡 셋 — 이 워커가 따를 형태 | `kbo-games/{schedule-collect,pregame-collect,event-creation}.{worker,scheduler}.ts` |
| 경기 단위 실패 격리 + `P2002` 를 "이미 있음" 으로 삼키는 선례 | `pregame-collect.worker.ts` 의 `collectOne` |

### 없는 것

| | 결과 |
|---|---|
| **`RESULT_SUMMARY` 를 쓰는 코드** | `-492` 의 조회 API 가 항상 404 다 |
| 포트의 복기 생성 메서드 | `AiPort` 에 `fetchPregameBrief` · `fetchSchedule` · `askQuestion` 셋뿐이다 |
| **포트의 점수 두 칸** | `http-ai.adapter.ts` 의 `scheduleResponseSchema` 가 `away_score`·`home_score` 를 **의도적으로 버린다.** 주석이 *"`kbo_games` 에 저장할 칸이 없어 포트까지 올릴 이유가 없다"* 고 적어 둔다 — 이제 이유가 생겼다 |
| 자정에 도는 스케줄러 | `kbo-games` 의 cron 은 06시(일정) · 12시(사전 정보) · 5분 주기(이벤트 생성) 셋 |
| 복기 호출용 타임아웃 | `AI_TIMEOUT_MS`(15s) · `AI_PREGAME_TIMEOUT_MS`(60s) · `AI_SCHEDULE_TIMEOUT_MS`(35s) |

### 티켓의 ⚠️ "확인 필요" — 코드로 확인했다

> *"일정 API 가 지난 날짜에도 종료 상태와 점수를 채워 주는지 검증된 적이 없다.
> 재시도가 없어서 이게 비어 오면 매일 전멸한다 — 착수 전 AI 담당자와 확인한다."*

**채워 준다.** 스크래퍼 코드가 근거다 (`ai/kbo-scraper/schedule_server.py`).

1. `GET /schedule/{date}` 는 그 날짜를 긁는 것이 아니라 **그 달(月) 페이지를 통째로 긁어** 날짜로
   거른다 (`_get_month_games(parsed.year, parsed.month)` → `if g["date"] == target_date`).
   어제는 이미 지난 날짜이므로 KBO 월간 일정표에 **점수가 찍혀 있다.**
2. 상태 `완료` 는 별도 칼럼이 아니라 **점수 유무에서 파생된다** (`elif game["awayScore"] is not None: status = "완료"`).
   즉 `FINISHED` 로 왔다는 것과 점수가 둘 다 있다는 것은 **같은 사실**이다.
3. 월 캐시 TTL 이 **120초**(`CACHE_TTL_SECONDS = 120`)라, 06시 일정 수집이 채운 캐시가 자정까지
   남아 어제 경기를 `예정` 으로 보여 주는 일은 없다.

→ **"매일 전멸" 시나리오는 성립하지 않는다.** 이 확인 때문에 착수 전 AI 담당자 문의를 생략한다.

부수로 확인된 것 하나 — `routers/schedule.py` 가 `g["awayScore"]` 를 **직접 인덱싱**한다
(`.get()` 이 아니다). 스크래퍼가 그 키를 빠뜨리면 500 이 난다. 지금 스크래퍼는 항상 채워 주므로
문제가 아니고, **AI 파트 파일이라 이 티켓에서 건드리지 않는다** (§6).

---

## 3. 한눈에 보는 흐름

```
매일 00:00 KST (cron)
  │
  ├─ 후보를 DB 에서 고른다
  │    kbo_games  WHERE game_date = 어제(KST)
  │               AND   betting_event_id IS NOT NULL
  │               AND   그 이벤트에 RESULT_SUMMARY 줄이 없다
  │    → 0건이면 AI 를 부르지 않고 끝낸다 (휴식일·비시즌)
  │
  ├─ 종료 여부와 점수는 일정에서 판정한다   GET /api/schedule?date=어제   ← 하루 한 번
  │    (awayTeam, homeTeam) 로 후보와 맞춘다
  │
  └─ 경기마다 순차로
       status !== FINISHED       → 건너뛴다 (로그)   ← 자정 넘겨 끝난 연장전
       점수 중 하나라도 null      → 건너뛴다 (로그)   ← 0:0 으로 메우면 틀린 요약이 영구 저장된다
       일정에 그 경기가 없다      → 건너뛴다 (로그)
       그 외                     → POST /api/recap → ai_contents INSERT
                                   502·타임아웃  → 저장하지 않는다 (로그). 다시 시도하지 않는다
                                   P2002        → 이미 있다. 넘어간다 (실패가 아니다)
```

`kbo_games.status` 는 **보지 않는다.** 일정 수집 잡(-490)이 그날 날짜만 받고 지난 날짜를 다시 받지
않아, 저녁에 끝난 경기도 DB 에는 `SCHEDULED` 로 남는다. 그걸로 판정하면 대상이 **0건**이다.
고치는 자리는 -490 쪽이고 여기서 고치면 종료 판정이 두 곳으로 갈린다 (§6).

---

## 4. 무엇을 할 것인가 — 파일 단위

```
be/src/clients/ai/ai.port.ts                                    수정  createRecap + CreateRecapParams·GameRecap, ScheduleGame 에 점수 두 칸
be/src/clients/ai/adapters/http-ai.adapter.ts                   수정  scheduleResponseSchema 점수 두 칸 + 주석 정정 + createRecap 구현
be/src/clients/ai/adapters/fallback-ai.adapter.ts               수정  createRecap 추가 (던진다 — §4-3)
be/src/clients/ai/ai.module.ts                                  수정  복기 타임아웃 주입
be/src/common/config/env.schema.ts                              수정  AI_RECAP_TIMEOUT_MS

be/src/modules/kbo-games/kbo-games.constants.ts                 수정  RESULT_SUMMARY_COLLECT_HOUR_KST
be/src/modules/kbo-games/result-summary-collect.worker.ts       신규  ★ 본체
be/src/modules/kbo-games/result-summary-collect.scheduler.ts    신규  cron 00:00 KST
be/src/modules/kbo-games/kbo-games.module.ts                    수정  provider 둘 + 머리말

be/src/clients/ai/adapters/http-ai.adapter.spec.ts              수정  recap 성공·502 · 일정 점수 파싱
be/src/modules/kbo-games/result-summary-collect.worker.spec.ts  신규  ★ 판정 분기 전부

docs/ai_api_contract.md                                                수정  §2-4 · §2-5 · §3 · §4-3   ┐
docs/api_convention.md                                                 수정  경로 표 한 줄              │
be/src/common/ai-content-types.ts                                      수정  주석 한 줄                │ §4-7
be/src/common/errors/codes.ts                                          수정  RESULT_SUMMARY_NOT_READY  │ 전부
be/src/modules/betting-events/betting-event-ai.service.ts               수정  주석                      │ 문장만
be/src/modules/betting-events/betting-event-ai.controller.ts            수정  Swagger 설명              │ 바뀐다
be/src/modules/betting-events/dto/betting-event-detail.response.dto.ts  수정  주석                      │ (동작
be/src/modules/betting-events/dto/result-summary.response.dto.ts        수정  주석                      │  변경
be/src/modules/betting-events/betting-event-ai.service.spec.ts          수정  주석                      │  없음)
be/test/betting-event-detail.e2e-spec.ts                                수정  주석                      ┘
```

### 4-1. 포트를 넓힌다 — 점수 두 칸

`ScheduleGame` 에 `awayScore: number | null` · `homeScore: number | null` 을 더하고,
`scheduleResponseSchema` 에 `away_score: z.number().nullable()` · `home_score` 를 더한다.
어댑터의 *"점수 두 칸은 받지 않는다"* 주석은 **지운다** — 유지하면 코드와 반대되는 설명이 된다.

`.nullish()` 가 아니라 `.nullable()` 이다. AI 의 `GameInfo` 는 두 칸을 **라우터가 명시로 채워**
항상 실어 보내므로, 키가 빠지면 그건 계약 위반이 맞다. `recent_form_a` 와 같은 판단이다.

기존 일정 수집 잡(-490)은 이 칸을 보지 않으므로 **건드리지 않는다.**

### 4-2. 포트에 `createRecap` 을 더한다

```ts
export interface CreateRecapParams {
  /** KST 달력 날짜 (`YYYY-MM-DD`) */
  gameDate: string;
  awayTeam: string;
  homeTeam: string;
  /** ⚠️ 필수다. AI 의 RecapRequest 가 int 로 받아 그대로 스크래퍼 /boxscore 에 넘긴다 */
  awayScore: number;
  homeScore: number;
}

export interface GameRecap {
  /** 3~5문장 한 문단. 화면은 문단 그대로 쓴다 */
  summary: string;
}
```

`POST /api/recap` → `{ summary: string }`. 실패는 `AiError` 로 던진다 — 기존 세 메서드와 같다.
**BE 가 문구를 판별하지 않는다.** AI 가 스크래퍼의 안내 문구 3종을 감지해 502 로 바꿔 준다(-499).

**호출이 두 번(일정 → 복기)인 것은 검토 끝에 그대로 두기로 한 것이다** (2026-09-11). 점수가
스크래퍼에서 나와 BE 를 거쳐 다시 스크래퍼로 돌아가지만, `/api/recap` 의 점수를 옵셔널로 바꾸면
AI 쪽 변경까지 묶여 지금 더 복잡해진다.

### 4-3. `FallbackAiAdapter.createRecap` 은 던진다

**이 어댑터에서 유일하게 던지는 메서드가 된다.** 클래스 머리말의 *"던지지 않는다"* 를 함께 고친다.

다른 셋과 판단이 갈리는 이유: 사전 정보는 "값 없음" 모양을 흉내낼 수 있고 일정은 `games: []` 가
휴식일과 같은 모양이지만, **복기에는 빈 모양이 없다.** `summary` 는 필수 문자열이라 무엇을 넣든
지어낸 문장이고, 그것이 `ai_contents` 에 **영구 저장된다** — `-499` 가 안내 문구를 502 로 바꾸는
이유를 어댑터가 되살리게 된다.

실제로는 **닿지 않는 경로다.** `fetchSchedule` 이 `games: []` 를 주므로 `AI_ADAPTER=fallback` 인
로컬에서 워커는 후보를 하나도 판정하지 못한다. 그래도 던져 두는 편이 조용히 거짓을 넣는 것보다 낫다.

### 4-4. 타임아웃 — `AI_RECAP_TIMEOUT_MS` (기본 70000)

기존 셋 중 어느 것도 재사용할 수 없다.

| | 값 | 왜 안 되나 |
|---|---|---|
| `AI_TIMEOUT_MS` | 15s | 챗봇용. 박스스코어+LLM 을 못 끝낸다 |
| `AI_SCHEDULE_TIMEOUT_MS` | 35s | 스크래핑 한 번짜리 |
| `AI_PREGAME_TIMEOUT_MS` | 60s | **AI 쪽 상한과 같다** — `recap.py` 가 `httpx` 30초짜리 호출을 **둘 연달아** 하므로 AI 자신의 최악이 60초다. 여기에 60초를 걸면 AI 가 502 를 돌려주기 직전에 BE 가 먼저 끊는다 |

70초면 AI 의 상한(60초) 바깥이라 **실패 원인이 타임아웃이 아니라 502 로 로그에 남는다.**
재시도가 없어 로그가 유일한 흔적이므로 이 구분에 값을 치를 이유가 있다.

### 4-5. 워커 — `result-summary-collect.worker.ts`

이름은 같은 모듈의 `schedule-collect` · `pregame-collect` 를 따른다 (AI 를 불러 저장하는 잡).

```ts
export interface ResultSummaryCollectResult {
  collected: number;  // 저장한 경기 수
  skipped: number;    // 안 끝났거나 · 점수가 없거나 · 일정에 없음 · 이미 있음
  failed: number;     // AI 호출·저장 실패
}
```

**후보 조회** — 이벤트가 붙어 있고, 어제 경기이고, 그 이벤트에 요약이 없는 경기.

```ts
where: {
  gameDate: kstCalendarDate(어제),
  bettingEventId: { not: null },
  // ⚠️ kbo_games.aiContents 가 아니다. RESULT_SUMMARY 는 eventId 로 매달리므로
  //    이벤트를 건너 봐야 한다 (S15P21A503-486 의 키 규약).
  bettingEvent: { aiContents: { none: { type: RESULT_SUMMARY_TYPE } } },
}
```

`status` 조건이 없다 — §3 의 이유다. **후보가 0건이면 AI 를 부르지 않고 끝낸다** (휴식일·비시즌에
스크래퍼를 깨우지 않는다).

**판정** — `fetchSchedule({ date: 어제 })` 한 번. 응답을 `"{away}|{home}"` 키의 `Map` 으로 만들고
후보마다 찾는다. 팀명은 양쪽 다 **스크래퍼 원본 그대로**라 정규화 없이 맞는다
(`kbo_games` 스키마 주석: *"BE 는 형식을 바꾸지 않는다"*).

일정 호출이 실패하면 **회차를 통째로 포기한다.** 경기마다 같은 실패를 반복할 이유가 없다 —
`event-creation.worker.ts` 가 관리자 계정이 없을 때 하는 것과 같은 모양이다.

**생성** — 경기마다 `try`/`catch` 로 격리하고 **순차로** 부른다. 자정에 하루치(최대 5경기)가 몰리는데
병렬로 던지면 AI 서버의 스크래퍼와 LLM 을 동시에 때린다. `P2002` 는 `skipped` 로 삼킨다
(사이에 낀 실행이 이미 넣었다 — 실패가 아니다). 저장 형태는 `pregame-collect` 와 같다.

```ts
data: {
  type: RESULT_SUMMARY_TYPE,
  eventId: game.bettingEventId,
  eventKey: game.bettingEventId,  // ⚠️ 파생 칸. 빠뜨리면 UNIQUE 가 무의미해진다
  // gameId 는 채우지 않는다 — 한 줄에 두 키를 다 채우면 DB 가 막지 못한다
  content: JSON.stringify(recap),  // { summary }
}
```

`content` 는 `resultSummaryContentSchema` 가 이미 정의한 `{ summary }` 모양이다.
**쓰기 직전에 그 스키마로 검증한다** — 읽는 쪽(-492)이 파싱에 실패하면 500 이 나는데, 그 줄은 한 번
쓰이고 끝나서 고칠 기회가 없다.

**시각 게이트를 두지 않는다.** 부팅 보충 실행은 있지만(§4-6) `pregame-collect` 의
`kstHour(now) < COLLECT_HOUR_KST` 같은 게이트가 필요 없다 — **대상이 "어제" 라 언제 불러도 이미
끝난 날이다.** 저쪽 게이트는 대상이 *오늘* 이라 정오 전에 받으면 전날 뉴스가 굳기 때문에 있었다.

### 4-6. 스케줄러 — cron + 부팅 보충 실행

`@Cron('0 0 * * *', { timeZone: 'Asia/Seoul', waitForCompletion: true, disabled: NODE_ENV === 'test' })`.
`disabled` 를 데코레이터에서 판정하는 이유(등록이 DI 보다 먼저다)는 기존 둘과 같다.

**같은 모듈의 다른 셋과 같은 모양이다** — cron + `onModuleInit` 보충 실행 + `isRunning` 중복 진입
차단 + `onModuleDestroy` 대기. 보충 실행을 `await` 하지 않는 것도 같다 (AI 서버가 안 떠 있으면
타임아웃을 부팅 경로에서 그대로 먹는다).

> **처음 계획은 보충 실행을 빼는 것이었고, 검토 끝에 넣는 쪽으로 바꿨다** (2026-09-11).
>
> 뺄 이유로 든 것은 *"보충 실행은 사실상 재시도다"* 였는데, 티켓이 재시도를 뺀 **이유**를 다시 보면
> *"대상이 어제 하루로 고정되고 일정 호출이 1회로 끝난다"* 이다. **보충 실행은 그 둘을 그대로
> 지킨다** — 대상도 어제, 일정 호출도 회차당 1회.
>
> *"개발 중 재기동마다 LLM 호출"* 도 과장이었다. 후보 조건이 **"요약 없는 경기"** 라 한 번 채워지면
> 그 뒤 재기동은 후보 0건으로 끝나고 **일정 API 조차 부르지 않는다** (§4-5). 사전 정보 수집(-504)이
> 보충 실행을 갖는 것과 정확히 같은 구조다.
>
> 반대로 **빼면 손해가 크다.** 재시도가 없는 상태에서 자정에 서버가 내려가 있으면 그날 요약이
> **영구히 없다.** 배포·재기동이 그 구멍을 메워 주는 편이 낫다.

### 4-7. 거짓말이 된 서술 정정

전부 *"요약은 정산된 이벤트에만 있다"* 를 전제한다. **동작은 안 바뀌고 문장만 바뀐다.**

티켓은 다섯 곳을 지목했지만, §7-4 결정에 따라 **저장소를 전수 조사했다**
(`RESULT_SUMMARY` · `result-summary` · `사후 요약` · `복기` · `정산` 교차 grep). **11파일**이다.

| # | 파일 | 지금 | 고칠 방향 |
|---|---|---|---|
| 1 | `docs/ai_api_contract.md` §2-4 "언제 부르나" | `game !== null AND status === 'SETTLED'` | `game !== null` 만. **FE 가 이걸 보고 구현한다** |
| 2 | 〃 §2-4 머리말·"경로를 나눈 이유" | "정산이 끝난 경기의" · "요약은 정산된 이벤트에만" | "경기가 끝난" |
| 3 | 〃 §2-4 실패 표·인용문 | "정산 전 · …" · "다음 주기에 다시 시도한다" | "경기 종료 전 · …" · **재시도하지 않는다** |
| 4 | 〃 §2-5 흐름도 | "(사후 요약은 `status === 'SETTLED'` 일 때만)" | 괄호를 뺀다 |
| 5 | 〃 §3 에러 표 | "정산 후 요약이 아직 없다" | "경기 종료 후 …" |
| 6 | 〃 **§4-3** ⊕ | "BE는 502를 받으면 저장하지 않고 **다음 주기에 재시도한다**" | 재시도하지 않는다 |
| 7 | **`docs/api_convention.md`** ⊕ | 경로 표 — "1.3 **정산 후** 요약 ‡" | "1.3 경기 요약 ‡" |
| 8 | `common/ai-content-types.ts` | `RESULT_SUMMARY_TYPE` — "정산 후 경기 복기" | "경기 종료 후 복기" |
| 9 | **`common/errors/codes.ts`** ⊕ | "**정산 전에는 이것이 정상 응답이다**", "아직 정산되지 않았거나" | 경기 종료 전 / 자정 생성 전 |
| 10 | `betting-event-ai.service.ts` 머리말·`getResultSummary`·본문 주석 | "워커가 `SETTLED` 인 이벤트에만 줄을 넣으므로 줄의 존재가 곧 정산 완료다" | **근거가 사라진 문장이다.** 정산 여부를 안 보는 결론은 여전히 맞지만(요약이 정산과 무관해졌으므로) 이유를 바꿔 적는다 |
| 11 | **`betting-event-ai.controller.ts`** ⊕ Swagger | `status === "SETTLED"` 일 때만 부른다 | #1 과 같은 방향 |
| 12 | `dto/betting-event-detail.response.dto.ts` | #4 와 같은 줄 | 〃 |
| 13 | **`dto/result-summary.response.dto.ts`** ⊕ | `@description` · 머리말 · "정산 후 경기 복기 응답" | 〃 |
| 14 | **`betting-event-ai.service.spec.ts`** ⊕ · **`test/betting-event-detail.e2e-spec.ts`** ⊕ | *"워커가 SETTLED 인 이벤트에만 줄을 넣으므로"* · "정산 전 경기를 열 때마다" | 근거 문장만 고친다. **`-492` 완료 기준 인용은 그대로 둔다** — 그 시점 티켓의 원문이고, 테스트가 검증하는 동작(`줄이 없으면 404`)은 안 바뀐다 |

---

## 5. 검증 — 단계 → 확인 방법

| 단계 | 확인 방법 |
|---|---|
| 1. 포트에 점수 두 칸이 실려 온다 | `http-ai.adapter.spec.ts` — `away_score: 5, home_score: 2` 가 `awayScore`·`homeScore` 로 나오고 `null` 은 `null` 로 나온다 |
| 2. `createRecap` 이 AI 를 올바로 부른다 | 같은 스펙 — 본문이 `game_date`·`away_team`·`home_team`·`away_score`·`home_score` snake_case 이고, 502 응답이 `AiError` 로 나온다 |
| 3. 후보를 어제·이벤트 연결·요약 없음으로 고른다 | 워커 스펙 — `findMany` 인자 단언 (`gameDate` 가 어제 UTC 자정, `bettingEvent.aiContents.none`) |
| 4. 후보 0건이면 AI 를 안 부른다 | 워커 스펙 — `fetchSchedule` 미호출 |
| 5. **안 끝난 경기를 건너뛴다** | 워커 스펙 — 일정이 `SCHEDULED` 로 오면 `createRecap` 미호출, `skipped: 1` |
| 6. **점수가 null 이면 건너뛴다** | 워커 스펙 — `awayScore: null` 인 `FINISHED` 경기에 `createRecap` 미호출. 🔴 0 으로 메우지 않는지가 이 티켓에서 제일 비싼 실수다 |
| 7. 일정에 없는 후보를 건너뛴다 | 워커 스펙 — 로그만 남고 저장 없음 |
| 8. 저장 형식이 맞다 | 워커 스펙 — `create` 인자에 `eventId`·`eventKey` 가 같은 값, `gameId` 없음, `content === '{"summary":"…"}'` |
| 9. 한 경기의 502 가 나머지를 막지 않는다 | 워커 스펙 — 3경기 중 2번째가 던져도 3번째가 저장되고 `collected: 2, failed: 1` |
| 10. 일정 호출 실패는 회차를 포기한다 | 워커 스펙 — `createRecap` 미호출, 예외가 스케줄러까지 올라간다 |
| 11. 이벤트당 한 번 | 워커 스펙 — `P2002` 가 `failed` 가 아니라 `skipped` 로 세어진다 (실행 중 최종 보장은 DB `@@unique`) |
| 12. MR 직전 | `pnpm lint` · `pnpm typecheck` **각각 한 번** · `pnpm test` (워커 스펙 추가라 대상이다) |
| 13. 모듈 경계 | `pnpm depcruise` — `modules/kbo-games` 가 `modules/betting-events` 를 부르지 않는지 |

**수동 확인(실제 요약 한 줄 눈으로 보기)은 하지 않는다.** `ai` + `kbo-scraper` 컨테이너와 실제 KBO
사이트 스크래핑이 필요하고, `AI_ADAPTER=fallback` 로컬에서는 후보가 0건이라 경로가 안 밟힌다.
그 확인은 -499 가 AI 쪽에서 이미 했다. **결과 문서에 "실행하지 못한 검증" 으로 명시한다.**

---

## 6. 하지 않을 것

- **`kbo_games.status` 를 끝난 경기에 대해 갱신하지 않는다.** 저녁에 끝난 경기가 `SCHEDULED` 로
  남는 것은 -490 쪽 구멍이다. 여기서 고치면 종료 판정이 두 곳으로 갈린다 — 별도 티켓.
- **`/api/recap` 의 점수를 옵셔널로 바꾸자고 AI 파트에 요청하지 않는다** (2026-09-11 결정).
  `routers/schedule.py` 의 `g["awayScore"]` 직접 인덱싱도 AI 파트 파일이라 손대지 않고 보고만 한다.
- **재시도·백오프·실패 기록 테이블을 만들지 않는다.** 필요해지면 별도 티켓.
- **정산 경로(`betting-events`)의 동작을 바꾸지 않는다.** 이 티켓이 그쪽에서 하는 일은 주석·Swagger
  문구 정정뿐이다.
- **`-492` 의 조회 API 동작을 바꾸지 않는다.** 정산 여부를 안 보는 지금 동작이 그대로 맞다.
- **이미 지난 날짜의 요약을 소급 생성하지 않는다.** 대상은 "어제" 하루뿐이다.
- **기존 계획·결과 문서(`docs/plan`·`docs/result` 의 -492 등)를 고치지 않는다.** 그 시점의 기록이다.
- 일정 수집(-490)·사전 정보 수집(-504)·이벤트 생성(-491) 워커의 동작을 바꾸지 않는다. 점수 두 칸은
  그 잡들이 보지 않는 값이다.

---

## 7. 열린 질문 — 2026-09-11 확정

| # | 질문 | 결정 |
|---|---|---|
| 1 | cron 을 00:00 이 아니라 01:00 로 늦출까 | **00:00 유지.** *"KBO 경기는 자정을 넘겨 끝나지 않는다"* 를 전제로 삼는다 (담당자 확정). 연장전 구멍은 실무상 발생하지 않는 것으로 본다 — 그래도 워커는 점수 `null` 을 건너뛰므로 만에 하나 걸려도 **틀린 요약이 저장되지는 않는다** |
| 2 | 부팅 보충 실행을 뺄까 | **넣는다** (§4-6). 초안은 빼는 쪽이었으나 담당자 지적으로 뒤집었다 — 후보 조건이 *"요약 없는 경기"* 라 사전 정보 수집(-504)과 같이 멱등이고, 대상·호출 횟수도 늘지 않는다 |
| 3 | `AI_RECAP_TIMEOUT_MS`(70초) 신설 | **신설한다** (§4-4) |
| 4 | 티켓 목록 밖의 정정 대상을 포함할까 | **포함한다.** *"문서 정합성을 최대한 챙기는 게 좋다"* — 범위를 티켓의 5곳이 아니라 **저장소 전수**로 넓힌다 (§4-7 개정) |

4번 결정에 따라 §4-7 을 전수 조사 결과로 다시 썼다. 티켓이 지목한 5곳 → **실제 11파일**이다.

---

> 계획 확정. 구현에 들어간다.

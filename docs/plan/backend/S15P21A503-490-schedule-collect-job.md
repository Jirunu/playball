# S15P21A503-490 — KBO 경기 일정 수집 잡 계획

## 1. 티켓

- 링크: [S15P21A503-490](https://ssafy.atlassian.net/browse/S15P21A503-490)
- 제목: **[BE] KBO 경기 일정 수집 잡**
- 브랜치: `feature/S15P21A503-490-schedule-collect-job` ← `develop` (`0d3d4716`)
- 담당: 이정태 · 레이블 `BE` · 우선순위 High · 스토리 포인트 **미지정**
- 상위 에픽: [S15P21A503-5](https://ssafy.atlassian.net/browse/S15P21A503-5) — [DEV] 1.1 관리자가 예측 주제를 생성할 수 있다.

**완료 기준 (티켓 원문)**

> 같은 날 여러 번 실행해도 경기가 중복되지 않는다. 취소된 경기가 상태로 구분된다.

**이슈 링크**

| 티켓 | 관계 | 상태 |
|---|---|---|
| [-488](https://ssafy.atlassian.net/browse/S15P21A503-488) KBO 경기 테이블 신설 | blocks 490 | **완료** (머지됨) |
| [-498](https://ssafy.atlassian.net/browse/S15P21A503-498) [AI] 경기 일정 조회 엔드포인트 | blocks 490 | 진행 중 — **코드는 `develop` 에 있다** |
| [-504](https://ssafy.atlassian.net/browse/S15P21A503-504) 사전 정보 수집 잡 | relates | **완료** (`@nestjs/schedule` · `clients/ai` 포트를 이 티켓이 그대로 쓴다) |
| [-491](https://ssafy.atlassian.net/browse/S15P21A503-491) 이벤트 생성 워커 | relates | 해야 할 일 |
| [-495](https://ssafy.atlassian.net/browse/S15P21A503-495) 취소 경기 조회 | relates | 해야 할 일 |

선행 둘의 산출물이 모두 `develop` 에 들어와 있어 **지금 착수할 수 있다.**

---

## 2. 왜 이 작업이 필요한가

KBO 자동 파이프라인은 셋으로 나뉜다.

```
매일 06시   일정 수집(-490)      kbo_games 에 오늘 경기를 넣는다     ← 이 티켓
매일 12시   사전 정보 수집(-504)  ai_contents 에 PRE_INFO 를 넣는다   ← 머지됨
경기 6h 전  이벤트 생성(-491)     온체인 이벤트를 만든다              ← 아직 없다
```

**`kbo_games` 에 줄을 넣는 코드가 저장소에 0줄이다.** 테이블(-488)도, 그것을 읽는 사전 정보
수집 잡(-504)도 이미 있는데, 정작 그 테이블을 채우는 주체가 없다. 지금 상태로는 -504 가 매일
정오에 돌아서 후보 0건을 세고 끝난다. 파이프라인의 **첫 칸이 이 티켓**이고, 이게 없으면
뒤의 -491·-492·-495 를 실제 데이터로 확인할 방법이 없다.

**06시인 이유는 뉴스가 아니라 리드타임이다.** -504 의 정오는 "선발 발표 기사가 정오에 뜬다"
는 데이터 사정이지만, 이쪽은 그냥 **그날 첫 경기(주말 낮경기 14시)의 이벤트 생성 시각(6시간
전 = 08시)보다 앞서야** 한다는 제약이다. 06시면 08시까지 두 시간이 남는다.

**부팅 보충 실행이 필요한 이유.** cron 은 서버가 06시에 내려가 있으면 그날 몫을 통째로 잃는다.
일정이 없으면 사전 정보도 이벤트도 없으므로 **그날 서비스가 통째로 빈다.** -504 가 쓴 부팅
보충 실행 패턴을 그대로 가져온다.

---

## 3. 현재 상태

### 3-1. 있는 것

| 자리 | 내용 |
|---|---|
| `be/prisma/schema.prisma` `KboGame` | 테이블 있음. `@@unique([gameDate, awayTeam, homeTeam])` — **멱등성의 근거** |
| `@app/shared` `KBO_GAME_STATUSES` | `['SCHEDULED', 'FINISHED', 'CANCELLED']` |
| `be/src/clients/ai/ai.port.ts` | `AiPort` · `AiError` · `AI_PORT` 토큰. 메서드는 `fetchPregameBrief` 하나 |
| `be/src/clients/ai/adapters/` | `HttpAiAdapter`(zod 검증) · `FallbackAiAdapter`(고정 응답) |
| `be/src/modules/kbo-games/` | `PregameCollectWorker` + `PregameCollectScheduler` + 상수 파일. **컨트롤러 없는 잡 전용 모듈** |
| `@nestjs/schedule` | `app.module.ts` 에 `ScheduleModule.forRoot()` 배선 완료 |
| `ai/.../routers/schedule.py` | `GET /api/schedule?date=YYYY-MM-DD` 구현됨 |

### 3-2. AI 응답 실물 (`ai/server/src/kbo_ai_server/models/schedule.py`)

```python
class GameInfo(BaseModel):
    away_team: str
    home_team: str
    starts_at: str | None = None   # "2026-09-11T18:30:00+09:00" 또는 null
    status: str                    # SCHEDULED | FINISHED | CANCELLED | (변환 실패 시 한글 원본)
    away_score: int | None = None
    home_score: int | None = None

class ScheduleResponse(BaseModel):
    date: str
    games: list[GameInfo]
```

- 휴식일은 `games: []`. **에러가 아니다.**
- 날짜 형식 오류 400, 스크래퍼 실패 502.
- `away_score`·`home_score` 는 **받아도 저장할 칸이 없다** — `KboGame` 에 점수 컬럼이 없다.
  이 티켓에서 컬럼을 만들지 않는다 (§6).

### 3-3. 없는 것 · 어긋난 것

| 문제 | 자리 |
|---|---|
| `AiPort` 에 일정 조회 메서드가 없다 | `ai.port.ts` |
| 일정 수집 워커·스케줄러가 없다 | `modules/kbo-games/` |
| `status` 문자열을 **검증하지 않고** 저장하면 한글이 DB 에 들어간다 | 새 워커 |
| `KboGame.status` 주석이 *"수집 잡이 변환해 넣는다"* — 변환 주체는 AI 다 | `schema.prisma` |
| -488 결과 문서가 *"변환은 -490 이 한다"* | `docs/result/backend/S15P21A503-488-kbo-game-table.md:136` |

---

## 4. 무엇을 할 것인가

### 4-1. `be/src/clients/ai/ai.port.ts` — 일정 조회 계약 추가

```ts
/** 일정 한 경기. 점수는 저장할 칸이 없어 포트에도 싣지 않는다. */
export interface ScheduleGame {
  awayTeam: string;
  homeTeam: string;
  /** KST ISO 8601. 취소·시각 미정이면 null */
  startsAt: Date | null;
  /** 검증 전 원문. KBO_GAME_STATUSES 밖의 값이 올 수 있다 */
  status: string;
}

export interface DailySchedule {
  /** 조회한 KST 달력 날짜 (YYYY-MM-DD) */
  date: string;
  games: ScheduleGame[];
}

fetchSchedule(params: { date: string }): Promise<DailySchedule>;
```

`status` 를 `KboGameStatus` 로 좁히지 **않는다.** 좁히면 AI 가 흘려보낸 한글이 타입 시스템
안에서 조용히 `KboGameStatus` 행세를 한다. 어댑터는 문자열로 넘기고 **워커가 검증한다.**

### 4-2. `adapters/http-ai.adapter.ts` — `fetchSchedule` 구현

- zod 스키마로 응답 검증. 어긋나면 `AiError` — `fetchPregameBrief` 와 같은 모양.
- `starts_at` 은 `z.string().nullable()` 로 받고 `new Date()` 로 변환. **`Invalid Date` 를
  검사한다** — 통과시키면 Prisma 가 던지거나 DB 에 이상한 값이 들어간다.
- 타임아웃은 새 env `AI_SCHEDULE_TIMEOUT_MS`(§4-5).

### 4-3. `adapters/fallback-ai.adapter.ts` — `fetchSchedule` 구현

**열린 질문 Q2.** 아래 §7 에서 정한다.

### 4-4. `modules/kbo-games/schedule-collect.worker.ts` (신규)

```
runOnce(now = new Date()):
  1. kstHour(now) < SCHEDULE_COLLECT_HOUR_KST 이면 즉시 반환   ← 부팅 보충 실행 게이트
  2. ai.fetchSchedule({ date: kstDateString(now) })
  3. 경기마다:
       a. status 가 KBO_GAME_STATUSES 밖이면  → 저장하지 않고 warn 로그       (skipped)
       b. startsAt 이 null 이면              → 열린 질문 Q1 의 결론대로 처리
       c. 그 외                              → upsert (gameDate, awayTeam, homeTeam)
  4. { collected, updated, skipped, failed } 반환
```

- **upsert 가 멱등성의 전부다.** `@@unique([gameDate, awayTeam, homeTeam])` 이 있으므로 같은
  날 몇 번을 돌려도 줄이 늘지 않는다 (완료 기준 ①).
- `update` 에서 갱신하는 칸은 `startsAt` 과 `status` 둘뿐이다. `bettingEventId` 는 인덱서
  소유라 **건드리지 않는다.**
- 한 경기의 실패가 나머지를 막지 않는다 — `PregameCollectWorker.collectOne` 과 같은 판단.

### 4-5. 배선 · 설정

| 파일 | 변경 |
|---|---|
| `kbo-games.constants.ts` | `SCHEDULE_COLLECT_HOUR_KST = 6` 추가 |
| `schedule-collect.scheduler.ts` (신규) | `PregameCollectScheduler` 와 같은 모양. `@Cron('0 6 * * *', Asia/Seoul)` + 부팅 보충 실행 |
| `kbo-games.module.ts` | 새 워커·스케줄러를 `providers` 에 추가 |
| `env.schema.ts` | `AI_SCHEDULE_TIMEOUT_MS` (기본 35000) |
| `be/.env.example` | 위 값 주석과 함께 기재 |
| `ai.module.ts` | `HttpAiAdapter` 에 새 타임아웃 전달 |

**왜 타임아웃 env 를 또 만드는가.** `AI_TIMEOUT_MS`(3초)로는 못 끝난다 — AI 가 kbo-scraper 를
부를 때 자기 쪽 `httpx` 타임아웃이 **30초**다. 그렇다고 `AI_PREGAME_TIMEOUT_MS`(60초, LLM 용)
를 재사용하면 이름이 거짓말이 되고, 나중에 한쪽을 조정할 때 다른 쪽이 딸려 움직인다.
기존 `AI_TIMEOUT_MS` / `AI_PREGAME_TIMEOUT_MS` 를 나눠 둔 것과 같은 이유다.

### 4-6. 어긋난 서술 두 곳 정정 (티켓이 명시적으로 지시)

1. `be/prisma/schema.prisma` — `KboGame.status` 주석
   *"스크래퍼의 한글 3종을 수집 잡이 변환해 넣는다"* → **AI 가 변환해 주고, 수집 잡은
   `KBO_GAME_STATUSES` 밖의 값을 걸러낸다**
2. `docs/result/backend/S15P21A503-488-kbo-game-table.md:136` — *"변환은 -490 이 한다"* →
   같은 취지로 수정하고, 2026-09-11 에 AI 로 옮겨진 결정이라는 것을 남긴다

---

## 5. 검증

| 단계 | 확인 방법 |
|---|---|
| 멱등성 (완료 기준 ①) | `schedule-collect.worker.spec.ts` — 같은 응답으로 `runOnce` 를 두 번 부르고 두 번 다 **같은 where 로 upsert** 가 불리는지 본다. `@@unique` 는 마이그레이션에 이미 있다 |
| 취소 구분 (완료 기준 ②) | 단위 테스트 — `status: 'CANCELLED'` 경기가 `CANCELLED` 로 저장된다 |
| 알 수 없는 상태 차단 | 단위 테스트 — `status: '서스펜디드'` 는 **저장 호출이 일어나지 않고** warn 이 남는다 |
| 시각 게이트 | 단위 테스트 — KST 05:59 는 AI 를 부르지 않고, 06:00 · 15:00 은 부른다 |
| 휴식일 | 단위 테스트 — `games: []` 는 실패가 아니라 `collected: 0` |
| AI 실패 | 단위 테스트 — `AiError` 가 나도 스케줄러가 다음 발화를 잃지 않는다 |
| HTTP 어댑터 | `http-ai.adapter.spec.ts` — 정상 응답 파싱 · 400/502 → `AiError` · 형식 불일치 → `AiError` |
| 전체 | MR 직전 `pnpm lint` · `pnpm typecheck` · `pnpm test` **각각 한 번** |

**실제 AI 서버에 붙여 보는 것은 검증 항목에 넣지 않는다.** `ai` 컨테이너와 kbo-scraper 가
같이 떠 있어야 하고, 그건 이 티켓이 통제하지 못하는 조건이다. 못 한 검증으로 결과 문서에
명시한다.

---

## 6. 하지 않을 것

- **점수 컬럼을 만들지 않는다.** AI 가 `away_score`·`home_score` 를 주지만 `KboGame` 에 칸이
  없다. 쓰는 화면이 아직 없어서 지금 넣으면 예상에 근거한 컬럼이 된다.
- **과거·미래 날짜를 수집하지 않는다.** 티켓은 "당일" 이다. 백필이 필요하면 별도 티켓.
- **이벤트를 만들지 않는다.** `bettingEventId` 는 -491 과 인덱서의 몫이다.
- **`FINISHED` 로 바뀐 경기의 이벤트를 정산하지 않는다.** 이 잡은 `kbo_games` 만 만진다.
- **AI 쪽 `_STATUS_KO_TO_EN` 을 고치지 않는다.** AI 파트 영역이다. 모르는 값이 흘러오는 것은
  BE 가 막고, 로그로 드러나면 그때 AI 티켓을 판다.
- **`pregame-collect.*` 를 리팩터링하지 않는다.** `kstHour`/`kstCalendarDate` 가 두 워커에
  중복되지만, 지금 공용 모듈로 빼면 남의 티켓 파일을 건드리게 된다. 결과 문서에 보고만 한다.

---

## 7. 열린 질문 — **2026-09-11 결정 완료**

세 건 모두 권장안으로 확정했다. 아래 표가 결론이고, 이어지는 절은 판단 근거다.

| 질문 | 결론 |
|---|---|
| Q1 `starts_at: null` | **A — 건너뛰되 이미 있는 줄은 상태만 갱신.** 스키마 변경 없음 |
| Q2 `FallbackAiAdapter` | **A — `games: []`** |
| Q3 더블헤더 경고 | **넣는다** |

### Q1. 취소 경기의 `starts_at: null` (티켓이 지목한 결정)

`KboGame.startsAt` 은 `NOT NULL` 인데 AI 는 시각이 없거나 형식이 어긋나면 `null` 을 준다.

| 안 | 내용 | 대가 |
|---|---|---|
| **A. 건너뛰되, 이미 있는 줄은 상태만 갱신** | `startsAt` 이 `null` 인 새 경기는 저장하지 않고 warn. **이미 그 키의 줄이 있으면 `status` 만 `updateMany`** 로 갱신한다 | 스키마 변경 없음. 사전 공지된 취소 경기는 DB 에 아예 없다 — 그런데 그건 이벤트를 만들 이유도 없는 경기다. **위험한 경우(이미 이벤트가 붙은 경기가 취소되는 것)는 갱신 경로가 잡는다** |
| B. `startsAt` 을 nullable 로 | 마이그레이션 + `KboGame.startsAt` 을 읽는 모든 곳이 `null` 을 다뤄야 한다 | -491·-495 가 아직 코드가 없어 지금이 제일 싸긴 하다. 하지만 **머지된 스키마 변경**이고, `startsAt` 은 -491 이 "6시간 전" 을 재는 기준이라 `null` 이면 어차피 이벤트를 못 만든다 — 넣어 두고 못 쓰는 칸이 된다 |
| C. 그냥 건너뛴다 | A 에서 갱신 경로를 뺀 것 | 가장 단순하지만, **이미 이벤트가 붙은 경기가 취소돼도 DB 가 `SCHEDULED` 로 남는다.** -495 가 찾아야 할 조합이 바로 그건데 만들어지지 않는다 |

→ **A 를 권한다.** 스키마를 건드리지 않으면서 완료 기준 ②("취소된 경기가 상태로 구분된다")를
실제로 위험한 경로에서 지킨다. B 는 `null` 인 `startsAt` 을 쓸 데가 없어서 값을 치른 만큼
돌려받지 못한다.

### Q2. `FallbackAiAdapter.fetchSchedule` 이 무엇을 돌려줄까

`AI_ADAPTER=fallback` 은 로컬 개발과 e2e 의 기본값이다.

| 안 | 내용 | 대가 |
|---|---|---|
| **A. 빈 일정 (`games: []`)** | 휴식일과 같은 모양 | 정직하다. 다만 로컬에서 `kbo_games` 가 영원히 비어 있어 -504·-491·-495 를 붙여 볼 수 없다 |
| B. 오늘 날짜의 고정 경기 2건 | 기존 `FallbackAiAdapter` 철학과 같은 방향 — *"여기서 던지면 로컬에서 `ai_contents` 에 아무것도 안 생겨 -182 를 붙여 볼 수 없다"* | 로컬 DB 에 가짜 팀명이 들어간다. 시드 스크립트가 할 일을 어댑터가 하는 셈 |

→ **A 를 권한다.** B 의 편의는 시드로 해결하는 것이 맞고, 어댑터가 없는 경기를 만들어 내면
로컬에서 본 것이 실제와 다르다. 다만 기존 어댑터 주석이 B 쪽 논리라 갈릴 수 있어 물어본다.

### Q3. 더블헤더 경고를 이 티켓에서 넣을까

-488 결과 문서가 남긴 제안이다 — *"-490 이 같은 키를 두 번 만나면 경고를 남기게 하면
[더블헤더 충돌이] 드러난다"*. 한 응답 안에 같은 `(awayTeam, homeTeam)` 이 두 번 오면 warn 을
남기는 4줄이다.

→ **넣는 쪽을 권한다.** 유니크 키가 조용히 삼키는 실패라 로그가 유일한 신호이고, 비용이 4줄
이다. 다만 티켓이 요구한 것은 아니라 물어본다.

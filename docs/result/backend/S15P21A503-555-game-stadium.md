# S15P21A503-555 — 목록 응답에 경기장 노출 (결과)

| 항목 | 내용 |
|---|---|
| 티켓 | [S15P21A503-555](https://ssafy.atlassian.net/browse/S15P21A503-555) — **[BE] 목록 응답에 경기장 노출** |
| 상위 에픽 | [S15P21A503-84](https://ssafy.atlassian.net/browse/S15P21A503-84) `[DEV] 1.2 사용자가 배팅 목록을 조회한다.` |
| 브랜치 | `feature/S15P21A503-555-game-stadium` ← `develop` (`d4c66c7`) |
| 계획서 | [S15P21A503-555-game-stadium.md](../../plan/backend/S15P21A503-555-game-stadium.md) |
| 결과 요약 | `kbo_games` 에 `stadium` 컬럼을 더하고, 일정 수집 워커가 AI 가 준 **구장 정식명**을 채우고, 목록·상세 응답의 `game` 에 실어 내보낸다. **FE 는 한 줄도 안 건드렸다.** 실물 스크래퍼 → AI → DB → API 전 구간을 수동으로 흘려 확인했다 (§4-3-b) |

---

## 0. 개념 정리

이 문서에 계속 나오는 말부터 잡는다.

| 말 | 뜻 |
|---|---|
| **`kbo_games`** | KBO 경기 한 줄. **베팅 이벤트보다 먼저 존재한다** — 일정을 받아 자동으로 이벤트가 되므로, 이벤트가 없는 동안 경기를 담을 자리가 필요하다 |
| **일정 수집 워커** | 매일 KST 06시에 AI 서버의 `GET /api/schedule` 을 한 번 불러 그날 경기를 `kbo_games` 에 넣는 잡 (S15P21A503-490) |
| **`game` 칸** | 베팅 이벤트 응답에 붙는 경기 정보 블록. **`null` 이면 관리자가 손으로 만든 이벤트**다 (S15P21A503-492·553) |
| **축약명 / 정식명** | `"대전"` / `"한화생명 볼파크"`. 스크래퍼는 축약명을 긁고, **정식명 변환은 AI 서버가 한다** (S15P21A503-550) |
| **어댑터(adapter)** | 외부 서버 호출을 도메인 모양으로 눕히는 경계 계층. `http` 는 실제 AI 서버, `fallback` 은 AI 없이 도는 로컬용 |

---

## 1. 왜 이 작업이 필요했나

FE 는 목록 카드에 경기 일시 옆으로 **경기장 한 줄**을 이미 그려 놓았는데, 그 값이 서버에 없어서 **프론트가 표를 하나 들고 직접 지어내고 있었다.**

```ts
// fe/src/features/betting-events/adapters/mockEventSeeds.ts:144
const HOME_VENUES: Record<string, string> = {
  'LG 트윈스': '잠실 야구장',
  '한화 이글스': '대전 한화생명 볼파크',
  // … 10개
}
```

**홈 팀으로 구장을 추론하는 표는 언젠가 틀린다.** 제2구장(울산·포항·청주) 편성, 중립 경기, 구장 개명이 전부 이 표를 조용히 어긋나게 하고, 화면은 에러 없이 **틀린 구장**을 띄운다.

값을 만드는 쪽은 이미 끝나 있었다. -550 이 `GET /api/schedule` 응답에 `stadium` 을 정식명으로 넣었고, **BE 는 그 칸을 받아서 버리고 있었다.**

---

## 2. 구조 — 무엇이 어디에 생겼나

값이 지나가는 길 다섯 곳이 끊겨 있었고, 그 다섯을 이었다.

```
kbo-scraper (축약명 "대전")
      │
      ▼
ai/server  routers/schedule.py  _STADIUM_ABBR_TO_FULL     ← -550. 손대지 않았다
      │    stadium: "한화생명 볼파크"
      ▼
be  clients/ai/adapters/http-ai.adapter.ts                ① 스키마에 칸 추가 + 정규화
      │
      ▼
be  clients/ai/ai.port.ts  ScheduleGame                   ② 포트 타입에 칸 추가
      │
      ▼
be  modules/kbo-games/schedule-collect.worker.ts          ③ upsert 가 저장
      │
      ▼
be  kbo_games.stadium  (VARCHAR(50) NULL)                 ④ 마이그레이션
      │
      ▼
be  modules/betting-events/betting-events.service.ts      ⑤ 목록·상세가 함께 싣는다
      │    → game.stadium
      ▼
fe  (아직 안 읽는다 — §5-1)
```

### 바뀐 파일

| 파일 | 무엇이 |
|---|---|
| `be/prisma/schema.prisma` | `KboGame.stadium String? @db.VarChar(50)` |
| `be/prisma/migrations/20260914072552_kbo_game_stadium/` | **신규** — `ALTER TABLE ... ADD COLUMN` 한 줄 |
| `be/src/clients/ai/ai.port.ts` | `ScheduleGame.stadium: string \| null` |
| `be/src/clients/ai/adapters/http-ai.adapter.ts` | zod 스키마에 `.nullish()`, 변환에 `\|\| null` |
| `be/src/modules/kbo-games/schedule-collect.worker.ts` | `upsert` 의 `create`·`update` |
| `be/src/modules/betting-events/betting-events.service.ts` | `GameRow` · 목록 `select` · 상세 `select` · `toGameDto` |
| `be/src/modules/betting-events/dto/betting-event-detail.response.dto.ts` | `BettingEventGameDto.stadium` |
| `docs/ai_api_contract.md` | §2-5 의 `game` 예시·필드 표 |
| 테스트 6개 | §4 |

**목록 DTO(`betting-events-page.response.dto.ts`)는 안 고쳤다** — `BettingEventGameDto` 를 그대로 재사용하므로 한 곳만 고치면 둘 다 바뀐다.

---

## 3. 코드 — 무엇을 왜 그렇게 썼나

### 3-1. 컬럼은 nullable 이다

```prisma
stadium  String? @db.VarChar(50)
```

```sql
-- 20260914072552_kbo_game_stadium/migration.sql
ALTER TABLE "kbo_games" ADD COLUMN     "stadium" VARCHAR(50);
```

`NOT NULL` 이 없는 것이 핵심이다. **두 구간에서 값이 없다.**

1. AI 가 이 칸을 주지 않던 시절의 이미지가 도는 구간 (§3-2)
2. **이 컬럼이 생기기 전에 쌓인 기존 행 전부** — 개발 DB 기준 10행이 그렇다

과거분 backfill 은 티켓 범위 밖이다. 목록 카드는 최근 경기가 위로 오므로 화면에 보이는 범위는 다음 수집부터 채워진다.

`VarChar(50)` 은 팀명 두 칸과 맞춘 값이다. 현재 가장 긴 정식명이 `"광주-기아 챔피언스필드"`(12자)라 여유가 크다.

### 3-2. 🔴 여기가 이 티켓에서 가장 헷갈리는 자리다 — `.nullish()` 와 `|| null` 은 **다른 문제를 푼다**

둘을 하나로 착각하기 쉬워서 따로 적는다.

| 실제로 오는 값 | 언제 | `.nullable()` 로 통과? | 해결하는 것 |
|---|---|---|---|
| `{ }` — 키가 **아예 없음** | 550 이전 AI 이미지 | ❌ **터진다** | `.nullish()` |
| `{ "stadium": "" }` — **빈 문자열** | 스크래퍼가 빈 셀을 읽음 | ✅ 통과한다 | `\|\| null` |

**`.nullable()` 은 키를 optional 로 만들지 않는다.** *"키는 있어야 하고 그 값이 `null` 이어도 된다"* 는 뜻이다. 이름만 보면 반대로 읽히는 자리다.

#### (1) `.nullish()` — 키가 아예 없는 경우

```ts
stadium: z.string().nullish(),
```

지금 AI 는 `stadium: str` 필수라 **항상 보낸다.** 그런데도 키 없는 경우를 받아 주는 것은 **옛 이미지가 도는 경로가 둘 남아 있기** 때문이다.

- **롤백** — `infra/deploy/deploy-compose.sh:157-166` 이 healthcheck 실패 시 `old_ai_image` 로 되돌린다
- **로컬** — `AI_ADAPTER=http` 인데 옛 `ai` 컨테이너를 띄운 경우

zod 의 객체 검사는 **응답 전체를 한 번에** 본다. `.nullable()` 로 막았다면 구장 키 하나 때문에 `parse` 가 던지고 → 워커가 예외를 삼키지 않으므로 → **그날 일정 수집 전체가 죽는다.** 경기 하나가 빠지는 게 아니라 그날 베팅 이벤트가 하나도 안 생긴다. `status` 를 `z.enum(KBO_GAME_STATUSES)` 로 좁히지 않은 것과 같은 판단이다.

> 같은 파일의 `starts_at`·`away_score`·`home_score` 가 `.nullable()` 인 것과 모순이 아니다. 그 셋은 **AI 가 비워서라도 항상 보내기로 한 칸**이라 키가 빠지면 계약 위반이 맞다.

#### (2) `|| null` — 값이 빈 문자열인 경우

```ts
stadium: game.stadium || null,
```

`??` 가 아니라 `||` 다. 스크래퍼가 구장 셀을 이렇게 읽는다.

```python
# ai/kbo-scraper/schedule_server.py:130
stadium = tds[offset + 6].get_text(strip=True)   # 셀이 비면 None 이 아니라 ""
```

`""` 는 AI 의 변환표에도 없으니 `.get(abbr, abbr)` 로 그대로 BE 까지 온다. **키는 있으므로 `.nullish()` 가 잡아 주는 경우가 아니다.** 그대로 저장하면 "구장 없음" 이 `NULL` 과 `''` 두 모양으로 갈려 한쪽이 `IS NULL` 에서 빠진다.

이건 티켓이 금지한 *"형식을 검사하거나 고치는 것"* 이 아니다 — 구장명 자체는 손대지 않고, **"없음" 의 표현만 하나로 모은다.**

경계에서 한 번 눕히므로 **포트 아래쪽은 `string | null` 두 가지만 본다.** 같은 파일의 `toStartsAt()` 이 파싱 실패를 `null` 로 눕히는 것과 같은 패턴이다.

### 3-3. 🔴 `update` 에 조건이 붙은 이유

```ts
update: {
  startsAt: game.startsAt,
  status: game.status,
  ...(game.stadium === null ? {} : { stadium: game.stadium }),
},
```

**두 실패를 동시에 피하는 모양이다.**

| 만약 | 그러면 |
|---|---|
| `update` 에 **아예 안 넣으면** | 이 컬럼이 생기기 전부터 있던 **오늘 경기 줄은 영영 `null`** 이다. 수집은 하루 한 번이고, 같은 날 두 번째 실행부터는 전부 update 경로다 |
| **무조건 덮어쓰면** | AI 가 잠깐 옛 이미지로 돌아갔을 때 **이미 잘 들어가 있던 구장이 지워진다** (§3-2 (1)) |

`create` 는 조건이 없다 — 어차피 없던 줄이라 `null` 로 만들어도 잃을 값이 없다.

**취소 경로(`updateMany`)에는 넣지 않았다.** 그 경로는 `startsAt` 이 없는 경기(취소·시각 미정) 전용이고 `data: { status }` 하나만 갱신한다. 거기 닿는 줄은 이미 `create` 로 만들어진 줄이라 구장이 채워져 있다. 넣으면 저장 지점이 셋이 되는데 얻는 것이 없다.

### 3-4. 응답은 손대지 않고 그대로 싣는다

```ts
// toGameDto
stadium: game.stadium,
```

팀명과 같은 규칙이다. 변환표를 BE 에 두면 구장 개명·신설 때 두 곳이 어긋난다.

**변환표에 없는 구장은 축약명이 그대로 나간다.** 울산에서 경기가 열리면 화면에 `"울산"` 이 뜬다 — 빈칸도 에러도 아니다. 정식명을 띄우고 싶어지면 **AI 쪽 표에 한 줄 더하면 되고 BE 코드는 안 바뀐다.**

`GameRow` 와 두 `select` 는 목록·상세가 같은 칸을 고르도록 함께 늘렸다(6칸 → 7칸). 갈라지면 e2e 가 잡는다(§4-2).

---

## 4. 검증 결과

### 4-1. 마이그레이션 — 실제 DB

```
$ pnpm migrate --name kbo_game_stadium
Applying migration `20260914072552_kbo_game_stadium`
Your database is now in sync with your schema.

$ SELECT COUNT(*) AS total, COUNT(stadium) AS with_stadium FROM kbo_games;
 total | with_stadium
-------+--------------
    10 |            0
```

기존 10행이 전부 `null` 로 남고 조회가 깨지지 않는다 — **완료 기준 ④**.

### 4-2. 테스트

| 스위트 | 더한 것 |
|---|---|
| `schedule-collect.worker.spec.ts` | 구장을 그대로 넣는가 · **값이 없으면 `update` 에 키를 안 넣는가** · 구장이 없어도 경기가 저장되는가 |
| `http-ai.adapter.spec.ts` | `it.each` 3케이스 — **키 누락 · `null` · 빈 문자열**이 모두 `null` 로 눕고 **응답을 버리지 않는가** |
| `schedule-collect.integration-spec.ts` (실 DB) | 구장이 실제 컬럼에 저장되는가 · **`null` 로 만든 줄이 나중에 채워지는가** · **AI 가 빠뜨려도 저장된 값이 안 지워지는가** |
| `betting-events-list.e2e-spec.ts` | seed 에 구장을 넣고 목록 응답에서 확인 |
| `betting-event-detail.e2e-spec.ts` | `DetailGame` 타입·seed·정확 일치 단언 |

**기존 테스트 둘은 단언을 갱신했다** — 지우지 않았다.

- `schedule-collect.worker.spec.ts` 의 *"갱신은 `startsAt`·`status` 만 건드린다"* → *"…·`stadium` 만"*
- `betting-events.service.spec.ts` 의 *"경기 6칸을 상세와 같게 요청한다"* → *"7칸"*

**목록·상세가 같은 값인지는 새 테스트를 안 썼다.** `betting-event-detail.e2e-spec.ts` 의 *"목록 응답에도 같은 모양으로 실린다"* 가 두 응답을 **깊은 비교**하므로 칸이 늘면 자동으로 잠긴다 (-553 이 그러라고 만든 테스트다).

### 4-3. 실행 결과

```
pnpm --filter be test       Test Suites: 61 passed, 61 total
                            Tests:       1254 passed, 1254 total

pnpm --filter be test:e2e   Test Suites: 3 skipped, 44 passed, 44 of 47 total
                            Tests:       29 skipped, 6 todo, 819 passed, 854 total

pnpm lint                   packages/shared · be · fe  모두 Done
pnpm typecheck              packages/shared · contracts · be · fe  모두 Done
```

e2e 의 **3 skipped 는 이 작업 전부터 그랬다** — 변경 전 실행에서도 같은 수였다.

### 4-3-b. 수동 검증 — 실물 스택을 통째로 흘려 봤다 (2026-09-14 KST 16:40~16:55)

자동 테스트는 AI 응답을 목으로 넣는다. **진짜 스크래퍼가 긁은 구장명이 화면 응답까지 오는지**는
그걸로 안 보여서 전 구간을 실제로 돌렸다.

| 구간 | 실물인가 |
|---|---|
| `kbo-scraper` (8020) — koreabaseball.com Selenium 스크래핑 | ✅ 실물 |
| `ai/server` (8000) `GET /api/schedule` | ✅ 실물 |
| BE `HttpAiAdapter` (`AI_ADAPTER=http`) | ✅ 실물 — **`be/.env` 는 고치지 않고 셸 환경변수로 덮었다** |
| BE `ScheduleCollectWorker` · `EventCreationWorker` | ✅ 실물 |
| 개발 DB(5442) · 로컬 체인(8545) · 인덱서 | ✅ 실물 |
| **`now`** | ⚠️ **주입** — 두 워커가 `runOnce(now)` 로 열어 둔 테스트용 인자 |

**시스템 시계를 옮기지 않은 이유**는 이 장비가 도메인 가입된 Windows Enterprise 라서다 —
시계를 몇 시간 틀면 Kerberos 인증과 TLS 검증이 함께 흔들린다. 대신 `now` 하나만 주입했고,
스크립트는 **스크래치패드(저장소 밖)** 에 두었다. 검증에서 빠지는 것은 cron·부팅 보충 실행
배선 하나인데, 그건 [-491](./S15P21A503-491-event-creation-worker.md) · -504 가 이미 확인했고
이 티켓이 건드리지 않은 부분이다.

#### ① 스크래퍼 → AI — 정식명 변환 4/4

`GET /schedule/2026-09-15` 의 축약명이 `GET /api/schedule?date=2026-09-15` 에서 이렇게 나왔다.

| 스크래퍼 | → AI |
|---|---|
| 대구 | 대구삼성라이온즈파크 |
| 문학 | 인천SSG랜더스필드 |
| 창원 | 창원NC파크 |
| 대전 | **한화생명 볼파크** |

> 중간에 한글이 깨져 보여 AI 버그를 의심했는데 **`curl | python` 파이프가 cp949 로 읽은 탓**이었다.
> 코드포인트로 확인하니 데이터는 멀쩡했다. Windows 콘솔에서 확인할 때 걸리는 함정이다.

#### ② 수집 — `create` 와 `update` 두 경로를 다 봤다

| 경로 | 대상 | 결과 |
|---|---|---|
| **`create`** | 09-15 (새 경기 4건) | 4줄 생성 · 구장 4/4 정식명 |
| **`update`** | 09-11 · 09-13 (이미 있던 8줄, `stadium` 이 전부 `NULL`) | **8줄이 정식명으로 채워짐** |

`update` 쪽이 §3-3 에서 판단이 가장 갈렸던 자리다. 이 경로가 없으면 컬럼이 생기기 전부터
있던 줄은 영영 `null` 로 남는다 — **실제로 그 8줄이 채워지는 것을 확인했다.**

#### ③ 목록·상세 응답

```
 id  game.stadium           away  home  part  myBetPlaced
 18  대구삼성라이온즈파크      LG    삼성    1    null(비로그인) / true(user01)
 16  한화생명 볼파크          NC    한화    0    null / false
  2  null                   삼성   KIA    1    null / true      ← 수집 전 기존 행
  8  game: null             -     -      1    null / true      ← 수동 생성 이벤트
```

- **비로그인 200** · 완료 기준 ④ 의 `game: null`(수동 생성)과 `stadium: null`(기존 행)이 **둘 다 안 깨진다**
- `GET /betting-events/18` 의 `game` 블록이 목록 항목과 **깊은 비교로 동일**
- FE 요청 5건(`poolShareBp`·`myBetPlaced`·**경기장**·홈/원정·`participantCount`)이 **id=18 한 항목에 전부** 실린다

#### ④ 뒷정리

이번 회차가 만든 것만 지웠다 — `kbo_games` 09-15 4줄 · 대기 줄 4건 · `ai_contents` 4건 ·
`indexer_cursors`. `betting_events`(13) · `kbo_games`(10) · 대기 줄(11)이 검증 전 수치로
돌아온 것을 확인했다. 띄운 서버 넷(스크래퍼·AI·체인·BE)은 전부 내렸다.

**09-11 · 09-13 의 `stadium` 8줄은 지우지 않고 남겼다.** 실제 수집 경로가 채운 참값이고,
지우면 개발 DB 가 오히려 덜 정확해진다. 같은 수집으로 그 줄들의 `status` 가
`SCHEDULED` → `FINISHED` 로 바뀐 것도 사실에 맞는 값이라 그대로 뒀다.

### 4-4. 작업 중 걸린 것 하나 (내 변경과 무관)

첫 테스트 실행에서 `health.controller.spec.ts` 가 `Cannot find module '@nestjs/throttler'` 로 떨어졌다. **develop 29커밋을 당기고 `pnpm install` 을 안 한 탓**이고(S15P21A503-483 이 의존성을 더했다), 설치 후 사라졌다.

### 4-5. 완료 기준 대조

| 티켓 완료 기준 | |
|---|---|
| `kbo_games.stadium` 컬럼이 생겼고 수집 워커가 채운다 | ✅ 마이그레이션 + 실 DB 통합 테스트 |
| 목록·상세의 `game` 에 `stadium` 이 실린다 (없으면 `null`) | ✅ e2e 둘. 깊은 비교로 두 응답이 같은 것도 잠겨 있다 |
| AI 가 필드를 주지 않아도 수집 워커가 죽지 않는다 | ✅ 어댑터 spec 3케이스 |
| 기존 행은 `null` 로 남고 조회가 깨지지 않는다 | ✅ §4-1 + e2e 200 |

---

## 5. 아직 안 끝난 것 / 남은 위험

### 5-1. 🔴 FE 는 아직 `game` 을 읽지 않는다 — 화면에는 안 뜬다

**BE 는 다 됐고, 카드에 뜨는 것은 프론트가 파서를 고친 뒤다.**

FE 파서는 경기장을 **최상위 `venue`** 로 읽고 있고, `game` 블록은 아직 아예 안 읽는다.

```ts
// fe/src/features/betting-events/api/publicBettingEventsApi.ts:114
if (typeof value.venue === 'string') event.venue = value.venue
//    ↑ 서버는 이 키를 주지 않는다. 목업 표만 지우면 카드가 빈칸이 된다
```

**그래도 `game.stadium` 으로 간 이유 셋** (계획서 §6-1 에서 확인받은 판단).

1. 티켓이 그렇게 지정했다
2. **FE 작업이 이 티켓 때문에 새로 생기는 게 아니다.** -553 결과 문서 §5-1 이 *"FE 는 아직 `game` 을 읽지 않는다"* 를 이미 남은 일로 적어 뒀다. 홈/원정 표시를 켜려면 어차피 같은 곳을 고쳐야 하고, 그때 `stadium` 이 같이 온다
3. 최상위 `venue` 로도 내보내면 **같은 사실이 응답 두 군데**에 생긴다

### 5-2. ⚠️ 기존 경기는 붙여 봐도 전부 `null` 이다

FE 가 파서를 고치고 붙여 보면 **개발 DB 의 경기 10건은 전부 `stadium: null`** 이다(§4-1). 반영 누락이 아니라 §3-1 의 설계다. **일정 수집이 새로 돈 경기부터** 값이 붙는다.

이걸 모르면 *"반영이 안 된 것 같다"* 로 읽기 쉬운 자리다.

### 5-3. 🔴 이 검증에서 드러난 **로컬 체인 함정의 2차 증상** (555 밖 · 미해결)

수동 검증 중 **인덱서가 멈췄다.** 555 와 무관하지만 다음 사람이 같은 자리에서 막히므로 적는다.

```
Unique constraint failed on the fields: (`bettingEventId`)
  be/src/indexer/handlers/event-created.ts:161
```

```
betting_events.chainEventId 1~8   ← 이전 로컬 체인 회차가 남긴 값
로컬 체인을 다시 띄우면 블록 0 부터 → PredictionMarket 의 eventId 도 1,2,3,4 로 되감김
  → 인덱서가 chainEventId=1 로 upsert → 기존 이벤트(id=14)를 집는다
  → kbo_games(32).bettingEventId = 14 로 쓰려는데 kbo_games(17) 이 이미 14 를 들고 있다
  → bettingEventId 는 @unique → P2002 → 트랜잭션 롤백 → 커서가 전진하지 않는다
```

**[`infra/README.md`](../../../infra/README.md) 와 -491 결과 문서에 적힌 "커서를 지운다" 로는 안 풀린다.**
커서를 지워도 **온체인 ID 자체가 겹치기** 때문이다. 컨트랙트 주소가 결정론적이라 재배포해도
같은 주소가 나와 커서 키(`chainId:address`)까지 그대로인 것이 겹침을 완성한다.

증상은 커서 함정과 똑같다 — *"트랜잭션은 성공했는데 `betting_events` 줄이 안 생긴다"*. 다만
이번에는 **에러 로그가 남는다**(조용히 멈추는 커서 함정과 다른 점).

회피법은 하나뿐이었다 — **이전 회차가 만든 이벤트를 지우거나, 이미 결합이 끝난 경기만 쓰는 것.**
이 검증은 뒤쪽을 택했다(09-11·09-13 재수집). 자동 감지는
[S15P21A503-65](https://ssafy.atlassian.net/browse/S15P21A503-65) 가 맡는 범위로 보이고,
**이 티켓에서는 고치지 않았다.**

### 5-4. AI 배포 상태를 확인하지 못했다

`stadium` 을 주는 것은 -550 이 배포된 AI 서버다. **서버에서 실제로 돌고 있는 이미지 태그를 확인할 수단이 없었다**(EC2 접근 없음).

저장소 설정으로 확인한 것까지만 적는다 — AI 스택은 dev/prod 공용이고(`infra/CI-CD.md:14,77`), `ai/server/` 변경이 develop 에 들어가면 AI CI → CD 가 자동으로 돈다(`CI-CD.md:404,444`). -550 은 `ai/server/` 를 고쳤으므로 트리거 조건에 걸린다. **다만 CD 가 실제로 성공했는지는 확인되지 않았다.**

확인이 필요하면 서버에서 한 줄이면 된다.

```bash
docker compose -p pred-block-ai ps -q ai | xargs -r docker inspect --format '{{.Config.Image}}'
```

### 5-5. 보고만 하고 고치지 않은 것

**`docs/ai_api_contract.md` §2-5 의 *"목록 응답은 바뀌지 않는다"* 가 낡았다.** -553 이 목록에도 `game` 을 실으면서 틀린 서술이 됐는데 그 티켓 범위에서 남았다. 이번 변경과 직접 연결되지 않아 **건드리지 않았다** (필드 표와 예시 JSON 에 `stadium` 을 더하는 것만 했다).

### 5-6. 제2구장은 축약명으로 나간다

-550 의 변환표는 실측된 9개뿐이라 울산·포항·청주 편성 시 축약명이 그대로 뜬다. **BE 가 고칠 일이 아니다** — AI 쪽 표에 줄을 더하는 후속이고, 그러면 BE 코드 변경 없이 정식명으로 바뀐다.

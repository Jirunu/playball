# [S15P21A503-555] 목록 응답에 경기장 노출 — 계획서

| | |
|---|---|
| 티켓 | [S15P21A503-555](https://ssafy.atlassian.net/browse/S15P21A503-555) `[BE] 목록 응답에 경기장 노출` |
| 상위 에픽 | [S15P21A503-84](https://ssafy.atlassian.net/browse/S15P21A503-84) `[DEV] 1.2 사용자가 배팅 목록을 조회한다.` |
| 브랜치 | `feature/S15P21A503-555-game-stadium` (develop `d4c66c7` 기준) |
| 담당 | 조은진 (BE) |
| 관련 | [S15P21A503-550](https://ssafy.atlassian.net/browse/S15P21A503-550) `[AI] /api/schedule 응답에 구장 정식명 추가` (**완료**) · [S15P21A503-553](https://ssafy.atlassian.net/browse/S15P21A503-553) `[BE] 이벤트 목록 응답에 카드 표시용 칸 추가` (완료, `game` 칸을 만든 티켓) · [S15P21A503-528](https://ssafy.atlassian.net/browse/S15P21A503-528) `[FE] 이벤트 목록 카드 개편` (완료) |

**완료 기준** (티켓 원문)

- `kbo_games.stadium` 컬럼이 생겼고 수집 워커가 채운다
- 목록·상세의 `game` 에 `stadium` 이 실린다 (없으면 `null`)
- AI 가 필드를 주지 않아도 수집 워커가 죽지 않는다
- 기존 행은 `null` 로 남고 조회가 깨지지 않는다

---

## 1. 왜 이 작업이 필요한가

FE 가 목록 카드에 경기 일시 옆으로 **경기장 한 줄**을 이미 그려 놓았다. 그런데 그 값이 서버에 없어서 지금은 **프론트가 표를 하나 들고 직접 지어내고 있다.**

```ts
// fe/src/features/betting-events/adapters/mockEventSeeds.ts:144
const HOME_VENUES: Record<string, string> = {
  'LG 트윈스': '잠실 야구장',
  '한화 이글스': '대전 한화생명 볼파크',
  // … 10개
}
```

주석도 그렇게 적혀 있다 — *"🔴 서버에 경기장 칸이 없어 목업이 대신 만든다. BE 요청 문서에 넣어 두었고, 필드가 오면 이 표를 지운다."*

**홈 팀으로 구장을 추론하는 표는 언젠가 틀린다.** 제2구장(울산·포항·청주) 편성, 중립 경기, 구장 개명이 전부 이 표를 조용히 어긋나게 한다 — 화면은 에러 없이 **틀린 구장**을 띄운다. 서버가 KBO 가 말한 값을 그대로 실어 주면 그 표가 없어진다.

그 값을 만드는 쪽은 이미 끝났다. -550 이 `GET /api/schedule` 응답에 `stadium` 을 정식명으로 넣었고(`"대전"` → `"한화생명 볼파크"`), 지금 BE 는 **그 칸을 받아서 버리고 있다.** 이 티켓은 버리지 않고 저장해서 내보내는 일이다.

---

## 2. 현재 상태

### 2-1. 값이 지나가는 길

```
kbo-scraper (축약명 "대전")
      │
      ▼
ai/server  routers/schedule.py  _STADIUM_ABBR_TO_FULL   ← -550 이 만든 변환표
      │    stadium: "한화생명 볼파크"
      ▼
be  http-ai.adapter.ts  scheduleResponseSchema          ← ❌ 여기서 버린다 (스키마에 없음)
      │
      ▼
be  ai.port.ts  ScheduleGame                            ← ❌ 칸 없음
      │
      ▼
be  schedule-collect.worker.ts  upsert                  ← ❌ 저장 안 함
      │
      ▼
be  kbo_games                                           ← ❌ 컬럼 없음
      │
      ▼
be  betting-events.service.ts  toGameDto → game         ← ❌ 칸 없음
      │
      ▼
fe  카드                                                 ← 목업 표가 대신 채우는 중
```

**끊긴 곳이 다섯이지만 판단이 필요한 곳은 하나다** — 나머지는 칸을 하나 늘리는 일이고, 저장 규칙(§3-3)만 결정이 갈린다.

### 2-2. AI 쪽 계약은 이미 확정이다

```python
# ai/server/src/kbo_ai_server/models/schedule.py
class GameInfo(BaseModel):
    away_team: str
    home_team: str
    starts_at: str | None = None
    status: str
    away_score: int | None = None
    home_score: int | None = None
    stadium: str          # ← 필수. 기본값 없음
```

- **변환표에 없는 구장은 `null` 이 아니라 축약명이 그대로 온다** (`.get(abbr, abbr)`). -550 이 명시적으로 그렇게 정했다. `"대구"` 라도 뜨는 게 빈칸보다 낫다는 판단이다.
- 그래서 **BE 는 받은 문자열을 그대로 저장한다.** 형식 검사도 보정도 하지 않는다 — `awayTeam`·`homeTeam` 을 스크래퍼 값 그대로 두는 것과 같은 이유이고, 표를 양쪽에 두면 개명 때 두 곳이 어긋난다.

### 2-3. `game` 칸은 이미 목록·상세 양쪽에 있다

-553 이 `toGameDto` 하나를 목록·상세가 공유하도록 만들어 뒀다. **두 응답이 갈라지지 않게 e2e 가 깊은 비교로 잠가 두었다** (`betting-event-detail.e2e-spec.ts` 의 *"목록 응답에도 같은 모양으로 실린다"*). 즉 `toGameDto` 에 한 줄 더하면 목록·상세가 동시에 켜지고, 갈라지면 테스트가 잡는다.

### 2-4. 이름이 이미 쓰이고 있는 자리 — 헷갈리지 말 것

`stadium` 이라는 칸이 저장소에 이미 하나 더 있다.

| | 이 티켓이 만드는 것 | 이미 있는 것 |
|---|---|---|
| 경로 | `game.stadium` (목록·상세) | `BettingEventRelayDto.stadium` (중계 응답, -496) |
| 원천 | KBO 일정 → AI `/api/schedule` | 네이버 스포츠 비공식 API |
| 값 | **정식명** `"한화생명 볼파크"` | **축약명** `"잠실"` |
| 언제 | 경기 전부터 항상 | 경기 중 중계를 부를 때만 |

**같은 값이 아니고 대신 쓸 수도 없다.** 중계는 별도 호출이라 목록 카드가 쓸 수 없고, 형식도 다르다.

---

## 3. 무엇을 할 것인가

### 3-1. 마이그레이션 — `kbo_games.stadium` (nullable)

`be/prisma/schema.prisma` 의 `KboGame` 에 칸 하나를 더하고 `pnpm migrate` 로 마이그레이션을 만든다.

```prisma
  // AI 가 정식명으로 바꿔서 준 구장명. BE 는 형식을 바꾸지 않는다.
  stadium String? @db.VarChar(50)
```

**nullable 이어야 하는 이유가 둘이다** (티켓이 🔴 로 짚은 부분).

1. AI 가 아직 필드를 주지 않는 **배포 순서 구간** — 550 은 완료지만 배포 시점은 별개다
2. **수집 이전에 쌓인 기존 행 전부** — 지금 DB 에 있는 `kbo_games` 는 이 칸을 채울 방법이 없다

과거분 backfill 은 **이 티켓 범위가 아니다.** 목록 카드는 최근 경기가 위로 오므로 화면에 보이는 범위는 다음 수집부터 곧 채워진다.

`VarChar(50)` 은 팀명 두 칸(`VarChar(50)`)과 맞춘 값이다. 현재 가장 긴 정식명이 `"광주-기아 챔피언스필드"`(12자)라 여유가 크다.

### 3-2. AI 클라이언트 — 받아서 넘긴다

| 파일 | 변경 |
|---|---|
| `be/src/clients/ai/ai.port.ts` | `ScheduleGame` 에 `stadium: string \| null` 추가 |
| `be/src/clients/ai/adapters/http-ai.adapter.ts` | `scheduleResponseSchema` 에 `stadium: z.string().nullish()`, `toScheduleGame` 에 `stadium: game.stadium \|\| null` |

**두 가지를 따로 처리한다. 섞으면 나중에 읽을 때 헷갈린다.**

#### (1) `.nullish()` — 키가 **아예 없는** 경우

| 입력 | `.nullable()` | `.nullish()` |
|---|---|---|
| `{ stadium: "잠실야구장" }` | OK | OK |
| `{ stadium: null }` | OK | OK |
| `{ }` ← 키 없음 | **FAIL** | OK |

지금 AI 는 `stadium: str` 필수라 **항상 보낸다.** 키가 없는 건 **550 이전 이미지가 돌 때**뿐이고, 그런 경로가 둘 남아 있다.

- **롤백** — `infra/deploy/deploy-compose.sh:157-166` 이 healthcheck 실패 시 `old_ai_image` 로 되돌린다
- **로컬** — `AI_ADAPTER=http` 인데 옛 `ai` 이미지를 띄운 경우

> ⚠️ 처음엔 *"BE 는 새 버전인데 AI 는 옛 버전인 배포 순서 구간"* 을 근거로 적었는데 **그건 거의 안 생긴다.** AI 스택은 dev/prod 공용이고(`infra/CI-CD.md:14,77`) `ai/server/` 변경이 develop 에 들어가면 AI CI → CD 가 자동으로 돈다. 근거를 위 둘로 바꾼다.

`.nullable()` 로 막으면 **키 하나 때문에 그날 일정 전체가 버려진다** — 나머지 경기는 멀쩡한데 이벤트가 하나도 안 생긴다. `status` 를 `z.enum` 으로 막지 않은 것과 같은 판단이다. 한 단어로 사는 보험이라 유지한다.

같은 파일의 다른 칸이 `.nullable()` 인 것과 모순이 아니다.

- `starts_at` → AI 가 **정직하게 비워서라도 항상 보낸다.** 키가 빠지면 계약 위반이 맞다
- `away_score`·`home_score` → 라우터가 **명시로 채운다.** 마찬가지

#### (2) `|| null` — 값이 **빈 문자열**인 경우

실제로 마주칠 "값 없음" 은 `null` 도 키 누락도 아니고 **`""`** 일 가능성이 가장 높다.

```python
# ai/kbo-scraper/schedule_server.py:130
stadium = tds[offset + 6].get_text(strip=True)   # 셀이 비면 None 이 아니라 ""
```

`""` 는 변환표에 없으니 `.get(abbr, abbr)` 로 그대로 BE 까지 온다. **키는 있으므로 `.nullish()` 가 잡아 주는 경우가 아니다.**

```ts
stadium: game.stadium || null,   // undefined · null · "" 를 모두 null 로
```

`?? null` 이 아니라 `|| null` 이다. 이건 티켓이 금지한 *"형식을 검사하거나 고치는 것"* 이 아니라 **"없음" 의 표현을 하나로 모으는 것**이다 — 구장명 자체는 손대지 않는다. `""` 를 그대로 저장하면 *"구장이 없는 경기"* 가 `NULL` 과 `''` 두 모양으로 갈려 `IS NULL` 로 안 잡힌다.

`fallback-ai.adapter.ts` 는 **건드리지 않는다.** `fetchSchedule` 이 `games: []` 를 주므로 채울 경기가 없다.

### 3-3. 수집 워커 — 저장한다 🔴 결정이 갈리는 자리

`be/src/modules/kbo-games/schedule-collect.worker.ts` 의 `saveOne`.

**(가) `upsert.create` — 그대로 넣는다.** 이론이 없다.

**(나) `upsert.update` — 넣되, 값이 없으면 덮어쓰지 않는다.**

```ts
update: {
  startsAt: game.startsAt,
  status: game.status,
  // AI 가 안 준 경우(null)에 기존 값을 지우지 않는다.
  ...(game.stadium === null ? {} : { stadium: game.stadium }),
},
```

update 에 아예 안 넣으면 **오늘 경기 줄이 이미 있는 상태에서 이 기능이 배포될 때 그 줄은 영영 `null` 이다** — 수집은 하루 한 번이고 같은 날 두 번째 실행부터는 전부 update 경로다. 그렇다고 무조건 덮어쓰면, AI 배포가 잠깐 되돌아가 필드가 빠졌을 때 **이미 잘 들어가 있던 값이 지워진다.** 둘을 피하는 형태가 위 세 줄이다.

> 대안으로 `update: { stadium: game.stadium }` (무조건 덮어쓰기)를 생각했다. 코드는 한 줄 짧지만 §3-1 이 nullable 로 둔 이유(배포 순서 구간)를 정면으로 되돌린다. **조건을 남기는 쪽을 고른다.**

**(다) `startsAt === null` 경로(`updateMany`) — 넣지 않는다.**

이 경로는 *취소·시각 미정* 전용이고 `data: { status }` 하나만 갱신한다. 여기에 닿는 줄은 **이미 (가)로 만들어진 줄**이라 구장이 채워져 있다. 넣으면 저장 지점이 셋이 되는데 얻는 것이 없다.

### 3-4. 응답 — `game` 에 싣는다

`be/src/modules/betting-events/betting-events.service.ts`

| 위치 | 변경 |
|---|---|
| `interface GameRow` (L192) | `stadium: string \| null` 추가 — 주석의 *"같은 6칸"* 을 7칸으로 |
| 목록 `select` (L662) | `stadium: true` |
| 상세 `select` (L742) | `stadium: true` |
| `toGameDto` (L1481) | `stadium: game.stadium` — 팀명과 같이 **손대지 않고 그대로** |

`be/src/modules/betting-events/dto/betting-event-detail.response.dto.ts` 의 `BettingEventGameDto` 에 `stadium!: string | null` 을 `@ApiProperty({ nullable: true })` 로 추가한다. **목록 DTO 는 이 클래스를 그대로 재사용하므로 따로 고치지 않는다.**

### 3-5. 문서

`docs/ai_api_contract.md` §2-5 의 `game` 예시 JSON 과 필드 표에 `stadium` 을 더한다.

---

## 4. 검증

| 단계 | 확인 방법 |
|---|---|
| 1. 스키마·마이그레이션 | `pnpm migrate` → `pnpm generate` 순서. 생성된 `migration.sql` 이 `ADD COLUMN "stadium" VARCHAR(50)` (NOT NULL 없음) 한 줄인지 눈으로 확인 |
| 2. 기존 행이 안 깨진다 | 마이그레이션 후 기존 `kbo_games` 행 조회 → `stadium` 이 `null`. 목록·상세 API 200 (완료 기준 ④) |
| 3. AI 가 필드를 줄 때 저장된다 | `schedule-collect.worker.spec.ts` — `upsertArg(upsert).create.stadium` 단언 (기존 `create.awayTeam` 단언과 같은 자리) |
| 4. **AI 가 필드를 안 줘도 안 죽는다** | `http-ai.adapter.spec.ts` — `stadium` 키가 없는 응답을 넣고 파싱이 통과하며 `stadium === null` 인지. 완료 기준 ③ 의 직접 근거 |
| 4-b. **빈 셀이 `""` 로 저장되지 않는다** | `http-ai.adapter.spec.ts` — `stadium: ''` 인 응답이 `stadium === null` 로 눕는지 (§3-2 (2)) |
| 5. 값이 없을 때 기존 값을 안 지운다 | 워커 spec — `stadium: null` 인 경기로 `update` 인자에 `stadium` 키가 **없음**을 단언 (§3-3 (나)) |
| 6. 목록·상세가 같은 값이다 | 기존 e2e *"목록 응답에도 같은 모양으로 실린다"* 가 깊은 비교라 **자동으로 잠긴다.** `betting-events-list.e2e-spec.ts` 의 `seedGame` 에 `stadium` 을 넣고 목록 단언(`objectContaining`)에 한 줄 더한다 |
| 7. 전체 | `pnpm test` · MR 직전 `pnpm lint` · `pnpm typecheck` **각 한 번** |
| 8. 실측 | `AI_ADAPTER=http` + `ai` 컨테이너로 `GET /api/v1/betting-events` 응답에 정식명이 실리는지. `AI_ADAPTER=fallback` 은 `games: []` 라 확인이 안 된다 |

---

## 5. 하지 않을 것

- **과거 행 backfill.** 티켓이 범위 밖이라고 명시했다
- **구장명 변환표·검증을 BE 에 두는 것.** 팀명을 손대지 않는 것과 같은 이유다
- **`fallback-ai.adapter.ts` 수정.** `games: []` 라 채울 것이 없다
- **`updateMany`(취소 경로)에 `stadium` 추가.** §3-3 (다)
- **중계 응답(`BettingEventRelayDto.stadium`) 손대기.** 다른 원천·다른 형식이고 이 티켓과 무관하다
- **FE 수정.** `fe/` 는 한 줄도 건드리지 않는다 (§6-1)
- **`docs/ai_api_contract.md` §2-5 의 *"목록 응답은 바뀌지 않는다"* 문장 수정.** -553 때 이미 낡은 서술인데 그 티켓 범위에서 남았다. 이번 변경과 직접 연결되지 않으므로 **보고만 하고 고치지 않는다**

---

## 6. 열린 질문 / 알아 둘 것

### 6-1. 이 티켓만으로는 화면에 안 뜬다 — 확인이 필요한 자리

FE 파서는 경기장을 **최상위 `venue`** 로 읽고 있고(`publicBettingEventsApi.ts:114`), `game` 블록은 **아직 아예 읽지 않는다.**

```ts
// fe/src/features/betting-events/api/publicBettingEventsApi.ts:113
// 경기장·참여 인원도 서버에 아직 없다. 생기는 날 자동으로 켜지도록 있으면 받는다.
if (typeof value.venue === 'string') event.venue = value.venue
```

즉 `game.stadium` 으로 내보내면 FE 파서 수정이 한 번 필요하다. **그래도 `game.stadium` 으로 간다** — 이유 셋이다.

1. 티켓이 그렇게 지정했다 (*"목록·상세의 `game` 에 `stadium` 을 더한다"*)
2. **FE 작업은 이 티켓 때문에 새로 생기는 것이 아니다.** -553 결과 문서 §5-1 이 *"FE 는 아직 `game` 을 읽지 않는다"* 를 이미 남은 일로 적어 두었다. 홈/원정 표시(`game.awayTeam`/`homeTeam`)를 켜려면 어차피 같은 곳을 고쳐야 하고, 그때 `stadium` 한 줄이 같이 온다
3. 최상위 `venue` 로도 내보내면 **같은 사실이 응답에 두 군데** 생긴다. 한쪽만 고쳐질 자리를 만드는 일이다

> ❓ 다르게 보시면 말씀해 주세요. 최상위 `venue` 를 **추가로** 내보내면 FE 수정 없이 카드가 즉시 켜집니다. 대신 중복 칸이 남습니다.

### 6-2. 제2구장은 축약명이 그대로 나간다

-550 의 변환표는 실측된 9개뿐이다. 울산·포항·청주 편성 시 화면에 `"울산"` 처럼 축약명이 뜬다. **BE 가 고칠 일이 아니다** — 표를 채우는 것은 AI 쪽 후속이다.

### 6-3. `pnpm migrate` 는 DB 가 떠 있어야 한다

`pnpm infra:up` 으로 개발 DB(5442)를 먼저 띄운다. 마이그레이션 파일을 손으로 쓰지 않고 Prisma 가 만들게 한다.

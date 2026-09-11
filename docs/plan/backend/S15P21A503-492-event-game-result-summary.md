# S15P21A503-492 계획 — 이벤트 상세에 `game` 한 칸 + 사후 요약 별도 경로

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-492](https://ssafy.atlassian.net/browse/S15P21A503-492) [BE] 이벤트 상세 응답에 AI 사후 경기 정보 노출 |
| 브랜치 | `feature/S15P21A503-492-event-game-result-summary` (base `develop` = `ca8531b`) |
| 담당 | 조은진 |
| 상위 에픽 | [S15P21A503-93](https://ssafy.atlassian.net/browse/S15P21A503-93) 1.3 사용자가 한 배팅을 선택하여, 배팅에 대한 상세 정보를 확인한다 |
| 사양 | [`docs/ai_api_contract.md`](../../ai_api_contract.md) §2-4 · §2-5 (S15P21A503-515 로 확정) |

**완료 기준** (티켓 원문)
> 자동 생성 이벤트에만 `game` 이 실리고 수동 생성 이벤트는 `null` 이다. 정산 전에 요약을 조회하면 404 가 난다.

---

## 1. 왜 이 작업이 필요한가

경기 상세 화면에는 **AI 영역이 넷**이다 — 사전 정보(`-182` 완료) · 챗봇(`-182` 완료) · 중계(`-496` 완료) · 사후 요약(이 티켓). 앞의 셋이 이미 붙어 있는데 화면은 아직 **그 영역을 그려야 하는지조차 판단할 수 없다.**

```
관리자가 손으로 만든 이벤트   →  경기가 안 붙어 있다. AI 영역이 전부 없다
자동 생성된 이벤트            →  경기가 붙어 있다. AI 영역을 그린다
```

이 구분이 **상세 응답 어디에도 없다.** 지금 FE 가 할 수 있는 것은 네 API 를 일단 불러 보고 404 를 받는 것뿐인데, 그러면 수동 생성 이벤트를 열 때마다 **실패할 것이 확실한 호출 네 번**이 나간다. 사전 정보·챗봇·중계는 로그인 API 라 비로그인 방문자에게는 401 이 나고, 그 401 은 `client.ts` 에서 `dropSession()` 으로 이어진다 — **로그인이 필요한 영역을 확인하려다 세션이 끊기는 모양**이 된다.

`game` 한 칸이 그 스위치다 (계약 §2-5). 이 값은 AI 산출물이 아니라 공개된 KBO 일정이라 **공개 상세 응답에 실어도 되고**, 비로그인 방문자도 받아야 화면이 "AI 영역이 있는 경기인데 로그인이 필요하다" 를 그릴 수 있다.

사후 요약은 반대 방향이다. **공개인 상세 응답에 필드로 얹으면 AI 산출물만 따로 막을 수단이 없다** (계약 §2-4 · 인증 절). 그래서 로그인이 걸린 별도 경로로 뺀다. 부수 효과로 상세 응답이 무거워지지 않는다 — 요약은 정산된 이벤트에만 있는데 상세는 모든 상태에서 불린다.

---

## 2. 현재 상태 — 무엇이 있고 무엇이 없나

### 있는 것

| | 어디 |
|---|---|
| `kbo_games` 테이블과 `betting_events` 와의 1:1 연결 (`-488` 완료) | `be/prisma/schema.prisma:827` `KboGame.bettingEventId @unique`, 역방향 `BettingEvent.kboGame` |
| `ai_contents` 테이블. `type` · `eventId` · `gameId` · `content` · `createdAt` | `schema.prisma:160`. `@@index([eventId, type])` 가 이 티켓의 조회 축 |
| AI 영역 전용 컨트롤러 — **클래스 단위 `@Public()` 이 아니다** | `betting-event-ai.controller.ts`. 라우트를 여기 더하면 전역 `JwtAuthGuard` 가 그대로 로그인을 건다 |
| `ai_contents` 를 읽어 404 로 답하는 선례 | `betting-event-ai.service.ts:85` `getPregameBrief` — `content` 를 zod 로 검증하고 `createdAt` 을 `generatedAt` 으로 쓴다 |
| 영역별 404 코드를 공통 `NOT_FOUND` 와 가르는 규칙 | `codes.ts:295` `RELAY_NOT_AVAILABLE`, `:319` `PREGAME_BRIEF_NOT_READY` |
| 상세 조회 | `betting-events.service.ts:371` `getEvent` |
| **요약 줄의 저장 키가 이미 확정돼 있다** | `-494` 티켓 설명 — `type='RESULT_SUMMARY'` · `eventId` 채움 · `gameId` NULL (`eventKey = eventId`, `gameKey = 0`). **이 계획의 조회 축과 일치한다** (§7) |

### 없는 것

| | 결과 |
|---|---|
| 상세 응답의 `game` | 화면이 AI 영역 표시 여부를 판단할 수 없다 |
| `GET /betting-events/{id}/result-summary` | 정산된 경기의 복기를 꺼낼 경로가 없다 |
| `RESULT_SUMMARY_NOT_READY` 에러 코드 | `codes.ts` 에 `PREGAME_BRIEF_NOT_READY` 만 있다 |
| `ai_contents.type = 'RESULT_SUMMARY'` 상수 | `common/ai-content-types.ts` 에 `PRE_INFO_TYPE` 하나뿐이다 |
| **저장된 `RESULT_SUMMARY` 줄** | **생성은 `-494`(워커) 몫이다. 아직 없다** — 이 티켓은 읽기만 하고, 줄이 하나도 없어도 404 로 완성된다 |

---

## 3. 무엇을 할 것인가 — 파일 단위

```
be/src/common/ai-content-types.ts                                   수정  RESULT_SUMMARY_TYPE + 저장 형식 zod 스키마 (-494 가 import 한다, §7)
be/src/common/errors/codes.ts                                       수정  RESULT_SUMMARY_NOT_READY 추가

be/src/modules/betting-events/dto/betting-event-detail.response.dto.ts  수정  BettingEventGameDto + game 칸
be/src/modules/betting-events/betting-events.service.ts                 수정  getEvent 에 kboGame select + 매핑

be/src/modules/betting-events/dto/result-summary.response.dto.ts        신규  ResultSummaryDto
be/src/modules/betting-events/betting-event-ai.service.ts               수정  getResultSummary 추가
be/src/modules/betting-events/betting-event-ai.controller.ts            수정  GET :id/result-summary 라우트

be/src/modules/betting-events/betting-events.service.spec.ts            수정  game 단언
be/src/modules/betting-events/betting-event-ai.service.spec.ts          수정  요약 조회 · 404 2종
be/test/betting-event-detail.e2e-spec.ts                               수정  game 있음/null 두 경우
```

### 3-1. `game` 한 칸 (계약 §2-5)

고칠 대상은 **상세 응답 하나를 통째로 조립하는 기존 메서드** `getEvent` 다. 새로 만들지 않는다.

```
GET /api/v1/betting-events/12          ← FE 가 상세 화면을 열 때 부르는 그 API
  └ betting-events.controller.ts:68    @Get(':id')  — 클래스 단위 @Public() 이라 공개다
      └ :94  this.bettingEventsService.getEvent(params.id)
          └ betting-events.service.ts:371  getEvent
              ├ prisma.bettingEvent.findUnique(...)   ← 여기 관계 하나를 더한다
              ├ prisma.bet.groupBy(...)               ← 선택지별 풀 집계
              └ this.fetchOdds(...)                   ← 온체인 배당
```

`select` 에 `kboGame` 관계를 더하고 반환 객체에 `game` 을 매핑한다. **기존 필드는 건드리지 않는다.**

> ⚠️ **비용을 "조인 한 번" 이라고 단정하지 않는다.** Prisma 7 이고 `previewFeatures` 설정이 없어 중첩 `select` 가 JOIN 으로 내려가는지 별도 SELECT 가 되는지 확인하지 않았다. 늘어도 `kbo_games.bettingEventId` 가 `@unique` 라 인덱스 조회 한 번이고 `getEvent` 는 이미 쿼리 3개를 쓰지만, **구현 때 쿼리 로그로 실제 발행 수를 확인하고 결과 문서에 적는다.**

```ts
kboGame: {
  select: { id: true, gameDate: true, startsAt: true,
            awayTeam: true, homeTeam: true, status: true },
},
```

응답 매핑:

| 필드 | 값 | 주의 |
|---|---|---|
| `game.id` | `kboGame.id.toString()` | 사전 정보 응답의 `gameId` 와 같은 값 |
| `game.gameDate` | `YYYY-MM-DD` | **`@db.Date` 다.** `toISOString()` 을 쓰면 시각·Z 가 붙는다 → 앞 10자만 쓴다 |
| `game.startsAt` | `toISOString()` | |
| `game.awayTeam` · `homeTeam` | 그대로 | **형식을 바꾸지 않는다** — 정규화는 AI 몫 (`schema.prisma:836`) |
| `game.status` | `KboGameStatus` (`@app/shared`) | **이벤트의 `status` 와 다른 축이다.** 취소된 경기에 `OPEN` 인 이벤트가 붙는 조합이 성립한다 |

`kboGame === null` → `game: null`. 그것이 곧 "관리자가 손으로 만든 이벤트" 다.

**목록 응답은 건드리지 않는다.**

### 3-2. `GET /betting-events/{id}/result-summary` (계약 §2-4)

라우트를 **`BettingEventAiController` 에 더한다.** 새 컨트롤러를 만들지 않는다 — 그 클래스가 이미 "인가 범위가 같은 경기 상세 화면의 AI 영역" 이라는 이유로 라우트 둘을 묶고 있고(파일 주석), 사후 요약이 정확히 같은 조건이다. `@Public()` 이 없으므로 **구현으로는 아무것도 안 해도 로그인이 걸린다.**

서비스는 `getPregameBrief` 와 같은 모양으로 두 단계다.

```
eventId 로 이벤트 조회 → 없으면 404 NOT_FOUND
  └ ai_contents(type='RESULT_SUMMARY', eventId=그 id) 조회
      └ 없으면 404 RESULT_SUMMARY_NOT_READY
```

**사전 정보와 매다는 키가 다르다** — 사전 정보는 `gameId`, 사후 요약은 `eventId` (계약 §2-4, `-486` 결정). 그래서 요약 조회는 `kboGame` 연결 여부를 보지 않는다. 경기가 안 붙은 이벤트에는 애초에 줄이 생기지 않으므로 같은 404 로 떨어진다.

응답은 `{ eventId, generatedAt, summary }`. `generatedAt` 은 `ai_contents.createdAt` 이다 — 사전 정보와 같은 규칙이다.

### 3-3. 저장 형식 — `content` 안쪽 모양만 이 티켓이 정한다

**저장 키는 이미 확정돼 있다.** `-494` 티켓 설명이 `type='RESULT_SUMMARY'` · `eventId` 채움 · `gameId` NULL (`eventKey = eventId`, `gameKey = 0`) 로 못 박아 두었고 이 계획의 조회 축과 일치한다. **이 티켓이 정할 것은 `content` 칸 안쪽 하나뿐이다.**

**JSON `{"summary": "…"}` 를 넣고 zod 로 검증해 읽는다.** 문단 문자열을 날것으로 넣지 않는다. `-494` 설명의 *"`POST /api/recap` … `{ "summary": ... }` 가 온다"* 를 그대로 직렬화한 값이고, `PRE_INFO` 가 어댑터 객체를 그대로 넣는 것과 같은 규약이다.

| | |
|---|---|
| **한 칸에 두 규약이 섞이지 않는다** | `ai_contents.content` 는 타입 구분 없는 `String` 칸이다. `PRE_INFO` 가 JSON 인데 `RESULT_SUMMARY` 만 날문자열이면 읽는 쪽이 `type` 을 보고 파싱 방식을 갈라야 한다 |
| **줄은 한 번 쓰이고 끝난다** | `UNIQUE(type, eventKey, gameKey)` + 워커의 "이미 있으면 건너뛴다" 구조라 **덮어쓰기도 마이그레이션도 없다**(`betting-event-ai.service.ts:45`). 나중에 필드가 늘 때 날문자열은 늘릴 방법이 없다 |
| **`JSON.parse` 는 `any` 를 돌려준다** | `as` 로 눌러 담으면 값이 어긋나도 `undefined` 가 응답에 실려 나간다. 사전 정보가 zod 를 쓰는 이유와 같다 |

**zod 스키마는 읽는 쪽 서비스가 아니라 `be/src/common/ai-content-types.ts` 에 둔다.** 쓰는 쪽(`-494`)과 읽는 쪽(이 티켓)이 다른 모듈이라, 한쪽에 두면 다른 쪽이 형식을 다시 적게 되고 그 자리가 곧 어긋날 자리다 — `PRE_INFO_TYPE` 이 그 파일에 있는 이유와 같다. 근거와 공유 방법은 §7.

### 3-4. 에러 코드

`codes.ts` 의 AI 도메인 블록에 `RESULT_SUMMARY_NOT_READY` 를 더한다. `@app/shared` 에 올리지 않고 `fe/src/app/types.ts` 의 `CommonErrorCode` 도 건드리지 않는다 (`api_convention` §9-1, 계약 §3).

**공통 `NOT_FOUND` 와 가르는 이유가 이 코드의 존재 이유다** — 이벤트 자체가 없으면 화면은 목록으로 돌려보내야 하고, 그 안의 한 영역만 없으면 상세는 그대로 두고 그 영역만 접는다. 한 코드로 묶으면 정산 전 경기를 열 때마다 사용자가 목록으로 튕긴다.

---

## 4. 검증

| # | 단계 | 확인 방법 |
|---|---|---|
| 1 | 자동 생성 이벤트에 `game` 이 실린다 | `betting-events.service.spec.ts` — `kboGame` 을 가진 행을 목으로 주고 여섯 필드 단언. `gameDate` 가 `2026-09-11` 형태(시각 없음)인지 포함 |
| 2 | **수동 생성 이벤트는 `game: null`** (완료 기준) | 같은 spec — `kboGame: null` 행에 `game === null` |
| 3 | 목록 응답이 안 바뀐다 | 기존 목록 spec 이 그대로 통과 |
| 4 | 요약을 읽어 돌려준다 | `betting-event-ai.service.spec.ts` — `ai_contents` 행을 목으로 주고 `eventId` · `generatedAt`(= `createdAt` 의 ISO) · `summary` 단언 |
| 5 | **정산 전이면 404** (완료 기준) | 같은 spec — 저장된 줄이 없을 때 `RESULT_SUMMARY_NOT_READY`. **`-494` 가 없어 지금은 이것이 기본 경로다** |
| 6 | 이벤트가 없으면 `NOT_FOUND` | 같은 spec — 두 404 가 서로 다른 코드인지 단언 |
| 7 | 저장 형식이 깨져 있으면 응답에 `undefined` 가 실리지 않는다 | 같은 spec — `content` 가 `{}` · 깨진 JSON 일 때 던지는지 |
| 8 | 상세 응답이 실제로 `game` 을 싣는다 | `test/betting-event-detail.e2e-spec.ts` — `kbo_games` 행을 붙인 경우와 안 붙인 경우 |
| 9 | 요약 경로에 로그인이 걸린다 | e2e — 토큰 없이 호출하면 401. `@Public()` 을 안 붙였다는 사실을 실제로 잠근다 |
| 10 | **`game` 한 칸이 쿼리를 몇 개 늘리나** | 구현 중 Prisma 쿼리 로그로 `getEvent` 의 실제 발행 수를 센다. **결과 문서에 수치를 적는다** — §3-1 이 단정하지 않고 남겨 둔 자리다 |
| 11 | 모듈 경계 | `pnpm depcruise` |
| 12 | 린트 · 타입 | MR 직전 `pnpm lint`, `pnpm typecheck` **각각 한 번** |

> e2e 는 DB 가 필요하다(`pnpm infra:up`). 돌리지 못하면 결과 문서에 **실행하지 못한 검증**으로 적는다.

---

## 5. 하지 않을 것

| | 왜 |
|---|---|
| **요약 생성 · AI 호출** | `-494`(워커) 몫이다. 이 티켓은 **읽기만** 한다. 저장된 줄이 없어도 404 로 독립 완성된다 |
| **요약을 상세 응답의 필드로 얹기** | `-515` 결정. 공개 응답에 얹으면 AI 산출물만 막을 수단이 없다 |
| **목록 응답 변경** | 티켓 명시. 목록은 페이지당 100건이라 건마다 조인이 붙는다 |
| **`ai_contents` 스키마 변경 · 마이그레이션** | 읽기만 한다. `type` 값 하나가 느는 것은 스키마 변경이 아니다 |
| **FE 변경** | `-501` 몫이다. 필드가 느는 변경이라 기존 FE 는 깨지지 않는다 |
| **사전 정보 · 챗봇 · 중계 경로 손대기** | 각각 `-182` · `-496`. 이 티켓과 겹치지 않는다 |
| **취소된 경기에 열린 이벤트가 붙은 조합 처리** | `-495`. 계약 §5 가 범위 밖으로 명시했다 |
| **레이트리밋** | `-483`. 로그인을 거는 것까지가 이 티켓 몫이다 |

---

## 6. 알아 둘 함정

| | |
|---|---|
| `gameDate` 는 `@db.Date` 다 | `toISOString()` 을 그대로 쓰면 `2026-09-11T00:00:00.000Z` 가 나간다. 계약은 `2026-09-11` 이다 |
| `game.status` ≠ 이벤트 `status` | 다른 축이다. 합쳐 읽으면 "취소된 경기의 열린 이벤트" 를 놓친다 |
| 상세의 `status` 는 저장값이 아니다 | `deriveStatus` 로 조회 시점에 판정한다. `game` 은 그 판정에 **참여하지 않는다** |
| ID 범위 | `getEvent` 는 `MAX_BIGINT` 초과를 404 로 눕힌다. 새 경로도 AI 서비스의 `toEventId` 로 같게 간다 |

---

## 7. `-494` 와의 관계 — 의존이 아니라 합의다

**`-494` 는 이 티켓을 기다리지 않는다.** Jira 에서도 `Relates` 이고 `Blocks` 가 아니다. `-494` 를 막고 있는 것은 `-499`(AI `/api/recap` 신설)다.

> ⚠️ `-499` 의 Jira 상태는 `진행 중` 으로 남아 있지만 **실제로는 완료되어 develop 에 반영돼 있다** (2026-09-11 담당자 확인, `-494` 티켓 설명도 그렇게 적고 있다). 상태만 안 옮겨진 것이다 — 나중에 이 문서를 읽고 `-499` 를 미완으로 오해하지 않도록 적어 둔다.

| | 상대가 없을 때 | |
|---|---|---|
| `-492` (읽기) | 읽을 줄이 0개 → 전부 404 | **그것이 완료 기준 자체다** |
| `-494` (쓰기) | 쓴 줄을 아무도 안 읽는다 | 쓰는 데 지장이 없다 |

겹치는 것은 **`ai_contents` 한 칸을 두고 형식을 맞춰야 한다는 것** 하나뿐이고, 조회 축은 이미 맞아 있다 — `-494` 티켓 설명이 *"`type = "RESULT_SUMMARY"`, `eventId` 를 채우고 `gameId` 는 NULL (`eventKey = eventId`, `gameKey = 0`)"* 로 확정해 두었고 이 계획의 `where: { eventId, type }` 과 일치한다.

### 결정 — `content` 는 JSON `{"summary": "…"}` 다

`-494` 설명의 *"`POST /api/recap` … `{ "summary": ... }` 가 온다"* 를 그대로 직렬화해 넣는다. `PRE_INFO` 가 어댑터 객체를 그대로 넣는 것과 같은 규약이다. 근거는 §3-3.

### 어긋날 자리를 구조로 막는다

**zod 스키마를 `be/src/common/ai-content-types.ts` 에 둔다** — 읽는 쪽 서비스 파일에 적지 않는다.

그 파일이 존재하는 이유가 이것이다 (파일 주석): *"쓰는 쪽과 읽는 쪽이 서로 다른 모듈이라 공용 자리에 둔다. depcruise `no-cross-module-import` 가 모듈 간 직접 import 를 막으므로 한쪽에 두면 다른 쪽이 문자열을 다시 적어야 한다."* 쓰는 쪽은 `modules/kbo-games`(또는 워커가 놓일 모듈), 읽는 쪽은 `modules/betting-events` 로 갈린다.

`-494` 담당자(이정태)가 이 스키마를 import 해 저장하면 형식이 갈라질 자리가 없다. 코드량 차이는 없다 — 어차피 필요한 스키마를 어느 파일에 두느냐의 문제다.

> **`-494` 담당자에게 공유가 필요하다.** MR 이 머지되면 티켓에 코멘트로 남긴다.

그 외에는 계약 문서(`-515`)가 사양을 확정해 두어 갈리는 지점이 없다.

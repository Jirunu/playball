# S15P21A503-492 결과 — 이벤트 상세에 `game` 한 칸 + 사후 요약 별도 경로

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-492](https://ssafy.atlassian.net/browse/S15P21A503-492) [BE] 이벤트 상세 응답에 AI 사후 경기 정보 노출 |
| 브랜치 | `feature/S15P21A503-492-event-game-result-summary` (base `develop` = `ca8531b`) |
| 계획서 | [`docs/plan/backend/S15P21A503-492-event-game-result-summary.md`](../../plan/backend/S15P21A503-492-event-game-result-summary.md) |
| 상위 에픽 | [S15P21A503-93](https://ssafy.atlassian.net/browse/S15P21A503-93) |
| 사양 | [`docs/ai_api_contract.md`](../../ai_api_contract.md) §2-4 · §2-5 |

**한 줄 결과**
> 상세 응답에 `game` 한 칸을 더해 **화면이 AI 영역을 그릴지 판단할 수 있게** 했고, 정산 후 요약은 **로그인이 걸린 별도 경로**로 냈다. 요약을 만드는 코드는 이 티켓에 없다 — 읽기만 한다.

---

## 0. 먼저 알아야 할 것 세 가지

이 문서에 계속 나오는 말이다.

### ① 이벤트에는 두 종류가 있다

| | 어떻게 생기나 | `kbo_games` 연결 |
|---|---|---|
| **자동 생성** | 수집 잡이 KBO 일정을 긁고, 생성 워커가 경기마다 이벤트를 만든다 | **있다** |
| **수동 생성** | 관리자가 화면에서 직접 만든다 | **없다** |

경기 상세 화면의 **AI 영역 넷**(사전 정보 · 챗봇 · 중계 · 사후 요약)은 자동 생성 이벤트에만 있다. 수동 생성 이벤트에는 붙일 경기가 없어서 넷 다 존재하지 않는다.

### ② `ai_contents` 는 AI 산출물을 담는 한 테이블이다

`type` 으로 종류를 가르고, 종류마다 **매다는 키가 다르다.**

```
type = 'PRE_INFO'         gameId 로 매단다    경기마다 하나    (사전 정보)
type = 'RESULT_SUMMARY'   eventId 로 매단다   이벤트마다 하나  (사후 요약)  ← 이번 것
```

키가 다른 이유는 **같은 경기에 이벤트가 하나뿐이지만 의미가 다르기 때문**이다. 사전 정보는 경기를 설명하고, 복기는 그 이벤트의 결과를 설명한다.

### ③ 이 티켓은 **읽기만** 한다

```
쓰는 쪽   생성 워커 (-494, 아직 없음)  →  ai_contents 에 저장
읽는 쪽   이 티켓                      →  저장된 줄을 꺼내 응답
```

**그래서 지금 이 API 를 부르면 항상 404 가 난다.** 그것이 고장이 아니라 완료된 상태다 — 티켓의 완료 기준이 *"정산 전에 요약을 조회하면 404 가 난다"* 이다.

---

## 1. 구조 — 무엇이 어디에 생겼나

```
be/src/
├── common/
│   ├── ai-content-types.ts                    M  RESULT_SUMMARY_TYPE + 저장 형식 zod 스키마
│   └── errors/codes.ts                        M  RESULT_SUMMARY_NOT_READY
└── modules/betting-events/
    ├── betting-events.service.ts              M  getEvent 에 kboGame 조회 + game 매핑
    ├── betting-event-ai.controller.ts         M  GET :id/result-summary 라우트
    ├── betting-event-ai.service.ts            M  getResultSummary
    └── dto/
        ├── betting-event-detail.response.dto.ts   M  BettingEventGameDto + game 칸
        └── result-summary.response.dto.ts         + 신규

be/src/modules/betting-events/
├── betting-events.service.spec.ts             M  game 5케이스
└── betting-event-ai.service.spec.ts           M  요약 조회 9케이스
be/test/betting-event-detail.e2e-spec.ts       M  game 4케이스 + 요약 경로 3케이스
```

**마이그레이션이 없다.** `ai_contents` 에 `type` 값이 하나 느는 것은 스키마 변경이 아니고, `kbo_games` 와 `betting_events` 의 연결은 [S15P21A503-488](https://ssafy.atlassian.net/browse/S15P21A503-488)이 이미 만들어 두었다.

### 두 갈래가 서로 다른 컨트롤러로 나간다

```
GET /api/v1/betting-events/{id}                  공개    BettingEventsController
  └ 응답에 game 한 칸 추가                                 ← 이 티켓

GET /api/v1/betting-events/{id}/result-summary   로그인  BettingEventAiController
  └ 신설                                                  ← 이 티켓
```

**같은 화면인데 공개 범위가 다르다.** 이것이 이 티켓의 핵심 설계다 — §2-2 에서 자세히 쓴다.

---

## 2. 코드 — 파일별로 무엇을 왜

### 2-1. `game` 한 칸 — 화면의 스위치

상세 응답을 조립하는 기존 메서드 `getEvent` 에 관계 조회를 더했다.

```ts
// betting-events.service.ts — findUnique 의 select 안
kboGame: {
  select: { id: true, gameDate: true, startsAt: true,
            awayTeam: true, homeTeam: true, status: true },
},
```

그리고 반환 객체 끝에 `game: toGameDto(row.kboGame)` 를 붙였다. **기존 필드는 한 줄도 바뀌지 않았다.**

`toGameDto` 가 하는 일은 셋뿐이다.

| | |
|---|---|
| **`null` 을 그대로 통과시킨다** | 이것이 함수의 절반이다. `null` = 관리자가 손으로 만든 이벤트 = AI 영역을 그리지 않는다 |
| **`gameDate` 를 앞 10자로 자른다** | `@db.Date` 라 UTC 자정(`2026-09-05T00:00:00.000Z`)으로 온다. 그대로 내보내면 화면이 현지 시각으로 읽어 **날짜가 하루 밀린다** — KST 는 UTC+9 라 자정이 전날 15시가 된다 |
| **팀명을 손대지 않는다** | 스크래퍼가 준 축약명 그대로 내보낸다. 정규화는 AI 서버 몫이라 변환 표를 여기 두면 팀 추가·개명 때 두 곳이 어긋난다 |

**왜 이 칸이 필요했나.** 이 값이 없으면 프론트가 할 수 있는 것은 AI API 넷을 일단 불러 보고 404 를 받는 것뿐이다. 그런데 **그중 셋은 로그인 API** 라 비로그인 방문자에게는 401 이 나고, 그 401 은 `client.ts` 에서 `dropSession()` 으로 이어진다 — **영역이 있는지 확인하려다 세션이 끊긴다.**

> ⚠️ **`game.status` 와 이벤트의 `status` 는 다른 축이다.** *취소된 경기에 아직 `OPEN` 인 이벤트가 붙어 있는* 조합이 실제로 성립한다([-495](https://ssafy.atlassian.net/browse/S15P21A503-495)가 그것을 찾는 티켓이다). 한쪽으로 다른 쪽을 덮으면 그 상태를 놓치므로 둘을 따로 싣는다. 스펙이 이 불변식을 잠근다.

**목록 응답은 바뀌지 않았다.** 목록은 페이지당 최대 100건이라 건마다 경기를 붙이면 조회 비용이 뛴다. e2e 가 목록 항목에 `game` 키가 없음을 단언한다.

### 2-2. 사후 요약 — 왜 별도 경로인가

**이 티켓에서 가장 설명이 필요한 결정이다.** 요약을 상세 응답의 필드로 얹는 쪽이 자연스러워 보이는데 그러지 않았다.

```
상세 조회는 공개다  →  필드로 얹으면 AI 산출물만 따로 막을 수단이 없다
```

목록·상세·배당은 서비스의 본체라 비로그인에 열려 있어야 유입이 된다. 그 응답에 AI 산출물을 얹는 순간, **그것만 로그인으로 막는 방법이 사라진다.** 경로를 나눠야 거기에만 인증을 걸 수 있다.

경로를 나눠 얻은 것이 하나 더 있다 — **상세 응답이 무거워지지 않는다.** 요약은 정산된 이벤트에만 있는데 상세는 모든 상태에서 불린다.

**구현으로는 로그인을 거는 코드가 없다.** 라우트를 `BettingEventAiController` 에 넣으면 전역 `JwtAuthGuard` 가 기본으로 막는다 — 그 클래스에 `@Public()` 이 없기 때문이다. 반대로 `BettingEventsController` 는 **클래스 단위 `@Public()`** 이라 거기 라우트를 더하는 순간 공개가 된다. `@Public(false)` 같은 해제 수단이 없다.

> 그래서 e2e 가 **토큰 없이 401** 을 단언한다. 코드로 표현되지 않은 규칙(`@Public()` 을 붙이지 않았다)을 테스트가 대신 잠근다.

### 2-3. 조회 로직 — 두 단계뿐이다

```
eventId 로 이벤트 조회 ─ 없으면 ─→ 404 NOT_FOUND
  └ ai_contents(type='RESULT_SUMMARY', eventId) ─ 없으면 ─→ 404 RESULT_SUMMARY_NOT_READY
```

**보지 않는 것이 둘 있고, 둘 다 의도다.**

| 안 보는 것 | 왜 |
|---|---|
| 경기(`kboGame`) 연결 여부 | 요약은 `eventId` 로 매달린다. 경기가 안 붙은 이벤트에는 애초에 줄이 생기지 않아 같은 404 로 떨어진다 |
| 정산 여부(`status === 'SETTLED'`) | 워커가 정산된 이벤트에만 줄을 넣으므로 **줄의 존재가 곧 정산 완료**다. 여기서 다시 판정하면 같은 사실을 두 곳이 판단하게 된다 |

**404 를 두 코드로 가른 것이 핵심이다.** 이벤트 자체가 없으면(`NOT_FOUND`) 화면은 목록으로 돌려보내야 하고, 그 안의 한 영역만 없으면(`RESULT_SUMMARY_NOT_READY`) 상세는 그대로 두고 그 영역만 접는다. 한 코드로 묶으면 **정산 전 경기를 열 때마다 사용자가 목록으로 튕긴다.**

### 2-4. 저장 형식 — 이 티켓이 정하고 `-494` 가 따른다

읽는 쪽이 쓰는 쪽보다 먼저 생겼다. `content` 에 **JSON `{"summary": "…"}`** 를 넣기로 했다.

| | |
|---|---|
| **한 칸에 두 규약이 섞이지 않는다** | `content` 는 타입 구분이 없는 `String` 칸이다. `PRE_INFO` 가 JSON 인데 이쪽만 날문자열이면 읽는 쪽이 `type` 을 보고 파싱 방식을 갈라야 한다 |
| **줄은 한 번 쓰이고 끝난다** | `UNIQUE(type, eventKey, gameKey)` 와 워커의 "이미 있으면 건너뛴다" 때문에 **덮어쓰기도 마이그레이션도 없다.** 날문자열은 나중에 필드를 늘릴 방법이 없다 |
| **`JSON.parse` 는 `any` 를 돌려준다** | `as` 로 눌러 담으면 값이 어긋나도 `undefined` 가 그대로 응답에 실려 나간다 |

**zod 스키마를 읽는 쪽이 아니라 `common/ai-content-types.ts` 에 뒀다.** 쓰는 쪽(`modules/kbo-games` 계열)과 읽는 쪽(`modules/betting-events`)이 다른 모듈이고 depcruise 가 모듈 간 직접 import 를 막는다 — 한쪽에 두면 다른 쪽이 형식을 다시 적어야 하고, **그 자리가 곧 어긋날 자리다.** `PRE_INFO_TYPE` 이 그 파일에 있는 이유와 같다.

### 2-5. 형식이 깨졌을 때 — 404 로 감추지 않는다

저장된 JSON 이 기대와 다르면 **던진다.** 전역 필터가 500 `INTERNAL_ERROR` 로 마스킹하고 로그에 zod 오류가 남는다.

404 로 돌려주면 **우리 버그가 "아직 준비 안 됨" 으로 위장된다.** 그 줄은 덮어쓰이지 않으므로, 위장된 채로 그 이벤트에서 영원히 안 고쳐진다. 사전 정보(`parseStored`)가 같은 판단을 한다.

---

## 3. 검증 결과

| 명령 | 결과 |
|---|---|
| `jest src/modules/betting-events/{betting-event-ai,betting-events}.service.spec.ts` | ✅ **128 passed** (2 suites) |
| `jest --config test/jest-e2e.json betting-event-detail` | ✅ **23 passed** |
| `pnpm depcruise` | ✅ no dependency violations (316 modules, 1311 dependencies) |
| `pnpm typecheck` | ✅ be · fe · shared · contracts 전부 통과 |
| `pnpm lint` | ✅ be · shared 통과 |

### 완료 기준 대조

| 완료 기준 | 어디서 확인되나 |
|---|---|
| **자동 생성 이벤트에만 `game` 이 실린다** | 유닛 `자동 생성 이벤트에는 경기가 실린다` · e2e 동명 케이스(진짜 `kbo_games` 행을 붙여 확인) |
| **수동 생성 이벤트는 `null` 이다** | 유닛·e2e `관리자가 손으로 만든 이벤트는 null 이다` |
| **정산 전에 요약을 조회하면 404 다** | 유닛 `저장된 줄이 없으면 RESULT_SUMMARY_NOT_READY 다` · e2e `로그인해도 요약이 없으면 404 …` |

### `game` 한 칸이 쿼리를 몇 개 늘리나 — 실측했다

**계획서는 이 비용을 단정하지 않고 남겨 두었다.** Prisma 7 이고 `previewFeatures` 설정이 없어 중첩 `select` 가 JOIN 인지 별도 SELECT 인지 확인되지 않았기 때문이다. 임시 스크립트로 쿼리 로그를 세었다.

```
kboGame 없이:  2개   betting_events + betting_options
kboGame 포함:  3개   betting_events + betting_options + kbo_games
차이:         +1개   ← JOIN 이 아니다. 별도 SELECT 다
```

**`getEvent` 전체로는 DB 쿼리 3개 → 4개**(여기에 온체인 배당 조회 1회가 따로 붙는다). 늘어난 한 개는 `kbo_games.bettingEventId` 가 `@unique` 라 인덱스 조회 한 번이다.

> 초기 계획서에 *"조인 한 번이고 쿼리는 늘지 않는다"* 고 썼던 것은 **틀렸다.** 확인 전에 단정한 문장이라 계획 단계에서 정정했고, 여기서 실측으로 닫는다. 측정용 스크립트는 저장소에 남기지 않았다.

---

## 4. 아직 안 끝난 것 · 남은 위험

### `-494` 저장 형식 — 전달 완료, 다만 강제되지는 않는다

저장 키는 [-494](https://ssafy.atlassian.net/browse/S15P21A503-494) 티켓 설명이 이미 확정해 두었고(`type='RESULT_SUMMARY'` · `eventId` 채움 · `gameId` NULL · `eventKey=eventId` · `gameKey=0`) 이 구현의 조회 축과 일치한다. **`content` 안쪽 모양만 이 티켓이 정했다.**

**[-494 에 코멘트로 남겼다](https://ssafy.atlassian.net/browse/S15P21A503-494?focusedCommentId=232021)** (2026-09-11, 착수 전). `resultSummaryContentSchema` 를 `common` 에 둬서 워커가 import 하면 어긋날 자리가 없지만, **import 를 강제하는 장치는 없다** — 워커가 형식을 직접 적으면 그대로 어긋난다. 리뷰에서 볼 자리다.

어긋나면 증상이 이렇게 갈린다.

| 워커가 이렇게 쓰면 | 증상 |
|---|---|
| 문단을 날문자열로 저장 | 조회 시 **500** (zod 불일치 → 던진다). 로그에는 남지만 사용자에게는 원인이 안 보인다 |
| `gameId` 로 매달아 저장 | 조회가 한 줄도 못 찾아 **영구 404**. 줄은 있는데 안 나오므로 원인 찾기가 가장 어렵다 |

### 지금 이 API 는 항상 404 다

`-494` 가 없어 저장된 줄이 하나도 없다. **고장이 아니라 설계된 상태**이고 완료 기준 그 자체다. FE([-501](https://ssafy.atlassian.net/browse/S15P21A503-501))는 `game !== null && status === 'SETTLED'` 일 때만 이 API 를 부르므로, 지금 화면에서는 호출 자체가 거의 일어나지 않는다.

### 실행하지 못한 검증

| | |
|---|---|
| **실제 요약이 실린 200 응답** | 저장할 수단(`-494`)이 없어 **DB 에 줄을 손으로 넣지 않는 한 확인할 수 없다.** 손으로 넣으면 그때만 통과하는 확인이라 하지 않았다 — 대신 유닛 스펙이 목으로 200 경로(문단 · `eventId` · `generatedAt`)를 덮는다 |
| **전체 `pnpm test`** | 이 티켓이 건드린 스펙 3개만 돌렸다. 변경이 `betting-events` 모듈과 공용 상수 2개에 갇혀 있고 depcruise·typecheck 가 전역으로 통과했다 |
| **FE 연동** | `-501` 몫이다. 필드가 느는 변경이라 기존 FE 는 깨지지 않는다 |

### 알아 둘 것

- **`kbo_games` 삭제 경로는 여전히 없다.** `ai_contents.game` FK 가 `Restrict` 라 요약이 달린 경기는 지워지지 않는다. 지우는 코드가 저장소에 없어 지금은 부딪히지 않는다.
- **`game.status` 를 문자열에서 `KboGameStatus` 로 좁힐 때 캐스트를 쓴다.** 이벤트 상태(`deriveStatus`)가 저장 문자열을 좁히는 방식과 같다. DB 에 `@app/shared` 밖의 값이 들어오면 그대로 나가지만, 넣는 쪽이 수집 잡 한 곳뿐이라 지금은 그 경로가 없다.

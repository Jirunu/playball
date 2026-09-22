# S15P21A503-862 · 관리자가 경기를 지목해 베팅 이벤트를 생성하는 API

| | |
|---|---|
| 티켓 | [S15P21A503-862](https://ssafy.atlassian.net/browse/S15P21A503-862) · 작업 · `BE` · Medium · SP 3 · 5주차 스프린트 |
| 브랜치 | `feature/S15P21A503-862-admin-create-betting-event` (`develop` 기준) |
| 계획서 | [`docs/plan/backend/S15P21A503-862-admin-create-betting-event.md`](../../plan/backend/S15P21A503-862-admin-create-betting-event.md) |
| 담당 | 조은진 |
| 상위 에픽 | [S15P21A503-5](https://ssafy.atlassian.net/browse/S15P21A503-5) `[DEV] 1.1 관리자가 예측 주제를 생성할 수 있다.` |

**결과 한 줄** — 관리자용 경로 둘(`GET /admin/kbo-games` · `POST /admin/kbo-games/:gameId/betting-event`)을
열어, 자동 생성 워커와 **같은 절차를 생성 리드타임만 빼고** 즉시 태울 수 있게 했다. 완료 기준
셋은 전부 채웠다.

---

## 0. 개념 정리 — 이 문서에 계속 나오는 말

읽기 전에 네 개만 잡고 간다.

| 말 | 뜻 |
|---|---|
| **베팅 이벤트** | 사용자가 참여하는 예측 주제 한 건. **온체인에 만들어지고 되돌릴 수 없다** |
| **대기 줄** (`pending_event_metadata`) | 온체인 전송과 인덱서 결합 사이의 중간 기록. 제목·라벨 같은 표시용 값은 체인에 안 올라가서 여기 둔다 |
| **`metadataHash`** | 대기 줄의 키. 인덱서가 이 값으로 온체인 로그와 대기 줄을 짝짓는다 |
| **`gameId`** | 🔴 **이 티켓의 핵심.** 대기 줄의 이 칸이 채워져야 인덱서가 `kbo_games.bettingEventId` 를 채우고, 그래야 AI 사전 정보·챗봇·결과 요약이 그 이벤트에 붙는다 |

### 왜 이 API 가 필요했나

`gameId` 가 붙은 이벤트를 만드는 길이 **하나뿐**이었고, 그 하나가 시계에 묶여 있었다 —
생성 워커([-491](https://ssafy.atlassian.net/browse/S15P21A503-491))는 *"경기 시작 6시간 전이
지났다"* 를 후보 조건으로 쓴다. 그래서 18:30 경기는 12:30 전에는 이벤트가 생기지 않는다.

관리자 화면의 수동 생성(`POST /admin/betting-events`)은 이 빈자리를 못 메운다. **그 경로로
만든 이벤트에는 `gameId` 가 없다** — 제목·라벨을 사람이 직접 넣는 경로라 경기와 이어질 근거가
없어서다. 결과적으로 **QA 가 검증해야 하는 AI 기능이 정확히 그 이벤트에는 안 붙는다.**

## 1. 구조 — 무엇이 어디에 생겼나

```
be/src/modules/kbo-games/
  admin-kbo-games.controller.ts        [신규]  ← 이 모듈의 첫 컨트롤러
  admin-kbo-games.service.ts           [신규]
  event-creation.rules.ts              [신규]  ← 판정 하나 (완료 기준 3)
  event-creation.rules.spec.ts         [신규]
  event-creation.worker.ts             [수정]  ← createFor 를 갈라냄
  kbo-games.module.ts                  [수정]  ← controllers 추가
  dto/
    list-kbo-games.query.dto.ts        [신규]
    kbo-game-id.param.dto.ts           [신규]
    admin-kbo-games.response.dto.ts    [신규]
    create-game-betting-event.response.dto.ts  [신규]

be/src/common/errors/codes.ts          [수정]  ← GAME_EVENT_NOT_CREATABLE
be/src/modules/README.md               [수정]  ← §11 에 경로 둘
be/test/admin-kbo-games.e2e-spec.ts    [신규]
```

### 1-1. 왜 `betting-events` 가 아니라 `kbo-games` 인가

**취향이 아니라 강제다.** depcruise 규칙 `no-cross-module-import` 가 `modules/kbo-games` ↔
`modules/betting-events` 를 양방향으로 막는다. 생성 절차를 쥔 `EventCreationWorker` 가
`kbo-games` 에 있으므로 그것을 부르는 코드도 같은 모듈에 있어야 한다.

`KboGamesModule` 은 그동안 **백그라운드 잡만 담은 모듈**이었다. 이 티켓이 첫 컨트롤러를
넣었고, 관리자 수동 일정 수집([-863](https://ssafy.atlassian.net/browse/S15P21A503-863))이
같은 컨트롤러에 붙는다.

### 1-2. 호출 흐름

```
POST /api/v1/admin/kbo-games/:gameId/betting-event
        │
        ├─ AdminGuard                      관리자 아니면 403
        ├─ KboGameIdParamDto               형식 아니면 400
        │
        ▼ AdminKboGamesService.createEvent
        ├─ 경기 조회                        없으면 404
        ├─ assessCreation(game, now)  ←──┐  막히면 409 + details.reason
        │                                │
        ▼ EventCreationWorker.createFor   │  ← 워커와 공유하는 생성 절차
        ├─ 사전 정보 없으면 먼저 수집        │
        ├─ 대기 줄 저장 (gameId ★)         │
        └─ 온체인 createEvent 전송          │
                                          │
GET /api/v1/admin/kbo-games ──────────────┘  경기마다 creatable · reason
```

**`assessCreation` 하나를 두 경로가 함께 쓴다** — 티켓의 완료 기준 3 이 이것이다.

## 2. 코드 — 파일별로 무엇을 왜 그렇게 썼나

### 2-1. `event-creation.rules.ts` — 판정 하나

사유 다섯을 배열 상수로 두고, `assessCreation(game, now)` 이 **먼저 걸린 것 하나**를 돌려준다.

```
NOT_SCHEDULED → TOO_EARLY → CLOSE_PASSED → EVENT_EXISTS → PENDING_EXISTS
```

워커의 `where` 절과 조건 넷은 같고, 갈라지는 것이 둘이다.

| | 워커 | 이 함수 |
|---|---|---|
| 생성 리드타임(6시간) | 후보 조건 | **없다 — 면제가 티켓의 전부** |
| 날짜 상한 | 없다 (리드타임이 대신함) | **`TOO_EARLY`** |

#### 🔴 `TOO_EARLY` 가 왜 필요했나 — 리드타임만 빼면 *면제*가 아니라 *무제한*이 된다

계획 단계에서 *"내일 날짜를 넣으면 어떻게 되나"* 를 따져보다 나온 것이다. 상한이 없으면
30시간 뒤 경기도 통과하고, 그때 **되돌릴 수 없는 일이 둘** 일어난다.

1. **사전 정보가 빈약한 채로 굳는다.** 생성 절차는 사전 정보가 없으면 `storeEmpty: true` 로
   **먼저 수집한다.** 하루 앞서 만들면 선발·라인업 기사가 뜨기 전 내용이 저장되고, 다음 날
   정오 잡은 후보 조건이 `aiContents: { none: { type: PRE_INFO_TYPE } }` 라 **그 경기를
   건너뛴다.** 경기당 한 번뿐이라 영영 안 고쳐진다.
2. **베팅 창이 6시간이 아니라 30시간 열린다.**

`pregame-collect.worker.ts` 머리말이 이 위험을 이미 적어 두었다 — *"경기당 한 번만
만들어지므로 그 빈약한 내용이 그대로 굳는다. 시각 게이트가 이 잡의 존재 이유다."*

#### 판정을 `gameDate != 오늘` 이 아니라 `gameDate > 오늘` 로 쓴 이유

계획서는 *"`gameDate == 오늘` 만 허용"* 이라고 적었는데, 구현하면서 **부등호로 바꿨다.**
허용 범위는 같지만 **사유가 달라진다** — `!=` 로 쓰면 어제 날짜로 남은 `SCHEDULED` 경기까지
`TOO_EARLY` 가 되는데, 그건 거짓말이라 QA 를 *"날짜를 바꿔야 하나"* 로 보낸다. 어제 경기가
막히는 진짜 이유는 마감이 지난 것이므로 `CLOSE_PASSED` 가 답해야 한다.
(스펙의 `🔴 어제 경기는 TOO_EARLY 가 아니라 CLOSE_PASSED 다` 가 이 줄을 지킨다.)

### 2-2. `event-creation.worker.ts` — 던지는 쪽과 삼키는 쪽으로 갈랐다

**실패를 다루는 방식이 두 경로에서 정반대**라서 나눠야 했다. 워커는 경기 여러 건을 도는
루프라 한 건의 예외가 나머지를 막으면 안 되고, API 는 사유에 따라 422 인지 502 인지 갈라
답해야 한다. `false` 만 받아서는 그 판단을 못 한다.

```
createFor(game, createdBy)          public. 실패하면 대기 줄 정리만 하고 던진다
   ├── createOne (private)          try/catch → 로그만 남기고 false   (기존 동작 그대로)
   └── AdminKboGamesService         try/catch → AppException(422/502)
```

기존 `onFailure` 는 정리와 로그를 함께 하고 있어서 둘로 갈랐다.

- `discardPendingIfSafe` — **부르는 쪽이 누구든 같은 판단**이라 `createFor` 안에 남겼다.
  P2002 는 예외다: 그 줄은 이 호출이 만든 것이 아니라 **이미 있던 것**이라 지우면 남의
  진행 중인 전송을 망가뜨린다.
- `logFailure` — 워커만 쓴다.

반환 타입도 바꿨다. `SentTx` 에는 `metadataHash` 가 없는데 API 응답에는 그 값이 필요해서
(결합이 안 됐을 때 `GET /admin/betting-events/pending` 을 뒤지는 열쇠다) `CreatedEventReceipt`
(`{ metadataHash, sent }`)를 새로 뒀다.

### 2-3. `admin-kbo-games.service.ts`

워커와 다르게 하는 일이 셋뿐이다 — 리드타임을 안 보고, 요청한 관리자를 `createdBy` 로 적고,
실패를 HTTP 로 번역한다. 생성 절차 자체는 `createFor` 하나를 부른다. **그래야 QA 가 확인한
것이 실제 운영 경로와 같은 것이 된다.**

에러 매핑:

| 상황 | 응답 |
|---|---|
| 경기 없음 | 404 `NOT_FOUND` |
| 판정이 막음 | 409 `GAME_EVENT_NOT_CREATABLE` · `details.reason` |
| **판정 통과 후 UNIQUE(P2002)** | 409 `GAME_EVENT_NOT_CREATABLE` · `reason: PENDING_EXISTS` |
| 체인 되돌림 | 422 `EVENT_CHAIN_REJECTED` |
| 체인 전송 실패 | 502 `CHAIN_SEND_FAILED` |

#### 🔴 P2002 매핑은 계획서에 없다가 추가된 것이다

**판정과 생성 사이가 트랜잭션이 아니다.** 그 틈에 워커 틱이 같은 경기를 먼저 만들면 대기 줄
UNIQUE 가 터지는데, 매핑이 없으면 **500 으로 나간다.** 조사 중에 알게 된 사실이 이것을
드러냈다 — *경기당 이벤트 하나를 실제로 지키는 것은 판정이 아니라 `metadataHash` UNIQUE
다.* 워커도 `findMany` → 경기별 `create` 라 같고, 제목이 `"{원정} vs {홈}"` 이라 같은 경기는
항상 같은 해시가 나오기 때문이다.

사용자가 보는 상황은 판정이 `PENDING_EXISTS` 로 막았을 때와 똑같으므로 **같은 답**을 준다.

#### 달력에 없는 날짜를 서비스에서 막는다

`new Date('2026-02-31T00:00:00.000Z')` 는 **던지지 않고 3월 3일로 굴러간다.** 검사가 없으면
엉뚱한 날의 목록이 아무 오류 없이 나가므로, 왕복 비교로 걸러 400 을 낸다.

### 2-4. 목록이 그날 경기를 **전부** 담는 이유

`SCHEDULED` 만 담으면 우천 취소된 경기가 목록에서 통째로 사라지고, QA 는 *"경기가 왜 안
보이지"* 로 헤맨다 — **그것이 이 티켓이 없애려는 상황이다.** 사유를 보여주는 것이 목적인
목록에서 사유 하나(`NOT_SCHEDULED`)를 숨기는 것은 앞뒤가 안 맞는다.

정렬은 `startsAt` 오름차순(워커와 같게), 페이지네이션은 없다(하루 5경기 안팎).

## 3. 검증 결과

전부 실제로 돌렸다.

| 명령 | 결과 |
|---|---|
| `pnpm --filter be test` | ✅ **90 suites / 2077 tests 통과** (기존 `event-creation.worker.spec.ts` 무수정 포함) |
| `pnpm --filter be exec jest --config ./test/jest-e2e.json admin-kbo-games` | ✅ **19 tests 통과** |
| `pnpm depcruise` | ✅ no violations (450 modules, 1932 deps) |
| `pnpm typecheck` | ✅ be · fe · shared · contracts 전부 통과 |
| `pnpm lint` | ✅ 통과 (prettier 오류 4건은 신규 파일에서 나와 `--fix` 로 정리) |
| `readme-routes.spec.ts` | ✅ 문서에 적은 경로 둘이 실제 라우트와 일치 |

### 3-1. e2e 가 덮는 것

19개 중 눈여겨볼 넷:

- **`gameId` 가 대기 줄에 실제로 박히는가** — 이 API 가 존재하는 이유 그 자체다. 이 칸이
  비면 인덱서가 경기와 이벤트를 잇지 못하고, 그 증상은 *"챗봇이 왜 안 되지"* 로 나타나
  **체인까지 원인을 파고들게 만든다**
- **목록의 `reason` == POST 의 `details.reason`** — 완료 기준 3 을 실제로 지키는 자리
- **두 번 보내도 대기 줄은 하나** — 실제 UNIQUE 가 지킨다. 목은 제약을 모른다
- **드리프트 검사** — 아래

### 3-2. 수동 확인 — 로컬 체인으로 끝까지 태웠다

`pnpm chain:node` + 배포 + 백엔드를 띄우고 실제로 돌렸다. **e2e 가 못 보는 구간(전송 이후)이
여기서 덮인다** — e2e 는 `CHAIN_ADAPTER=mock` 이라 전송까지만 본다.

```
POST /admin/kbo-games/2/betting-event   (KIA vs 한화, KST 23:00 시작)
  → 202 { txHash: 0xfd074692…, nonce: "4" }
  → 체인 채굴
  → 인덱서 결합
  → betting_events id=12, chainEventId=1, "KIA vs 한화", OPEN
  → kbo_games.bettingEventId = 12              ← 이 티켓의 전부
  → ai_contents PRE_INFO 가 gameId=2 로 매달림
```

🔴 **KST 23:00 경기라는 것이 요점이다.** 확인 시각이 16:40 이라 생성 리드타임(6시간) **밖**이고,
자동 워커는 이 경기를 집지 않는다. 그런데 API 로는 즉시 만들어졌다 — **면제가 실제로 동작한다.**

거절 사유 5종도 실물로 확인했다.

| 경기 | 사유 |
|---|---|
| NC vs KT (마감 지남) | `CLOSE_PASSED` |
| 삼성 vs 롯데 (취소) | `NOT_SCHEDULED` |
| KIA vs 한화 (방금 만듦) | `EVENT_EXISTS` |
| SSG vs 키움 (전송 실패 잔재) | `PENDING_EXISTS` |
| 두산 vs LG (내일) | `TOO_EARLY` |

**완료 기준 3 도 실물로 확인됐다** — 목록의 `reason: EVENT_EXISTS` 와 재요청 409 의
`details.reason: EVENT_EXISTS` 가 같은 값이었다.

⚠️ **체인을 새로 띄우면 `indexer_cursors` 를 되돌려야 한다.** 블록 번호가 1부터 다시
시작하는데 커서에 옛 체인의 번호가 남아, **오류도 로그도 없이** 결합이 영영 안 된다. 이
확인에서도 커서(블록 11)를 0 으로 되돌리고 나서야 결합됐다.

### 3-3. 드리프트 검사가 무엇을 지키나

같은 네 조건이 **필터(워커 `where`)** 와 **판정 함수(API)** 로 두 벌 존재한다. 구조를 합치는
대신 테스트로 어긋남을 잡기로 했다 — 합치려면 잘 도는 워커 쿼리를 수술해야 하는데, 어긋나서
생기는 것은 *"목록은 된다는데 POST 가 거절한다"* 는 혼란이지 되돌릴 수 없는 사고가 아니기
때문이다.

검사는 **워커 쿼리를 베끼지 않는다.** 여러 상태의 경기를 심고 실제 `runOnce(now)` 를 돌려,
그 결과가 *"판정이 `creatable` 이면서 리드타임 안에 든 경기"* 와 같은지 본다. 베끼면 검사
자체가 세 번째 사본이 되어 아무것도 못 잡는다.

## 4. 아직 안 끝난 것 / 남은 위험

### 4-1. ⚠️ CI 가 e2e 를 돌리지 않는다

`infra/jenkins/run-ci.sh` 는 `pnpm --filter be test`(단위)만 부르고 `test:e2e` 를 부르지
않는다. **§3 의 e2e 19건은 로컬에서 손으로 돌려야 도는 검사다.** 위 표가 그 실행 기록이다.

### 4-2. ⚠️ 이 API 를 부르는 FE 코드가 없다 — 로컬은 Swagger, prod 는 `curl` 이다

티켓의 용도가 QA·테스트라 의도한 것이고 짝 FE 티켓도 세우지 않았다.

🔴 **prod 에서는 Swagger 로 부를 수 없다.** [`infra/nginx/pred-block-prod.conf`](../../../infra/nginx/pred-block-prod.conf)
의 `location` 은 둘뿐이라(`/api/v1/` → 백엔드, `/` → 프론트엔드) `/api-docs` 는 프론트엔드로
간다. `main.ts` 는 환경 가드 없이 Swagger 를 항상 켜지만 **바깥에서 닿지 않는다.** prod 검증은
`curl` 로 해야 한다.

```bash
curl -s https://j15a503.p.ssafy.io/api/v1/admin/kbo-games -H "Authorization: Bearer <관리자 토큰>"
```

관리자 토큰은 그냥 로그인해서 받는다 — `POST /auth/log-in` 이 `@Public()` 이고 수명이 7일이다.
**관리자 계정을 만드는 것은 별개**이고 그 절차는
[`S15P21A503-536` 결과 문서](./S15P21A503-536-prod-admin-bootstrap.md) §4 에 있다 (인프라 담당 몫).

⚠️ **prod 에서 `POST` 를 누르는 것은 권하지 않는다.** 진짜 이벤트가 온체인에 생기고 사용자가
베팅할 수 있게 되는데 삭제 경로가 없다(취소만 가능하고 그것도 온체인 트랜잭션이다).
`GET` 만으로도 라우트 등록 · `AdminGuard` · 봉투 · 판정 5종이 확인된다.

### 4-3. ⚠️ 내일 경기를 보려면 [-863](https://ssafy.atlassian.net/browse/S15P21A503-863) 이 있어야 한다

일정 수집 잡이 **오늘 하루치만** 받으므로 `?date=<내일>` 은 지금 빈 목록이다. 863(수동 일정
수집)이 머지되면 채울 수 있지만, 채워도 §2-1 의 상한에 걸려 전부 `TOO_EARLY` 로 나온다 —
**보이기는 하되 만들 수는 없다.** 의도한 동작이다.

### 4-4. ⚠️ 자정을 넘기면 사유가 바뀐다

KST 23:50 에 `CLOSE_PASSED` 로 보이던 경기가 00:05 에는 여전히 `CLOSE_PASSED` 지만, 그 시각
목록의 기본 날짜가 다음 날로 넘어가 **어제 경기가 기본 목록에서 빠진다.** 결과 요약 잡이
자정에 도는 근거(*"KBO 경기는 자정을 넘겨 끝나지 않는다"*)와 같은 전제라 실무상 부딪히지
않는다고 봤다. 심야 QA 에서 걸리면 상한을 `now + 24h` 슬라이딩 창으로 바꾸는 쪽을 검토한다.

### 4-5. 워커 생성분과 이 API 생성분을 구분할 수 없다

예전에는 `gameId` 유무가 워커 생성분과 손으로 만든 이벤트를 갈라 줬는데, **이 API 도
`gameId` 를 적는다.** 그쪽은 요청한 관리자 본인을 `createdBy` 로 적으므로 구분의 실마리가
되긴 하지만, **QA 관리자가 하필 워커가 고르는 첫 관리자 계정이면 둘은 구분되지 않는다.**
구분이 필요해지면 대기 줄에 출처 칸을 따로 둬야 한다. 워커의 해당 주석을 이 사실에 맞게
정정했다(옛 주석은 이제 거짓이다).

### 4-6. ⚠️ prod(Amoy)에서는 결합이 훨씬 느리다

로컬 하드햇은 즉시 채굴이라 3초 만에 결합됐지만, Amoy 는 `CHAIN_CONFIRMATIONS=5` 에 RPC
왕복까지 붙는다. **202 는 즉시 오는데 `kbo_games.bettingEventId` 는 한참 뒤에 채워진다.**
그 사이 목록은 `PENDING_EXISTS` 로 보이는데 **정상이다.** 이것을 모르면 실패로 오해해
다시 눌러 409 를 받는다.

가스가 모자라면 `INSUFFICIENT_GAS_FUNDS` 인데, 이 사유는 파괴 목록에 있어 **대기 줄이
지워지고 재시도가 된다** (§4-7 의 막힘과 다르다).

### 4-7. 🔴 체인 불통으로 막힌 대기 줄을 푸는 수단이 없다

`CHAIN_UNREACHABLE` · `UNKNOWN` · `RATE_LIMITED` 로 실패하면 대기 줄이 **남는다.** 체인에
갔는지 알 수 없어 지우면 안 되기 때문이다 — 지웠는데 뒤늦게 채굴되면 결합할 짝이 없어
온체인에 유령 이벤트가 남는다.

**그런데 그렇게 막힌 것을 푸는 경로가 아무 데도 없다.** `GET /admin/betting-events/pending`
이 보여주기만 하고, 워커도 이 API 도 그 경기를 다시 집지 않는다. 사람이 DB 를 직접 만지는
것 말고는 방법이 없다.

안전한 재시도는 지우기 전에 체인에 *"이 `metadataHash` 의 이벤트가 온체인에 있는가"* 를
물어야 한다. **체인 조회를 새로 붙이는 일이라 이 티켓 범위 밖이고, 별도 티켓이 필요하다.**

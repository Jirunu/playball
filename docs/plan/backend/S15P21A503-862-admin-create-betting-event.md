# S15P21A503-862 · 관리자가 경기를 지목해 베팅 이벤트를 생성하는 API

| | |
|---|---|
| 티켓 | [S15P21A503-862](https://ssafy.atlassian.net/browse/S15P21A503-862) · 작업 · `BE` · Medium · SP 3 · 5주차 스프린트 |
| 브랜치 | `feature/S15P21A503-862-admin-create-betting-event` (`develop` 기준) — **아직 만들지 않았다** |
| 담당 | 조은진 |
| 상위 에픽 | [S15P21A503-5](https://ssafy.atlassian.net/browse/S15P21A503-5) `[DEV] 1.1 관리자가 예측 주제를 생성할 수 있다.` |
| 관련 | [-491](https://ssafy.atlassian.net/browse/S15P21A503-491) (생성 워커, 이 API 가 재사용하는 경로) · [-863](https://ssafy.atlassian.net/browse/S15P21A503-863) `[BE] 관리자가 경기 일정을 수동으로 수집하는 API` (같은 컨트롤러에 붙는 다음 티켓) · [-488](https://ssafy.atlassian.net/browse/S15P21A503-488) (경기당 이벤트 하나 정책) |

**완료 기준**

1. `GET /api/v1/admin/kbo-games` 가 대상 경기 목록과 생성 가능 여부·불가 사유를 돌려준다
2. `POST /api/v1/admin/kbo-games/{gameId}/betting-event` 가 6시간 리드타임만 면제하고 나머지 워커 조건(`SCHEDULED` · 마감 전 · 이벤트 없음 · 대기 줄 없음)은 그대로 검사해 202 로 접수한다
3. 목록의 생성 가능 판정과 POST 의 거절 사유가 같은 판정 하나를 쓴다

---

## 1. 왜 이 작업이 필요한가

`gameId` 가 붙은 베팅 이벤트를 만드는 경로가 지금 **하나뿐**이고, 그 하나가 시계에 묶여 있다.

[`event-creation.worker.ts`](../../../be/src/modules/kbo-games/event-creation.worker.ts) 는 5분마다
돌지만 후보 조건이 *"경기 시작 6시간 전이 지났다"* 다. 그래서 18:30 경기는 12:30 이 되기 전에는
아무리 기다려도 이벤트가 생기지 않는다.

관리자 화면의 수동 생성(`POST /api/v1/admin/betting-events`)은 이 빈자리를 못 메운다. 그 경로로
만든 이벤트에는 **`gameId` 가 없다.** `pendingMetadata.gameId` 를 인덱서가 따라가 `kbo_games` 에
이벤트를 연결하는데, 수동 생성은 그 칸을 비워 두기 때문이다. `gameId` 가 없으면 사전 정보 ·
챗봇 · 결과 요약이 전부 붙지 않는다 — **QA 가 검증해야 하는 기능이 바로 그것들이다.**

결국 지금 AI 기능이 붙은 이벤트를 QA 하려면 *경기 시작 6시간 전까지 기다리거나, DB 를 손으로
고치는* 두 가지뿐이다. 이 API 는 **워커와 같은 생성 경로를 리드타임만 빼고 그대로 태운다.**

## 2. 현재 상태

### 2-1. 워커가 후보를 고르는 조건 — 네 개 + 리드타임

`runOnce` 의 Prisma `where` 가 전부다.

| 조건 | 코드 | 이 API 에서 |
|---|---|---|
| `status === 'SCHEDULED'` | `status: SCHEDULED` | **그대로 검사** |
| 마감(시작 30분 전) 전 | `startsAt: { gt: now + EVENT_CLOSE_LEAD_MS }` | **그대로 검사** |
| 이벤트 없음 | `bettingEventId: null` | **그대로 검사** |
| 대기 줄 없음 | `pendingMetadata: { none: {} }` | **그대로 검사** |
| 생성 리드타임 지남 | `startsAt: { lte: now + EVENT_CREATION_LEAD_MS }` | 🔵 **면제 — 이 티켓의 전부.** 단 상한을 함께 둔다 (§2-4) |
| *(워커에 없다)* | — | 🆕 `gameDate` 가 **오늘 KST** 가 아니면 막는다 (§2-4) |

### 2-2. 생성 절차 — `createOne` 이 하는 일

```
사전 정보 없으면 먼저 수집 (storeEmpty: true)
  → pendingEventMetadata 저장 (gameId ★)
  → adminTx.createEvent 전송
  → txHash 를 대기 줄에 기록
```

실패는 `onFailure` 가 삼킨다 — `REVERTED` · 가스 부족이면 대기 줄을 지우고, 나머지는 남긴다.
**한 경기의 실패가 나머지를 막지 않게 하려는 설계**라 워커에는 맞지만, HTTP 응답이 필요한
이 API 에는 그대로 못 쓴다.

### 2-3. 모듈 경계 — 왜 `betting-events` 가 아니라 `kbo-games` 인가

depcruise `no-cross-module-import` 가 `modules/kbo-games` ↔ `modules/betting-events` 를 양방향으로
막는다. 워커가 `kbo-games` 에 있으므로 **이 API 도 `kbo-games` 에 들어간다.**

지금 `KboGamesModule` 에는 컨트롤러가 없다. 이 티켓이 그 첫 컨트롤러를 만들고,
[-863](https://ssafy.atlassian.net/browse/S15P21A503-863)(`POST /admin/kbo-games/collections`)이
같은 컨트롤러에 붙는다.

### 2-4. 리드타임을 면제하면 상한이 필요하다

리드타임만 빼면 *면제*가 아니라 **무제한**이 된다. 30시간 뒤 경기도 통과하고, 그때 두 가지가
조용히 망가진다.

**① 사전 정보가 빈약한 채로 굳는다 — 되돌릴 수 없다.** 생성 절차는 `aiContents` 가 비면
`collectOne(game, { storeEmpty: true })` 를 **먼저** 부른다. 내일 경기를 오늘 저녁에 만들면
선발·라인업 기사가 뜨기 전 내용이 저장되고, 다음 날 정오 잡은 후보 조건이
`aiContents: { none: { type: PRE_INFO_TYPE } }` 라 **그 경기를 건너뛴다.** 경기당 한 번뿐이라
영영 안 고쳐진다.

[`pregame-collect.worker.ts`](../../../be/src/modules/kbo-games/pregame-collect.worker.ts) 머리말이
정확히 이 위험을 적어 두었다 — *"경기당 한 번만 만들어지므로 그 빈약한 내용이 그대로 굳는다.
시각 게이트가 이 잡의 존재 이유다."*

더 나쁜 것은 `storeEmpty: true` 다. [-549](https://ssafy.atlassian.net/browse/S15P21A503-549) 의
*"최근 전적이 양 팀 다 비면 저장을 미루고 다음 회차를 노린다"* 를 끄는 근거가 **"여기는 다음
회차가 없다"** 인데, 하루 먼저 만들면 다음 회차가 **있는데도** 끄는 셈이 된다.

**② 베팅 창이 6시간이 아니라 30시간 열린다.** `closesAt = startsAt − 30분` 이라 마감은
정상이지만 오픈 기간만 늘어난다. 온체인이라 되돌릴 수 없다.

**그래서 `gameDate` 가 오늘 KST 인 경기만 허용한다** (2026-09-22 결정). 일정 수집이 하루치
단위라 구조와 맞고, 새 매직넘버가 생기지 않는다. 자동 생성을 확인하려면 어차피 그날 경기
정보가 들어와 있어야 한다는 것이 근거다.

⚠️ **판정은 `gameDate == 오늘` 이 아니라 `gameDate > 오늘` 로 쓴다** (구현 중 정정). 허용
범위는 같지만 **사유가 달라진다** — `!=` 로 쓰면 어제 날짜로 남은 `SCHEDULED` 경기까지
`TOO_EARLY` 가 되는데, 그건 거짓말이고 QA 를 *"날짜를 바꿔야 하나"* 로 보낸다. 어제 경기가
막히는 진짜 이유는 마감이 지난 것이라 `CLOSE_PASSED` 가 답해야 한다.

### 2-5. 내일 날짜를 넣으면 지금은 빈 목록이다

`ScheduleCollectWorker` 는 `kstDateString(now)` 로 **오늘 하루치만** 받는다. 부팅 보충 실행도
같다. 그래서 내일 경기는 `kbo_games` 에 줄 자체가 없고, 내일 06시가 되어야 생긴다.

```
GET /api/v1/admin/kbo-games?date=<내일>   →  200 { "data": { "games": [] } }
```

**임의 날짜를 채우는 수단은 [-863](https://ssafy.atlassian.net/browse/S15P21A503-863) 이다.**
863 이 머지된 뒤에도 그 경기들은 §2-4 의 상한에 걸려 `TOO_EARLY` 로 나온다 — 목록에서 **보이기는
하되 만들 수는 없다.**

### 2-6. 읽는 쪽

FE 에 `admin/` 경로를 부르는 코드가 있다(`adminBettingEventsApi.ts` · `adminRaffleEventsApi.ts`).
**다만 이 티켓의 두 경로를 부르는 FE 코드는 없고, 짝 FE 티켓도 서 있지 않다.** 티켓 본문이
용도를 *QA·테스트*로 적었으므로 **1차 소비자는 Swagger** 로 본다 (§7 열린 질문 4).

## 3. 무엇을 할 것인가

### 3-1. 새 파일

```
be/src/modules/kbo-games/
  event-creation.rules.ts            ← 판정 하나 (완료 기준 3)
  event-creation.rules.spec.ts
  admin-kbo-games.controller.ts      ← GET 목록 · POST 생성
  admin-kbo-games.service.ts
  admin-kbo-games.service.spec.ts
  dto/
    list-kbo-games.query.dto.ts
    admin-kbo-games.response.dto.ts
    kbo-game-id.param.dto.ts
    create-game-betting-event.response.dto.ts

be/test/
  admin-kbo-games.e2e-spec.ts        ← §4-2
```

### 3-2. `event-creation.rules.ts` — 판정 하나

```ts
export const CREATION_BLOCK_REASONS = [
  'NOT_SCHEDULED',    // 취소·종료된 경기
  'TOO_EARLY',        // gameDate 가 오늘 KST 보다 미래다 (§2-4)
  'CLOSE_PASSED',     // 마감(시작 30분 전)이 지났다
  'EVENT_EXISTS',     // 이미 이벤트가 붙어 있다
  'PENDING_EXISTS',   // 전송했는데 아직 결합되지 않았다
] as const;

export function assessCreation(game, now): { creatable: true } | { creatable: false; reason: CreationBlockReason }
```

- **생성 리드타임(6시간)은 이 함수에 없다.** 면제가 곧 이 티켓이다.
- **대신 `TOO_EARLY` 가 들어간다.** 면제가 무제한이 되지 않게 막는 유일한 칸이고, 근거는
  §2-4 에 있다. 판정은 `game.gameDate > kstCalendarDate(now)` 한 줄이다 — **미래 날짜만
  본다.** 과거 날짜는 `CLOSE_PASSED` 가 답한다.
- 목록의 `creatable`·`reason` 과 POST 의 거절 사유가 **이 함수 하나에서 나온다.**

**사유 판정 순서** — 먼저 걸린 것 하나만 돌려준다.

```
NOT_SCHEDULED → TOO_EARLY → CLOSE_PASSED → EVENT_EXISTS → PENDING_EXISTS
```

`TOO_EARLY` 를 `CLOSE_PASSED` 앞에 두는 이유는 **내일 경기가 마감 전이라 뒤에 두면 아무것도
막지 못하기 때문**이다. 반대로 어제 경기는 `TOO_EARLY` 조건(미래 날짜)에 걸리지 않고
`CLOSE_PASSED` 로 내려간다 — 사유가 사실과 맞는다.

**워커의 `where` 절은 그대로 둔다.** 같은 네 조건이 필터(워커)와 판정 함수(API)로 두 벌
존재하게 되지만, 구조를 합치는 대신 **어긋남을 테스트로 잡는다**(§4 의 드리프트 검사).

근거는 *"어긋나도 되돌릴 수 없는 사고로 번지지 않는다"* 이다. 경기당 이벤트 하나를 실제로
지키는 것은 이 판정이 아니라 **`pending_event_metadata.metadataHash` UNIQUE** 다 — 워커도
`findMany` → 경기별 `create` 라 그 사이가 트랜잭션이 아니고, 제목이 `"{원정} vs {홈}"` 이라
같은 경기는 항상 같은 해시가 나오기 때문이다. 판정이 어긋나 생기는 것은 *"목록은 된다는데
POST 가 거절한다"* 는 혼란이고, 그것은 테스트가 잡을 수 있다.

🔴 **그래서 admin 서비스는 P2002 를 반드시 매핑해야 한다** (§3-4). 판정을 통과한 뒤
`createFor` 에 닿기까지 사이에 워커 틱이 먼저 만들면 UNIQUE 가 터지는데, 매핑이 없으면
**500 으로 나간다.**

### 3-3. `GET /api/v1/admin/kbo-games`

```
GET /api/v1/admin/kbo-games?date=2026-09-22      (생략 시 오늘 KST)
200 { "data": { "games": [ {
  "gameId": "31", "gameDate": "2026-09-22", "startsAt": "...",
  "awayTeam": "두산", "homeTeam": "한화", "stadium": "한화생명 볼파크",
  "status": "SCHEDULED", "bettingEventId": null,
  "creatable": false, "reason": "PENDING_EXISTS"
} ] } }
```

- `creatable: true` 면 `reason` 이 **없다** ([-883](https://ssafy.atlassian.net/browse/S15P21A503-883)
  의 `available`/`reason` 과 같은 계약).
- `AdminGuard` + `@ApiBearerAuth()`. 기존 admin 컨트롤러와 같다.

**그날 경기를 전부 담는다.** `SCHEDULED` 만 담으면 우천 취소된 경기가 목록에서 통째로
사라지고, QA 는 *"경기가 왜 안 보이지"* 로 헤맨다 — **그것이 이 티켓이 없애려는 상황**이다.
사유를 보여주는 것이 목적인 목록에서 사유 하나(`NOT_SCHEDULED`)를 숨기는 것은 앞뒤가 안 맞는다.

- **정렬은 `startsAt` 오름차순** — 워커의 `orderBy` 와 같게 둔다.
- **페이지네이션을 넣지 않는다.** KBO 는 하루 5경기 안팎이다. 다른 관리자 목록에 있다고
  따라 넣으면 요청받지 않은 유연성이 된다.
- `date` 는 **열람용**이다. 오늘이 아닌 날짜를 넣으면 §2-5 대로 빈 목록이거나 전부
  `TOO_EARLY` 다 — **왜 못 만드는지 보이는 쪽**이 QA 에 낫다.

### 3-4. `POST /api/v1/admin/kbo-games/{gameId}/betting-event`

`202` + `{ metadataHash, chainId, txHash }`.

| 상황 | 응답 |
|---|---|
| 그런 경기가 없다 | 404 `NOT_FOUND` |
| `assessCreation` 이 막았다 | 409 `GAME_EVENT_NOT_CREATABLE` · `details.reason` = **목록과 같은 값** |
| 🔴 판정 통과 후 UNIQUE 가 터졌다 (P2002) | 409 `GAME_EVENT_NOT_CREATABLE` · `details.reason: 'PENDING_EXISTS'` — 워커 틱이 먼저 만든 경우다. **매핑이 없으면 500 으로 나간다** |
| 체인이 되돌렸다 | 422 `EVENT_CHAIN_REJECTED` (생성 경로라 확정·취소의 409 가 아니다) |
| 체인에 못 보냈다 | 502 `CHAIN_SEND_FAILED` |

`ERROR_CODES` 에 `GAME_EVENT_NOT_CREATABLE` 하나만 더한다 — 사유 4종을 코드로 쪼개면 목록의
`reason` 과 두 벌이 되어 완료 기준 3 이 깨진다.

### 3-5. 워커 재사용 — `createOne` 을 던지는 쪽과 삼키는 쪽으로 가른다

**나누는 이유는 실패를 다루는 방식이 두 경로에서 정반대이기 때문이다.**

워커는 경기 여러 건을 루프로 돈다. 3번째에서 예외가 밖으로 나가면 4·5번째 경기의 이벤트가
안 만들어지므로, 실패를 **삼키고** `false` 만 돌려주는 것이 맞다. API 는 반대다 — 실패 사유에
따라 422 인지 502 인지 갈라서 돌려줘야 하는데 `false` 로는 그 판단을 못 한다.

```
createFor(game, createdBy)          ← 실제 절차. 실패하면 대기 줄 정리만 하고 **에러를 그대로 던진다**
   ├── 워커 createOne               ← try/catch 로 감싸 로그만 남기고 false   (지금 동작 그대로)
   └── admin 서비스                  ← try/catch 로 감싸 AdminTxError → AppException(422/502)
```

안쪽은 던지기만 하고 바깥 둘이 각자 받는다. 해시 계산 · 사전 정보 선수집 · 대기 줄 저장 ·
전송이 **한 곳에만 있게 된다.**

**`createdBy` 는 "이 이벤트를 누가 만들었나" 를 적는 `users` FK 다.** 워커에는 요청한 사람이
없는데 FK 라 실재하는 사용자가 필요해서, 코드가 `ADMIN` 롤 중 `id` 가 가장 작은 계정을
집어넣는 편법을 쓴다. **API 는 실제로 누른 관리자가 있으므로 `@CurrentUser()` 의 `userId` 를
그대로 넣는다.**

### 3-6. 함께 고치는 것

- `KboGamesModule` 에 `controllers` 추가 (지금은 없다)
- `be/src/modules/README.md` §11 에 두 경로 추가 — `readme-routes.spec.ts` 가 보는 자리다
- 🔴 **워커의 `createdBy` 주석을 정정한다.** 지금 *"손으로 만든 이벤트와의 구분은 `gameId`
  유무가 이미 해 준다"* 고 적혀 있는데, **이 티켓이 만드는 이벤트에는 `gameId` 가 붙는다.**
  머지되는 순간 그 서술이 거짓이 된다. 머지 뒤 워커 생성분과 이 API 생성분을 가르는 신호는
  `createdBy` 뿐이고, QA 관리자가 하필 첫 번째 관리자 계정이면 그것도 구분되지 않는다 —
  주석에 그 한계까지 적는다

## 4. 검증

### 4-1. 단위 — `event-creation.rules.spec.ts`

| 확인할 것 | 방법 |
|---|---|
| 사유 5종이 각각 나온다 | 조건별 케이스 |
| 판정 순서 | 내일 경기는 이벤트가 있어도 `TOO_EARLY`, **어제 경기는 `TOO_EARLY` 가 아니라 `CLOSE_PASSED`** |
| 리드타임 조건이 **없다** | 시작 5시간 전 경기가 `creatable: true` |

### 4-2. e2e — `be/test/admin-kbo-games.e2e-spec.ts`

**실 DB(`db-test`, 5443)가 필요하고, 체인은 `CHAIN_ADAPTER=mock` 이라 나가지 않는다.**
형식은 [`admin-create-event.e2e-spec.ts`](../../../be/test/admin-create-event.e2e-spec.ts) 와
[`event-creation.integration-spec.ts`](../../../be/test/event-creation.integration-spec.ts) 를 따른다.

| 층 | 확인할 것 |
|---|---|
| 가드 | 비로그인 401 · 일반 사용자 403 — 관리자 API 라 뚫리면 바로 사고다 |
| 검증 | 정의되지 않은 쿼리 파라미터에 400 (`forbidNonWhitelisted`) |
| 목록 | 사유 5종이 나오는 경기를 심어 `creatable`/`reason` 조합 확인 |
| **판정 일치** | 같은 경기로 GET `reason` == POST `details.reason` — **완료 기준 3 을 실제로 지키는 자리** |
| POST 성공 | 202 · 대기 줄 한 줄 · **`gameId` 가 실제로 박혔는지** |
| POST 중복 | 같은 경기에 두 번 → 대기 줄이 **하나** · 두 번째가 409 `PENDING_EXISTS` |
| 사전 정보 | 사전 정보 없는 경기에 POST → `ai_contents` 에 `PRE_INFO` 가 생겼는지 |
| **드리프트 검사** | 여러 상태의 경기를 심고, 워커 `where` 로 뽑힌 집합 == `assessCreation` 이 `creatable` 로 본 집합(리드타임 조건 추가). **§3-2 의 A안을 지탱하는 검사** |

**`gameId` 가 대기 줄에 박혔는지**가 *"체인까지 원인을 파고들어야 하는 상황"* 을 막는 칸이다.
거기서부터 인덱서 결합까지는
[`event-created.integration-spec.ts`](../../../be/test/event-created.integration-spec.ts) 가 이미
덮고 있고, 862 는 워커와 **같은 모양의 대기 줄**을 만들기만 하면 그 경로를 그대로 탄다.

### 4-3. 기존 것이 안 깨졌는지

| 확인할 것 | 방법 |
|---|---|
| 워커 동작이 안 바뀌었다 | 기존 `event-creation.worker.spec.ts` · `event-creation.integration-spec.ts` 무수정 통과 |
| 모듈 경계 | `pnpm depcruise` |
| README 경로 | `readme-routes.spec.ts` 통과 |
| 최종 | MR 직전 `pnpm lint` · `pnpm typecheck` 각 1회 |

### 4-4. ⚠️ CI 가 e2e 를 돌리지 않는다

`infra/jenkins/run-ci.sh` 는 `pnpm --filter be test`(단위)만 부르고 `test:e2e` 를 부르지 않는다.
**§4-2 는 로컬에서 손으로 돌려야 도는 검사다.** 돌린 명령과 결과를 결과 문서에 남긴다.

## 5. 하지 않을 것

- **워커의 리드타임·주기 상수를 바꾸지 않는다.** 면제는 API 경로에만 둔다
- **`betting-events` 모듈로 옮기거나 depcruise 예외를 추가하지 않는다**
- **이미 만들어진 이벤트의 재생성·삭제 경로를 만들지 않는다** — 온체인이라 되돌릴 수 없고 티켓 밖이다
- **[-863](https://ssafy.atlassian.net/browse/S15P21A503-863)(수동 일정 수집)을 같이 구현하지 않는다.** 같은 컨트롤러에 붙지만 별개 티켓이다
- **FE 화면을 만들지 않는다.** 티켓의 용도가 QA·테스트라 1차 소비자는 Swagger 다. ⚠️ **prod
  Swagger 를 닫으면 이 API 를 부를 수단이 사라진다** — 시연 이후에도 쓸 계획이면 그때 FE
  티켓이 필요하다. 결과 문서에 남긴다
- **`storeEmpty` 정책과 정오 잡의 후보 조건을 손대지 않는다.** §2-4 의 상한이 이 경로를 막으므로
  그쪽을 바꿀 이유가 없어진다
- 응답 DTO 를 `betting-events` 것과 공유하지 않는다 — 모듈 경계가 막는다. 같은 모양의 DTO 가 두 벌 생기는 것은 감수한다

## 6. 예상 커밋

1. `feat: [S15P21A503-862] 베팅 이벤트 생성 판정 분리`
2. `feat: [S15P21A503-862] 관리자 경기 목록·이벤트 생성 API 추가`
3. `test: [S15P21A503-862] 관리자 경기 API e2e 추가`
4. `docs: [S15P21A503-862] 계획서·결과 문서 추가`

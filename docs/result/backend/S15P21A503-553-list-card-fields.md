# [S15P21A503-553] 이벤트 목록 응답에 카드 표시용 칸 추가 — 결과

| | |
|---|---|
| 티켓 | [S15P21A503-553](https://ssafy.atlassian.net/browse/S15P21A503-553) `[BE] 이벤트 목록 응답에 카드 표시용 칸 추가` |
| 상위 에픽 | [S15P21A503-84](https://ssafy.atlassian.net/browse/S15P21A503-84) `[DEV] 1.2 사용자가 배팅 목록을 조회한다.` |
| 브랜치 | `feature/S15P21A503-553-list-card-fields` (develop 기준) |
| 계획서 | [`docs/plan/backend/S15P21A503-553-list-card-fields.md`](../../plan/backend/S15P21A503-553-list-card-fields.md) |
| 결과 | **목록 응답에 칸 넷(`pool` · `poolShareBp` · `participantCount` · `game`)을 실었다. 집계는 페이지당 쿼리 1회다. FE 코드는 고치지 않았다.** |

---

## 0. 개념 정리 — 이 문서에 계속 나오는 말

| 말 | 뜻 |
|---|---|
| **목록 / 상세** | `GET /api/v1/betting-events` (여러 건) / `GET /api/v1/betting-events/{id}` (한 건). 관리자 목록(`/admin/betting-events`)은 공개 목록과 **같은 조회 함수를 공유**하고 한 칸만 더 붙인다 |
| **풀(pool)** | 한 선택지에 걸린 돈의 합. **확정(`CONFIRMED`) 베팅만** 센다 |
| **지분(`poolShareBp`)** | 전체 풀에서 그 선택지가 차지하는 비율. 기준점(basis point) 정수로 `10000` 이 100% 다 |
| **배당(`oddsBp`)** | 체인에서 읽은 배율. **풀과 출처가 다르다** — 풀은 DB 집계, 배당은 컨트랙트가 센 값 |
| **`groupBy`** | Prisma 의 집계 쿼리. `GROUP BY` 한 번으로 합계와 건수를 함께 받는다 |
| **자동 생성 / 수동 생성 이벤트** | 워커가 KBO 경기를 보고 만든 것 / 관리자가 손으로 만든 것. 앞은 `kbo_games` 행에 연결돼 있고 뒤는 아니다 |

---

## 1. 무엇이 문제였나

FE 가 목록 카드를 개편하면서([S15P21A503-528](https://ssafy.atlassian.net/browse/S15P21A503-528), 완료) **카드가 쓰려는 값 넷이 목록 응답에 없었다.** FE 는 그 칸들을 optional 로 타입에 넣고 파서를 *"있으면 받는다"* 로 만들어 둔 채 목업으로만 화면을 켜 놓은 상태였다.

```
목업 모드   비율 바 보임 · 참여 인원 보임        ← 개발자가 보는 화면
실서버      비율 바 없음 · 참여 인원 없음        ← 사용자가 보는 화면
```

**이 작업은 FE 코드를 한 줄도 건드리지 않고 그 차이를 없앤다.**

---

## 2. 구조 — 무엇이 어디에 생겼나

### 2-1. 바뀐 파일

```
be/
├── src/modules/betting-events/
│   ├── betting-events.service.ts          집계 1회 추가 · kboGame 조인 · toItem 확장
│   ├── betting-events.service.spec.ts     「카드 표시용 칸」 11개 추가
│   └── dto/
│       ├── betting-events-page.response.dto.ts    칸 넷 선언
│       └── betting-event-detail.response.dto.ts   설명 문구 둘 갱신 (칸 변화 없음)
└── test/
    ├── betting-events-list.e2e-spec.ts       비로그인 응답에 넷이 실리는지 · 3개 추가
    ├── admin-betting-events-list.e2e-spec.ts 파서 타입 단언에 새 칸 반영
    └── betting-event-detail.e2e-spec.ts      「목록엔 없다」 단언을 뒤집음
```

### 2-2. 응답이 어떻게 달라졌나

```jsonc
// GET /api/v1/betting-events  (items[0])
{
  "id": "59",
  "title": "9/5 한화 vs LG",
  "options": [
    { "optionIndex": 0, "label": "한화", "oddsBp": "14250",
      "pool": "20000", "poolShareBp": 6666 },   // ← 새 칸 둘
    { "optionIndex": 1, "label": "LG",  "oddsBp": "28500",
      "pool": "10000", "poolShareBp": 3333 }
  ],
  "participantCount": 3,                         // ← 새 칸
  "game": {                                      // ← 새 칸 (수동 생성이면 null)
    "id": "7", "gameDate": "2026-09-05",
    "startsAt": "2026-09-05T09:30:00.000Z",
    "awayTeam": "한화", "homeTeam": "LG", "status": "SCHEDULED"
  }
  // …기존 칸은 그대로
}
```

**상세 응답의 칸은 하나도 바뀌지 않았다.** 상세에서 바뀐 것은 설명 문구뿐이다.

### 2-3. 목록 한 페이지가 던지는 쿼리 — 3 → 4

```
                 전                                후
① bettingEvent.count                  ① bettingEvent.count          ┐ 동시
② bettingEvent.findMany               ② bettingEvent.findMany       ┘
③ 체인 멀티콜 1회                      ③ bet.groupBy  ★새로 추가      ← 페이지 전체 1회
                                      ④ 체인 멀티콜 1회
```

★ 는 **페이지의 이벤트 ID 들에 `IN` 을 거는 한 번**이다. 건수에 비례해 늘지 않는다.
`findMany` 와 동시에 돌릴 수 없다 — **페이지 결과가 나와야 집계할 ID 를 안다.**

### 2-4. 값이 흐르는 길

```
bet.groupBy(by: [eventId, optionIndex])
        │  _sum.amount (금액)   _count (행 수)
        ▼
  PoolSnapshot : 이벤트ID → 선택지번호 → { amount, bettors }
        │
        ▼  toItem
  ┌─ options[].pool         ← amount
  ├─ options[].poolShareBp  ← amount ÷ totalPool   (toDetailOption 이 계산)
  └─ participantCount       ← 선언된 선택지들의 bettors 합
```

---

## 3. 코드 — 파일별로 무엇을 왜

### 3-1. `betting-events.service.ts` — `fetchPools()` 신설

```ts
private async fetchPools(eventIds: readonly bigint[]): Promise<PoolSnapshot> {
  // 빈 페이지에 IN () 을 만들지 않는다. 쓸모없는 왕복이다.
  if (eventIds.length === 0) return new Map();

  const sums = await this.prisma.bet.groupBy({
    by: ['eventId', 'optionIndex'],
    where: { eventId: { in: [...eventIds] }, status: { in: POOLED_BET_STATUSES } },
    _sum: { amount: true },
    _count: true,
  });
  …
}
```

세 가지를 의도적으로 그렇게 했다.

| 결정 | 왜 |
|---|---|
| `by` 에 `eventId` 를 더했다 | 상세(`getEvent`)의 groupBy 와 **차이는 이것 하나**다. 건마다 부르면 페이지당 최대 100회가 된다 |
| `_sum` 과 `_count` 를 같이 받는다 | 금액과 인원이 **같은 결과에서** 나온다. 쿼리가 둘로 늘지 않는다 |
| `POOLED_BET_STATUSES` 를 그대로 쓴다 | 상세와 같은 기준(`CONFIRMED`)이다. 접수(`QUEUED`)를 섞으면 *"참여 1명인데 풀 0"* 인 카드가 생기고 같은 화면의 온체인 배당과도 어긋난다 |

인덱스는 새로 만들지 않았다. `bets` 의 `@@index([eventId, status, batchId])` 선두 두 칸을 그대로 탄다.

**참여 인원에 `DISTINCT` 가 없다.** `bets` 의 `@@unique([eventId, walletAddress])`(1인 1이벤트 1회)와 `users.walletAddress` 의 unique 가 겹쳐 **이벤트당 유저는 최대 1행**이라, 행을 세면 그것이 참여 인원이다.

### 3-2. `betting-events.service.ts` — `toItem()` 이 계산을 상세와 공유한다

```ts
const byOption = pools.get(row.id);
const options = row.options.map((option) => ({
  ...option,
  pool: byOption?.get(option.optionIndex)?.amount ?? 0n,
  bettors: byOption?.get(option.optionIndex)?.bettors ?? 0,
}));
const totalPool = options.reduce((sum, option) => sum + option.pool, 0n);

options.map((option) => toDetailOption(option, totalPool, …))
```

- **`toDetailOption` 을 상세와 공유한다.** 만드는 모양이 같아 계산을 두 벌로 두지 않았다. 값이 어긋날 위험은 선언이 아니라 계산 쪽에 있다
- **선언된 선택지만 본다.** 집계 결과를 통째로 더하면 화면에 보이는 `pool` 들의 합·인원과 어긋날 여지가 생긴다 — 상세의 `totalPool` 이 쓰는 규칙과 같다
- 집계에 없는 선택지는 **0 이다.** 아무도 걸지 않은 선택지는 `GROUP BY` 결과에 아예 나오지 않는다. 체인 조회 실패를 센티널로 구분해야 하는 `oddsBp` 와 다른 점이라 `PoolSnapshot` 주석에 적어 두었다

`toAdminItem` 은 `toItem` 을 호출하므로 관리자 목록도 자동으로 따라온다. *"pendingFinalization 을 빼면 두 경로의 본문이 같다"* 단언은 그대로 통과한다.

### 3-3. `betting-events-page.response.dto.ts` — 칸 넷 선언

`game` 의 타입은 상세의 `BettingEventGameDto` 를 **import 해서 재사용**했다. 이 파일은 이미 같은 파일에서 `ODDS_UNAVAILABLE` 을 import 하고 있어 방향이 같고, 순환이 생기지 않는다.

`game` 설명에 **홈/원정 판정 근거**를 적었다. 코드에서 확인한 사실이다 — [`event-creation.worker.ts:187`](../../../be/src/modules/kbo-games/event-creation.worker.ts#L187) 이 선택지를 `labels = [game.awayTeam, game.homeTeam]` 순서로 만들므로 **자동 생성 이벤트는** `optionIndex 0 = 원정`, `1 = 홈` 이 확정이다. 수동 생성 이벤트(`game === null`)에는 그 규칙이 없다 — `label` 이 관리자 자유 입력이라 어느 쪽이 홈인지 알 방법이 없다.

**DTO 클래스는 상세 것과 합치지 않았다.** 이번 변경으로 목록 선택지와 상세 선택지의 필드는 같아졌지만, 쓰이는 자리가 달라 설명이 달라야 한다 — 목록은 카드의 비율 바가 읽고 상세는 베팅 창이 읽는다. (계획서 §7 ① 참조, 사용자 확인을 받아 결정)

### 3-4. `betting-event-detail.response.dto.ts` — 사실이 아니게 된 서술 둘

**칸은 하나도 바꾸지 않았다. 문구만 고쳤다.**

| 자리 | 전 | 후 |
|---|---|---|
| 파일 상단 | *"목록은 페이지당 최대 100건이라 **건마다** 선택지별 집계를 돌리면 조회 비용이 뛴다"* | 그 비용이 생기지 않는 이유(페이지 통째 집계)를 적고, 그래도 클래스를 안 합친 이유로 대체 |
| `game` 필드 | *"**목록 응답에는 이 칸이 없다.**"* | *"목록 응답에도 같은 모양으로 실린다"* |

---

## 4. 검증 결과

전부 실제로 돌린 것이다. **기준 커밋은 `b126819`** — 작업 중 `develop` 이 7커밋 앞서가서 따라잡은 뒤 다시 돌린 결과다(겹치는 파일은 없었다).

| 명령 | 결과 |
|---|---|
| `pnpm test` (단위) | **1235 passed / 62 suites** |
| `pnpm test` (e2e · 실 DB) | **800 passed · 29 skipped · 6 todo / 43 suites** |
| `pnpm lint` | **통과** (be · @app/shared) |
| `pnpm typecheck` | **통과** (be · fe · contracts · @app/shared) |

### 4-1. 새로 쓴 단위 테스트 11개 — `「카드 표시용 칸」`

| 무엇을 잠그나 |
|---|
| 선택지에 `pool` · `poolShareBp` 를 상세와 같은 모양으로 싣는다 |
| 베팅이 없는 선택지는 `pool` 0 · `poolShareBp` 0 이다 |
| `participantCount` 는 선택지별 인원의 합이다 |
| 베팅이 하나도 없으면 `participantCount` 는 0 이다 |
| 확정만 세도록 상세와 같은 상태 조건(`CONFIRMED`)으로 묻는다 |
| **이벤트가 몇 건이든 집계 쿼리는 페이지당 한 번이다** ← 완료 기준 ④ |
| 페이지가 비면 집계를 아예 묻지 않는다 |
| 집계 결과를 이벤트별로 갈라 담는다 (섞이면 남의 판이 카드에 뜬다) |
| 연결된 경기를 상세와 같은 모양으로 싣는다 |
| 수동 생성 이벤트의 `game` 은 `null` 이다 |
| 경기 6칸을 상세와 같게 요청한다 |

### 4-2. e2e — 비로그인 계약

`betting-events-list.e2e-spec.ts` 에 3개를 더했다. 완료 기준 *"비로그인에서 200 이다"* 를 실제 DB·실제 HTTP 로 확인한다.

- 토큰이 없어도 풀·지분·참여 인원·경기를 받는다 (확정 베팅 2건 · 연결된 경기 1건을 심고 확인)
- 접수(`QUEUED`) 상태 베팅은 풀에도 참여 인원에도 들어가지 않는다
- 연결된 경기가 없으면 `game` 이 `null` 이다

### 4-3. 기존 테스트 중 **뒤집은** 것 하나

`betting-event-detail.e2e-spec.ts` 의 *"목록 응답에는 이 칸이 없다"* 는 이번 변경으로 **틀린 단언**이 됐다. 지우지 않고 뒤집었다 — 이제 *"목록 응답에도 같은 모양으로 실린다"* 로, 두 응답의 `game` 이 **깊은 비교로 같은지**를 잠근다. 갈라지면 프론트가 파서를 나눠야 하기 때문이다. 왜 뒤집혔는지는 테스트 주석에 남겼다.

`admin-betting-events-list.e2e-spec.ts` 의 *"프론트 파서가 요구하는 타입 그대로 내려준다"* 는 선택지를 **정확히 일치**로 단언하고 있어 새 칸 둘을 더했고, `participantCount` · `game` 의 기본값 단언도 함께 넣었다.

### 4-4. 수동 확인 — 개발 DB·실제 화면

자동 테스트는 전부 목이거나 테스트 DB라, **개발 DB(5442)와 실행 중인 BE·FE로 눈으로 확인**했다.

| 확인한 것 | 결과 |
|---|---|
| 네 칸이 실제 응답에 나온다 | ✅ `GET /api/v1/betting-events` |
| **목록과 상세가 같은 값이다** | ✅ 베팅이 있는 이벤트 5건 전부 `pool`·`poolShareBp`·`game` 일치 |
| **홈/원정 규칙** | ✅ `opt0 키움 / opt1 삼성` = `awayTeam 키움 / homeTeam 삼성`. §3-3 의 근거가 실제 데이터로 확인됐다 |
| 한쪽 독차지 시 `oddsBp` 하한 | ✅ `9500` — 문서가 적은 값 그대로 |
| 거절(`REJECTED`) 건 제외 | ✅ 그 이벤트의 `participantCount` 가 0 |
| 분할 케이스 | ✅ 확정 베팅을 하나 더 넣어 `10000 : 5000` 을 만들었더니 `6666 / 3333`, `participantCount 2` |
| **화면에 뜬다** | ✅ `http://localhost:5173/events` 카드에 `LG 66.66% / 삼성 33.33%` 비율 바와 `참여 2명` |

> 확인용으로 넣은 베팅 1건은 **확인 후 삭제했고** 원래 상태(6건)로 돌아간 것을 응답으로 재확인했다.

**지분 합이 `9999` 가 되는 경우가 있다** (내림). 화면에는 영향이 없다 — FE 가 `flexGrow: poolShareBp` + `flexBasis: 0` 으로 **상대 비율**을 쓰기 때문에, 합이 10000이든 9999든 두 칸의 폭 비율은 같다.

### 4-5. 완료 기준 대조

| 티켓 완료 기준 | |
|---|---|
| `poolShareBp` · `pool` 이 상세와 같은 모양·뜻으로 목록 선택지에 실린다 | ✅ 같은 변환 함수(`toDetailOption`)를 쓴다 |
| `participantCount` 가 항목에 실리고 `CONFIRMED` 기준이다 | ✅ |
| `game` 이 상세와 같은 모양으로 항목에 실린다 (수동 생성은 `null`) | ✅ e2e 가 상세 응답과 깊은 비교로 잠근다 |
| 목록 한 페이지의 집계 쿼리가 1회다 | ✅ 단위 테스트가 `groupBy` 호출 횟수를 단언 |
| 상세 DTO 의 비용 서술과 "목록에는 없다" 서술을 갱신했다 | ✅ |
| 비로그인에서 200 이다 | ✅ e2e 3개 |

---

## 5. 아직 안 끝난 것 / 남은 위험

### 5-1. FE 는 아직 `game` 을 읽지 않는다

**BE 쪽은 다 됐고, 화면에 켜지는 것은 절반이다.**

| 카드가 쓰는 값 | 지금 |
|---|---|
| `poolShareBp` → 비율 바 | ✅ **바로 켜진다.** 파서가 이미 *"있으면 받는다"* 다 |
| `participantCount` → `참여 N명` | ✅ **바로 켜진다** |
| `isHome` → 홈 표시 `H` | ⚠️ **안 켜진다.** FE 가 `game` 을 읽어 `optionIndex 1 = 홈` 으로 채우는 작업이 남았다 |
| `venue` → 경기장 | ❌ **이번 범위가 아니다.** `kbo_games` 에 칸 자체가 없다 |

`game` 은 **그릇을 만든 것**이다. FE 후속 티켓이 필요하고, 그때까지 카드의 홈 표시는 목업에서만 보인다.

### 5-2. 경기장(`stadium`)은 별도 티켓이다

티켓이 *"`game` 칸이 경기장이 들어갈 그릇이 된다"* 고 적고 넘겼다. `kbo_games` 에 칸이 없어 BE 쪽은 스키마 변경부터 필요하다.

**다만 상류에는 값이 생겼다** — [S15P21A503-550](https://ssafy.atlassian.net/browse/S15P21A503-550)(2026-09-14 머지)이 AI 서버 `/api/schedule` 응답에 구장 정식명(`stadium`)을 더했다. 축약명→정식명 변환표도 그쪽에 있다. 경기장 티켓은 그 값을 받아 `kbo_games` 에 채우고 이 `game` 칸으로 내보내면 된다.

### 5-3. `myBetPlaced` 는 이번에 안 했다

FE 요청 문서의 🔴 요청 ②(`베팅 완료` 칩 · 정렬)는 이 티켓 범위가 아니다. **로그인 여부에 따라 값이 갈려** 비로그인 계약을 같이 설계해야 한다 — FE 는 `null` 을 제안해 두었다. 별도 티켓이 필요하다.

### 5-4. `participantCount` 는 상세에 없다

목록 카드에서 상세로 들어가면 그 숫자가 사라진다. 티켓이 목록만 말해서 범위 밖으로 뒀다. 넣는 것은 `getEvent` 의 기존 groupBy 에 `_count: true` 한 줄이라 **별도 티켓에서 한 줄로 끝난다.**

### 5-5. 풀과 배당은 여전히 출처가 다르다

새로 생긴 위험이 아니라 **원래 있던 성질**이다. `pool`·`poolShareBp` 는 DB 의 확정 베팅 집계이고 `oddsBp` 는 체인이 센 풀이라, 인덱서가 밀린 구간에서 잠시 어긋난다. 이제 **한 카드에 두 값이 같이 뜨므로 그 어긋남이 사용자 눈에 보일 수 있다.** 프론트가 `oddsBp` 에서 `poolShareBp` 를 역산하지 않는 이유이기도 하다 — 역산하면 체인 기준 숫자를 DB 기준 비율인 척 보여주게 된다. DTO 설명에 적어 두었다.

### 5-6. 페이로드가 커졌다

`size=100` 이면 항목마다 선택지당 2칸 + 항목 수준 2칸이 는다. 측정하지는 않았다 — 카드가 실제로 쓰는 값들이라 줄일 여지는 `pool`(카드가 안 쓴다) 정도인데, 티켓 완료 기준이 명시해 그대로 뒀다.

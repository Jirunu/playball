# [S15P21A503-233] 이벤트 조회 계약 정합성과 betting-events 리네이밍 — 결과 문서

> 이 문서는 **이 프로젝트를 처음 보는 사람**이 읽을 수 있게 썼습니다.
> §0에서 무엇이 어긋났는지 보고 → §1에서 구조 → §2부터 코드를 봅니다.

- **티켓**: [S15P21A503-233](https://ssafy.atlassian.net/browse/S15P21A503-233)
- **브랜치**: `feature/S15P21A503-233-betting-events-contract`
- **계획 문서**: [plan/frontend/S15P21A503-233-betting-events-contract.md](../../plan/frontend/S15P21A503-233-betting-events-contract.md)
- **결과**: 파일 11건 이동·개명 · 8건 내용 수정. **연동일에 목록이 죽는 원인 다섯 개를 제거**

---

## §0. 무엇이 어긋나 있었나

**백엔드가 붙는 날 관리자 이벤트 목록이 통째로 안 뜨는 상태였다.**

지금 안 터진 이유는 목업이 프론트 자기 문자열을 쓰기 때문이다. **목업이 실제와 다른 규칙을
가르치고 있어서** 화면은 멀쩡해 보이는데 계약은 어긋나 있었다.

### 0-1. 파서가 예외를 던지던 세 곳

| # | 프론트 | 백엔드 실제 | 증상 |
|---|---|---|---|
| 1 | `id: number` | **문자열** | **첫 응답부터** 터진다 |
| 2 | `CANCELED` (L 하나) | **`CANCELLED`** (L 둘) | 취소 건이 하나만 있어도 페이지 전체가 안 뜬다 |
| 3 | `SCHEDULED` 포함 | **없는 상태** | 필터에 있는데 결과가 늘 비어 있다 |

**2번의 파급이 특이하다.** `isStatus` 가 `false` 를 내면 `parseBettingEvent` 가 예외를 던지고,
그 예외가 `items.map(...)` 전체를 무너뜨린다. **한 건이 나머지 전부를 끌고 죽는다.**

`id` 가 문자열인 이유는 체인 값이 자바스크립트 `number` 범위를 넘기 때문이다. 백엔드가
ID·금액을 전부 문자열로 내보낸다.

### 0-2. 오류 없이 조용히 틀리던 두 곳

**4. 선택지 식별자가 `optionIndex` 이고 0부터다**

목업이 `id: 1, 2` 를 쓰고 있었다. 체인에 기록되는 값은 `optionIndex` 이고 0부터라,
그대로 두면 **베팅이 한 칸 밀린 선택지로 들어간다.** 오류가 안 나서 더 위험하다.

**5. `openTime` 은 백엔드에 없는 개념이다**

```
이벤트 생성 ─── displayClosesAt ─── closesAt ─── startsAt
                  (화면 마감)      (온체인 마감)   (경기 시작)
```

"참가 시작 시각" 이라는 값이 없다 — **만들어지는 순간부터 참가 가능**하다.
그리고 `startsAt`(경기 시작)은 **마감보다 뒤**다. 프론트 이해와 순서가 반대였다.

### 0-3. 마감이 두 개인 이유

`closesAt` 은 컨트랙트가 보는 마감이고, 화면에 보여줄 마감은 그보다 앞이다.

베팅은 서명을 모아 배치로 보낸다. 마감 직전에 접수된 건은 배치가 체인에 도착하는 사이에
온체인 마감이 지나버릴 수 있고, **그러면 컨트랙트가 그 건들을 전부 거절한다.** 여유를 두고
미리 접수를 닫으면 배치가 도착할 때 아직 `closesAt` 이전이라 정상 수용된다.

**계산은 백엔드가 해서 `displayClosesAt` 으로 내려준다.** 프론트에 "마감 N초 전" 같은 상수를
두지 않는다 — 로컬 15초 / 테스트넷 60초로 환경마다 다르다.

---

## §1. 구조

### 1-1. 리네이밍

```
features/prediction-events/  →  features/betting-events/

adminPredictionEventsApi.ts      →  adminBettingEventsApi.ts
predictionEventsAdapter.ts       →  bettingEventsAdapter.ts
httpPredictionEventsAdapter.ts   →  httpBettingEventsAdapter.ts
mockPredictionEventsAdapter.ts   →  mockBettingEventsAdapter.ts
adminPredictionEventsAdapter.ts  →  adminBettingEventsAdapter.ts
PredictionEventCard.tsx          →  BettingEventCard.tsx
AdminPredictionEventCard.tsx     →  AdminBettingEventCard.tsx

PredictionEvent · PredictionEventPage · …  →  BettingEvent · BettingEventPage · …
/api/v1/admin/prediction-events             →  /api/v1/admin/betting-events
```

`AdminEventList.tsx` · `AdminEventCreate.tsx` 는 이름에 도메인이 없어 그대로 뒀다.

> Windows 에서 폴더를 통째로 `git mv` 하면 dev 서버가 잡고 있어 `Permission denied` 가 난다.
> 파일 단위로 옮겼다.

### 1-2. 상태값의 원본이 바뀌었다

```
전:  features/betting-events/model/types.ts 가 5종을 직접 정의
후:  @app/shared 의 BETTING_EVENT_STATUSES 4종을 재export
```

**상태값 문자열을 코드에 직접 적지 않는다.** DB 가 `VarChar` 라 CHECK 제약이 없어 오타를
막을 곳이 타입뿐이다.

라벨 맵 두 곳이 `Record<BettingEventStatus, string>` 이라 **키가 하나만 어긋나도 컴파일이
실패한다.** 5종에서 4종으로 줄이는 작업을 타입이 강제했다.

---

## §2. 코드

### 2-1. `model/types.ts` — 타입을 확정본으로

| 필드 | 전 | 후 |
|---|---|---|
| `id` | `number` | **`string`** |
| `options[]` | `{ id: number, label }` | **`{ optionIndex: number, label }`** |
| `status` | 자체 5종 | `@app/shared` 4종 |
| `openTime` | `string \| null` | **삭제** |
| `closeTime` | `string` | **`closesAt`** |
| — | | **`startsAt`** · **`displayClosesAt`** |
| — | | **`minBet`** · **`maxBet`** (문자열) |
| — | | **`description`** (`string \| null`) · **`category`** |

`optionIndex` 만 `number` 로 둔 것은 **순서를 나타내는 정수**라서다. `id` 나 금액과 달리
큰 수가 될 일이 없다.

### 2-2. 파서 — 느슨하게 받지 않는다

```ts
if (
  typeof value.id !== 'string' ||
  ...
  typeof value.displayClosesAt !== 'string' ||
```

`displayClosesAt` 을 **필수로 뒀다.** 백엔드가 제안했지만 아직 구현되지 않았는데,
필수로 두면 안 보낼 때 파서가 바로 잡아낸다. **조용히 틀리느니 시끄럽게 실패하는 쪽**이
이 티켓의 방침이다.

### 2-3. `app/types.ts` — `PaginationMeta` 제거

백엔드가 확정했다.

> 봉투 `{ success, data }` 는 인터셉터가 전역으로 씌우므로 `meta` 를 형제로 두지 않는다.

```json
{ "success": true,
  "data": { "items": [], "page": 1, "size": 20,
            "totalElements": 137, "totalPages": 7 } }
```

**필드 이름은 프론트 파서가 쓰던 것을 그대로 쓰기로 했다.** 파서는 안 고쳤고,
`PaginationMeta` 와 `ApiSuccess.meta` 만 지웠다 — **백엔드가 영영 보내지 않는 필드**다.

`client.ts` 의 "목록 응답의 meta 는 여기서 버려진다" 주석도 사실이 아니게 되어 고쳤다.

### 2-4. 목업이 실제 모양을 흉내 낸다

```ts
{
  // ⚠️ 이 한 건이 목록 전체를 무너뜨리던 것이다 (CANCELED vs CANCELLED).
  id: '53',
  status: 'CANCELLED',
  ...
}
```

**취소된 이벤트를 반드시 하나 둔다.** 완료 기준 2("취소 건이 섞여도 목록이 뜬다")를 목업으로
재현할 수 있어야 한다.

시드도 KBO 구단으로 바꿔 백엔드 시드와 결을 맞췄다.

### 2-5. 화면 — 무엇을 마감으로 보여줄지

```tsx
<dt>참가 마감 </dt><dd>{formatDate(event.displayClosesAt)}</dd>
<dt>경기 시작 </dt><dd>{formatDate(event.startsAt)}</dd>
<dt>베팅 금액 </dt><dd>{event.minBet} ~ {event.maxBet}</dd>
```

**온체인 마감이 아니라 화면 마감을 보여준다.** 사용자가 실제로 참가할 수 있는 시각이
이쪽이고, 그 사이 구간은 대기 중인 베팅을 체인에 밀어 넣는 여유다.

---

## §3. 검증 결과

### 3-1. 정적 검사

| 명령 | 결과 |
|---|---|
| `pnpm --filter fe typecheck` | 통과 |
| `pnpm --filter fe lint` | 통과 (oxlint) |
| `pnpm fe:build` | 통과 (320.64 kB) |

### 3-2. 화면 — 취소 건이 섞인 목록

| 검증 | 결과 |
|---|---|
| **취소 건 포함 목록** | **5건 전부 렌더링.** 취소(#53)가 다른 4건을 끌고 죽지 않는다 |
| 상태 필터 | `전체 / 진행 중 / 마감 / 정산 완료 / 취소` — **`SCHEDULED` 없음** |
| `CANCELLED` 필터 | 총 1개, 취소 건만 표시 |
| 카드 표시 | 참가 마감 · 경기 시작 · 베팅 금액 · 생성 |
| 이벤트 번호 | `#57` — 문자열 그대로 |
| 생성 폼 회귀 | 입력 12개, 카테고리 `KBO` 정상 (`-38`) |
| 라우트 | `/admin/events` · `/admin/events/new` 정상 |
| 375px | 가로 스크롤 없음 |

### 3-3. 파서를 직접 태워 확인

목업 어댑터의 결과가 파서를 통과한 뒤의 값을 검사했다.

```
id 타입                         string
minBet 타입                     string
optionIndex 시작                0
선택지에 id 없나                 true
시각 순서 (화면마감<온체인마감<경기시작)  true
openTime 없나                   true
closeTime 없나                  true
CANCELLED 건 파싱됨              "53"
```

**목업이 파서를 통과한다**는 것이 완료 기준 1이다. 목업이 우회하면 연동 시점에 검증 안 된
채로 붙는다.

---

## §4. 아직 안 끝난 것과 남은 위험

### 4-1. 백엔드에 목록 엔드포인트가 아직 없다

`/api/v1/docs` 와 `ARCHITECTURE.md` 의 엔드포인트 표에 `health` · `auth/availability` ·
`auth/wallet-nonce` 셋뿐이다. **이 티켓은 미리 맞춰 두는 작업**이고, 연동일에는 매퍼 한 곳만
확인하면 된다.

### 4-2. 가정 두 가지

- **`displayClosesAt` 을 필수로 뒀다.** 백엔드가 제안했지만 구현 전이다. 안 보내면 파서가
  바로 잡는다 — 의도한 동작이지만 연동 첫날 걸릴 수 있다
- **API 경로를 `/api/v1/admin/betting-events` 로 바꿨다.** 컨벤션이 그렇다고 들었으나
  엔드포인트가 없어 문서로 확인할 수 없었다. `api/` 파일 상단 상수 한 줄이라 고치는 비용은 작다

### 4-3. 환경변수 이름은 아직 옛 이름이다

`VITE_PREDICTION_EVENTS_ADAPTER` 를 그대로 뒀고 코드에 이유를 주석으로 남겼다.

**지금 바꾸면 팀원의 기존 `.env` 가 조용히 목업으로 떨어진다.**
[`-234`](https://ssafy.atlassian.net/browse/S15P21A503-234) 가 오타에 `throw` 를 넣으므로,
그 변경과 **함께** 해야 스테일한 `.env` 가 시끄럽게 실패한다.

### 4-4. `-234` 로 넘긴 것

- 에러 코드 3종 추가 (`CONFLICT` · `UNPROCESSABLE_ENTITY` · `TOO_MANY_REQUESTS`) —
  `-230` 이 백엔드에 추가했고 프론트에 없다. 터지지는 않지만 폴백 문구로 뭉개진다
- 라우트 경로 상수화 · 라우트 구멍 · 주석 2건 · `.env.example` 낡은 설명

### 4-5. 사용자용 목록은 Slice 2-1 이다

이 티켓은 관리자 목록만 다뤘다. `BettingEventCard` 는 이미 도메인 이름이라 사용자 화면에서도
그대로 쓸 수 있다.

---

## §5. 한 줄 요약

**목업이 실제와 다른 규칙을 가르치고 있던 것**을 바로잡았다. `id` 를 문자열로, 상태값을
`@app/shared` 로, 선택지를 `optionIndex` 0부터로, `openTime` 을 `startsAt`·`closesAt`·
`displayClosesAt` 로 나눴다. **취소된 이벤트 한 건이 목록 전체를 끌고 죽던 것**이 이제
정상 렌더링된다.

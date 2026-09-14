# [S15P21A503-233] 이벤트 조회 계약 정합성과 betting-events 리네이밍 작업 계획

- **티켓**: [S15P21A503-233](https://ssafy.atlassian.net/browse/S15P21A503-233) — `[FE] 이벤트 조회 계약 정합성과 betting-events 리네이밍`
- **브랜치**: `feature/S15P21A503-233-betting-events-contract`
- **담당**: 임지영
- **상위 에픽**: [S15P21A503-84](https://ssafy.atlassian.net/browse/S15P21A503-84) `[DEV] 1.2 사용자가 배팅 목록을 조회한다.`
- **구현하는 슬라이스**: [S15P21A503-7](https://ssafy.atlassian.net/browse/S15P21A503-7) `Slice 1.2.1 생성된 이벤트를 목록에 노출한다`

**완료 기준**

1. 목업 응답이 실제 백엔드 응답과 필드명·타입이 같고, 같은 매퍼를 통과한다
2. **취소된 이벤트가 섞여 있어도 목록이 정상 렌더링된다**
3. 상태값 문자열을 코드에 직접 적은 곳이 없다
4. 선택지가 `optionIndex` 0부터로 표시된다

---

## 1. 왜 이 작업이 필요한가

**백엔드가 붙는 날 관리자 이벤트 목록이 통째로 안 뜬다.**

지금 안 터지는 이유는 목업이 프론트 자기 문자열을 쓰기 때문이다. 목업이 실제와 다른 규칙을
가르치고 있어서, 화면은 멀쩡해 보이는데 계약은 어긋나 있다.

`parsePredictionEvent` 가 예외를 던지는 지점이 **세 곳**, 오류 없이 조용히 틀리는 곳이
**두 곳** 더 있다.

## 2. 무엇이 어긋났나

### 2-1. 터지는 것 — 파서가 `TypeError` 를 던진다

| # | 지금 프론트 | 백엔드 실제 |
|---|---|---|
| 1 | `id: number` 로 검증 | **문자열**. `options[].id` · `minBet` · `maxBet` 도 |
| 2 | `CANCELED` (L 하나) | **`CANCELLED`** (L 둘) |
| 3 | `SCHEDULED` 를 목록에 포함 | **없는 상태** |

**2번이 특히 위험하다.** `isStatus` 가 `false` 를 내면 `parsePredictionEvent` 가 예외를 던지고,
그 예외가 목록 전체를 무너뜨린다. **취소된 이벤트가 하나만 있어도 페이지가 통째로 안 뜬다.**

**1번은 첫 응답부터 터진다.** 취소 이벤트가 없어도 모든 이벤트의 `id` 가 문자열이다.
체인 값이 자바스크립트 `number` 범위를 넘어 백엔드가 ID·금액을 전부 문자열로 내보낸다.

**3번은 백엔드 구조에서 나온다.** `betting_events` 행이 온체인 생성 이벤트를 인덱싱해서
만들어지므로 "아직 안 열린" 상태가 존재할 수 없다. 만들어지는 순간부터 참가 가능하다.

### 2-2. 조용히 틀리는 것 — 오류가 안 나서 더 위험하다

**4. 선택지 식별자가 `optionIndex` 이고 0부터 시작한다**

체인에 기록되는 값이 `optionIndex` 다. 지금 목업이 `id: 1, 2` 라 그대로 두면 **선택지가 한
칸씩 밀리고**, 베팅 API 연동에서 엉뚱한 선택지에 베팅하게 된다.

**5. `openTime` 은 백엔드에 없는 개념이다 — 이름만 바꾸면 안 된다**

```
이벤트 생성 ──────────── closesAt ──────── startsAt
 (이때부터 참가 가능)     (참가 마감)      (경기 시작)
```

"참가 시작 시각" 이라는 값이 없고, **`startsAt`(경기 시작)은 마감보다 뒤**다.
지금 프론트 이해와 순서가 반대다.

### 2-3. 마감 시각이 두 개다

`closesAt` 은 온체인 마감이고, 화면에 보여줄 마감은 그보다 앞이다. 막판 베팅이 체인에서
거절되는 것을 막는 여유 구간이다. **계산은 백엔드가 해서 `displayClosesAt` 으로 내려준다.**

⚠️ **프론트에 "마감 N초 전" 같은 상수를 두지 않는다.** 로컬 15초 / 테스트넷 60초로 환경마다
다르고, 프론트가 자기 값을 가지면 환경이 바뀔 때 조용히 어긋난다.

## 3. 현재 상태

### 있는 것

```
fe/src/features/prediction-events/
├─ model/types.ts                          PREDICTION_EVENT_STATUSES 5종
├─ api/adminPredictionEventsApi.ts         파서 · 매퍼 · getAll · create
├─ adapters/  (포트 · http · mock · env 스위치)
├─ components/
│  ├─ AdminEventList.tsx                   FILTER_STATUS_LABELS 5종
│  ├─ AdminEventCreate.tsx                 생성 폼 (S15P21A503-38)
│  ├─ PredictionEventCard.tsx              STATUS_LABELS 5종
│  └─ AdminPredictionEventCard.tsx
└─ index.ts
```

`@app/shared` 는 이미 `fe/package.json` 에 있고 `dist` 도 빌드되어 있다.

### 백엔드 상태

**이벤트 목록 엔드포인트는 아직 없다.** `/api/v1/docs` 와 `ARCHITECTURE.md` 의 엔드포인트
표에 `health` · `auth/availability` · `auth/wallet-nonce` 셋뿐이다.

즉 이 티켓은 **미리 맞춰 두는 작업**이다. 목업이 실제 모양을 흉내 내게 만들어, 백엔드가
붙는 날 매퍼 한 곳만 확인하면 되게 한다.

## 4. 무엇을 할 것인가

### 4-1. `@app/shared` 의 상태값을 쓴다

```ts
import { BETTING_EVENT_STATUSES, type BettingEventStatus } from '@app/shared'
```

**상태값 문자열을 코드에 직접 적지 않는다.** DB 가 `VarChar` 라 CHECK 제약이 없어 오타를
막을 곳이 타입뿐이다.

라벨 맵 두 곳(`AdminEventList` 의 `FILTER_STATUS_LABELS`, `PredictionEventCard` 의
`STATUS_LABELS`)이 5종에서 **4종**으로 줄어든다. `Record<BettingEventStatus, string>` 이므로
빠뜨리면 컴파일이 실패한다.

### 4-2. 타입을 백엔드 확정본으로

| 필드 | 지금 | 바꿀 것 |
|---|---|---|
| `id` | `number` | **`string`** |
| `options[].id` | `number` | **`optionIndex: number`** (0부터) |
| `status` | 자체 5종 | `@app/shared` 4종 |
| `openTime` | `string \| null` | **제거** |
| `closeTime` | `string` | **`closesAt`** |
| — | | **`startsAt`** 추가 (경기 시작) |
| — | | **`displayClosesAt`** 추가 (화면 마감) |
| — | | **`minBet` · `maxBet`** 추가 (문자열) |
| — | | **`description`** 추가 (선택) |

`optionIndex` 는 순서를 나타내는 정수라 `number` 가 맞다. `id` 나 금액과 달리 큰 수가 될
일이 없다.

### 4-3. `app/types.ts` 의 `PaginationMeta` 제거

백엔드가 확정했다.

> 봉투 `{ success, data }` 는 인터셉터가 전역으로 씌우므로 `meta` 를 형제로 두지 않는다.

```json
{ "success": true,
  "data": { "items": [], "page": 1, "size": 20,
            "totalElements": 137, "totalPages": 7 } }
```

**필드 이름은 지금 프론트 파서가 쓰는 것을 그대로 쓰기로 했다.** 파서는 안 고쳐도 되고,
`app/types.ts` 의 `PaginationMeta` 와 `ApiSuccess.meta` 만 지운다 — **백엔드가 영영 보내지
않는 필드**다.

### 4-4. 리네이밍

```
features/prediction-events/  →  features/betting-events/

adminPredictionEventsApi.ts      →  adminBettingEventsApi.ts
predictionEventsAdapter.ts       →  bettingEventsAdapter.ts
httpPredictionEventsAdapter.ts   →  httpBettingEventsAdapter.ts
mockPredictionEventsAdapter.ts   →  mockBettingEventsAdapter.ts
adminPredictionEventsAdapter.ts  →  adminBettingEventsAdapter.ts
PredictionEventCard.tsx          →  BettingEventCard.tsx
AdminPredictionEventCard.tsx     →  AdminBettingEventCard.tsx

PredictionEvent · PredictionEventPage · … →  BettingEvent · BettingEventPage · …
/api/v1/admin/prediction-events            →  /api/v1/admin/betting-events
```

`AdminEventList.tsx` · `AdminEventCreate.tsx` 는 이름에 도메인이 없어 그대로 둔다.

### 4-5. 목업 시드를 실제 모양으로

`id` 문자열 · `optionIndex` 0부터 · 4종 상태 · `startsAt`/`closesAt`/`displayClosesAt` ·
금액 문자열. **취소된 이벤트를 반드시 하나 넣는다** — 완료 기준 2를 목업으로 확인해야 한다.

`closesAt` 과 `startsAt` 의 순서도 실제와 맞춘다 (마감이 먼저, 경기 시작이 나중).

### 4-6. 화면 표시

`PredictionEventCard` 가 지금 `closeTime` 을 "마감" 으로 보여준다. 바꿀 것.

- **마감** → `displayClosesAt` (사용자가 실제로 참가할 수 있는 시각)
- **경기 시작** → `startsAt` 추가
- 이벤트 번호는 문자열이므로 `#{id}` 그대로 쓰면 된다

## 5. 검증

| 단계 | 확인 방법 |
|---|---|
| 1. 목록 렌더링 | 목업 4건이 정상 표시 |
| 2. **취소 이벤트 포함** | `CANCELLED` 가 섞여도 **목록 전체가 뜬다** |
| 3. 상태 필터 | 드롭다운이 4종. `SCHEDULED` 가 없다 |
| 4. 선택지 순서 | `optionIndex` 0·1 순서대로 표시 |
| 5. 시각 표시 | 마감이 `displayClosesAt`, 경기 시작이 `startsAt` |
| 6. `id` 가 문자열 | 카드에 `#3` 처럼 정상 표시 (숫자 변환 없음) |
| 7. 생성 폼 회귀 | `-38` 이 만든 폼이 그대로 동작 |
| 8. 라우트 | `/admin/events` · `/admin/events/new` 정상 |
| 9. 375px | 깨지지 않는다 |
| 10. 정적 검사 | `typecheck` · `lint` · `fe:build` |

**2번이 이 티켓의 핵심이다.** 지금 구조에서는 그 한 건이 페이지를 무너뜨린다.

## 6. 하지 않을 것

- **`VITE_PREDICTION_EVENTS_ADAPTER` 이름 변경** — [`-234`](https://ssafy.atlassian.net/browse/S15P21A503-234) 로 미룬다.
  지금 바꾸면 팀원의 기존 `.env` 가 **조용히 목업으로 떨어진다.** `-234` 가 오타에 `throw` 를
  넣으므로, 그 변경과 **함께** 해야 스테일한 `.env` 가 시끄럽게 실패한다
- **에러 코드 3종 추가**(`CONFLICT` 등) — `-234`. `app/types.ts` 를 건드리는 김에 같이 하고
  싶지만, 이 티켓은 이벤트 계약에만 집중한다
- **라우트 경로 상수화** — `-234`
- **사용자용 목록 화면** — Slice 2-1. 이 티켓은 관리자 목록만
- **실제 API 연동** — 백엔드에 엔드포인트가 아직 없다

## 7. 열린 질문

없다. 다만 **가정 두 가지를 기록해 둔다.**

### 7-1. `displayClosesAt` 을 필수로 둔다

백엔드가 제안했지만 아직 구현되지 않았다. **필수로 두면** 백엔드가 안 보낼 때 파서가 바로
잡아낸다 — 이 티켓의 방침(조용히 틀리느니 시끄럽게 실패)과 같다.
연동 시점에 없으면 그때 백엔드와 맞춘다.

### 7-2. API 경로를 `betting-events` 로 바꾼다

백엔드 API 컨벤션이 리소스명을 그렇게 확정했다고 들었으나 **엔드포인트가 아직 없어
문서로 확인할 수 없다.** 경로는 `api/` 파일 상단 상수 한 줄이라 어긋나도 고치는 비용이 작다.

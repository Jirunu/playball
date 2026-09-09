# S15P21A503-373 — 응모 공개 API·어댑터 계층 (결과)

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-373](https://ssafy.atlassian.net/browse/S15P21A503-373) `[FE] 응모 공개 API·어댑터 계층 구현` |
| 계획서 | [`docs/plan/frontend/S15P21A503-373-raffle-events-adapter.md`](../../plan/frontend/S15P21A503-373-raffle-events-adapter.md) |
| 브랜치 | `feature/S15P21A503-373-raffle-events-adapter` (`origin/develop` `d373a3f` 기준) |
| 상위 에픽 | [S15P21A503-99](https://ssafy.atlassian.net/browse/S15P21A503-99) `[DEV] 2.1 사용자가 현재 열려 있는 응모 이벤트를 조회한다` |

**한 줄 결과** — `fe/src/features/raffle-events/` 를 새로 만들어 응모 이벤트 조회 3개와 투입
1개를 포트 하나 뒤로 감췄다. 목업이 백엔드의 **오류 코드·문구·검사 순서**까지 그대로
흉내 내므로, 연동은 `.env` 한 줄을 `http` 로 바꾸는 것으로 끝난다.

---

## 0. 개념 정리 — 이 문서에 계속 나오는 말

| 말 | 뜻 |
|---|---|
| **응모(raffle)** | 마일리지를 넣고 **추첨으로 뽑히는** 이벤트. 베팅과 다른 도메인이다 |
| **베팅(betting)** | 결과를 **맞히면** 배당을 받는 이벤트. 화폐가 포인트다 |
| **엔트리(entry)** | 응모에 넣은 한 장. `quantity` 만큼 한 번에 넣을 수 있다 |
| **마일리지** | 응모에 쓰는 화폐. 베팅으로 쌓이고 응모로 나간다. **포인트와 다른 화폐다** |
| **포트(port)** | 화면이 부르는 인터페이스. 목업이든 실서버든 이 모양은 같다 |
| **어댑터(adapter)** | 포트를 실제로 구현한 것. `http` 와 `mock` 두 벌이 있다 |
| **멱등키(`requestId`)** | 같은 값으로 다시 보내면 두 번 처리되지 않게 하는 열쇠 |
| **파생 상태** | DB에 저장된 값이 아니라 **조회할 때 계산해서 내려주는** 상태값 |

**포인트와 마일리지는 다른 화폐다.** 이 문서에서 헷갈리면 안 되는 지점이 하나 있는데,
`mockPointLedger.ts` 라는 파일이 이제 **둘 다** 다룬다. 3-2 절에서 왜 그랬는지 설명한다.

---

## 1. 구조 — 무엇이 어디에 생겼는가

```
fe/src/features/raffle-events/          ← 전부 새로 만든 것
├─ index.ts                             배럴. feature 밖에서는 여기만 import 한다
├─ model/types.ts                       도메인 타입 11종 + @app/shared 상태 re-export
├─ api/raffleEventsApi.ts               HTTP 호출 4개 + 런타임 검증 + 매핑
└─ adapters/
   ├─ raffleEventsAdapterPort.ts        인터페이스 (getAll·getOne·getResult·createEntry)
   ├─ httpRaffleEventsAdapter.ts        api/ 를 그대로 부른다
   ├─ mockRaffleEventsAdapter.ts        픽스처 4종 + 오류 분기
   └─ raffleEventsAdapter.ts            env 로 하나를 고르는 싱글턴

fe/src/features/auth/adapters/mockPointLedger.ts   ← 함수 2개 추가 (기존 것 안 건드림)
fe/src/features/auth/index.ts                      ← 그 둘을 export
fe/.env.example                                    ← 키 1개 추가
fe/.env                                            ← 같은 키 (gitignore. 커밋 안 됨)
```

### 1-1. 호출이 흐르는 방향

```
화면 (아직 없음 — -375 · -376 · -377 · -380 이 만든다)
  │  raffleEventsAdapter 싱글턴만 부른다
  ▼
adapters/raffleEventsAdapter.ts ── VITE_RAFFLE_EVENTS_ADAPTER ──┐
                                                                 │
        ┌────────────────────────────────────────────────────────┤
        ▼ 'http'                                        'mock'   ▼
  HttpRaffleEventsAdapter                          MockRaffleEventsAdapter
        │                                                        │
        ▼                                                        │
  api/raffleEventsApi.ts                                         │
    · URL 조립 · apiRequest                                       │
    · parse* 로 응답 검증 ◄───── 목업도 같은 파서를 거친다 ─────────┘
        │
        ▼
  app/api/client.ts (도메인을 모른다)
```

**화면은 목업인지 실서버인지 모른다.** 그리고 **목업도 파서를 우회하지 않는다** — 이 두
가지가 이 계층의 전부다.

### 1-2. 백엔드 4개 엔드포인트와의 대응

| 포트 메서드 | HTTP | `AbortSignal` | 인증 |
|---|---|---|---|
| `getAll(query, signal?)` | `GET /api/v1/raffle-events?page&size&status` | ✅ | 없어도 200 |
| `getOne(id, signal?)` | `GET /api/v1/raffle-events/:id` | ✅ | 없어도 200 |
| `getResult(id, signal?)` | `GET /api/v1/raffle-events/:id/result` | ✅ | 없어도 200 |
| `createEntry(request)` | `POST /api/v1/raffle-events/:id/entries` | ❌ **일부러 없다** | 필수 |

**투입만 `AbortSignal` 이 없다.** 끊어도 서버의 마일리지 차감이 취소되지 않는다. 그러면
마일리지는 빠져나갔는데 사용자 화면에는 아무 일도 없었던 것처럼 남는다.

---

## 2. 이 도메인에서 제일 헷갈리는 것 — `status` 는 저장된 값이 아니다

코드를 보기 전에 이것부터 잡아야 한다. **백엔드 소스를 직접 읽어 확인했다**
(`be/src/modules/raffle-events/raffle-events.service.ts:406`).

```ts
function deriveStatus(stored: string, closesAt: Date, now: Date): string {
  if (stored === OPEN && closesAt.getTime() <= now.getTime()) return CLOSED;
  return stored;
}
```

여기서 두 가지가 따라 나온다.

### 2-1. DB에 저장되는 값은 `OPEN` 과 `DRAWN` 뿐이다

`CLOSED` 는 **조회할 때 만들어진다.** 마감을 처리하는 배치 잡이 없기 때문이다.
그래서 `status === 'CLOSED'` 로 DB를 걸러 보면 **영원히 0건**이다.

### 2-2. 🔴 "시작 전" 이라는 상태값이 아예 없다

`deriveStatus` 에 `opensAt` 이 들어가지 않는다. **아직 열리지 않은 이벤트도 `OPEN` 으로
내려온다.** `@app/shared` 의 값 집합도 셋뿐이다.

```ts
export const RAFFLE_EVENT_STATUSES = ['OPEN', 'CLOSED', 'DRAWN'] as const
```

그래서 **화면이 `opensAt` 을 현재 시각과 직접 비교해야** "아직 안 열렸다" 를 알 수 있다.
투입을 시도하면 서버가 409 로 막아 주지만, 그건 눌러 본 뒤의 이야기다.

> 이 사실을 `model/types.ts` 의 `RaffleEvent.status` 주석에 적어 뒀다. 화면 티켓
> (`-375` · `-377`)이 반드시 마주칠 자리다.

### 2-3. 계획서와 달라진 지점 (티켓 🟡 문구 해석)

티켓은 목업 픽스처 3번을 `마감·추첨 전(closesAt 과거 + status OPEN)` 이라고 적었다.
그건 **DB 행의 모습**이고, **API 응답은 `CLOSED`** 다. 목업은 응답을 흉내 내는 것이므로
`CLOSED` 로 냈다. (계획서 6-1 절에서 확인받은 대로.)

---

## 3. 코드 — 파일별로 무엇을 왜

### 3-1. `model/types.ts` — 타입 11종

상태값은 직접 적지 않고 `@app/shared` 를 re-export 한다
(`betting-events/model/types.ts:1` 과 같은 방식).

```ts
import { RAFFLE_EVENT_STATUSES, type RaffleEventStatus } from '@app/shared'
export { RAFFLE_EVENT_STATUSES }
export type { RaffleEventStatus }
```

FE가 자기 문자열을 쓰면 백엔드를 붙이는 날 목록이 통째로 안 뜬다 — 파서가 모르는 값을
거부하기 때문에 **취소된 이벤트 한 건이 섞이면 정상 이벤트까지 전부 사라진다.**
이 프로젝트에서 실제로 겪은 사고라 규칙으로 못 박혀 있다.

**타입에서 신경 쓴 세 가지**

| | 왜 |
|---|---|
| 금액·id 를 전부 `string` | `entryPrice` · `spentMileage` · `myMileageBalance` · `id` 는 BigInt 다. `number` 로 파싱하면 정밀도가 깨진다 |
| `null` 을 `\| null` 로 살려 둠 | `myEntries: number \| null` — `null` 은 **비로그인**, `0` 은 **로그인했고 안 넣음**이다. `?? 0` 으로 뭉개면 화면이 비로그인 사용자에게 "0개 넣었다" 고 말한다 |
| 같은 이름인데 타입이 다름 | 목록의 `myMileageBalance` 는 `string \| null`, **투입 접수증의 것은 `string`** 이다. 투입은 인증 필수라 항상 사용자가 있다 |

**`myMileageBalance` 가 항목이 아니라 페이지 수준에 있다.** 이벤트마다 같은 값이라 백엔드가
거기 뒀다. 다만 이 값은 **스냅샷이지 정본이 아니다** — 잔액의 정본은 `GET /me` 이고
`features/auth` 가 읽는다. 이 feature 에 잔액 상태를 새로 만들지 않았다.

**`requestId` 는 부르는 쪽이 만든다.**

```ts
export type CreateRaffleEntryRequest = {
  raffleEventId: string
  requestId: string    // ← 화면이 만들어 쥐고 있는다
  quantity: number
}
```

어댑터가 `crypto.randomUUID()` 를 부르면 **재시도마다 새 키가 나와 멱등이 깨진다.**
네트워크가 끊겨 응답을 못 받은 사용자가 다시 누르면 두 번 차감된다. 멱등키는 "한 번의
사용자 의도" 에 붙는 값이라 그 의도를 아는 화면이 들고 있어야 한다.

### 3-2. `api/raffleEventsApi.ts` — 응답 타입 짝을 두지 않았다

`features/mileage` 는 `MileageGrantResponse` / `MileageGrant` 를 짝으로 둔다. 여기서는
**두지 않고** `publicBettingEventsApi.ts` 처럼 `unknown` 을 곧바로 도메인 타입으로 좁혔다.

응모는 일곱 모양이 전부 도메인과 1:1 이라 짝을 두면 매퍼가 **전부 항등함수**가 되고
파일만 두 배가 된다. 코드 규칙 3이 요구하는 "매핑은 `api/` 레이어에서만" 은 그대로 지킨다 —
화면은 서버 응답 모양을 모른다.

파서 5개(`parseRafflePrize` · `parseRaffleEvent` · `parseRaffleEventsPage` ·
`parseRaffleEntryReceipt` · `parseRaffleResult`)를 전부 `export` 했다. **목업이 같은 파서를
거쳐야 하기 때문**이다.

`validateRaffleEventId` 를 둔 이유는 주소창이다. `/raffles/abc` 로 서버를 부르면 어차피
400인데, 왕복 한 번을 버리고 화면은 같은 오류를 그린다.

### 3-3. `adapters/raffleEventsAdapterPort.ts` — 안 넣은 것을 적었다

티켓 지시대로 `mileageAdapterPort.ts` 의 주석 방식을 따랐다. 주석에 **없는 것**을 적는다.

- **잔액 조회가 없다** — 정본은 `GET /me`
- **내 응모 이력(`GET /me/entries`)이 없다** — 백엔드가 `-205` 로 만들어 뒀지만 사용자 단위
  목록이라 화면도 따로다. 별도 티켓
- **관리자 등록·추첨이 없다** — `-374` 가 자기 포트를 만든다

### 3-4. `adapters/mockRaffleEventsAdapter.ts` — 연동을 쉽게 하려고 맞춘 세 가지

이 파일의 목적은 예쁜 가짜 데이터가 아니라 **연동하는 날 화면을 안 고치는 것**이다.
그래서 백엔드 소스를 읽고 세 가지를 맞췄다.

**① 오류 코드·문구·HTTP 상태를 백엔드 문자열 그대로 옮겼다**

| 상황 | 코드 · 상태 | 문구 (백엔드와 동일) |
|---|---|---|
| 없는 이벤트 | `NOT_FOUND` 404 | 이벤트를 찾을 수 없습니다. |
| 추첨 전에 결과 요청 | `CONFLICT` 409 | 아직 추첨이 진행되지 않은 이벤트입니다. |
| 추첨 끝난 이벤트에 투입 | `CONFLICT` 409 | 이미 추첨이 끝난 이벤트입니다. |
| 시작 전 투입 | `CONFLICT` 409 | 아직 응모가 시작되지 않았습니다. |
| 마감 후 투입 | `CONFLICT` 409 | 응모가 마감된 이벤트입니다. |
| 같은 키로 다른 내용 | `CONFLICT` 409 | 이미 사용된 요청 식별자입니다. |
| 마일리지 부족 | `UNPROCESSABLE_ENTITY` 422 | 마일리지가 부족합니다. |

응모에는 전용 오류 코드가 없다 — 공통 코드만 쓴다(`be/src/common/errors/codes.ts` 확인).

**② 검사 순서까지 같다 — `404 → 기간 → 멱등키 → 잔액`**

멱등키를 잔액보다 **먼저** 보는 것이 핵심이다. 뒤집으면 앞선 투입으로 잔액이 바닥난
사용자가 재시도했을 때 **이미 성공한 요청인데 422 가 뜬다.** 백엔드가 이 순서를 주석으로
못 박아 뒀고(`raffle-entries.service.ts:180`), 목업도 그대로 따랐다.

**③ `status` 를 저장하지 않고 판정한다**

`MockRow.stored` 에 `'OPEN' | 'DRAWN'` 만 둔다. `CLOSED` 는 `deriveStatus` 가 만든다.
목록 필터도 파생 상태로 거른다 — 저장값으로 거르면 "CLOSED 필터에 안 잡히는데 응답에는
CLOSED 로 나오는" 모순이 생긴다.

**픽스처 4종**

| id | 무엇 | `opensAt` | `closesAt` | 응답 `status` |
|---|---|---|---|---|
| `12` | 진행 중 | 3일 전 | 4일 후 | `OPEN` |
| `11` | **시작 전** | **2일 후** | 9일 후 | `OPEN` ← 2-2 절 |
| `10` | 마감·추첨 전 | 20일 전 | **2일 전** | `CLOSED` |
| `9` | 추첨 완료 | 40일 전 | 30일 전 | `DRAWN` |

시각은 **호출 시점 기준 상대값**이다(`mockWithdrawalAdapter` 와 같은 방식). 고정 문자열로
두면 며칠 뒤 전부 과거로 굳어 "진행 중" 픽스처가 사라진다.

9번은 **낙첨**으로 뒀다 — "참여했는데 안 됐다" 경로를 열어 두는 쪽이 확인하기 어렵다.
당첨 화면은 `-380` 이 다룰 자리다.

### 3-5. `mockPointLedger.ts` 에 마일리지 두 줄 — 티켓 범위 밖 (사용자 승인 받음)

**문제**: 목업 투입이 마일리지를 깎아야 하는데 **깎을 자리가 없었다.** 포인트는
`spendPoints` / `earnPoints` 가 있는데 마일리지는 `MOCK_USERS[].mileageBalance` 에
시드로만 박혀 있었다.

**`features/raffle-events` 안에 잔액을 두면 안 되는 이유**는 그 파일 맨 위에 이미 적혀 있다.
`-384` 가 정확히 그 버그를 고친 티켓이다 — 잔액이 두 곳에 있어서 **베팅해도 내 정보 잔액이
그대로**였다. 화폐만 바꿔 같은 실수를 반복하게 된다.

그래서 포인트와 같은 자리에 함수 둘을 더했다. **기존 함수는 건드리지 않았다.**

```ts
export function readMileageBalance(): string | null   // 로그인 안 했으면 null
export function spendMileage(amount: bigint): boolean // 모자라면 false. 던지지 않는다
```

`spendPoints` 와 같이 **던지지 않고 `false` 를 준다** — 부르는 쪽마다 오류 코드가 다르기
때문이다. 베팅은 `BET_INSUFFICIENT_BALANCE`(400대), 응모는 `UNPROCESSABLE_ENTITY`(422).

파일 이름이 `mockPointLedger` 인데 두 화폐를 다루게 됐다. 이름을 바꾸면 import 하는 파일이
전부 바뀌어 이 티켓의 diff 가 커진다. **주석으로 밝히고 이름은 그대로 뒀다.**

> **로그인 여부 판정에도 이 함수를 쓴다.** `readMileageBalance()` 가 `null` 이면 비로그인이다.
> 목업이 `myEntries: null` · `myMileageBalance: null` · `myResult: null` 을 결정하는 기준이
> 이 하나뿐이라, 세 곳이 어긋날 수 없다.

### 3-6. `adapters/raffleEventsAdapter.ts` · `.env`

`withdrawalAdapter.ts` 와 같다. **기본값을 두지 않고 던진다.**

```ts
if (adapterName !== 'mock' && adapterName !== 'http') { throw new Error(...) }
```

`VITE_RAFFLE_EVENTS_ADAPTER=htpp` 같은 오타가 조용히 목업으로 떨어지면 "백엔드를 붙였는데
가짜 데이터가 나오는" 상황을 한나절 헤맨다.

**env 키는 하나만 만들었다.** 조회와 투입을 메서드별로 쪼개지 않는다 — feature 단위
all-or-nothing 이다. 백엔드가 일부만 먼저 내는 상황이 실제로 오면 그때 늘린다.

---

## 4. 연동할 때 할 일 — 지금 미리 적어 둔다

백엔드는 이미 다 만들어져 있다(`-201` · `-202` · `-204`). 붙이는 순서는 이렇다.

1. `fe/.env` 에서 `VITE_RAFFLE_EVENTS_ADAPTER=mock` → `http`
2. **dev 서버를 재시작한다.** Vite 가 `import.meta.env` 를 빌드 시점에 인라인하므로
   `.env` 를 고치는 것만으로는 반영되지 않는다
3. 끝. 화면 코드는 건드릴 것이 없다

**그때 어긋날 수 있는 것으로 남는 것은 하나뿐**이다 — 파서가 검증하지 못하는 값의 *의미*.
필드 이름·타입·`null` 여부·오류 코드·오류 문구·검사 순서는 전부 백엔드 소스를 읽고
맞춰 뒀다. 형태가 어긋나면 파서가 `TypeError` 를 던지고 화면이 오류로 받는다.

---

## 5. 검증 결과

`@app/shared` 를 먼저 빌드했다 (`dist/*.d.ts` 를 참조하는 구조라 타입이 잡히려면 필요하다).

```
pnpm --filter @app/shared build   ✅
pnpm --filter fe typecheck        ✅ (tsc -b, 오류 없음)
pnpm --filter fe lint             ✅ (oxlint, 경고 없음)
pnpm fe:build                     ✅ (340 modules, built in 527ms)
prettier --write <변경한 파일만>   ✅ (mockRaffleEventsAdapter.ts 1개 재포맷)
```

> ⚠️ 위 셋은 **두 번 돌았다.** 첫 실행 뒤 prettier 가 파일 하나를 재포맷해서, 실제로
> 커밋할 상태를 검증하려고 마지막에 한 번 더 돌렸다. 위에 적은 것은 **최종 상태의 결과**다.

**`git status` 확인** — `fe/.env` 와 `fe/dist/` 는 gitignore 로 빠져 있어 staged 되지 않는다.

---

## 6. 아직 안 끝난 것 / 남은 위험

### 6-1. 🔴 런타임으로 한 번도 돌려 보지 못했다

**`pnpm fe:dev` 를 띄우지 않았다** (5173을 다른 세션이 쓰고 있어 사용자가 금지). 그리고
이 티켓에는 **화면이 없어서** 목업 어댑터를 부르는 코드가 아직 존재하지 않는다.

즉 타입·린트·빌드는 통과했지만 **목업 분기가 실제로 도는 것은 확인되지 않았다.**
`-375`(목록 화면)가 처음 확인하는 자리다. 거기서 나올 수 있는 것은 파서의 필드
누락이나 픽스처 값 실수 정도이고, 계약 자체는 백엔드 소스로 맞춰 두었다.

### 6-2. 🟡 `fe:build` 는 env 키를 실제로 검증하지 못했다

티켓이 "env 키를 추가했으므로 `fe:build` 까지 돌린다" 를 요구해서 돌렸고 통과했다.
다만 **아무도 `raffleEventsAdapter` 를 import 하지 않아 그 모듈이 번들에서 빠진다.**
env 가 없어도 지금은 앱이 멀쩡히 뜬다.

**키를 안 넣은 팀원의 앱이 깨지는 시점은 `-375` 가 머지된 뒤다.** 그래서 전달 문구가
더 중요하다 (6-4 절).

### 6-3. 🟡 목업 멱등키는 새로고침하면 사라진다

`receiptsByRequestId` 가 모듈 스코프 `Map` 이다. 실서버는 DB UNIQUE 제약이 이 일을 하고
영구적이다. 목업으로는 **"같은 화면에서 두 번 눌렀을 때" 까지만** 재현된다.
`-377`(투입 화면)이 재시도 UX를 짤 때 이 한계를 알고 있어야 한다.

### 6-4. 📢 팀 전달 필요 — `.env` 키 (완료 기준 항목)

`.env` 는 gitignore 라 이 브랜치를 받아도 키가 따라가지 않는다. **아래 문구를 MR 본문과
팀 채널에 남긴다.**

> **[FE] `fe/.env` 에 한 줄 추가해 주세요** (`-373`)
>
> ```dotenv
> VITE_RAFFLE_EVENTS_ADAPTER=mock
> ```
>
> 응모(raffle) 이벤트 어댑터 전환 키입니다. `mock` 또는 `http` 만 받고, **없거나 오타면
> 앱이 로드되지 않습니다** (조용히 목업으로 떨어지는 것을 막으려고 일부러 던집니다).
> 지금은 이 키를 읽는 화면이 아직 없어 넣지 않아도 당장은 뜹니다만, **응모 목록 화면
> (`-375`)이 머지되는 순간부터 필수**입니다. 미리 넣어 두시는 편이 좋습니다.
> `fe/.env.example` 의 `VITE_MILEAGE_ADAPTER` 바로 아래에 같은 줄이 있습니다.

### 6-5. 범위 밖으로 남긴 것

| 남긴 것 | 어디로 |
|---|---|
| 화면·라우트 상수 | `-375` `-376` `-377` `-380` |
| 관리자 응모 API·어댑터 | `-374` |
| 내 응모 이력 `GET /me/entries` | 별도 티켓 (백엔드는 `-205` 로 완료) |
| `formatMileage` 공용화 | 기존 chore 제안 그대로. **이 티켓은 사본을 만들지 않았다** — 화면이 없어 소비자가 없다 |
| `API_PREFIX` 상수화 | `/api/v1` 이 9개 파일이 됐다. 건드리면 9개 feature 를 한 커밋에서 고치게 되어 별도 chore |
| `mockPointLedger` 파일명 | 두 화폐를 다루게 됐지만 이름은 그대로. 바꾸면 import 하는 파일이 전부 diff 에 들어온다 |

### 6-6. 백엔드에 확인할 것 — 없음

계약 관련해 물어볼 것이 남지 않았다. `page` 1-based · `size` 상한 100 · `null` 의 의미 ·
오류 코드 · `status` 파생 규칙을 전부 BE 소스에서 직접 확인했다.

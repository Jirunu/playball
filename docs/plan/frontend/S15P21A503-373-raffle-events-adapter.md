# S15P21A503-373 — 응모 공개 API·어댑터 계층 (계획서)

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-373](https://ssafy.atlassian.net/browse/S15P21A503-373) |
| 유형 · 우선순위 · SP | 작업 · High · 3 |
| 상위 에픽 | [S15P21A503-99](https://ssafy.atlassian.net/browse/S15P21A503-99) `[DEV] 2.1 사용자가 현재 열려 있는 응모 이벤트를 조회한다` |
| 스토리 링크 | `implements` [S15P21A503-143](https://ssafy.atlassian.net/browse/S15P21A503-143) `Slice 2.1.1 응모 이벤트 목록을 조회한다` |
| 이 티켓이 막는 것 | `blocks` `-374` `-375` `-376` `-377` `-380` |
| 담당 · 상태 | 임지영 · `진행 중` |
| 브랜치 | `feature/S15P21A503-373-raffle-events-adapter` (`origin/develop` `d373a3f` 기준) |

**완료 기준 (티켓)**

> - 4개 호출이 목업·HTTP 양쪽에서 같은 port 로 동작한다
> - 응답 형태가 어긋나면 매퍼가 던지고 화면이 오류로 받는다
> - `pnpm --filter fe typecheck` · `lint` 통과. env 키를 추가했으므로 `pnpm fe:build` 까지 돌린다
> - 추가한 env 키를 팀에 전달할 문구를 MR 이나 팀 채널에 남긴다

> ⚠️ 브랜치 기준이 티켓 착수 시점 안내(`85039fc`)보다 앞서 있다. 그 사이 `origin/develop` 이
> `-411`(이벤트 상세 인라인 베팅) · `-391` · `-366` 을 받아 `d373a3f` 가 됐다. FE 파일이
> 바뀐 머지가 섞여 있어 **최신 `origin/develop` 에서 땄다.**

---

## 1. 왜 이 작업이 필요한가

응모(raffle)는 **마일리지를 넣고 추첨을 기다리는** 흐름이다. 베팅과 완전히 다른 도메인이다 —
결과를 맞히는 것이 아니라 확률로 뽑히고, 차감되는 화폐도 포인트가 아니라 마일리지다.

**백엔드는 이미 다 만들어 뒀다** (`-201` · `-202` · `-204`). `be/src/modules/raffle-events/` 에
컨트롤러 3개와 DTO 12개가 있고, `@app/shared` 에 `RAFFLE_EVENT_STATUSES` 도 올라와 있다.

**프론트에는 아무것도 없다.** `fe/src/features/` 에 `raffle-events` 폴더가 없다.

화면 티켓이 다섯 개(`-374` `-375` `-376` `-377` `-380`) 이 계층 위에 올라오고, 지라에서도
이 티켓이 그 다섯을 `blocks` 로 막고 있다. 다섯 화면이 각자 `fetch` 를 부르기 시작하면
응답 검증이 다섯 벌로 갈라진다 — 그래서 **경계를 먼저 긋는다.**

### 1-1. 이 계층이 흡수해야 하는 것

| 흡수할 것 | 화면이 몰라도 되게 하려면 |
|---|---|
| 목업 ↔ 실서버 전환 | 어댑터 싱글턴 하나. 화면은 목업인지 모른다 |
| 응답 형태가 어긋난 경우 | 매퍼가 `TypeError` 를 던지고 화면은 오류 화면 하나로 받는다 |
| `myEntries` · `myMileageBalance` 의 `null` | 타입에 `| null` 을 남긴다. 화면이 `?? 0` 으로 뭉개지 못하게 |
| BigInt 정밀도 | id·금액을 전부 `string` 으로 나른다 |

---

## 2. 현재 상태 — 무엇이 있고 무엇이 없는가

### 있는 것

**`@app/shared`** (`packages/shared/src/statuses.ts:112`)

```ts
export const RAFFLE_EVENT_STATUSES = ['OPEN', 'CLOSED', 'DRAWN'] as const;
```

`fe/package.json:15` 에 `"@app/shared": "workspace:*"` 가 이미 있다. 새 의존성이 아니다.

**백엔드 4개 엔드포인트** — 아래 3절의 계약은 티켓 본문이 아니라 **BE 소스를 직접 읽어**
확인했다 (`raffle-events.controller.ts` · `raffle-entries.controller.ts` · `dto/*`).

**베낄 구조** — `features/mileage`(포트 1개, 가장 작다) · `features/point-withdrawal`(조회+생성
혼합) · `features/betting-events`(공개 목록·상세 + `@app/shared` 상태 re-export).

### 없는 것

- `fe/src/features/raffle-events/` 전체
- `VITE_RAFFLE_EVENTS_ADAPTER` env 키
- **목업 마일리지를 깎을 자리.** 포인트는 `features/auth/adapters/mockPointLedger.ts` 가
  `spendPoints`·`earnPoints` 로 움직이는데, **마일리지에는 대응물이 없다.** 잔액이
  `mockAuthAdapter` 의 `MOCK_USERS[].mileageBalance` 에 시드로만 박혀 있다. → 4-6 절

---

## 3. API 계약 — BE 소스로 확인 완료

### 3-1. `GET /api/v1/raffle-events?page&size&status`

비로그인 200. 토큰이 실려 있는데 만료·위조면 **익명이 아니라 401** 이다.

```jsonc
{
  "items": [ /* RaffleEventDetailDto */ ],
  "page": 1, "size": 20, "totalElements": 2, "totalPages": 1,
  "myMileageBalance": "1200"   // ⚠️ 페이지 수준. 항목 안이 아니다. 비로그인이면 null
}
```

`page` 는 **1-based**, `size` 상한 **100** (`list-raffle-events.query.dto.ts`).

항목 한 건 (`RaffleEventDetailDto`) — **목록 항목과 상세가 같은 모양이다.**

| 필드 | 타입 | 메모 |
|---|---|---|
| `id` | `string` | BigInt |
| `title` | `string` | |
| `status` | `'OPEN' \| 'CLOSED' \| 'DRAWN'` | **저장값이 아니라 조회 시점 판정값** |
| `opensAt` · `closesAt` · `createdAt` | `string` | ISO 8601 |
| `entryPrice` | `string` | 1엔트리당 차감 마일리지 |
| `prize` | `RafflePrizeResponseDto` | `{ id, rank, name, quantity, description\|null, imageUrl\|null }` |
| `totalEntries` | `number` | 줄 수가 아니라 `quantity` 합 |
| `myEntries` | `number \| null` | **비로그인이면 `null`** |

### 3-2. 🔴 `status` 는 파생값이고, "시작 전" 이라는 상태는 없다

`raffle-events.service.ts:406`

```ts
function deriveStatus(stored: string, closesAt: Date, now: Date): string {
  if (stored === OPEN && closesAt.getTime() <= now.getTime()) return CLOSED;
  return stored;
}
```

저장되는 값은 `OPEN` 과 `DRAWN` 뿐이고, `CLOSED` 는 조회 시점에 만들어진다.

**`opensAt` 은 판정에 들어가지 않는다.** 그래서 아직 시작하지 않은 이벤트도 `OPEN` 으로
내려온다 — "시작 전" 을 알려면 **화면이 `opensAt` 을 현재 시각과 비교해야 한다.**
(투입은 서버가 막는다. `raffle-entries.controller.ts` 가 시작 전을 409 로 돌려준다.)

이 티켓은 타입에 `opensAt` 을 실어 나르기만 한다. 시각 비교는 화면 티켓(`-375`·`-377`) 몫이다.

### 3-3. `GET /:id` · `GET /:id/result` · `POST /:id/entries`

```
GET  /api/v1/raffle-events/:id           목록 항목과 같은 모양. 400(id 형식) / 404
GET  /api/v1/raffle-events/:id/result    status !== DRAWN 이면 409. 400 / 404
POST /api/v1/raffle-events/:id/entries   인증 필수. { requestId: UUID, quantity: number }
                                         201 / 400 / 401 / 404 / 409 / 422
```

결과 응답 (`RaffleEventResultResponseDto`)

```
id, title, status:'DRAWN', opensAt, closesAt, drawnAt,
randomValue(66자 hex), formula, prize, totalEntries, totalWinners,
winners: [{ rank, nickname }],
myResult: { isEntered, myEntries, isWinner, prize: { rank, name } | null } | null
```

투입 응답 (`CreateRaffleEntryResponseDto`)

```
id, raffleEventId, quantity:number, spentMileage:string,
myMileageBalance:string, myEntries:number, createdAt
```

투입 응답의 `myMileageBalance` 는 **`null` 이 아니다** — 인증 필수라 항상 사용자가 있다.
목록의 `myMileageBalance`(`string | null`)와 타입이 다르다.

---

## 4. 무엇을 할 것인가 — 파일 단위

```
fe/src/features/raffle-events/
├─ index.ts                              배럴
├─ model/types.ts                        도메인 타입 + @app/shared 상태 re-export
├─ api/raffleEventsApi.ts                4개 호출 + 런타임 검증 + 매핑
└─ adapters/
   ├─ raffleEventsAdapterPort.ts         getAll · getOne · getResult · createEntry
   ├─ httpRaffleEventsAdapter.ts
   ├─ mockRaffleEventsAdapter.ts
   └─ raffleEventsAdapter.ts             env 분기 싱글턴
fe/.env.example                          VITE_RAFFLE_EVENTS_ADAPTER=mock 한 줄
fe/src/features/auth/adapters/mockPointLedger.ts   ← 4-6 절. 티켓 목록 밖이다
```

### 4-1. `model/types.ts`

`betting-events/model/types.ts:1` 방식 그대로 상태값을 re-export 한다.

```ts
import { RAFFLE_EVENT_STATUSES, type RaffleEventStatus } from '@app/shared'
export { RAFFLE_EVENT_STATUSES }
export type { RaffleEventStatus }
```

정의할 타입: `RafflePrize` · `RaffleEvent` · `RaffleEventsPage` · `ListRafflesQuery` ·
`CreateRaffleEntryRequest` · `RaffleEntryReceipt` · `RaffleWinner` · `MyRafflePrize` ·
`MyRaffleResult` · `RaffleResult`.

**`CreateRaffleEntryRequest` 에 `requestId` 를 넣고 부르는 쪽이 만든다.**

> 어댑터가 `crypto.randomUUID()` 를 부르면 **재시도할 때마다 새 키가 나와 멱등이 깨진다.**
> 네트워크가 끊겨 응답을 못 받은 사용자가 다시 누르면 두 번 차감된다. 멱등키는 "한 번의
> 사용자 의도"에 붙는 값이라 그 의도를 아는 화면이 만들어 쥐고 있어야 한다.

### 4-2. `api/raffleEventsApi.ts` — 응답 타입을 따로 두지 않는다 (결정 D1)

`features/mileage` 는 `MileageGrantResponse` / `MileageGrant` 를 짝으로 둔다. **여기서는
그러지 않고** `features/betting-events/api/publicBettingEventsApi.ts` 방식을 따른다 —
`unknown` 을 받아 곧바로 도메인 타입으로 좁힌다.

| | 근거 |
|---|---|
| 파생이 하나도 없다 | 응답 7종이 도메인과 필드가 1:1 이다. 짝을 두면 파일이 두 배가 되고 매퍼는 전부 항등함수가 된다 |
| 더 가까운 선례가 있다 | 공개 목록·상세 + `@app/shared` 상태를 다루는 구조는 `betting-events` 공개 API 다. 코드 규칙 3 이 요구하는 "매핑은 `api/` 레이어에서만" 은 양쪽 다 지킨다 |

**주석 톤은 티켓 지시대로 `mileage` 를 따른다** — 무엇을 왜 **안 넣었는지**까지 적는다.

파서: `parseRafflePrize` · `parseRaffleEvent` · `parseRaffleEventsPage` ·
`parseRaffleEntryReceipt` · `parseRaffleResult`. 전부 `export` 한다 — **목업이 같은 파서를
거쳐야 하기 때문이다** (🔴).

호출 4개: `getRaffleEvents(query, signal)` · `getRaffleEvent(id, signal)` ·
`getRaffleEventResult(id, signal)` · `createRaffleEntry(request)` ← **signal 없음** (🔴).

`validateRaffleEventId` 는 `publicBettingEventsApi.ts:17` 과 같은 이유로 둔다 — 주소창에서
바로 들어온 `/raffles/abc` 로 서버를 왕복하지 않는다. BE 도 앞자리 0 없는 양의 정수만 받는다.

### 4-3. `adapters/raffleEventsAdapterPort.ts`

```ts
export interface RaffleEventsAdapter {
  getAll(query: ListRafflesQuery, signal?: AbortSignal): Promise<RaffleEventsPage>
  getOne(id: string, signal?: AbortSignal): Promise<RaffleEvent>
  getResult(id: string, signal?: AbortSignal): Promise<RaffleResult>
  createEntry(request: CreateRaffleEntryRequest): Promise<RaffleEntryReceipt>
}
```

주석에 **안 넣은 것**을 적는다 (`mileageAdapterPort.ts` 방식):

- `GET /me/entries`(내 응모 이력) — BE 가 `-205` 로 만들어 뒀지만 사용자 단위 목록이라
  화면도 따로다. 별도 티켓.
- 관리자 등록·추첨 — `-374` 가 자기 포트를 만든다.
- **잔액 조회가 없다.** 정본은 `GET /me` 이고 `features/auth` 가 읽는다 (🔴).

### 4-4. `adapters/mockRaffleEventsAdapter.ts` — 픽스처 4종

🟡 지시대로 네 가지를 둔다. **다만 세 번째는 티켓 문구와 값이 다르다** → 6-1 절.

| # | 무엇 | `opensAt` | `closesAt` | `status`(응답값) |
|---|---|---|---|---|
| 1 | 진행 중 | 과거 | 미래 | `OPEN` |
| 2 | 시작 전 | **미래** | 미래 | `OPEN` ← 3-2 절 |
| 3 | 마감·추첨 전 | 과거 | **과거** | `CLOSED` |
| 4 | 추첨 완료 | 과거 | 과거 | `DRAWN` |

시각은 `mockWithdrawalAdapter` 와 같이 **호출 시점 기준 상대값**으로 만든다. 고정 문자열로
두면 며칠 뒤에 전부 과거로 굳어 "진행 중" 픽스처가 사라진다.

재현할 분기:

| 호출 | 분기 |
|---|---|
| `getAll` | `status` 필터 · 페이지네이션 · 비로그인이면 `myMileageBalance: null` |
| `getOne` | 없는 id → `ApiError('NOT_FOUND', 404)` |
| `getResult` | `DRAWN` 아니면 `ApiError('CONFLICT', 409)` · 로그인 여부로 `myResult` |
| `createEntry` | 시작 전·마감·추첨 완료 → 409 · 잔액 부족 → 422 · **같은 `requestId` 재요청 → 앞선 결과 그대로** |

### 4-5. `adapters/raffleEventsAdapter.ts`

`withdrawalAdapter.ts` 를 그대로 따른다. 기본값 없이 `throw`.

### 4-6. `mockPointLedger.ts` 에 마일리지 두 줄 추가 — 티켓 목록 밖 (결정 D2)

목업 투입이 마일리지를 깎아야 하는데 깎을 자리가 없다. 두 가지 중 하나를 골라야 한다.

**(A) `features/auth/adapters/mockPointLedger.ts` 에 `readMileageBalance` · `spendMileage`
를 더한다 — 추천**

- 포인트가 이미 거기 있다. 같은 파일이 두 화폐를 다룬다.
- `-384` 가 정확히 이 실수를 고친 티켓이다: 잔액이 두 곳에 있어서 **베팅해도 내 정보 잔액이
  그대로**였다. 지금 raffle feature 안에 잔액을 두면 같은 버그를 다시 만든다.
- 🔴 "이 feature 에 잔액 상태를 새로 만들지 않는다" 를 지키는 유일한 방법이다.
- 비용: `features/auth` 파일 하나에 함수 두 개(약 20줄) + `index.ts` 한 줄. 기존 동작 변경 없음.

**(B) 안 깎는다 — 반대한다**

투입해도 잔액이 그대로라 `-377` 투입 화면이 목업으로는 절대 확인되지 않는다. 422 잔액 부족
분기도 재현할 수 없다. 완료 기준("목업만으로 투입이 동작한다")을 못 채운다.

→ **(A) 로 간다.** 티켓 "만들 파일" 목록 밖이라 6-2 절에 열린 질문으로 올린다.

### 4-7. `index.ts` · `fe/.env.example`

배럴에는 `raffleEventsAdapter` 싱글턴과 화면이 쓸 타입만 내보낸다. 파서·목업 내부는 안 낸다.

```dotenv
# mock: 프론트 내부 목업, http: 백엔드 응모 이벤트 API 사용
VITE_RAFFLE_EVENTS_ADAPTER=mock
```

`fe/.env` 에도 같은 줄을 넣는다 (gitignore 라 커밋되지 않는다). **팀 전달 문구를 결과
문서와 MR 본문에 남긴다** — 이 키가 없으면 앱이 로드되지 않는다.

---

## 5. 검증

화면이 없어 브라우저로 확인할 것이 없다. **타입 검사와 빌드가 이 티켓의 검증이다.**

| # | 단계 | 확인 방법 |
|---|---|---|
| 1 | `@app/shared` 타입이 잡히는가 | 루트 `pnpm build` 한 번 (`dist/*.d.ts` 참조 구조) |
| 2 | 타입 | `pnpm --filter fe typecheck` — **MR 직전 한 번** |
| 3 | 린트 | `pnpm --filter fe lint` (oxlint) — **한 번** |
| 4 | env 키 추가 반영 | `pnpm fe:build` — 티켓이 명시적으로 요구 |
| 5 | 포트 4개가 목업·HTTP 양쪽에 있는가 | 두 클래스 모두 `implements RaffleEventsAdapter`. 빠지면 2번이 잡는다 |
| 6 | 목업이 파서를 거치는가 | 목업 코드에 `parse*` 호출이 있는지 눈으로 확인. 우회하면 검증이 성립하지 않는다 |

⚠️ `pnpm fe:dev` 는 **띄우지 않는다** — 5173 을 다른 세션이 쓰고 있다 (사용자 지시).
그래서 **런타임 확인 없이 끝난다.** 목업 분기가 실제로 도는 것은 화면 티켓(`-375`)에서
처음 확인된다. 이 사실을 결과 문서에 적는다.

---

## 6. 열린 질문 — 답을 받고 코드를 쓴다

### 6-1. 픽스처 3번의 `status` 를 `CLOSED` 로 낸다 (확인만)

티켓 🟡 은 `마감·추첨 전(closesAt 과거 + status OPEN)` 이라고 썼다. 그건 **DB 에 저장된
행**의 모습이고, **API 응답은 `CLOSED`** 다 (3-2 절 `deriveStatus`).

목업은 API 응답을 흉내 내는 것이므로 `CLOSED` 로 낸다. 🔴 "목업도 같은 매퍼를 거친다" 와도
맞는다 — 파서는 어차피 셋 중 하나만 통과시킨다.

**이견 없으면 그대로 간다.**

### 6-2. `features/auth/adapters/mockPointLedger.ts` 를 건드려도 되는가 (결정 필요)

4-6 절. 티켓 "만들 파일" 목록 밖이고, 루트 `CLAUDE.md` 3번이 "다른 파트 영역을 요청 없이
건드리지 않는다" 를 요구한다. `features/auth` 는 같은 FE 이고 내 소유지만, **티켓 범위를
넘는 변경**이라 확인을 받는다.

- 승인하면 → 함수 2개 추가 (기존 동작 변경 없음)
- 거절하면 → 목업 투입이 잔액을 깎지 않는다. 그 한계를 결과 문서에 명시하고, `-377` 이
  다시 마주친다

### 6-3. `formatMileage` 사본을 만들지 않는다 (확인만)

티켓 🔴 은 "이 티켓이 다섯 번째 사본을 만든다" 고 썼지만 **"만들 파일" 목록에
`lib/formatMileage.ts` 가 없다.** 이 티켓에는 화면이 없어 소비자가 없다.

→ **만들지 않는다.** 쓸 데가 없는 함수를 미리 두지 않는다(단순함 원칙). 사본은 화면
티켓(`-375`·`-377`)에서 필요할 때 만들고, 공용화는 그때도 별도 chore 로 남긴다.

---

## 7. 하지 않을 것

- **화면·라우트** — 티켓이 명시적으로 뺐다. `app/routes.tsx` · `routePaths.ts` 안 건드린다
- **`GET /me/entries`(내 응모 이력)** — 포트에 넣지 않는다. 별도 티켓
- **관리자 응모 API** — `-374` 소관
- **`lib/formatMileage.ts`** — 6-3 절
- **메서드별 env 분기** — feature 단위 all-or-nothing (🔴)
- **`formatMileage` 공용화 chore** — 다섯 번째 사본을 만들지 않으므로 이 티켓에서 상황이
  나빠지지도 않는다. 기존 chore 제안 그대로 남긴다
- **`app/api/client.ts` 에 응모 오류 문구 추가** — 응모는 전용 오류 코드가 없다. 공통
  `CONFLICT` · `UNPROCESSABLE_ENTITY` 문구로 충분한지는 화면을 그려 봐야 안다. `-377` 몫
- **`API_PREFIX` 상수화** — `/api/v1` 은 이미 8개 파일에 있고 이 티켓이 9번째를 더한다.
  건드리면 8개 feature 를 한 커밋에서 고치게 되어 리뷰 범위가 티켓을 벗어난다. 별도 chore

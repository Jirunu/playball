# [S15P21A503-205] 마이페이지 잔액·이력 조회 API — 결과 (1단계)

| | |
|---|---|
| **티켓** | [S15P21A503-205](https://ssafy.atlassian.net/browse/S15P21A503-205) — `[BE] 마이페이지 잔액·이력 조회 API 구현` |
| **브랜치** | `feature/S15P21A503-205-my-page-history-api` (`develop` 기준) |
| **계획서** | [`docs/plan/backend/S15P21A503-205-my-page-history-api.md`](../../plan/backend/S15P21A503-205-my-page-history-api.md) |
| **결과** | **`GET /api/v1/me/point-transactions` 하나를 냈다.** 충전과 인출을 방향 구분을 실어 한 목록으로 준다 |

> ⚠️ **이 티켓은 세 단계로 나눠 진행한다. 이 문서는 1단계까지다.**
> 완료 기준 ②(충전·인출 내역)만 채웠고 ③④⑤⑥은 2·3단계 몫이다. 자세한 것은 §5.

---

## §0 개념 정리

이 문서에 계속 나오는 말을 먼저 잡는다.

| 말 | 뜻 |
|---|---|
| **원장** (`point_transactions`) | 포인트가 들어오고 나간 기록을 담는 표 하나. 충전과 인출이 **같은 표**에 있고 `direction` 컬럼으로 갈린다 |
| **방향** (`direction`) | `CHARGE`(충전) 또는 `WITHDRAW`(인출) |
| **축** | 목록을 좁히는 조건 하나. 이 API 는 `direction`·`status`·`asset`·`q` 네 축을 받는다 |
| **봉투** | 응답을 감싸는 공통 껍데기(`{ success, data }`). 페이지 정보는 `data` 안에 들어간다 (`api_convention` §7) |

## §1 왜 이 작업이 필요했나

포인트가 움직이는 길은 전부 뚫려 있었는데(충전·베팅·수령·인출·응모), **되돌아보는 길이 반쪽이었다.** 목록 API 가 인출 전용 `GET /me/withdrawals` 하나뿐이라 **충전 내역을 목록으로 주는 경로가 없었다.**

그래서 프론트가 임시로 버티고 있었다 — `fe/src/features/point-charge/lib/historySource.ts` 가 두 소스를 각각 300건 상한까지 받아 **로컬에서 합치고 필터·정렬·쪽 나누기**를 했다. 대가가 셋이었다.

- 300건보다 오래된 내역은 화면에 안 나옴
- 첫 조회에 요청이 소스마다 최대 3번
- **서버 페이지네이션을 쓸 수 없음** — 두 소스의 `page` 를 섞으면 "3쪽" 이 정의되지 않는다

그리고 **배포 환경에서는 그마저도 깨져 있었다.** 충전 소스가 부르는 경로가 존재하지 않아, `전체`·`충전` 필터를 고르면 404 가 떴다(`인출` 필터만 동작).

---

## §2 구조 — 무엇이 어디에 생겼나

```
be/src/modules/point-transactions/
├─ my-point-transactions.controller.ts            ★ 신규  GET /me/point-transactions
├─ dto/
│  ├─ list-my-point-transactions.query.dto.ts     ★ 신규  page·size·direction·status·asset·q
│  └─ my-point-transactions.response.dto.ts       ★ 신규  항목 + 페이지
├─ point-transactions.service.ts                  ○ 수정  listMyPointTransactions 추가
└─ point-transactions.module.ts                   ○ 수정  컨트롤러 등록

be/test/
└─ my-point-transactions.e2e-spec.ts              ★ 신규  20개
```

**새 모듈도 새 서비스도 만들지 않았다.** 원장은 이미 `point-transactions` 모듈의 도메인이고, `MyWithdrawalsController` 가 `/me/withdrawals` 로 같은 배치를 하고 있어 컨트롤러 하나를 옆에 얹는 모양이 되었다.

**스키마를 바꾸지 않았다** — 마이그레이션이 없다. 응답이 전부 기존 컬럼에서 나온다.

### 2-1. 경로가 둘인데 같은 줄을 준다 — 의도된 중복이다

```
GET /me/withdrawals                        인출만            (S15P21A503-199)
GET /me/point-transactions                 충전 + 인출        ← 이 티켓
GET /me/point-transactions?direction=WITHDRAW   ↑ 와 같은 집합
```

지우지 않고 둘 다 남긴 이유는 **소비 화면이 다르기 때문**이다. 인출 화면은 인출만 보고 응답 DTO 도 인출 상태로 좁혀져 있는데, 지갑 "내역" 표는 두 방향을 한 표에 그린다. 한쪽으로 합치면 남는 쪽이 자기와 상관없는 칸을 들고 있게 된다. 이 사실을 양쪽 Swagger 설명에 적어 두었다.

---

## §3 코드 — 무엇을 왜 그렇게 썼나

### 3-1. 쿼리 DTO — 축이 다섯인데 둘은 "완료 기준 밖" 이다

`list-my-point-transactions.query.dto.ts`

| 축 | 값 | 미지정일 때 |
|---|---|---|
| `page` | 1부터 | 1 |
| `size` | 1–100 | 20 |
| `direction` | `CHARGE` \| `WITHDRAW` | 전체 |
| `status` | `POINT_TRANSACTION_STATUSES` | 전체 |
| `asset` | `POINT` \| `MILEAGE` | 전체 |
| `q` | 금액 또는 트랜잭션 해시 | 안 좁힌다 |

**`asset` 과 `q` 는 이 티켓의 완료 기준에 없다. 그런데 안 받으면 화면이 깨진다.**

`bootstrap.ts` 의 전역 `ValidationPipe` 가 `forbidNonWhitelisted: true` 라, 서버가 모르는 파라미터는 **무시되는 것이 아니라 400 이 된다.** 화면은 그 둘을 이렇게 싣는다.

```
자산 "포인트" 선택   → asset=POINT    → (안 받으면) 400 VALIDATION_FAILED
자산 "마일리지" 선택 → asset=MILEAGE  → (안 받으면) 400  ← "준비 중" 문구가 떠야 하는 자리
검색어 입력          → q=10000       → (안 받으면) 400
```

기본 상태(전체·전체·검색 없음)는 `page`·`size` 만 보내 통과하지만, **필터를 건드리는 순간 깨진다.** 받는 쪽이 화면을 살린다.

페이지 상수(`DEFAULT_PAGE`·`DEFAULT_SIZE`·`MAX_SIZE`)는 `ListMyWithdrawalsQueryDto` 것을 **import 해서 쓴다.** 같은 원장을 같은 모양으로 페이지 나누는 자리라 값이 갈라지면 안 된다.

`ASSETS` 는 `@app/shared` 에 두지 않고 이 파일에 뒀다. 저 패키지는 **원장·체인이 실제로 저장하는 값**의 정본인데, 자산 축은 저장되는 값이 아니라 화면이 표를 나누는 방식이다 — 원장에 `asset` 컬럼이 없다.

### 3-2. 서비스 — 세 가지 판정

`point-transactions.service.ts` 의 `listMyPointTransactions`

**① 겹칠 수 없는 조합은 400 이 아니라 빈 목록이다**

`@app/shared` 가 *"`PAID` 는 `CHARGE` 에만, `BURNED` 는 `WITHDRAW` 에만"* 이라고 적어 두었다. 그래서 `?status=PAID&direction=WITHDRAW` 는 답이 있을 수 없는 질문인데, **200 + 빈 목록**으로 답한다.

- 두 파라미터는 **필터 축**이고, 축을 겹치면 교집합이다. 교집합이 비는 것은 오류가 아니다
- `direction` 미지정 = 전체와 **같은 규칙**이다. 한쪽만 400 을 내면 규칙이 둘이 된다
- 400 을 내려면 서버가 값→방향 매핑표를 들고 있어야 하는데, 지금 그 종속성은 `statuses.ts` **주석에만** 있다 — 코드로 옮기면 같은 표를 두 곳에서 관리하게 된다

집합 밖의 값(`status=FOO`)은 그대로 400 이다. DTO 가 막는다.

**② `asset=MILEAGE` 는 조회하지 않고 빈 페이지를 돌려준다**

```ts
if (query.asset === MILEAGE) {
  return { items: [], page, size, totalElements: 0, totalPages: 0 };
}
```

마일리지는 **이 표에 줄이 없다.** 차감 원장을 두지 않기로 했고([ADR-0008](../../adr/0008-mileage-ledger-decision.md)), 적립은 `mileage_grants` 라는 다른 표에 있다. 그러므로 0건이 오답이 아니라 사실이라 DB 까지 갈 이유가 없다.

그리고 그것이 화면과 맞물린다. `WalletHistory.tsx` 의 `notReady = asset === 'MILEAGE'` 가 **목록이 비었을 때** *"마일리지 내역은 준비 중입니다"* 를 띄운다 — 400 을 주면 그 자리에 오류 카드가 뜬다.

**③ `q` 는 좁히되, 금액은 완전 일치다**

프론트의 로컬 검색은 이랬다.

```ts
const haystack = `${row.amount} ${row.txHash ?? ''}`.toLowerCase()
if (!haystack.includes(query.keyword.toLowerCase())) return false
```

**서버는 이것을 그대로 재현하지 않는다.**

| 입력 | 서버 판정 |
|---|---|
| `0xabc…` | `txHash` **부분 일치** (대소문자 무시) |
| `10000` (숫자만) | `amount` **완전 일치** OR `txHash` 부분 일치 |
| 그 외 | `txHash` 부분 일치만 |

`amount` 가 BIGINT 컬럼이라 문자열 부분 일치를 걸려면 `CAST(amount AS TEXT) LIKE …` 가 필요한데, 그건 **이 저장소에 아직 없는 raw SQL**(`$queryRaw`)을 들이는 일이다. 목록·집계·페이지네이션이 전부 Prisma 위에 있는데 이 한 조건 때문에 패턴을 바꾸지 않았다.

차이는 **금액 부분 일치 하나다** — `100` 으로 `10000` 을 찾던 동작이 사라진다. 검색창 placeholder 가 `10000 또는 0xabc` 라 두 용법은 그대로 덮이고, 금액 부분 일치는 자릿수가 겹치는 줄을 광범위하게 물어 와 오탐이 많다. **이 차이를 Swagger 에 적어 두었다.**

검색어가 `BIGINT` 범위를 넘으면 금액 조건을 아예 붙이지 않는다. `99999999999999999999` 는 자릿수 검사를 통과하고 `BigInt` 변환도 성공하는데, 그대로 쿼리에 넣으면 **PostgreSQL 범위를 벗어나 드라이버가 던지고 500 이 나간다**([`common/bigint-range.ts`](../../../be/src/common/bigint-range.ts)). 검색어는 사용자가 아무거나 치는 칸이라 이 경로가 열려 있다.

### 3-3. 응답 DTO — 인출 항목에 `direction` 한 칸을 더한 모양

`MyWithdrawalItemDto`(S15P21A503-199)와 같은 칸에 `direction` 만 추가했다. 프론트가 그 형태로 요청했고, 같은 표의 두 방향을 한 렌더러가 그리므로 칸이 갈라지면 변환 코드가 한 벌 더 생긴다.

Swagger 설명에 **조용히 틀리기 쉬운 것 넷**을 적어 두었다.

| | 적어 둔 것 |
|---|---|
| `txHash: null` | **실패가 아니다.** "안 보냈다" 일 수도 "보냈는지 모른다" 일 수도 있다 — 실패 여부는 `status` 가 말한다 |
| `chainId` | **줄마다 내려준다.** 화면이 환경변수 하나로 가정하면 개발 중 체인을 오간 기록이 섞였을 때 탐색기 링크가 틀린 체인을 가리킨다 |
| 인출 `REQUESTED` | **"접수만 됨" 이 아니다.** 잔액은 이미 깎였고 소각 확정을 기다리는 상태다 |
| `totalPages` | **0건이면 0.** 1 로 두면 화면이 "1페이지 중 1페이지" 라면서 목록은 비게 되고, 쪽 버튼을 감출 근거가 사라진다 |

`BURNED` 는 실제 흐름에 나타나지 않는다 — 모킹 지급에는 기다릴 외부 시스템이 없어 소각 확정과 지급 완료가 같은 시점이다(S15P21A503-199 결정 3). **원장 값을 그대로 내보내고 가공해서 만들어 넣지 않는다.** 프론트 파서가 응답 `status` 를 `CHARGE_STATUSES` 로 검증해서, `BURNED` 가 가면 표 전체가 `TypeError` 로 죽는다.

**잔액을 응답에 싣지 않았다.** 정본은 `GET /api/v1/me` 하나다 — 두 곳이 잔액을 말하면 인덱서가 원장 줄과 잔액을 한 트랜잭션으로 바꾸는 사이에 어긋난 값이 나간다.

---

## §4 검증 결과

### 4-1. e2e 20개 — 실제 DB 로 돌렸다

```
pnpm --filter be test:e2e -- my-point-transactions
→ Test Suites: 1 passed | Tests: 20 passed, 20 total (9.586s)
```

원장 줄은 Prisma 로 직접 시드했다. 여기서 보려는 것은 **조회 축**이고 접수 경로는 `point-charge.e2e-spec.ts`·`withdrawal.e2e-spec.ts` 가 이미 덮는다. 시드로 넣으면 `PAID` 처럼 정상 흐름에서 만들기 번거로운 상태도 한 줄로 세울 수 있다.

| 무엇 | 어떻게 |
|---|---|
| 인증 | 토큰 없이 → 401 |
| 소유권 | 남의 줄과 **금액·상태가 같은 줄**을 일부러 넣고, 내 토큰으로 4건만 오는지 |
| 방향 | 미지정이면 충전·인출이 최신순으로 섞여 오고, `?direction=WITHDRAW` 면 그것만 |
| `null` 의 뜻 | `REQUESTED` 줄의 `txHash`·`chainId`·`failReason` 이 전부 `null`, `FAILED` 줄에 사유가 실림 |
| **겹칠 수 없는 조합** | `?status=PAID&direction=WITHDRAW` → **200 + 빈 목록**(400 아님) |
| 집합 밖 값 | `?status=FOO` · `?asset=FOO` → 400 |
| **`asset` 회귀** | `?asset=POINT` → 전체, `?asset=MILEAGE` → 200 + 빈 목록 |
| **`q`** | 금액 완전 일치 / `100` 으로 `10000` 이 **안** 걸림 / 해시 부분 일치 + 대소문자 무시 / 다른 축과 함께 |
| **범위 초과** | `?q=99999999999999999999` → 500 이 아니라 빈 목록 |
| 페이지 | `size=3` 으로 2쪽 분할, 0건 → `totalPages: 0`, `size=101`·`page=0` → 400 |

> `asset` 두 개와 `q` 검증은 **회귀 방지가 목적**이다. DTO 에서 칸이 빠지면 유닛·타입체크는 통과하는데 화면에서 필터를 고르는 순간 400 이 나간다.

### 4-2. 회귀·경계·품질

```
pnpm --filter be test:e2e -- withdrawal
→ Tests: 22 passed, 8 skipped, 30 total    (-199 의 /me/withdrawals 스펙 그대로 통과)

pnpm depcruise
→ ✔ no dependency violations found (242 modules, 976 dependencies cruised)

pnpm typecheck   → be · fe · contracts · packages/shared 전부 Done
pnpm lint        → Done
```

- **인출 API 의 동작을 바꾸지 않았다.** `-199` 스펙이 손대지 않고 통과한다
- skip 8건은 실제 체인이 필요한 `rpc-withdrawal.integration-spec.ts` 다. 이 변경과 무관하다
- lint 는 처음에 새 스펙의 포맷 2줄이 걸려 `--fix` 로 정리한 뒤 통과했다

---

## §5 아직 안 끝난 것 · 남은 위험

### 5-1. 완료 기준 여섯 중 둘만 끝났다

| 완료 기준 | 상태 |
|---|---|
| ① 잔액 2종 | ✅ 이미 있었다 (`GET /me`, S15P21A503-172). 손대지 않았다 |
| ② 충전·인출 내역 | ✅ **이 문서** |
| ④ 배팅 이력 + 트랜잭션 식별자 | ⬜ **2단계** — `GET /me/claims` 의 상태 필터 개방 + 필드 추가 |
| ⑤ 적중률 | ⬜ **2단계** — 행 `isHit` + 봉투 `hitRate`·`settledBets`·`hitBets` |
| ③ 마일리지 적립 내역 | ⬜ **3단계** — `GET /me/mileage-grants` |
| ⑥ 응모 이력·당첨 | ⬜ **3단계** — `GET /me/entries` |

계약은 계획서 §4-4 에 고정해 두었다. **티켓은 하나로 가고 단계별로 커밋만 나눈다.**

### 5-2. 🔴 **서버만 먼저 배포하면 인출 줄이 두 번 보인다** — FE 수정과 함께 나가야 한다

프론트의 `MY_POINT_TRANSACTIONS` 상수가 이미 이 경로다. 그래서 **404 는 서버 배포만으로
사라진다.** 문제는 그다음이다.

[`historySource.ts:69`](../../../fe/src/features/point-charge/lib/historySource.ts) 의
`fetchAllCharges` 가 **`direction` 없이** 부른다.

```ts
const result = await chargeAdapter.getCharges({ page, size: FETCH_SIZE }, signal)
//                                             ↑ direction 이 없다
```

이 API 는 `direction` 미지정이면 **충전과 인출을 다 준다.** 그런데 같은 파일의
`fetchHistoryPage` 는 "전체" 일 때 두 소스를 다 부르고, 합칠 때 **중복을 제거하지 않는다**
(`matches()` 는 방향·자산·상태·검색어만 본다).

```ts
if (query.direction !== 'WITHDRAW') sources.push(fetchAllCharges(signal))    // 인출도 딸려 온다
if (query.direction !== 'CHARGE') sources.push(fetchAllWithdrawals(signal))  // 인출이 또 온다
```

| 화면 필터 | 이 API 이전 | **서버만 배포하면** |
|---|---|---|
| 전체 | 404 오류 카드 | 🔴 **인출 줄이 두 번씩 표시된다** — `id` 까지 같아 React key 도 겹친다 |
| 충전 | 404 오류 카드 | 결과는 맞다. 다만 300건 상한에 인출이 섞여 충전 줄이 밀릴 수 있다 |
| 인출 | 정상 | 정상 (이 API 를 안 부른다) |

**404 하나가 사라지고 중복 하나가 생긴다.** 오류 카드보다 나쁠 수 있다 — 틀린 것을 조용히
보여주기 때문이다.

**서버 쪽에서 막을 방법이 없다.** "미지정 = 전체" 는 프론트 요청 문서가 정한 계약이고,
아래 2번을 하고 나면 반드시 필요한 동작이다. 해결은 FE 쪽이고 둘 다 작다.

1. `fetchAllCharges` 에 `direction: 'CHARGE'` 한 칸 추가 — 임시 병합 코드를 둔 채 중복만 막는다
2. `historySource.ts` 를 지우고 `chargeAdapter.getCharges` 한 번으로 되돌린다 — 원래 예정된 작업

> **FE 담당자에게 알리고 배포 순서를 맞춰야 한다.** 이 티켓은 FE 를 고치지 않는다.

### 5-3. 검색 동작이 미묘하게 달라진다

프론트의 로컬 검색은 금액 **부분** 일치였는데 서버는 **완전** 일치다(§3-2 ③). `historySource.ts` 를 지우는 순간 이 차이가 화면에 나타난다 — `100` 을 쳐서 `10000` 짜리 줄을 찾던 사용자는 빈 목록을 본다.

Swagger 에 적어 두었지만 **프론트 담당자에게 직접 알리는 편이 안전하다.** 시연에서 문제가 되면 raw SQL 로 부분 일치를 구현하는 것이 후속 선택지다.

### 5-4. 실행하지 못한 검증

- **실제 화면 연동을 확인하지 못했다.** FE 가 아직 이 경로를 부르지 않아 브라우저에서 본 것이 없다. e2e 가 계약을 고정하고 있지만, 프론트 파서가 실제 응답을 통과시키는지는 §5-2 가 닫혀야 확인된다
- `pnpm test`(전체 스위트)를 돌리지 않았다. 변경 범위가 `point-transactions` 모듈 안이라 관련 e2e 두 개와 `depcruise`·`typecheck`·`lint` 로 갈음했다

# S15P21A503-319 — 베팅 금액별 예상 수령액 견적 API

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-319](https://ssafy.atlassian.net/browse/S15P21A503-319) — [BE] 베팅 금액별 예상 수령액 견적 API 구현 |
| 브랜치 | `feature/S15P21A503-319-payout-quote-api` (`develop` @ `4be1082` 기준) |
| 계획서 | [S15P21A503-319-payout-quote-api.md](../../plan/backend/S15P21A503-319-payout-quote-api.md) |
| 결과 | **`GET /api/v1/bets/quotes` 를 열었다.** 입력 금액을 풀에 더한 가정으로 수령액과 배당률을 계산하고, 체인 조회 1회 + DB 집계 1회로 답한다 |

---

## 0. 개념 정리 — 이 문서에 계속 나오는 말

| 말 | 뜻 |
|---|---|
| **풀(pool)** | 사람들이 건 돈이 모인 곳. 선택지마다 하나씩 있고(`optionPool`), 다 더하면 전체 풀(`totalPool`) |
| **수수료(rake)** | 전체 풀에서 떼는 몫. 컨트랙트가 `totalPool - floor(totalPool × 95/100)` 로 구한다 |
| **순풀(netPool)** | 수수료를 뺀 나머지. **적중자들이 나눠 갖는 돈 전부**다 |
| **배당률(oddsBp)** | `순풀 ÷ 적중 선택지 풀`. 기준점 정수라 `10000` 이 1.00배(원금 그대로), `13300` 이 1.33배 |
| **기준점(basis point)** | 1/10000 단위. 소수점을 안 쓰려고 만 배 해서 정수로 들고 다닌다 |
| **`previewOdds`** | 컨트랙트의 조회 함수. `(available, netPool, optionPool)` 을 돌려준다. **금액 인자가 없다** |
| **인덱서** | 체인 로그를 읽어 DB 를 갱신하는 배경 작업. 베팅이 `QUEUED → CONFIRMED` 로 바뀌는 자리 |

**"수령액" 은 원금을 포함한다.** 5,000을 걸어 6,650을 받으면 순이익은 1,650이다.

---

## 1. 무엇을 왜 만들었나

베팅 창에서 금액을 입력하는 사람이 알고 싶은 것은 **"5,000을 걸면 얼마를 받나"** 하나다.
그런데 기존 상세 조회(`GET /betting-events/{id}`)의 `oddsBp` 로는 그 답이 안 나온다.
그 값은 **요청자의 베팅이 반영되기 전** 배당률이라, 내가 걸면 그 돈이 분모(내 선택지 풀)와
분자(전체 순풀)에 함께 들어가 배당이 내려가기 때문이다.

```
현재 풀 30,000 (선택지0 = 20,000)   oddsBp = 14,250

상세 조회로 계산:  5,000 × 14,250 / 10,000 = 7,125   ← 화면이 보여주게 될 값
실제(5,000 반영):  35,000 / 25,000 → 순풀 33,250
                   floor(5,000 × 33,250 / 25,000)  = 6,650   ← 진짜 받는 값
```

**475 포인트, 7% 차이이고 방향이 늘 같다** — 항상 실제보다 후하게 보인다. 금액이 커질수록
벌어진다. 이 편차를 없애는 것이 이 티켓이다.

---

## 2. 구조 — 무엇이 어디에 생겼나

### 2-1. 파일

```text
be/src/modules/bets/
├─ payout-quote.ts                 [신규] 순수 산식 — Nest 도 Prisma 도 모른다
├─ payout-quote.spec.ts            [신규] 산식 단위 테스트 (11개)
├─ bets.service.ts                 [수정] getPayoutQuote 조립 · 체인 포트 주입
├─ bets.service.spec.ts            [신규] 조회 횟수·가드 단위 테스트 (13개)
├─ bets.controller.ts              [수정] GET /bets/quotes 라우트
├─ bets.module.ts                  [수정] ChainModule import (+ 낡은 주석 정정)
└─ dto/
   ├─ payout-quote.query.dto.ts    [신규] eventId · optionIndex · amount
   └─ payout-quote.response.dto.ts [신규] 응답 7필드

be/test/
└─ payout-quote.e2e-spec.ts        [신규] 실 DB e2e (10개)
```

컨트랙트·프론트엔드·공유 패키지는 **한 줄도 건드리지 않았다.**

### 2-2. 요청이 지나가는 길

```text
GET /api/v1/bets/quotes?eventId=12&optionIndex=0&amount=5000
        │
        ├─ 전역 인증 가드            → 토큰 없으면 401
        ├─ PayoutQuoteQueryDto       → 형식 틀리면 400
        │
   BetsService.getPayoutQuote
        │
        ├─ ① loadBettableEvent       → 404 없는 경기 · 400 없는 선택지
        │      (접수 API 와 같은 함수)   409 마감 · 422 금액 범위
        │
        ├─ ② chainEventId 가 10진수가 아니면        → available=false (체인에 묻지 않는다)
        │
        ├─ ③ ChainPort.getLatestBlockNumber()      ┐ 체인 왕복
        ├─ ④ ChainPort.previewOdds(…, optionIndex) ┘ 요청한 선택지 하나만
        │
        ├─ ⑤ prisma.bet.groupBy(CONFIRMED)         → 전체 풀 T · 그 선택지 풀 P_DB
        │
        ├─ ⑥ 가드 두 방향 (§3-3)                    → 어긋나면 available=false
        │
        └─ ⑦ quotePayout(T, P_체인, amount)         → 수령액 · 배당률
```

### 2-3. 풀이 두 곳에서 오는 이유

| 값 | 출처 | 왜 |
|---|---|---|
| 선택지 풀 `P` | **체인** (`previewOdds`) | 정산이 실제로 쓰는 분모다 |
| 전체 풀 `T` | **DB** (`CONFIRMED` 합) | **컨트랙트에 전체 풀 게터가 없다.** `netPool` 에서 역산도 불가능하다 — `floor(T × 95/100)` 은 내림 때문에 `netPool = 9,500` 하나가 `T` 10,000~10,003 어디서나 나온다 |

전 선택지를 조회해 합치면 `T` 를 온체인에서 만들 수도 있지만, **금액 한 글자마다 불리는
경로**라 선택지 수만큼 왕복이 늘어난다. DB 의 `CONFIRMED` 합은 인덱서가 온체인 로그로만
쓰는 값이라 애초에 같은 숫자이고, 다른 것은 값이 아니라 **지연**이다.

### 2-4. 응답

```json
{
  "success": true,
  "data": {
    "eventId": "12",
    "optionIndex": 0,
    "amount": "5000",
    "available": true,
    "expectedPayout": "6650",
    "oddsBp": "13300",
    "oddsBlockNumber": "1234"
  }
}
```

| 필드 | 뜻 |
|---|---|
| `eventId` · `optionIndex` · `amount` | **요청값 되울림.** 금액 한 글자마다 부르는 경로라 응답이 뒤바뀌어 도착할 수 있다. 프론트가 옛 응답을 버릴 근거다 |
| `available` | 견적을 냈는지. `false` 면 아래 셋이 모두 `null` |
| `expectedPayout` | 적중 시 받는 금액. **원금 포함**, 정수 문자열 |
| `oddsBp` | 그 금액을 건 뒤의 배당률. 상세 조회의 `oddsBp` 보다 항상 낮다 |
| `oddsBlockNumber` | 풀을 읽은 블록. **이 견적이 "언제의 판" 인지**를 가리킨다 |

### 2-5. 상태별 응답

| 상황 | 응답 |
|---|---|
| 정상 | 200 · `available=true` |
| 없는 경기 | 404 `NOT_FOUND` |
| 없는 선택지 · 형식 오류 | 400 `VALIDATION_FAILED` |
| 마감 · 정산 · 취소 | 409 `BET_EVENT_CLOSED` |
| 금액이 `minBet`~`maxBet` 밖 | 422 `BET_AMOUNT_OUT_OF_RANGE` (`details` 에 경계 동봉) |
| RPC 실패 · 온체인 경기 아님 · 가드 발동 | 200 · `available=false` |
| 비로그인 | 401 |

**경기 상태는 HTTP 코드로, 체인 사정은 `available` 로 가른다.** 둘을 한 값에 섞으면 화면이
문구를 고를 수 없다. 새로 만든 에러 코드는 없다 — 네 갈래 전부 접수 API 가 쓰던 코드다.

---

## 3. 코드 — 무엇을 왜 그렇게 썼나

### 3-1. `payout-quote.ts` — 산식을 순수 함수로 떼어 냈다

```ts
export function quotePayout(totalPool, optionPool, amount): PayoutQuote {
  const newTotalPool = totalPool + amount;
  const newOptionPool = optionPool + amount;
  const netPool = newTotalPool - rake(newTotalPool, newOptionPool);

  return {
    expectedPayout: (amount * netPool) / newOptionPool,
    oddsBp: (netPool * BASIS_POINT_SCALE) / newOptionPool,
  };
}
```

- **내 금액을 두 풀에 동시에 더한다.** 하나만 더하면 실제로 존재할 수 없는 판이 된다.
- `rake` 는 컨트랙트 `_rake` 와 **같은 뺄셈 형태**다. `totalPool × 5 / 100` 으로 구하면
  배당분과 수수료를 각각 내리게 되어 둘의 합이 전체보다 작아지고(10,002 → 9,502 + 500),
  그 1 포인트는 어느 장부에도 없는 돈이 된다.
- 전 구간 `bigint` 다. 곱셈을 먼저 하고 나눗셈은 마지막 한 번만 한다.
- DI 밖에 둔 이유: 이 티켓에서 틀리면 가장 아픈 것이 이 스무 줄이고, 순수 함수여야 Prisma
  목 없이 경계값을 표로 몰아넣을 수 있다.

### 3-2. 판정을 접수 API 와 공유한다

`getPayoutQuote` 는 `createIntent` · `createBet` 과 **같은 `loadBettableEvent`** 를 부른다.
견적은 바로 다음에 이어질 접수의 예고편이라, *"견적은 나오는데 접수는 거절되는"* 조합이
생기면 안 된다. 이 재사용 때문에 엔드포인트가 `bets` 모듈에 있다 —
`.dependency-cruiser.cjs` 의 `no-cross-module-import` 가 모듈 간 직접 import 를 막아서,
`betting-events` 에 두었다면 판정을 복제해야 했다.

다만 **잔액과 중복 참여는 보지 않는다.** 견적은 *"걸 수 있는가"* 가 아니라 *"걸면 얼마인가"*
를 답한다. 잔액이 모자란 사람도 금액을 가늠해 볼 수 있어야 한다.

### 3-3. 가드 — 서버 산식이 체인과 갈라졌는지 매 요청 본다

317이 지운 수수료 상수(`95/100`)를 이 티켓이 되살렸다. **금액을 더한 뒤의 순풀을 물어볼
컨트랙트 함수가 없어서** 피할 수 없다. 대신 `previewOdds` 가 딸려 준 `netPool` 로 대조한다.

```ts
// ① 서버가 체인보다 후해졌는가
export function overpromisesAgainstChain(totalPool, chainNetPool): boolean {
  return totalPool - rake(totalPool, totalPool) > chainNetPool;
}
```

**부등호가 한 방향인 것이 핵심이다.** `T_DB ≤ T_체인` 이고(인덱서는 온체인 로그를 보고서만
`CONFIRMED` 를 쓴다) 내림은 단조라, 산식이 같은 한 `floor(T_DB × 95/100) ≤ netPool` 이 **항상**
성립한다. 그래서 `>` 는 지연으로 설명되지 않는다 — 서버가 체인보다 후하다는 뜻이고, 그것이
곧 화면이 지갑보다 큰 숫자를 약속하는 상태다. 양방향 일치를 요구했다면 **베팅이 체결될
때마다 견적이 잠깐 사라졌을 것이다.**

```ts
// ② 체인이 모르는 풀이 DB 에 있는가  (구현 중 추가)
} else if (pools.option !== 0n) { … }
```

`previewOdds` 가 *"그 선택지엔 아무것도 없다"* 는데 DB 에 확정 베팅이 있으면 그 조합은
성립하지 않는다. 없는 풀로 계산하면 **분모만 빠져 터무니없이 후한 숫자**가 나온다.
`CHAIN_ADAPTER=mock` 인 로컬 개발이 정확히 이 모양이라(목 어댑터는 어떤 이벤트도 모른다)
이 가드가 없으면 개발 화면에 가짜 견적이 뜬다. 317 Q2가 mock 모드에서 배당률을 비워 두기로
한 것과 같은 결론이다. 이 가드가 계획서에는 없었고 **구현 중에 발견해 추가했다**(계획서 §3-2에
반영).

### 3-4. 체인을 못 읽으면 견적만 비운다

RPC 실패는 잡아서 `available=false` 로 떨어뜨린다. 견적 한 칸 때문에 베팅 창을 통째로 막지
않는다 — 317 Q1에서 확정한 정책과 같다.

### 3-5. 상수 하나가 중복된다

`BASIS_POINT_SCALE = 10_000n` 이 `betting-events` DTO 와 `payout-quote.ts` 양쪽에 있다.
모듈 경계 규칙이 import 를 막고, 공용 자리로 **옮기는** 것은 남의 모듈을 고치는 일이라 이
티켓의 범위를 넘는다. 값이 바뀔 일이 없는 단위 정의라 중복을 받아들였다.

---

## 4. 검증 결과

| 명령 | 결과 |
|---|---|
| `pnpm --filter be test` | ✅ 37 suites · **703 tests** 전부 통과 (신규 24개 포함) |
| `pnpm --filter be test:e2e` | ✅ 29 suites · **498 통과** · 29 skipped(opt-in 실체인) · 6 todo |
| `pnpm depcruise` | ✅ 위반 없음 (239 modules, 954 dependencies) |
| `pnpm typecheck` | ✅ be · fe · contracts · shared 전부 통과 |
| `pnpm lint` | ✅ be · shared 통과 |
| `pnpm --filter be build` | ✅ 통과 |
| 수동 검증 (로컬 체인) | ✅ **견적 6,650 = 실제 지급액 6,650** (§4-1) |
| `rpc-chain` opt-in 통합 스펙 | ✅ 15개 통과 (`previewOdds` 실 컨트랙트 검증 포함) |

### 4-1. 수동 검증 — 견적이 실제 지급액과 같은가

**이 티켓의 진짜 질문이라 로컬 하드햇 체인에서 끝까지 돌려 봤다.** 산식은 빌드 산출물
(`be/dist/modules/bets/payout-quote.js`)을 그대로 불러 썼다 — 검증 스크립트에 식을 다시 적으면
양쪽이 똑같이 틀려도 통과한다.

```text
[베팅 전] 선택지0 = 20,000 · 선택지1 = 10,000 → totalPool 30,000, netPool 28,500
          현재 배당률 14,250                      ← 상세 조회가 주는 값

[견적]    5,000 을 선택지0 에 걸면
          expectedPayout = 6,650   oddsBp = 13,300
          (상세 조회 값으로 곱했다면 7,125)        ← 이 티켓이 없앤 숫자

[베팅 후] 체인이 답한 optionPool = 25,000  netPool = 33,250  oddsBp = 13,300
          ✅ 견적 oddsBp 가 체결 후 체인의 oddsBp 와 같다
          ✅ 견적이 가정한 순풀이 체인의 순풀과 같다

[정산·수령] claimFor 로 지갑에 실제로 들어온 금액 = 6,650
          ✅ 견적 expectedPayout 과 같다
```

**규칙 1(도메인 규칙 재구현 금지)을 감수한 근거가 이 숫자다.** 서버가 다시 적은 산식이
컨트랙트가 실제로 보내는 금액과 1포인트도 다르지 않다.

재현 절차: `pnpm chain:node` → `pnpm chain:deploy:local` 후 이벤트 생성 → 베팅 → `previewOdds`
조회 → `quotePayout` → 베팅 체결 → `settle` → `claimFor` 순으로 확인한다. 검증 스크립트는
일회용이라 저장소에 남기지 않았다.

> ⚠️ 로컬 체인을 새로 배포하면 `indexer_cursors` 에 옛 블록 번호가 남아 **인덱서가 오류 없이
> 조용히 멈춘다.** 빈 블록을 커서 위로 올려 우회한다 —
> `curl -X POST http://127.0.0.1:8545 -H "Content-Type: application/json" -d '{"jsonrpc":"2.0","method":"hardhat_mine","params":["0x20"],"id":1}'`

### 4-2. 신규 테스트가 잡는 것

| 테스트 | 잡는 실수 |
|---|---|
| 스냅샷 A 에 5,000 (`payout-quote.spec.ts`) | 금액을 한쪽 풀에만 더하는 실수 |
| **10,001 + 1 → 배당률 18,998** | **수수료를 `× 5/100` 으로 따로 빼는 실수** (그러면 19,000) |
| 빈 판의 첫 참여자 → `9500` | 원금 미만이 나오는 것을 버그로 오해해 보정하는 실수 |
| 10^30 풀 | `Number` 로 새는 실수 |
| 요청한 선택지만 1회 조회 | 전 선택지를 도는 실수(타자마다 왕복이 배로 는다) |
| DB 가 뒤처졌을 때 통과 | 가드를 양방향으로 만드는 실수(체결마다 견적이 사라진다) |
| 체인 `netPool` 이 작을 때 차단 | 산식 드리프트를 그냥 흘려보내는 실수 |
| 체인이 모르는 풀 → 차단 | mock 모드에서 가짜 견적을 띄우는 실수 |
| e2e 네 갈래 코드 | 구분 응답이 봉투까지 안 내려가는 실수 |

### 4-3. 실행하지 못한 검증

- **HTTP 경로의 실 RPC 조합.** §4-1은 산식과 컨트랙트를 직접 맞췄고, e2e 10개는 mock 체인
  위에서 HTTP 전 경로를 덮는다. **`CHAIN_ADAPTER=rpc` 로 띄운 서버에 HTTP 로 견적을 물어보는
  조합**은 돌리지 않았다 — 그러려면 회원가입·지갑 바인딩·충전·릴레이어·인덱서까지 로컬
  스택 전체가 필요하다. 사이에 있는 `RpcChainAdapter.previewOdds` 는 `rpc-chain` opt-in
  스펙이 실 컨트랙트로 검증한다.
- **부하 측정.** *"금액이 바뀔 때마다 호출"* 이 실제로 몇 QPS 인지, 체인 왕복 1회가 그 빈도를
  견디는지는 재지 않았다. 프론트 화면이 이 티켓의 범위 밖이라 호출 빈도를 정할 수 없었다.

---

## 5. 아직 안 끝난 것 · 남은 위험

| 항목 | 내용 |
|---|---|
| **수수료가 낮아지는 방향은 못 잡는다** | 가드는 *서버가 후해지는* 방향만 본다. 컨트랙트 수수료가 내려가면 인덱서 지연과 구분되지 않아 통과하고, 견적은 실제보다 작게 나온다. 약속을 어기는 쪽이 아니라 받아들였다 |
| **재구성(reorg)** | 인덱서가 기록한 블록이 사라지면 잠시 `DB > 체인` 이 되어 가드가 걸린다. 견적이 잠깐 `available=false` 가 되며, 드물고 안전한 쪽이다 |
| **DB 지연만큼 견적이 보수적** | 분모(체인)만 최신이고 분자 재료(DB)가 뒤처져 견적이 실제보다 작게 나온다. 방향이 안전해 그대로 뒀다 |
| **mock 모드에서는 견적이 안 나온다** | 로컬 개발에서 시드 베팅이 있는 경기는 `available=false` 다. 견적을 보려면 `pnpm chain:node` + `chain:deploy:local` + `CHAIN_ADAPTER=rpc` 로 띄운다 |
| **정본이 둘인 상태는 남아 있다** | 아키텍처 규칙 1을 감수한 자리다 — 견적은 확정값이 아니라 **조회 시점 예상치**이고 금액을 더한 뒤의 순풀을 물어볼 컨트랙트 함수가 없어, 백엔드 재구현으로 합의했다(§4-1이 그 산식이 실제 지급액과 같음을 확인). 컨트랙트에 `previewPayout(eventId, optionIndex, amount)` 가 생기면 서버 산식을 지울 수 있다 — **Amoy 이관([S15P21A503-365](https://ssafy.atlassian.net/browse/S15P21A503-365))처럼 재배포할 일이 생기면 그때가 적기다** |
| **캐시 없음** | 견적을 캐시하지 않는다. 무효화 시점이 새 문제를 만든다(317의 배당률 판단과 같다) |
| **프론트 미연동** | 화면 구현은 티켓이 범위에서 뺐다. 이 API 를 부르는 곳은 아직 없다 |
| **`BASIS_POINT_SCALE` 중복** | §3-5. 공용 자리로 옮기려면 `betting-events` 를 함께 고쳐야 한다 |

완료 기준 네 가지는 모두 채웠다 — ① 금액을 더한 가정의 수령액·배당률, ② 산정 불가 ·
금액 범위 · 없는 이벤트를 각각 다른 응답으로, ③ `oddsBlockNumber` 와 Swagger 문구로 추정치임을
명시, ④ 산식은 `payout-quote.ts` 한 곳에만 있고 `fe/` 는 한 줄도 바뀌지 않았다.

# S15P21A503-319 — 베팅 금액별 예상 수령액 견적 API

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-319](https://ssafy.atlassian.net/browse/S15P21A503-319) |
| 제목 | [BE] 베팅 금액별 예상 수령액 견적 API 구현 |
| 상위 에픽 | [S15P21A503-11](https://ssafy.atlassian.net/browse/S15P21A503-11) — [DEV] 1.4 사용자가 포인트를 걸고 배팅을 한다 (Slice 1.4.1) |
| 브랜치 | `feature/S15P21A503-319-payout-quote-api` (`develop` @ `4be1082` 기준) |
| 담당 | 조은진 (BE) · Medium · SP 미지정 |
| 완료 기준 | **① 입력 금액을 풀에 더한 가정으로 예상 수령액과 배당률을 계산한다 ② 산정 불가 · 금액 범위 위반 · 없는 이벤트를 구분해 응답한다 ③ 확정값이 아니라 조회 시점 추정치임을 응답에 드러낸다 ④ 산식은 백엔드 한 곳에만 두고 프론트에 복제하지 않는다** |
| 참고 | 금액이 바뀔 때마다 호출되는 경로이므로 응답을 가볍게 유지한다. **프론트엔드 화면 구현은 제외한다** |
| 선행 | [S15P21A503-316](https://ssafy.atlassian.net/browse/S15P21A503-316) `previewOdds` 컨트랙트 (머지됨) · [S15P21A503-317](https://ssafy.atlassian.net/browse/S15P21A503-317) 온체인 배당률 연동 (머지됨, `develop` @ `4be1082`) · [S15P21A503-185](https://ssafy.atlassian.net/browse/S15P21A503-185) 베팅 접수 |

---

## 1. 왜 이 작업이 필요한가

### 1-1. 사용자가 알고 싶은 것은 "지금의 배당률"이 아니라 "내가 걸면 얼마"다

베팅 창에서 금액을 입력하는 사람이 보고 싶은 숫자는 하나다 — **"5,000을 걸고 맞히면 얼마를
받나."** 그런데 지금 서버가 내려주는 값은 그 답이 아니다.

상세 조회(-181 · -317)의 `oddsBp`는 **요청자의 베팅이 반영되기 전** 풀로 만든 값이다.
내가 5,000을 걸면 그 돈이 분모(내 선택지 풀)와 분자(전체 순풀)에 동시에 들어가므로,
배당률은 **내가 거는 순간 내려간다.** 화면이 `내 금액 × oddsBp / 10000`을 계산하면
실제로 받게 될 금액보다 **큰 값**이 나온다.

```
현재 풀: 전체 30,000 (선택지0 = 20,000)   oddsBp = 14,250

지금 값으로 계산:  5,000 × 14,250 / 10,000 = 7,125   ← 화면이 보여주게 될 값
실제(5,000 반영):  전체 35,000, 선택지0 = 25,000
                   순풀 = floor(35,000 × 95/100) = 33,250
                   수령 = floor(5,000 × 33,250 / 25,000) = 6,650   ← 진짜 받는 값
```

**475 포인트, 7% 차이다.** 금액이 커질수록 벌어진다. 이 값은 "대략"으로 넘길 수 있는
오차가 아니라 방향이 정해진 편향이다 — 항상 실제보다 후하게 보인다.

### 1-2. 이 값을 만들 수 있는 곳이 지금은 없다

| 후보 | 왜 안 되나 |
|---|---|
| 상세 조회 `oddsBp` (-317) | 요청자의 금액을 모른다. 금액이 바뀔 때마다 상세를 다시 부를 수도 없다 |
| 컨트랙트 `previewOdds` (-316) | **`amount` 인자를 의도적으로 뺐다.** 316 결과 문서가 "추가 투입 시뮬레이션"을 범위 밖으로 못 박았다 |
| 프론트에서 계산 | 순풀 산식(수수료 내림 위치까지)을 화면에 복제하게 된다. 완료 기준 ④가 금지한다 |

티켓 원문이 이 셋을 그대로 적고 있다 — *"둘 다 이 값을 만들지 못한다."*

### 1-3. 산식이 갈라지면 화면과 지갑이 어긋난다

정산 산식은 컨트랙트 `claimFor`에 있다.

```solidity
payout = (staked * (totalPool - _rake(totalPool, winnerPool))) / winnerPool;
// _rake(total, winner) = winner == 0 ? total : total - ((total * 95) / 100)
```

**내림이 어디서 일어나는지까지 산식의 일부다.** 전체 10,002에서 컨트랙트의 순풀은 9,501이지만
`5%`를 따로 내려 빼면 9,502가 된다. 317이 서버 상수(`NET_POOL_NUMERATOR = 95n`)를 지운 이유가
이것이고, 이 티켓은 **그 산식을 서버에 다시 들여야 하는 작업**이다(§6-1에서 왜 피할 수 없는지와
어떻게 감시하는지를 정한다).

---

## 2. 현재 상태

### 2-1. 있는 것

| 위치 | 하는 일 |
|---|---|
| `contracts` `previewOdds(eventId, optionIndex)` | `(available, netPool, optionPool)` 반환. **`amount` 인자 없음** |
| `chain.port.ts` `ChainPort.previewOdds(market, eventId, optionIndex, blockTag)` | 317이 올린 조회. `blockTag` 강제 |
| `adapters/rpc-chain.adapter.ts` · `mock-chain.adapter.ts` | 실 RPC 구현 · `setPreviewOdds()` 테스트 헬퍼 |
| `betting-events.service.ts` `fetchOdds` | 같은 블록에서 선택지별 배당률을 읽어 `oddsBp`·`oddsBlockNumber`로 응답 |
| `bets.service.ts` `loadBettableEvent(eventId, optionIndex, amount, now)` | **404 없는 이벤트 · 400 없는 선택지 · 409 마감 · 422 금액 범위**를 한 번에 판정하는 기존 가드 |
| `bets.service.ts` `assertOpen` | 저장 상태 + 화면 마감(`CLOSE_MARGIN_SECONDS`) 기준 판정 |
| `betting-events.service.ts` `getEvent` | `prisma.bet.groupBy`로 `CONFIRMED` 베팅을 합쳐 `totalPool`을 만든다. **인덱서가 온체인 로그로만 쓰는 값**이라 체인 풀과 같은 숫자이고, 지연만큼 뒤처질 뿐 **앞설 수는 없다** |
| `packages/test-vectors/payout/preview.json` | 스냅샷 A·B·C·D의 풀 구성과 정답. 컨트랙트 테스트와 BE 단위 테스트가 함께 읽는다 |
| `be/.dependency-cruiser.cjs` | `modules/<A>` → `modules/<B>` **직접 import 금지**. 포트는 허용, 어댑터는 금지 |

### 2-2. 없는 것

| 항목 | 상태 |
|---|---|
| 금액을 가정한 견적 엔드포인트 | 없다 |
| 온체인 `totalPool` 조회 | **컨트랙트에 게터가 없다.** `previewOdds`는 `netPool`·`optionPool`만 준다 (§2-3) |
| `BetsModule`의 체인 연결 | `imports: [PrismaModule]` 뿐이다. 모듈 주석이 *"ChainModule 도 필요 없다"* 고 적고 있어 **함께 고쳐야 한다** |
| `bets.service.spec.ts` | 없다. 이 모듈의 단위 테스트는 `bet-signature.spec.ts` 하나뿐이다 |

### 2-3. `totalPool`을 어디서 가져오나 — 세 갈래를 보고 정했다

금액을 더한 뒤의 순풀 `floor((T + a) × 95/100)`을 구하려면 전체 풀 `T`가 필요한데,
**`previewOdds`가 준 `netPool`에서 역산할 수는 없다.** `netPool = floor(T × 95/100)`은 내림
때문에 단사가 아니라서 `netPool = 9,500`은 `T` 10,000·10,001·10,002·10,003 중 어느 것에서도
나온다.

| 안 | `T`의 출처 | 체인 호출 | 판단 |
|---|---|---|---|
| DB 집계 | `getEvent`와 같은 `CONFIRMED` 합 | 0회 | 가장 가볍지만 **수수료 산식이 컨트랙트와 갈라져도 아무 신호가 없다** |
| 온체인 합 | 전 선택지의 `optionPool` 합 | 선택지 수만큼 | 산식 대조가 따라오지만, 타자 한 글자마다 N회를 부른다 |
| **절충 (채택)** | **DB 집계** + 요청한 선택지만 `previewOdds` | **1회** | `optionPool`은 온체인 정확값, `netPool`은 산식 대조에 쓴다 |

**DB 집계는 체인보다 앞설 수 없다.** `CONFIRMED`는 인덱서가 온체인 로그를 보고서만 쓰는
상태이고, 조회 기준 블록은 인덱서가 처리한 블록보다 앞이거나 같다. 그래서 `T_DB ≤ T_체인`이
항상 성립하고, 이 한 방향 성질이 §3-2 ⑥의 가드를 단순하게 만든다.
(재구성이 일어나 인덱서가 기록한 블록이 사라지면 잠시 뒤집힐 수 있다 — 그때는 가드가 걸려
견적이 잠깐 `available=false`가 된다. 드물고 안전한 쪽이라 결과 문서에 위험으로만 적는다.)

**온체인 합이 317에서는 불가능했다는 점도 짚어 둔다.** 컨트랙트는 취소된 이벤트의 모든
선택지와 정산된 이벤트의 패배 선택지에 `(false, 0, 0)`을 돌려주므로, 그 상태의 이벤트에서는
`optionPool` 합이 전체 풀이 아니다. 317의 목록·상세는 그런 이벤트도 보여줘야 해서 DB를
남겼다. 이 티켓은 `OPEN`만 다루므로(§3-2 ①이 나머지를 먼저 자른다) 제약이 다르다.

---

## 3. 무엇을 할 것인가

### 3-1. 엔드포인트 하나를 연다

```
GET /api/v1/bets/quotes?eventId=12&optionIndex=0&amount=5000
```

응답(200):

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

- **`GET`이다.** 저장되는 것이 없고, 금액 한 글자마다 불린다. `POST`로 두면 브라우저·프록시가
  가진 재요청 취소·중복 억제를 전부 버린다.
- **요청값 세 개를 되돌려준다.** 타자 속도보다 응답이 느릴 때 프론트가 **늦게 도착한 옛 응답을
  버릴 근거**가 필요하다. 이 세 필드가 없으면 화면이 방금 지운 금액의 견적을 표시한다.
- `expectedPayout`·`oddsBp`는 **원금을 포함한 수령액**이다. `oddsBp = 10000`이 원금 그대로이고,
  혼자 참여한 경우 수수료 때문에 `9500`(원금 미만)이 정상이다.
- 응답에 더 싣지 않는다 — `netPool`·`optionPool` 원자료도, `expectedProfit`도 넣지 않는다(§5).

### 3-2. 체인 조회 1회 + DB 집계 1회로 견적을 만든다

```text
① loadBettableEvent(eventId, optionIndex, amount, now)      ← 기존 가드 그대로 재사용
     └ 404 없는 이벤트 · 400 없는 선택지 · 409 마감 · 422 금액 범위

② chainEventId 가 10진수가 아니면 (시드 데이터)  → available=false 로 즉시 응답

③ block   = chain.getLatestBlockNumber()
④ preview = chain.previewOdds(market, chainEventId, optionIndex, block)   ← 요청한 선택지만, 1회
⑤ prisma.bet.groupBy(optionIndex, SUM(amount) where eventId, status=CONFIRMED)
     T      = 전체 합
     P_DB   = 요청한 선택지의 합

⑥ 가드 두 방향
     preview.available  && floor(T × 95/100) > preview.netPool  → 산식이 갈라졌다
     !preview.available && P_DB > 0                             → 체인이 다른 판을 보고 있다
     둘 다 available=false + 로그 (§6-1)

⑦ P = preview.available ? preview.optionPool : 0n          ← 온체인 정확값

⑧ newT = T + amount,  newP = P + amount
   net  = newT - rake(newT, newP)          ← rake 는 컨트랙트와 같은 뺄셈 형태
   expectedPayout = floor(amount × net / newP)
   oddsBp         = floor(net × 10000 / newP)
```

**④가 1회인 이유.** 필요한 것은 요청한 선택지의 분모(`optionPool`)와 산식 대조용
`netPool`뿐이다. 다른 선택지의 풀은 견적에 들어가지 않는다.

**⑦의 `available=false`는 산정 불가가 아니다.** ①이 취소·정산·마감을 이미 잘라냈고 ⑥이
DB 쪽도 비었음을 확인했으므로, `OPEN` 이벤트에서 남는 사유는 *"그 선택지에 아직 아무도 안
걸었다"* 뿐이고 그때 풀은 실제로 0이다. `newP = P + amount > 0`이라 견적은 그대로 나온다 —
**첫 참여자도 답을 받는다.**

**⑥의 둘째 줄이 필요한 이유 (구현 중 추가).** 체인이 *"그 선택지엔 아무것도 없다"* 는데 DB에
확정 베팅이 있으면 그 조합은 성립하지 않는다(`DB ≤ 체인`). 없는 풀로 계산하면 **분모만
작아져 터무니없이 후한 숫자**가 나온다. `CHAIN_ADAPTER=mock`인 로컬 개발이 정확히 이
모양이라 — 목 어댑터는 어떤 이벤트도 모른다 — 이 줄이 없으면 개발 화면에 가짜 견적이 뜬다.
317 Q2가 mock 모드에서 배당률을 비워 두기로 한 것과 같은 결론이다.

**⑥의 첫째 줄이 부등호 한 방향인 이유.** `T_DB ≤ T_체인`(§2-3)이고 내림은 단조라
`floor(T_DB × 95/100) ≤ floor(T_체인 × 95/100) = netPool`이 **산식이 같은 한 항상** 성립한다.
따라서 `>`는 인덱서 지연으로 설명되지 않는다 — 서버 산식이 체인보다 후해졌다는 뜻이고,
그것이 곧 화면이 지갑보다 큰 숫자를 약속하는 상태다. 반대 방향(`<`)은 지연이므로 통과시킨다.
양방향 일치를 요구하면 **베팅이 체결될 때마다 견적이 잠깐 사라진다.**

지연 구간에서는 분모(`P`, 체인)만 최신이고 분자 재료(`T`, DB)가 뒤처져 견적이 **실제보다 작게**
나온다. 방향이 보수적인 쪽이라 그대로 둔다 — 후하게 보이는 것보다 낫다.

### 3-3. 산식을 순수 함수 한 곳에 둔다

`be/src/modules/bets/payout-quote.ts` (신규)

```ts
/** 컨트랙트 `_rake` 와 같은 뺄셈 형태. 비율을 따로 내리면 1 포인트가 사라진다. */
function rake(totalPool: bigint, winnerPool: bigint): bigint;

/** 금액을 풀에 더한 가정의 수령액과 배당률. Nest 도 Prisma 도 모르는 순수 함수다. */
export function quotePayout(
  totalPool: bigint,
  optionPool: bigint,
  amount: bigint,
): { expectedPayout: bigint; oddsBp: bigint };
```

- **DI 밖에 둔다.** 이 티켓에서 틀리면 가장 아픈 것이 이 스무 줄이고, 순수 함수여야
  프리즈마 목 없이 표 형태로 경계값을 몰아 넣을 수 있다(`bet-signature.ts`와 같은 배치다).
- `BASIS_POINT_SCALE`(10000n)은 **이 파일에 새로 정의한다.** `betting-events` 의 DTO 상수는
  모듈 경계 규칙상 import 할 수 없다(§6-3).

### 3-4. `BetsService`에 조립을 얹는다

- `CHAIN_PORT` · `WATCHED_ADDRESSES` 주입. 마켓 주소는 `betting-events.service.ts`와 같은 방식으로
  `watched`에서 꺼낸다 — 설정을 새로 읽지 않는다.
- 풀은 `prisma.bet.groupBy`로 한 번 읽어 전체 합과 요청한 선택지의 합을 함께 얻는다.
  (구현 중 `aggregate` 한 줄에서 바꿨다 — §3-2 ⑥의 둘째 가드가 선택지별 값을 필요로 한다.)
- RPC 실패는 **잡아서 `available=false`로 떨어뜨린다.** 317 Q1에서 확정한 정책과 같다.

### 3-5. 모듈 배선과 문서

- `bets.module.ts`에 `ChainModule`을 import하고, *"ChainModule 도 필요 없다"* 는 **주석을 함께 고친다.**
  (지금 그대로 두면 문서가 코드를 부정한다.)
- Swagger가 API 문서다 — 요청 DTO·응답 DTO의 `@ApiProperty` 설명에
  **"조회 시점 추정치이며 마감 시점 풀로 확정된다"** 를 명시한다(완료 기준 ③).

### 3-6. 파일 목록

```text
be/src/modules/bets/
├─ payout-quote.ts                        신규 · 순수 산식
├─ payout-quote.spec.ts                   신규 · 산식 단위 테스트
├─ bets.service.ts                        getPayoutQuote 조립 · 체인 주입
├─ bets.service.spec.ts                   신규 · 조회 횟수·가드 단위 테스트
├─ bets.controller.ts                     GET /bets/quotes
├─ bets.module.ts                         ChainModule import (+ 주석 수정)
└─ dto/
   ├─ payout-quote.query.dto.ts           신규 · eventId · optionIndex · amount
   └─ payout-quote.response.dto.ts        신규
be/test/
└─ payout-quote.e2e-spec.ts               신규
docs/
├─ plan/backend/S15P21A503-319-payout-quote-api.md
└─ result/backend/S15P21A503-319-payout-quote-api.md
```

---

## 4. 검증

| 단계 | 확인 방법 |
|---|---|
| 1. 산식 — 정상 경로 | `preview.json` 스냅샷 A의 풀(30,000 / 20,000)에 5,000을 더해 `expectedPayout=6650` · `oddsBp=13300` → `pnpm --filter be test` |
| 2. 산식 — **내림 위치 회귀** | 전체 10,001 + 1 → 순풀 9,501 (`5%`를 따로 빼면 9,502). **이 케이스가 수수료 재계산 실수를 잡는다** |
| 3. 산식 — 빈 풀 | `T=0`인 이벤트에 첫 베팅: 수령 = `floor(a × 95/100)`, `oddsBp=9500`(원금 미만). **혼자 참여하면 손해라는 사실이 산식으로 나오는지** |
| 4. 산식 — 상대 선택지 | 내 선택지가 아닌 쪽 풀이 커질수록 `oddsBp`가 올라가는지 |
| 5. 산식 — 큰 수 | `maxBet` 상한 근처에서 `Number` 로 새지 않는지(전 구간 `bigint`) |
| 6. 서비스 — 호출 횟수 | `previewOdds` 호출이 **요청당 1회**(요청한 선택지만)이고 `getLatestBlockNumber`도 1회인지 |
| 7. 서비스 — 가드 발동 | 목의 `netPool`이 `floor(T×95/100)`보다 **작으면** `available=false` + error 로그인지 |
| 8. 서비스 — 가드 통과(지연) | 목의 `netPool`이 **크면**(= DB가 뒤처진 상태) 200으로 견적이 나오는지. **체결 때마다 견적이 사라지지 않는다는 보장** |
| 9. 서비스 — 첫 참여자 | `available=false`(그 선택지 풀 0)여도 `expectedPayout`이 나오는지 |
| 10. 서비스 — RPC 실패 | 목이 던질 때 500이 아니라 `available=false` + `oddsBlockNumber=null` 로 200인지 |
| 11. 서비스 — 온체인 아닌 행 | `chainEventId="seed-1"` 이면 체인에 묻지 않고 `available=false` 인지 |
| 12. e2e — 구분 응답 | 없는 이벤트 404 · 없는 선택지 400 · 마감 409 · 범위 밖 422(`minBet`·`maxBet` 동봉) → `pnpm --filter be test:e2e` (실 DB 필요) |
| 13. e2e — 정상 | 로그인 사용자가 200과 세 요청값 에코를 받는지 |
| 14. 경계·정적 검사 | `pnpm depcruise` · MR 직전 `pnpm lint` · `pnpm typecheck` **각 1회** |

> 완료 기준 ④("프론트에 복제하지 않는다")는 **프론트에 산식이 생기지 않았음**으로 검증한다 —
> 이 티켓은 `fe/` 를 한 줄도 건드리지 않는다.

---

## 5. 하지 않을 것

- **프론트엔드 화면 구현.** 티켓이 명시적으로 뺐다. `fe/` 는 건드리지 않는다.
- **컨트랙트에 `previewPayout(amount)` 추가.** 316이 범위 밖으로 정했고 재배포가 따른다(§6-1).
- **이미 베팅한 사용자의 예상 수령액.** 그것은 금액을 더하지 않는 값이라 산식이 다르다
  (`floor(내 금액 × netPool / optionPool)`). 317 결과 문서가 남긴 후속이며 이 티켓이 아니다.
- **잔액·중복 참여 검사.** 견적은 "걸 수 있는가"가 아니라 "걸면 얼마인가"를 답한다.
  `assertBalance`·`assertNotPlaced`를 부르면 **잔액이 모자란 사람이 금액을 가늠해 볼 수도 없다.**
- **견적 캐시.** 317이 배당률에서 내린 결론과 같다 — 무효화 시점이 새 문제가 된다.
- **`netPool`·`optionPool` 원자료 노출.** 화면이 그 값으로 산식을 재현하는 길을 열면 완료 기준 ④가 깨진다.
- **`available=false`의 사유 세분화.** 컨트랙트가 구분하지 않는 것을 서버가 지어내지 않는다.
- **작업 트리에 남아 있는 남의 변경**(`contracts/deployments/31337.json` 수정 ·
  `docs/plan/backend/S15P21A503-205-my-page-history-api.md` 미추적)은 건드리지 않는다.

---

## 6. 미리 정한 것 (질문하지 않고 결정한 사항)

### 6-1. 수수료 산식을 서버에 다시 들이되, 매 요청 체인과 대조한다

317이 지운 `95/100`을 이 티켓이 되살린다. **피할 방법이 없다** — 금액을 더한 뒤의 순풀은
체인에 물어볼 수 있는 함수가 없기 때문이다. 세 갈래를 놓고 본다.

| 안 | 내용 | 대가 |
|---|---|---|
| **A (채택)** | 서버가 산식을 갖되, `previewOdds`가 준 `netPool`과 **매 요청 대조**한다 (§3-2 ⑥) | 산식이 두 곳에 있다. 다만 서버가 후해지는 방향으로 갈라지면 즉시 드러난다 |
| B | 컨트랙트에 `previewPayout(eventId, optionIndex, amount)` 추가 | 정본은 하나가 되지만 **컨트랙트 변경 + 재배포**다. 316이 범위 밖으로 정했고 블록체인 파트 티켓이 새로 필요하다 |
| C | 대조 없이 상수만 복제 | 가장 짧지만 **컨트랙트가 바뀌어도 아무 신호가 없다.** 화면 숫자와 지갑 금액이 조용히 갈라진다 |

A를 택한다. 대조는 부등호 한 줄이고, `netPool`은 어차피 부르는 조회에 딸려 온다.

**가드가 잡는 것과 못 잡는 것을 분명히 해 둔다.** `floor(T_DB × 95/100) > netPool`은
*서버가 체인보다 후하게 계산하는* 방향만 잡는다. 반대로 컨트랙트 수수료가 **낮아지면**
지연과 구분되지 않아 통과하고, 견적은 실제보다 작게 나온다. 사용자에게 약속을 어기는 쪽이
아니므로 이 비대칭을 받아들인다.

**B는 옳은 방향이므로 결과 문서의 "남은 위험"에 후속 후보로 남긴다** — 컨트랙트를 다음에
재배포할 일이 생기면(예: Amoy 이관, [S15P21A503-365](https://ssafy.atlassian.net/browse/S15P21A503-365)) 그때가 적기다.

### 6-2. 산식은 `bets` 모듈에 둔다 (공유 패키지로 올리지 않는다)

`packages/shared`에 두면 **프론트가 import 할 수 있게 된다** — 완료 기준 ④가 막으려는 바로 그
상태를 구조로 열어 주는 셈이다. 소비자가 하나뿐인 코드를 공유 패키지에 올릴 이유도 없다.

### 6-3. `BASIS_POINT_SCALE`을 `betting-events` DTO에서 가져오지 않는다

`.dependency-cruiser.cjs`의 `no-cross-module-import`가 `modules/bets` → `modules/betting-events`를
막는다. 상수를 공용 자리로 **옮기는** 것은 남의 모듈 파일을 고치는 일이라 이 티켓의 최소 변경
범위를 넘는다. `10000n` 리터럴 하나를 각자 정의하고, 결과 문서에 중복 사실을 적는다.

### 6-4. RPC 실패는 200 + `available=false`

317 Q1에서 확정한 정책과 같다. 견적을 못 냈다고 베팅 창을 통째로 막지 않는다.
`oddsBlockNumber=null`이 "못 물어봤다"와 "물어봤는데 산정 불가"를 가른다.

### 6-5. 응답에 `expectedProfit`을 넣지 않는다

`expectedPayout - amount`는 화면에서 한 번 빼면 된다. 요청받지 않은 필드이고, 원금 포함/미포함
두 값이 나란히 있으면 어느 쪽을 크게 보여줄지부터 헷갈린다.

---

## 7. 결정된 질문 (2026-09-08 사용자 확정)

| | 결정 |
|---|---|
| Q1 엔드포인트·인증 | **A — `GET /api/v1/bets/quotes`, 인증 필수.** `bets` 모듈에서 `loadBettableEvent` 재사용 |
| Q2 마감 경기 | **A — 409 `BET_EVENT_CLOSED`.** 접수 API 와 같은 응답 |
| §2-3 `totalPool` 출처 | **절충안 — DB 집계 + `previewOdds` 1회.** 대조는 단방향 부등호 |

아래는 그 판단의 근거 기록이다.

### Q1. 엔드포인트 자리와 인증 — `bets` 하위(인증 필수) vs `betting-events` 하위(공개)

같은 결정의 두 얼굴이다. **모듈 경계 규칙 때문에 "공개 + 기존 가드 재사용"은 불가능하다** —
`modules/betting-events`가 `modules/bets`의 `loadBettableEvent`를 import 할 수 없다.

| 안 | 엔드포인트 | 인증 | 코드 |
|---|---|---|---|
| **A (추천)** | `GET /bets/quotes?eventId&optionIndex&amount` | **필요** | `bets` 모듈. `loadBettableEvent` 재사용 → 404·400·409·422 **네 갈래가 접수 API와 글자 그대로 같아진다.** 새 에러 코드 0개 |
| B | `GET /betting-events/{id}/payout-quote?optionIndex&amount` | 공개 | `betting-events` 모듈. URL이 더 REST 답고 비로그인도 가늠할 수 있다. 대신 **마감 판정·금액 범위 판정을 복제**해야 하고, 접수 API와 어긋나면 "견적은 나오는데 접수는 거절되는" 조합이 생긴다 |

A를 권한다 — 견적은 **바로 다음에 이어질 접수의 예고편**이고, 두 응답의 판정이 갈라지는 것이
URL 모양보다 비싸다. 베팅 창은 어차피 로그인 상태에서 열린다.
B를 고르면 "판정 복제"를 감수하겠다는 결정이 함께 필요하다.

### Q2. 마감·정산·취소된 경기의 견적 — 409 vs 200

Q1에서 A를 고르면 `loadBettableEvent`가 자동으로 **409 `BET_EVENT_CLOSED`** 를 던진다.

| 안 | 동작 | 대가 |
|---|---|---|
| **A (추천)** | 409 `BET_EVENT_CLOSED` | 접수 API와 같은 응답. 프론트가 이미 아는 코드다 |
| B | 200 + `available=false` | "마감"과 "산정 불가"가 한 값에 섞여 화면이 문구를 고를 수 없다 |

권장은 A다. 완료 기준 ②의 "산정 불가 구분"은 `available=false`를 **체인 사정**(RPC 실패,
온체인에 없는 이벤트)에만 쓰고, 이벤트 상태는 HTTP 상태 코드로 가르는 쪽이 선명하다.

### Q3. 브랜치 — 완료

`develop`을 pull(`405a63c` → `4be1082`, 317·343 머지분 포함)하고
`feature/S15P21A503-319-payout-quote-api`를 그 위에서 땄다. 티켓 상태는 이미 `진행 중`이다.
Q1·Q2 확정 후 구현을 시작한다.

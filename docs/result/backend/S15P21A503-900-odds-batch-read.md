# S15P21A503-900 — 목록 배당률을 previewOddsMany 묶음 조회로 전환 (결과)

| | |
|---|---|
| **티켓** | [S15P21A503-900](https://ssafy.atlassian.net/browse/S15P21A503-900) |
| **브랜치** | `feature/S15P21A503-900-odds-batch-read` |
| **계획서** | [S15P21A503-900-odds-batch-read.md](../../plan/backend/S15P21A503-900-odds-batch-read.md) |
| **결과 한 줄** | 목록 한 쪽의 배당률 조회가 **`eth_call` 16건 → 1건**이 되었다. 블록 조회를 합쳐 요청당 왕복 17 → 2. |

---

## 0. 개념 정리

이 문서에 계속 나오는 말부터 잡는다.

| 말 | 뜻 |
|---|---|
| **배당률(odds)** | *"이 선택지가 맞으면 얼마를 받나"*. 컨트랙트가 분자(`netPool`)와 분모(`optionPool`)를 주고, 나눗셈은 서버가 한다 |
| **`previewOdds`** | 컨트랙트의 **단건** 배당 조회. (이벤트, 선택지) 하나를 묻는다 |
| **`previewOddsMany`** | 같은 것의 **묶음** 조회. 쌍의 배열을 받아 배열로 답한다. 이번에 쓰기 시작한 함수 |
| **`eth_call`** | 체인의 읽기 전용 호출. 상태를 바꾸지 않지만 **RPC 제공자(Alchemy)의 사용량을 먹는다** |
| **CU** | Alchemy 의 사용량 단위. 지금 이 프로젝트는 이 한도를 넘겨 429 를 맞고 있다 |
| **`oddsBlockNumber`** | *"이 배당이 몇 번 블록 기준인가"*. `null` 이면 **조회 자체를 못 했다**는 뜻이다 |
| **`ODDS_UNREACHABLE`** | 조회 실패 시의 빈 묶음. 목록은 그대로 나가고 배당 칸만 비운다 |

---

## 1. 무엇이 문제였나

공개 목록 한 쪽(이벤트 8건 × 선택지 2개)을 그리는 데 `eth_call` 이 **16건** 나갔다. 이벤트마다,
선택지마다 단건 `previewOdds` 를 불렀기 때문이다. 여기에 블록 번호 조회 1건을 더해 요청당 17건.

2026-09-22 실측에서 dev·prod 목록 API 의 TTFB 가 **2~3초**였고 `oddsBlockNumber` 는 `null`,
모든 `oddsBp` 가 `"0"` 이었다. 429 로 막혀 **2~3초를 쓰고 실패**하고 있었다.

[ADR-0017](../../adr/0017-odds-batch-read.md) 이 이 문제의 답으로 컨트랙트에 묶음 view 를
넣기로 정하고, *"소비는 재배포 뒤의 별도 티켓이다"* 로 백엔드 작업을 미뤄 두었다.
그 재배포가 [S15P21A503-704](https://ssafy.atlassian.net/browse/S15P21A503-704)(2026-09-18)로
끝나 있었다. **이 티켓이 그 별도 티켓이다.**

---

## 2. 구조 — 무엇이 어디에 생겼나

### 바뀐 파일

```
be/src/clients/chain/
├── chain.port.ts                       ← OddsQuery 타입 · previewOddsMany 선언   (+51)
└── adapters/
    ├── rpc-chain.adapter.ts            ← 묶음 ABI · 구현 · 길이 검증             (+78)
    ├── mock-chain.adapter.ts           ← 같은 맵을 읽는 묶음 구현                (+35)
    └── mock-chain.adapter.spec.ts      ← 순서·센티널·단건 일치                   (+82)

be/src/modules/betting-events/
├── betting-events.service.ts           ← fetchOdds 를 묶음으로               (+104/-?)
└── betting-events.service.spec.ts      ← FakeChain 확장 · 단언 재작성 · 신규  (+200)

be/test/
└── rpc-chain.integration-spec.ts       ← 실제 체인에서 단건과 대조               (+70)

── 포트 확장에 따른 최소 스텁 (배당을 쓰지 않는 더블들) ──
be/src/modules/bets/bets.service.spec.ts                        (+11)
be/src/modules/point-transactions/charge-recovery.service.spec.ts (+5)
be/src/modules/point-transactions/withdrawals.service.spec.ts     (+5)
be/src/relayer/relayer.service.spec.ts                            (+3)
be/test/charge-recovery.integration-spec.ts                       (+5)
```

### 호출 경로가 어떻게 바뀌었나

```
        ── 전 ──                              ── 후 ──
fetchOdds(rows)                        fetchOdds(rows)
  getLatestBlockNumber()      1왕복       getLatestBlockNumber()          1왕복
  previewOdds(e1, o0)  ┐                 previewOddsMany([              ┐
  previewOdds(e1, o1)  │                   {e1,o0},{e1,o1},             │ 1왕복
  previewOdds(e2, o0)  │ 16 eth_call       {e2,o0},{e2,o1}, ...         │ (eth_call 1건)
  previewOdds(e2, o1)  │                  ])                            ┘
  ... × 8 이벤트        ┘
```

**`ChainPort` 구현체가 8개**(어댑터 2 + 테스트 더블 6)라, 포트에 메서드를 더하는 것만으로
여섯 군데가 컴파일 에러가 난다. 배당을 읽지 않는 다섯에는 최소 스텁을 넣었다 — 기존
`balanceOf` · `isNonceUsed` 스텁과 같은 방식이다.

---

## 3. 코드 — 무엇을 왜 그렇게 썼나

### 3-1. `chain.port.ts` — 순서를 계약으로 못 박았다

```ts
export interface OddsQuery {
  eventId: bigint;       // 온체인 이벤트 번호. DB 기본키가 아니다
  optionIndex: number;
}

previewOddsMany(
  marketAddress: string,
  queries: readonly OddsQuery[],
  blockTag: bigint,
): Promise<PreviewOdds[]>;
```

단건 `previewOdds` 는 **남겼다.** 견적 API(`bets.service.ts`)가 선택지 하나만 묻기 때문에
묶을 것이 없다.

`blockTag` 를 계속 받는 이유는 응답의 `oddsBlockNumber` 가 *"언제의 판인가"* 를 가리켜야 해서다.
한 `eth_call` 은 원자적이라 조회 중간에 베팅이 끼어들 수 없지만, 그것과 별개로 **몇 번 블록을
봤는지는 응답에 실려야 한다.**

### 3-2. `betting-events.service.ts` — 질의와 열쇠를 한 루프에서 만든다

이 티켓에서 **가장 위험한 자리**다.

```ts
const queries: OddsQuery[] = [];
const keys: string[] = [];

for (const row of rows) {
  if (!DECIMAL.test(row.chainEventId)) continue;

  for (const option of row.options) {
    queries.push({ eventId: BigInt(row.chainEventId), optionIndex: option.optionIndex });
    keys.push(oddsKey(row.id, option.optionIndex));
  }
}
```

**왜 한 루프인가.** `previewOddsMany` 는 질의 순서 그대로 답하고, 반환값 안에는 어느 질의의
답인지 알려 주는 것이 **없다**(세 값에 이벤트 번호가 없다). 인덱스가 유일한 연결 고리다.

게다가 **열쇠와 질의가 서로 다른 ID 를 쓴다** — 열쇠(`oddsKey`)는 DB `id`, 질의는
`chainEventId` 다. 서로 다른 DB 이벤트가 같은 `chainEventId` 를 가질 수도 있어 **반환값을 보고
되짚어 맞추는 것은 불가능하다.** 두 배열을 따로 만들면 같은 `continue` 를 두 번 적게 되고, 한쪽만
고쳐지는 날 짝이 통째로 밀린다 — 그러면 **다른 경기의 배당이 그럴듯한 숫자로 표시된다.**

### 3-3. `rpc-chain.adapter.ts` — 반환 길이를 믿지 않는다

```ts
if (
  available.length !== queries.length ||
  netPool.length !== queries.length ||
  optionPool.length !== queries.length
) {
  throw new Error(`previewOddsMany 반환 길이가 질의와 다르다: ...`);
}
```

길이가 어긋나면 `i` 번째 짝이 밀려 다른 경기의 배당이 된다. 던지면 `fetchOdds` 의 `catch` 가
받아 배당이 빈 채로 나간다 — **밀린 배당을 내보내는 것보다 비는 편이 낫다.**

### 3-4. `ODDS_MAX_CALLS` — 값은 그대로, 의미가 바뀌었다

| | 전 | 후 |
|---|---|---|
| 막는 것 | 총 `eth_call` 수 (최대 25,500건이 될 수 있었다) | 한 배치의 **질의 쌍 수** (노드의 `eth_call` 가스 상한) |
| 값 | 200 | **200 (그대로)** |
| 동작 | 넘으면 블록 번호조차 안 묻고 `ODDS_UNREACHABLE` | **그대로** |

**이름과 값을 바꾸지 않았다.** 바뀐 것은 이유뿐인데 이름을 고치면 env 와 배포 설정을 함께
건드려야 하고, 이 티켓이 사려는 것은 그 값이 아니다. 대신 **서비스와 스펙 양쪽의 주석**을
새 이유로 다시 썼다.

### 3-5. 목 어댑터는 단건과 **같은 맵**을 읽는다

저장소를 따로 두면 같은 조합에 다른 답을 심을 수 있고, 그러면 목 위에서만 목록과 상세가 갈린다.
실제 컨트랙트는 `_previewOdds` 하나를 공유해 그럴 수 없다.

`blockTag` 인자를 선언하지 않은 것도 단건과 같은 관례다 — mock 은 블록별 과거 상태를 보관하지
않아 답이 같고, 쓰지 않는 인자를 선언하면 *"블록을 지켰다"* 는 인상만 남는다.

### 3-6. `FakeChain` 을 넓혔다 — 안 그러면 핵심 테스트를 쓸 수 없었다

```ts
seed(optionIndex, result)              // 기존. CHAIN_EVENT_ID 에 붙는다
seedFor(eventId, optionIndex, result)  // 추가. 이벤트를 골라서 심는다
```

기존 `seed` 는 `CHAIN_EVENT_ID` 를 하드코딩했고 `eventRow()` 도 모든 행에 같은 `chainEventId`
를 줬다. 즉 **"이벤트 A 의 배당이 B 에 붙었다" 를 만들 수가 없었다** — 묶음 조회에서 가장 비싼
실수인데 그것을 재현할 수단이 없었던 것이다.

기록도 바꿨다. `previewCalls`(호출마다 한 줄) → `previewManyCalls`(호출) + `queriedPairs`(쌍).
`eth_call` 이 1건이 되면서 *"몇 번 불렀나"* 와 *"몇 쌍을 물었나"* 가 갈라졌고, 줄이려던 것이
앞쪽이라 둘을 따로 본다.

---

## 4. 검증 결과

### 4-1. 단위 · e2e

```
pnpm --filter be test
  Test Suites: 90 passed, 90 total
  Tests:       2098 passed, 2098 total

pnpm --filter be test:e2e betting-events-list betting-event-detail payout-quote
  Test Suites: 4 passed, 4 total
  Tests:       110 passed, 110 total
```

기존 단언 다섯을 묶음 기준으로 다시 썼다(삭제가 아니다 — 같은 불변식을 묶음 API 로 옮겼다).
`blockNumberCallCount === 1`(응답당 블록 조회 1회)과 상한 초과 시 동작은 **손대지 않고 그대로
통과**한다.

신규로 잠근 것:

| 테스트 | 무엇을 막나 |
|---|---|
| 이벤트가 여럿이어도 배당이 제 이벤트·제 선택지에 붙는다 | **순서 밀림.** 행마다 다른 `chainEventId`, 네 칸에 다른 분자 |
| 온체인 이벤트가 없으면 묶음을 부르지 않되 블록은 묻는다 | 빈 질의에 헛왕복 · `oddsBlockNumber` 의 뜻 |
| 질의 순서 그대로 답한다 (목 어댑터) | 목 자체의 순서 |
| 같은 조합에 단건과 같은 값을 준다 (목 어댑터) | 단건·묶음 저장소 분리 |

### 4-2. 🔴 실제 체인 — ABI 검증과 **그 그물이 실제로 작동하는지**

계획서가 *"생략 불가"* 로 둔 단계다. 로컬 하드햇(31337)에 배포해 돌렸다.

```
CHAIN_E2E_REQUIRED=1 pnpm --filter be exec jest --config ./test/jest-e2e.json test/rpc-chain
  Test Suites: 1 passed, 1 total
  Tests:       17 passed, 17 total
```

`CHAIN_E2E_REQUIRED=1` 을 켠 것은 **스킵을 실패로 바꾸기 위해서**다. 이 스펙은 환경변수가 없으면
조용히 `describe.skip` 이 되어 초록으로 끝나는데, 그 초록은 아무것도 검증하지 않는다.

> ⚠️ 처음 실행은 `CHAIN_E2E_RELAYER_PRIVATE_KEY` 누락으로 건너뛰어졌다. 스펙 머리말(:90~103)의
> 목록에 그 변수가 빠져 있다 — 실행 중 하네스가 알려 줘서 찾았다. **문서 갱신이 필요하다**(§6).

**그물이 진짜인지 따로 확인했다.** ABI 의 `uint8 optionIndex` 를 `uint256` 으로 바꿔 일부러
깨뜨린 뒤 양쪽을 돌렸다.

| | 단위 테스트 | 통합 스펙 |
|---|---|---|
| ABI 를 깨뜨린 상태 | **217개 전부 통과** 🔴 | `previewOddsMany` 테스트 **실패** ✅ |
| 원복 후 | 217개 통과 | 17개 통과 |

목 어댑터는 ABI 를 타지 않으므로 **단위 테스트는 ABI 오류를 영원히 못 잡는다.** 그 실패 모습이
조회 실패와 똑같은 `oddsBlockNumber: null` 이라 운영에서도 원인이 드러나지 않는다. 통합 스펙이
유일한 수단이라는 계획서의 주장이 실측으로 확인됐다.

통합 테스트는 지어낸 기댓값이 아니라 **단건 결과와 대조**한다. 컨트랙트가 `_previewOdds` 를
공유하므로 값이 다르면 그 자체가 버그이고, 수수료 산식이 바뀌어도 이 비교는 계속 옳다.
질의도 일부러 뒤섞어 보낸다(선택지 1 → 없는 선택지 → 선택지 0) — 순서대로 보내면 인덱스가
밀려도 우연히 맞을 수 있다.

### 4-3. MR 직전

```
pnpm lint       → Done (be · fe · shared)
pnpm typecheck  → Done (be · fe · shared · contracts)
pnpm depcruise  → no dependency violations found (453 modules, 1943 dependencies)
```

`typecheck` 가 §4-10 의 "구현체 여섯이 깨진다" 를 함께 잡는 장치였다 — 통과했으므로 누락이 없다.

---

## 5. 완료 기준 대조

| 완료 기준 | 상태 |
|---|---|
| `ChainPort` 에 묶음 조회가 생기고 RPC·mock 어댑터가 둘 다 구현한다 | ✅ |
| 공개 목록 1회의 `eth_call` 이 17건에서 2건으로 준다 | ✅ (코드·스펙 기준. **실환경 실측은 §6**) |
| `oddsBlockNumber` 를 포함한 응답 형식이 바뀌지 않는다 | ✅ e2e 110개가 그대로 통과 |
| 배당 조회 실패 시 기존 `ODDS_UNREACHABLE` 폴백이 그대로 동작한다 | ✅ 기존 테스트 무수정 통과 |

---

## 6. 아직 안 끝난 것 · 남은 위험

### 🔴 이 티켓만으로는 목록 API 가 빨라지지 않을 수 있다

429 가 걸리면 여전히 읽기 재시도(`maxAttempts` 3 · 백오프 1s→2s)가 요청마다 2~3초를 대기한 뒤
실패한다. **줄인 것은 콜 수이지 대기 시간이 아니다.** 체감 개선은
[S15P21A503-901](https://ssafy.atlassian.net/browse/S15P21A503-901)(서킷 브레이커) 몫이다.

### 실행하지 못한 검증

- **실환경 CU 감소 실측.** dev 배포 후 Alchemy 대시보드의 메서드별 호출 수로 확인해야 한다.
  지금 숫자는 코드와 스펙 기준이다
- **cold 접근 가스 측정.** ADR-0017 의 200쌍 = 573,306 가스는 *"같은 이벤트 반복"* 이라 저장소가
  warm 인 값이고, ADR 이 스스로 *"실제 목록은 cold 가 늘어 더 든다. 그 경우는 측정하지 않았다"*
  로 남겼다. 실사용 16쌍은 여유가 크지만 **관리자 목록(40쌍)이나 페이지 크기를 키울 때 다시 볼
  값**이다
- **Amoy 에서의 동작.** 로컬 하드햇(31337)에서만 확인했다. 배포 ABI 에 `previewOddsMany` 가 있는
  것은 `80002.dev.json` · `80002.prod.json` 에서 확인했으나, 실제 호출은 배포 후에 확인된다

### 문서 차이 — 갱신이 필요한 두 곳

1. **`rpc-chain.integration-spec.ts` 머리말(:90~103)에 `CHAIN_E2E_RELAYER_PRIVATE_KEY` 가 빠져
   있다.** 적힌 대로만 하면 스펙이 조용히 스킵된다. 이 티켓의 범위 밖이라 **고치지 않고 보고만
   한다.**
2. **ADR-0017 이 *"소비는 재배포 뒤의 별도 티켓"* 으로 끝나 있다.** 그 자리에 이 티켓의 해소
   표시를 남기면 추적이 쉬워진다. 승인된 결정 문서라 **임의로 고치지 않았다** — 계획서 §7 의
   열린 질문이다.

또 ADR-0017 근거 절은 *"목록은 묶음으로, 상세는 단건으로 읽는다"* 라고 적었는데, **이 구현은
상세도 묶음으로 읽는다**(3콜 → 2콜). `fetchOdds` 가 목록·상세 공용이라 가르면 같은 일을 하는
함수가 둘이 되기 때문이다. 컨트랙트가 `_previewOdds` 를 공유하므로 그 문장의 목적(판정이
갈라지지 않는 것)은 그대로 지켜진다.

### 범위 밖으로 두고 온 것

- **인덱서 `eth_getLogs` 주소 묶기** — 감시 주소 3개에 3초마다 각각 보내고 있어 **CU 최대
  소비처는 목록 API 가 아니라 여기다.** 커서가 주소별이라 위험이 달라 별도 티켓이 필요하다
- **배당 TTL 캐시** — 요청당 2콜이면 동시 접속자가 늘어도 부담이 없어 넣지 않았다

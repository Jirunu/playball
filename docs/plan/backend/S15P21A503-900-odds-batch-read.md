# S15P21A503-900 — 목록 배당률을 previewOddsMany 묶음 조회로 전환

| | |
|---|---|
| **티켓** | [S15P21A503-900](https://ssafy.atlassian.net/browse/S15P21A503-900) |
| **제목** | [BE] 목록 배당률을 previewOddsMany 묶음 조회로 전환 |
| **브랜치** | `feature/S15P21A503-900-odds-batch-read` (`develop` 기준) |
| **담당** | 이예준 |
| **상위 에픽** | [S15P21A503-440](https://ssafy.atlassian.net/browse/S15P21A503-440) [DEV-BE] 백엔드 전수 감사 결함 수정 |
| **관련** | [ADR-0017](../../adr/0017-odds-batch-read.md) · [S15P21A503-707](https://ssafy.atlassian.net/browse/S15P21A503-707)(컨트랙트 구현) · [S15P21A503-641](https://ssafy.atlassian.net/browse/S15P21A503-641)(상한 도입) · [S15P21A503-901](https://ssafy.atlassian.net/browse/S15P21A503-901)(서킷 브레이커, `relates to`) |

**완료 기준**

- `ChainPort` 에 묶음 조회가 생기고 RPC·mock 어댑터가 둘 다 구현한다
- 공개 목록 1회의 `eth_call` 이 17건에서 2건(blockNumber + previewOddsMany)으로 준다
- `oddsBlockNumber` 를 포함한 응답 형식이 바뀌지 않는다
- 배당 조회 실패 시 기존 `ODDS_UNREACHABLE` 폴백이 그대로 동작한다

---

## 1. 왜 이 작업이 필요한가

### 실측 — 목록 API 가 2~3초이고 배당은 비어 있다

2026-09-22 dev·prod 양쪽에서 측정했다.

| 엔드포인트 | TTFB |
|---|---|
| dev `/api/v1/health` | 0.03 ~ 0.09초 |
| prod `/api/v1/health` | 0.07 ~ 0.20초 |
| dev `/api/v1/betting-events?page=1&size=8` | 1.96 ~ 3.05초 |
| prod `/api/v1/betting-events?page=1&size=8` | 2.57 ~ 2.76초 |

`health` 가 수십 ms 이므로 네트워크·nginx·DB·호스트 경합은 원인이 아니다. 이 엔드포인트만
2~3초를 더 쓴다. 그리고 그 2~3초를 쓰고 **실패한다** — 응답의 `oddsBlockNumber` 가 `null`
이고 모든 `oddsBp` 가 `"0"` 이다. `betting-events.service.ts` 의 `ODDS_UNREACHABLE` 경로다.

`size` 를 1·2·4·8 로 바꿔도 시간이 그대로였다(2.14 / 2.89 / 2.55 / 1.96초). ethers 가 동시
`eth_call` 을 배치 한 POST 로 묶으므로 **비용은 콜 개수가 아니라 왕복 대기**다.

### 원인은 RPC 가 429 로 막힌 것이고, 그 아래에 CU 소모가 있다

`/api/v1/health` 의 인덱서 지표가 20초 간격으로 이렇게 움직였다.

| | prod | dev |
|---|---|---|
| `consecutiveFailures` | 2700 → 2707 | 44 → 51 |
| `lastProcessedBlock` | 47,947,919 | 48,234,232 |
| `chainHead` | 48,234,270 | `null` (읽기 실패) |
| `lag` | 286,304 블록 | — |

인덱서가 3초마다 틱을 돌며 **매 틱 실패**하고 있다. 인프라 담당자가 429(쿼터 소진)로 확인했다.

이 티켓은 429 자체를 없애지 못한다. **소모를 줄인다.** 목록 한 쪽이 지금 `eth_call` 17건
(이벤트 8 × 선택지 2 + `blockNumber` 1)을 쓰는데, 이것을 2건으로 줄인다.

### ADR-0017 이 이 작업을 명시적으로 남겨 두었다

[ADR-0017](../../adr/0017-odds-batch-read.md) 은 컨트랙트에 묶음 view 를 넣기로 결정하면서
*"백엔드는 배포 전까지 이 함수를 부르지 않는다. **소비는 재배포 뒤의 별도 티켓이다**"* 로
끝난다. 그 재배포가 [S15P21A503-704](https://ssafy.atlassian.net/browse/S15P21A503-704)
(2026-09-18)로 끝났다. ADR 본문 하단에 해소 표시가 붙어 있다.

배포된 ABI 를 직접 확인했다.

```
contracts/deployments/80002.dev.json   previewOddsMany 있음 ✅
contracts/deployments/80002.prod.json  previewOddsMany 있음 ✅
```

**이 티켓은 ADR-0017 이 예고한 그 별도 티켓이다.**

---

## 2. 현재 상태

### 지금 무엇이 있나

`betting-events.service.ts` 의 `fetchOdds` 가 배당 조회의 유일한 경로다.

```
fetchOdds(rows)                                  // :371
  ├─ calls = Σ(온체인 이벤트의 선택지 수)
  ├─ calls > ODDS_MAX_CALLS(200) → ODDS_UNREACHABLE  (블록 번호조차 묻지 않는다)
  ├─ await chain.getLatestBlockNumber()          // 왕복 1
  └─ Promise.all( rows × options → chain.previewOdds(...) )   // eth_call N×M
```

부르는 곳이 **둘**이다.

| 호출부 | 인자 | 지금 콜 수 |
|---|---|---|
| `queryEventPage` :870 (공개·관리자 목록) | 한 쪽의 rows | 8×2 + 1 = **17** |
| `getEvent` :1093 (상세) | `[row]` 한 건 | 1×2 + 1 = **3** |

`bets.service.ts` :254 는 `chain.previewOdds` 를 **직접** 부른다(견적 API, 선택지 1개).
이쪽은 이 티켓의 범위가 아니다.

### `ChainPort` 구현체가 8개다 — 이 중 6개가 테스트 더블

포트에 메서드를 더하면 **전부 컴파일 에러**가 난다(§4-10).

| 구현체 | 성격 |
|---|---|
| `clients/chain/adapters/rpc-chain.adapter.ts` :133 | 실제 어댑터 |
| `clients/chain/adapters/mock-chain.adapter.ts` :20 | 실제 어댑터(mock 모드) |
| `modules/betting-events/betting-events.service.spec.ts` :173 | **이 티켓의 주 무대** |
| `modules/bets/bets.service.spec.ts` :51 | 더블 |
| `modules/point-transactions/charge-recovery.service.spec.ts` :103 | 더블 |
| `modules/point-transactions/withdrawals.service.spec.ts` :156 | 더블 |
| `relayer/relayer.service.spec.ts` :29 | 더블 |
| `be/test/charge-recovery.integration-spec.ts` :95 | 더블 |

### 지금 무엇이 없나

- `ChainPort` 에 묶음 조회가 없다. 단건 `previewOdds` 뿐이다(`chain.port.ts` :148)
- `RpcChainAdapter` 에 묶음 ABI 조각이 없다(`PREVIEW_ODDS_ABI` 는 단건만, :48)
- `MockChainAdapter` 도 마찬가지다

### 컨트랙트 쪽은 이미 다 있다

```solidity
struct OddsQuery { uint256 eventId; uint8 optionIndex; }

function previewOddsMany(OddsQuery[] calldata queries)
    external view
    returns (bool[] memory available, uint256[] memory netPool, uint256[] memory optionPool);
```

`PredictionMarket.sol` :1247. 판정 본문은 단건과 공유한다(`_previewOdds` 하나만 부른다)
— **같은 입력에 같은 답이 나온다는 것이 컨트랙트 수준에서 보장된다.**

---

## 3. 무엇을 할 것인가 — 파일 단위

### 3-1. `be/src/clients/chain/chain.port.ts`

`previewOddsMany` 를 포트에 추가한다. 단건 `previewOdds` 는 **지우지 않는다** — 견적 API가
계속 쓴다.

```ts
export interface OddsQuery {
  eventId: bigint;
  optionIndex: number;
}

previewOddsMany(
  marketAddress: string,
  queries: readonly OddsQuery[],
  blockTag: bigint,
): Promise<PreviewOdds[]>;
```

반환은 **입력과 같은 순서·같은 길이**다. 이것이 계약이고 주석에 적는다.

### 3-2. `be/src/clients/chain/adapters/rpc-chain.adapter.ts`

묶음 ABI 조각을 더하고 구현한다. 세 배열을 받아 `PreviewOdds[]` 로 지퍼링한다.

```ts
const PREVIEW_ODDS_MANY_ABI = [
  'function previewOddsMany((uint256 eventId, uint8 optionIndex)[] queries) external view returns (bool[] available, uint256[] netPool, uint256[] optionPool)',
] as const;
```

세 배열의 길이가 입력과 다르면 던진다(§4-8).

### 3-3. `be/src/clients/chain/adapters/mock-chain.adapter.ts`

`previewOddsResults` 맵을 그대로 재사용해 쿼리마다 조회한다. **목이 자기 산식을 갖지 않는다.**

⚠️ **`blockTag` 인자를 선언하지 않는다.** 단건 `previewOdds` 가 그렇게 돼 있고(:142), 그 이유를
주석이 적어 두었다 — *"mock 은 블록별 과거 상태를 보관하지 않아 답이 같고, 쓰지 않는 인자를
선언하면 「블록을 지켰다」는 인상만 남는다."* 묶음도 같은 관례를 따른다.

### 3-4. `be/src/modules/betting-events/betting-events.service.ts`

`fetchOdds` 를 묶음 호출로 바꾼다. 바깥 구조는 유지한다.

- 온체인 이벤트만 걸러 `OddsQuery[]` 를 만들되, **키(`oddsKey`)를 같은 루프에서 같은 순서로**
  만든다(§4-1)
- 쿼리가 비면 체인을 부르지 않고 빈 스냅샷을 만든다(§4-4)
- `getLatestBlockNumber()` → `previewOddsMany(...)` 왕복 2회
- 실패 시 `ODDS_UNREACHABLE` 은 그대로

`ODDS_MAX_CALLS` 가드는 **값도 동작도 그대로 둔다.** 의미만 바뀌므로 주석을 고친다(§4-6).

### 3-5. 스펙 — 고칠 것을 파일·줄 단위로

#### (a) 기존 단언 다섯이 깨진다 — **삭제가 아니라 묶음 API 로 다시 쓴다**

전부 실재하는 불변식을 잠그고 있다. 같은 불변식을 묶음 기준으로 옮긴다.

| 위치 | 지금 단언 | 바꿀 것 |
|---|---|---|
| `betting-events.service.spec.ts` :854 | `previewCalls` 길이 4 | 묶음 1회, 쿼리 4개 |
| 같은 파일 :856 | 모든 콜의 `blockTag === ODDS_BLOCK` | 묶음 1회의 `blockTag` 가 그 값 |
| 같은 파일 :910 | 상한 정확히 = `previewCalls` 200 | 묶음 1회, 쿼리 200개 |
| 같은 파일 :928 | 온체인 아닌 것 제외 = 2콜 | 묶음 1회, 쿼리 2개 |
| 같은 파일 :2694 | 상세의 exact `toEqual([...])` 2건 | 묶음 1회, 쿼리 2개 |

`:853` · `:2693` 의 `blockNumberCallCount === 1` 은 **그대로 유지된다.** 응답당 블록 조회 1회는
묶음 뒤에도 같다.

#### (b) `FakeChain` 을 넓혀야 §4-1 테스트를 쓸 수 있다

지금 `seed(optionIndex, result)` 가 `CHAIN_EVENT_ID` 를 **하드코딩**한다(:192).

```ts
seed(optionIndex: number, result: PreviewOdds): void {
  this.results.set(`${CHAIN_EVENT_ID}:${optionIndex}`, result);   // ← 이벤트를 못 가른다
}
```

그리고 `eventRow()` 는 모든 행에 같은 `chainEventId`(= `'7'`)를 준다(:785). 그래서 **지금
헬퍼로는 "이벤트 A 의 배당이 B 에 붙었다" 를 만들 수 없다.**

- `seed` 에 `eventId` 를 받는 오버로드(또는 `seedFor(eventId, optionIndex, result)`)를 더한다
- 순서 테스트는 행마다 **다른 `chainEventId`** 를 주고 **네 칸에 서로 다른 값**을 심는다

#### (c) 나머지 더블 다섯에 최소 스텁을 넣는다

`bets` · `charge-recovery`(단위·통합) · `withdrawals` · `relayer` 의 `FakeChain` 은 배당을 쓰지
않는다. 기존 `balanceOf` · `isNonceUsed` 스텁과 같은 방식으로 최소 구현만 넣는다 —
`betting-events.service.spec.ts` :218 이 *"포트를 만족시키기 위한 최소 구현이다"* 라는 선례다.

#### (d) 어댑터 스펙

| 파일 | 할 일 |
|---|---|
| `mock-chain.adapter.spec.ts` | 묶음이 단건과 같은 값을 **순서대로** 준다. 안 심은 조합은 `UNAVAILABLE` |
| `be/test/rpc-chain.integration-spec.ts` | 실제 체인에서 단건과 묶음이 세 값 모두 일치 (§5-2) |

---

## 4. 함정과 대응

> 이 절이 계획서의 본론이다. 아래는 전부 **타입 검사와 목 테스트를 통과하면서 틀릴 수 있는**
> 것들이다.

### 4-1. 🔴 순서가 어긋나면 다른 경기의 배당이 표시된다

`previewOddsMany` 는 *"순서가 그대로 반환 배열의 순서"* 다(`PredictionMarket.sol` :1242).

지금 코드는 `rows.flatMap(... row.options.map(...))` 안에서 `oddsKey(row.id, option.optionIndex)`
를 **각 결과 옆에 붙여** 만들기 때문에 짝이 어긋날 수 없다(:420). 묶음으로 바꾸면 쿼리 배열과
결과 배열이 **분리**되어 인덱스로 다시 짝지어야 한다. 여기서 밀리면 KT 경기에 SSG 의 배당이
붙는다. **숫자가 그럴듯해서 화면으로는 못 잡는다.**

⚠️ **열쇠와 질의가 서로 다른 ID 를 쓴다.** `oddsKey` 는 **DB `id`**, 질의는 **`chainEventId`**
다. 둘이 다른 값이고(스펙이 `id: 12n` / `chainEventId: '7'` 로 일부러 갈라 두었다) 서로 다른
DB 이벤트가 같은 `chainEventId` 를 가질 수도 있다. 한쪽으로 되짚어 맞추려 하면 안 된다.

**대응** — 쿼리와 키를 **같은 루프에서 같은 순서로** 만들고 인덱스로만 짝짓는다.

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

스펙으로 잠근다 — §3-5(b) 대로 행마다 다른 `chainEventId` 를 주고 네 칸에 **서로 다른 네 값**을
심는다. 값이 같으면 순서가 섞여도 통과하므로 반드시 다르게 쓴다.

### 4-2. 🔴 온체인 번호가 없는 이벤트를 거른 뒤의 인덱스여야 한다

`DECIMAL.test(row.chainEventId)` 로 시드 데이터 등을 거른다(:391, :411). 지금은 `flatMap` 이
빈 배열을 돌려주어 자연히 빠진다. 묶음에서는 **거르고 남은 것만** 쿼리에 들어가므로 결과
인덱스도 거른 뒤 기준이다. 원본 `rows` 인덱스를 쓰면 통째로 밀린다.

§4-1 의 단일 루프가 이것도 함께 막는다. 기존 :928 테스트가 이 경계를 이미 지키고 있다.

### 4-3. 🔴 ABI 표기를 틀려도 목 테스트는 전부 통과한다

목 어댑터는 ABI 를 타지 않는다. 튜플 배열 표기나 반환 이름·순서를 틀리면 **단위 테스트는 전부
초록인데 배포하면 디코딩이 깨진다.** 증상이 지금 상태와 똑같은 `oddsBlockNumber: null` 이라
구분도 안 된다.

저장소가 이미 같은 경고를 적어 두었다 — `PREVIEW_ODDS_ABI` 주석(:42~47):
*"반환 이름과 순서가 계약이다. `netPool` 과 `optionPool` 이 뒤바뀌어도 컴파일도 테스트도
통과하고 그럴듯한 숫자가 나온다 — **실제 노드에 걸어 보는 통합 스펙만 그것을 잡는다.**"*

**대응** — §5-2 를 생략 불가 단계로 둔다. 이 검증 없이 MR 을 올리지 않는다.

### 4-4. 빈 쿼리에 체인을 부르지 않는다

컨트랙트는 빈 배열에 되돌지 않고 빈 배열 셋을 준다(ADR-0017). 그래도 온체인 이벤트가 0건인
페이지에서 `eth_call` 을 보낼 이유가 없다 — 429 상황에서는 한 건도 아깝다.

다만 `blockNumber` 는 **계속 부른다.** `oddsBlockNumber` 는 *"조회를 했고 이 블록이었다"* 를
뜻하고, 온체인 이벤트가 없는 것은 조회 실패가 아니다. 지금 코드의 판단과 같다(:366).

### 4-5. ⚠️ 상세 경로도 함께 바뀐다 — ADR 문구와 다르다

`fetchOdds` 가 목록(:870)과 상세(:1093)의 유일한 경로다. 바꾸면 상세도 3콜 → 2콜이 된다.

ADR-0017 근거 절은 *"목록은 묶음으로, **상세는 단건으로** 읽는다"* 라고 적었다. 그 문장의 목적은
*"판정 본문이 갈라지지 않는다"* 를 설명하는 것이고, 컨트랙트가 `_previewOdds` 하나를 공유하므로
**상세를 묶음으로 읽어도 그 목적은 그대로 지켜진다.**

`fetchOdds` 를 가르면 같은 일을 하는 함수가 둘이 되고 [CLAUDE.md §2-2](../../../CLAUDE.md) 의
최소 구현에 어긋난다. **하나로 간다.** ADR 문구와 다르므로 §7 에 열린 질문으로 둔다.

### 4-6. `ODDS_MAX_CALLS` 의 의미가 바뀐다 — 주석을 고치지 않으면 거짓말이 된다

지금 주석(:378~388)은 *"이벤트 × 선택지만큼 `eth_call` 을 만드는데 총량에 상한이 없었다"* 를
설명한다. 묶음 뒤에는 `eth_call` 이 1건이라 이 설명이 틀린 말이 된다. 같은 설명이
`betting-events.service.spec.ts` :860~876 주석에도 있다 — **둘 다 고친다.**

**값(200)과 동작은 그대로 둔다.** 이유가 바뀔 뿐이다 — 콜 수가 아니라 **노드의 `eth_call`
가스 상한**을 넘지 않기 위한 가드가 된다. ADR-0017 이 200쌍 = 573,306 가스로 측정해 두었다.
실사용(8×2=16)은 상한의 8% 라 트리거되지 않는다. 값 변경·env 변경은 하지 않는다.

### 4-7. ⚠️ ADR-0017 의 가스 측정은 warm 케이스다

ADR 이 스스로 적어 두었다 — 200쌍 573,306 가스는 *"같은 이벤트를 반복해 저장소 접근이 대부분
warm"* 인 경우이고, **실제 목록은 이벤트가 전부 달라 cold 접근이 늘어 더 든다. 그 경우는
측정하지 않았다.**

실사용은 16쌍이라 여유가 크므로 이 티켓에서 문제가 되지 않는다. **관리자 목록(20×2=40쌍)이나
페이지 크기를 키울 때 다시 볼 값**이므로 결과 문서에 남긴다.

### 4-8. 반환 배열 길이를 믿지 않는다

세 배열의 길이가 입력과 다르면 짝짓기가 통째로 밀린다. 어댑터에서 길이를 확인하고 다르면
던진다 — `fetchOdds` 의 `catch` 가 받아 `ODDS_UNREACHABLE` 이 된다. **조용히 밀린 배당을
내보내는 것보다 배당이 비는 편이 낫다.**

### 4-9. 429 는 이 티켓으로 사라지지 않는다

콜을 17 → 2 로 줄여도 429 가 걸리면 여전히 `maxAttempts` 3 · 백오프 1s→2s 를 기다린 뒤
실패한다. **목록 API 가 여전히 2~3초일 수 있다.** 그쪽은
[S15P21A503-901](https://ssafy.atlassian.net/browse/S15P21A503-901) 이 맡는다.

이 티켓의 성공 기준은 *"응답이 빨라졌다"* 가 아니라 **"콜이 줄었다"** 이다. 검증도 그렇게 한다.

### 4-10. ⚠️ 포트 확장이 더블 여섯을 한꺼번에 깨뜨린다

`ChainPort` 는 인터페이스이고 구현체가 8개다(§2). 메서드를 **필수로** 더하면 여섯 더블이 전부
컴파일 에러가 난다.

**선택지가 셋이고, 필수로 더한다.**

| 안 | 판단 |
|---|---|
| 필수로 더하고 더블에 스텁 | ✅ 채택. 포트가 정직하고, 스텁은 한 줄이다. 기존 선례가 있다 |
| 선택(`previewOddsMany?`) | ❌ 서비스가 분기해야 하고, 어댑터가 빠뜨려도 신호가 없다 |
| 단건을 대체 | ❌ 견적 API(`bets.service.ts` :254)가 단건을 계속 쓴다 |

한 파일이라도 빠뜨리면 `pnpm typecheck` 가 잡는다. 조용히 넘어가는 경로가 아니다.

---

## 5. 검증

### 5-1. 단위 — 순서와 폴백

`pnpm --filter be test betting-events.service` · `... test mock-chain.adapter`

| 단계 | 확인 방법 |
|---|---|
| 묶음이 단건과 같은 값을 순서대로 준다 | `mock-chain.adapter.spec.ts` |
| **행마다 다른 `chainEventId`, 네 칸에 다른 값 → 네 키가 제 값을 받는다** | `betting-events.service.spec.ts` 신규 (§4-1) |
| 온체인 번호 없는 이벤트가 빠지고 나머지 짝이 안 밀린다 | 기존 :917 을 묶음 기준으로 |
| 한 응답의 블록 조회가 1회다 | 기존 :853 · :2693 그대로 통과해야 한다 |
| 상한 초과 시 블록 번호조차 묻지 않는다 | 기존 :888 그대로 통과해야 한다 |
| 어댑터가 던지면 `ODDS_UNREACHABLE` | 기존 :932 그대로 통과해야 한다 |
| 쿼리가 비면 묶음을 부르지 않는다 | 신규, 호출 횟수 단언 |

### 5-2. 통합 — 실제 체인에서 ABI 가 맞는지 (§4-3 대응, **생략 불가**)

`rpc-chain.integration-spec.ts` 는 `CHAIN_E2E_RPC_URL` 이 없으면 `describe.skip` 이다(:117,
:184). **`pnpm test` 만으로는 ABI 오류가 안 잡힌다.** 그 파일 머리말(:90~103)이 적어 둔
절차를 그대로 쓴다. 실 DB(`db-test`, 5443)도 필요하다.

```powershell
pnpm infra:up                  # db-test(5443)
pnpm chain:node                # 터미널 1 — 31337
pnpm chain:deploy:local        # 터미널 2 — 출력된 주소를 아래에 넣는다

$env:CHAIN_E2E_RPC_URL="http://127.0.0.1:8545"
$env:CHAIN_E2E_CHAIN_ID="31337"
$env:CHAIN_E2E_MARKET_ADDRESS="0x..."
$env:CHAIN_E2E_POINT_TOKEN_ADDRESS="0x..."
$env:CHAIN_E2E_ADMIN_PRIVATE_KEY="0x..."   # chain:node 출력의 Account #0
pnpm --filter be exec jest --config ./test/jest-e2e.json test/rpc-chain
```

확인할 것 — 같은 (eventId, optionIndex) 에 대해 `previewOdds` 단건과 `previewOddsMany` 묶음이
**세 값(`available` · `netPool` · `optionPool`) 모두 일치**한다.

> ⚠️ 이 절차가 로컬에서 안 돌면 **거기서 멈추고 보고한다.** 목 테스트만으로 MR 을 올리면
> §4-3 을 통째로 건너뛰는 것이다.

### 5-3. MR 직전

`pnpm lint` · `pnpm typecheck` 각각 한 번. `typecheck` 가 §4-10 의 누락도 함께 잡는다.

### 5-4. 배포 후 실측 (결과 문서에 기록)

dev 배포 뒤 Alchemy 대시보드의 메서드별 호출 수로 `eth_call` 감소를 확인한다.
API 응답 시간은 §4-9 대로 **이 티켓의 기준이 아니다.**

---

## 6. 하지 않을 것

- **429 재시도·서킷 브레이커** — S15P21A503-901 이다. 여기서 건드리면 티켓 둘의 diff 가 섞인다
- **배당 TTL 캐시** — 요청당 2콜이면 동시 접속자가 늘어도 부담이 없다.
  [CLAUDE.md §2-2](../../../CLAUDE.md) 의 *"예상에 근거한 것은 넣지 않는다"*
- **인덱서 `eth_getLogs` 주소 묶기** — CU 최대 소비처지만 커서가 주소별이라 위험이 다르다.
  별도 티켓으로 논의한다
- **`ODDS_MAX_CALLS` 값 변경·제거** — 의미와 주석만 바뀌고 값은 그대로다(§4-6)
- **단건 `previewOdds` 제거** — 견적 API 가 계속 쓴다
- **`bets.service.ts` 견적 경로** — 선택지 1개라 묶음의 실익이 없다
- **`INDEXER_POLL_MS` 등 env 조정** — 인프라 영역이다
- **FE 변경** — 응답 형식이 안 바뀌므로 건드릴 것이 없다
- **`contracts/` 변경** — 이미 배포돼 있다. 생성물(`deployments/*.json`)도 건드리지 않는다

---

## 7. 열린 질문

1. **상세 조회(`getEvent`)도 묶음으로 가는 것이 맞나?** (§4-5)
   ADR-0017 근거 절의 *"상세는 단건으로 읽는다"* 와 문구가 다르다. `fetchOdds` 가 하나뿐이라
   가르면 같은 일을 하는 함수가 둘이 된다. **하나로 가는 것을 제안한다.**

2. **ADR-0017 에 이 티켓의 완료를 덧붙일까?** ADR 이 *"소비는 재배포 뒤의 별도 티켓"* 으로
   끝나 있어, 그 자리에 해소 표시를 남기면 다음 사람이 추적하기 쉽다. ADR 수정이 범위 밖일
   수 있어 묻는다.

3. **§5-2 를 돌릴 수 없으면 어떻게 하나?** 로컬 하드햇·`db-test` 가 안 뜨는 상황이면
   §4-3 이 검증되지 않은 채 남는다. 그때는 **MR 을 올리지 않고 보고**하는 것을 제안한다.

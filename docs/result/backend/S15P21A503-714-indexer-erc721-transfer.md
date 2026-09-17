# [S15P21A503-714] 인덱서의 ERC-721 Transfer 로그 분기 처리 — 결과

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-714](https://ssafy.atlassian.net/browse/S15P21A503-714) `[BE] 인덱서의 ERC-721 Transfer 로그 분기 처리` |
| 상위 에픽 | [S15P21A503-698](https://ssafy.atlassian.net/browse/S15P21A503-698) `[DEV-블록체인] 카드 NFT 발행` |
| 브랜치 | `bugfix/S15P21A503-714-indexer-erc721-transfer` (`develop` 기준) |
| 계획서 | [`S15P21A503-714-indexer-erc721-transfer.md`](../../plan/backend/S15P21A503-714-indexer-erc721-transfer.md) |
| 우선순위 · SP | High · 3 |

**한 줄 결과** — 인덱서가 로그를 디코딩하기 **전에** ERC-721 의 `Transfer` 를 topic 개수로
가려내 건너뛰고, 그럼에도 남는 디코딩 실패는 `try/catch` 로 받아 틱이 죽지 않게 했다.
프로덕션 변경은 **파일 하나**(`rpc-chain.adapter.ts`)다.

---

## 0. 먼저 알아야 할 용어

| 용어 | 뜻 |
|---|---|
| **로그(log)** | 스마트컨트랙트가 체인에 남기는 사건 기록. `topics` 배열과 `data` 로 되어 있다 |
| **topic0** | 로그의 **신원**. 이벤트 시그니처 문자열(`Transfer(address,address,uint256)`)의 keccak 해시다 |
| **`indexed`** | 이벤트 인자에 붙이는 표시. 붙은 인자는 `data` 대신 **`topics` 에** 들어가고, 그 값으로 검색할 수 있다 |
| **인덱서** | 체인의 로그를 주기적으로 읽어 DB 에 반영하는 우리 서버 구성요소. 한 번 도는 것을 **틱(tick)** 이라 한다 |
| **커서** | 인덱서가 "여기까지 읽었다"를 기록해 두는 블록 번호. 틱이 성공해야 전진한다 |
| **ERC-20 / ERC-721** | 각각 **포인트 같은 대체 가능 토큰** / **NFT 같은 대체 불가 토큰**의 표준 |

---

## 1. 무엇이 문제였나

### 1-1. 두 표준이 같은 이름을 쓴다

ERC-20 과 ERC-721 의 `Transfer` 는 **시그니처 문자열이 글자 그대로 같다.**

```
Transfer(address,address,uint256)
```

topic0 가 그 문자열의 해시이므로 **둘의 topic0 가 같은 값**이다.

```
0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef
```

다른 것은 세 번째 인자에 `indexed` 가 붙었는지뿐이고, 그 차이가 로그의 **모양**으로 나타난다.

| | 세 번째 인자 | topics | data |
|---|---|---|---|
| ERC-20 | `uint256 value` | **3개** | 32바이트 (금액) |
| ERC-721 | `uint256 indexed tokenId` | **4개** | **비어 있음** |

### 1-2. 고치기 전에 실제로 일어나던 일

프로젝트가 쓰는 **ethers 6.17.0** 으로 직접 확인했다.

```
ERC-721 (topic 4개 · 빈 data) → 던짐: BUFFER_OVERRUN
                                data out-of-bounds (buffer=0x, length=0, offset=32)
ERC-20  (topic 3개)           → 반환: Transfer ["0x0…0", "0x0…aBc", "100"]
```

`parseLog` 가 topic0 로 ERC-20 조각을 **찾아낸 뒤**, 빈 `data` 에서 `uint256 value` 를 꺼내려다
던진다.

**그러면 틱이 통째로 죽고, 커서가 전진하지 않는다.** 다음 틱이 같은 블록 범위를 다시 묻고,
문제의 로그가 그 범위에 그대로 있으므로 또 던진다 — **스스로 빠져나올 수 없는 영구 정지**다.
이 저장소는 `eth_getLogs` 상한 거절에서 같은 모양을 이미 한 번 겪었다(S15P21A503-456).

> **티켓 본문이 적은 두 시나리오 중 실제로 일어나는 것은 하나다.** *"엉뚱한 충전 줄에 온체인
> 좌표가 박힌다"* 는 파싱이 **성공해야** 성립하는데 그 전에 던진다. 다만
> [`transfer.ts`](../../../be/src/indexer/handlers/transfer.ts) 의 `handleTransfer` 가
> `event.address` 를 **전혀 보지 않는 것은 사실**이라, 파싱만 뚫리면 곧바로 충전 경로로 간다.
> 그래서 방어를 한 겹만 두지 않았다.

### 1-3. 오늘은 터지지 않는다 — 터지기 전에 막는 작업이었다

감시 주소가 `market` · `token` 둘뿐이라
([`chain.module.ts:47-50`](../../../be/src/clients/chain/chain.module.ts#L47-L50)) PlayerCard 의
로그는 애초에 가져오지 않는다. 티켓도 *"컨트랙트 없이도 합성 로그로 착수·검증할 수 있다"* 고
적었고, 실제로 **합성 로그만으로** 재현하고 고쳤다.

---

## 2. 구조 — 무엇이 어디에 생겼나

**프로덕션 코드는 파일 하나만 바뀌었다.**

```
be/src/clients/chain/adapters/
├── rpc-chain.adapter.ts        ← 프로덕션 변경 (여기 하나뿐)
└── rpc-chain.adapter.spec.ts   ← 테스트 추가
```

| 파일 | 변경 |
|---|---|
| `be/src/clients/chain/adapters/rpc-chain.adapter.ts` | +약 100줄 (상수 1 · 판별 함수 1 · 메서드 1 · 주석) |
| `be/src/clients/chain/adapters/rpc-chain.adapter.spec.ts` | +약 140줄 (`describe` 1개 · 테스트 4개) |

**계획서에서 "하지 않겠다"고 한 것을 전부 지켰다.** 아래는 **한 글자도 바뀌지 않았다.**

`watched-events.ts` · `chain.port.ts` · `chain.module.ts` · `indexer/handlers/` 전부 ·
`indexer.service.ts` · `replay/` · `reorg/` · `env.schema.ts` · Prisma 스키마

### 로그가 이벤트가 되기까지 — 바뀐 자리

```
provider.getLogs()             주소 필터만. topic 필터 없음 (그대로)
        ↓
┌───────────────────────────────────────────────────────┐
│ ① isErc721Transfer(log.topics) → 건너뛴다  [debug]     │  ← 새로 생김
│      topic0 가 Transfer 이고 topics 가 4개 이상        │
├───────────────────────────────────────────────────────┤
│ ② parseLogSafely(log)                                  │  ← 새로 생김
│      성공 → LogDescription                             │
│      예외 → null + [warn]   (예전에는 여기서 던졌다)   │
└───────────────────────────────────────────────────────┘
        ↓
   parsed === null → 건너뛴다 (그대로)
        ↓
   NormalizedChainEvent → chain_events 적재 → HANDLERS (그대로)
```

### 🔴 원장(`chain_events`)에 넣지 않는 이유

ERC-721 로그를 *적재해 두고 핸들러에서 거르는* 방법도 있었지만 **쓰지 않았다.**
`HANDLERS` 를 **세 곳이 공유**하기 때문이다.

| 사용처 | 분기 기준 |
|---|---|
| [`indexer.service.ts:192`](../../../be/src/indexer/indexer.service.ts#L192) | 실시간 — `event.eventName` |
| [`replay/replay.service.ts:137`](../../../be/src/indexer/replay/replay.service.ts#L137) | 재생 — **`chain_events` 행의 `row.eventName`** |
| [`reorg/reorg.service.ts:85`](../../../be/src/reorg/reorg.service.ts#L85) | `FLAG_TARGET` 이 `HANDLERS` 와 **짝**이라고 주석이 못 박음 |

원장에 들어가는 순간 replay 가 같은 행을 다시 집고, reorg 의 미등록 이름 경보가 켜진다.
**어댑터에서 끊으면 셋 다 조용하다.** NFT 를 *읽어야* 할 때 후속 티켓이 이름을 붙여 넣으면
된다.

---

## 3. 코드 — 무엇을 왜 그렇게 썼나

### 3-1. `TRANSFER_TOPIC0` — 리터럴로 박지 않았다

```ts
const TRANSFER_TOPIC0 = ((): string => {
  const fragment = new Interface(TOKEN_EVENT_FRAGMENTS).getEvent('Transfer');
  if (fragment === null) {
    throw new Error('TOKEN_EVENT_FRAGMENTS 에 Transfer 조각이 없습니다');
  }
  return fragment.topicHash;
})();
```

해시 값을 문자열로 박으면 **조각 선언이 바뀌어도 이 값이 따라오지 않는다.** 선언에서 뽑으면
둘이 갈라질 수 없다. 조각이 사라지면 부팅이 실패한다 — 조용히 통과하는 것보다 낫다.

### 3-2. `isErc721Transfer` — topic0 를 **먼저** 본다

```ts
function isErc721Transfer(topics: readonly string[]): boolean {
  return (
    topics[0] === TRANSFER_TOPIC0 && topics.length > ERC20_TRANSFER_TOPIC_COUNT
  );
}
```

**개수만 보고 거르면 안 된다.** topic 이 4개인 다른 이벤트까지 함께 사라진다. 지금 감시
목록에 그런 이벤트가 없지만(전부 `indexed` 2개 이하) **이 함수는 그것에 기대지 않는다** —
나중에 `indexed` 3개짜리 이벤트가 추가돼도 조용히 삼키지 않는다.

`> 3` 이지 `=== 4` 가 아닌 이유는, 표준을 벗어난 로그까지 *"ERC-20 이 아니다"* 쪽으로 보내
`parseLog` 에 내려보내지 않기 위해서다.

### 3-3. `parseLogSafely` — 두 종류의 실패를 **로그 수준부터** 나눈다

이 티켓에서 가장 중요한 판단이다.

```ts
private parseLogSafely(log: {...}): LogDescription | null {
  try {
    return this.iface.parseLog({ topics: [...log.topics], data: log.data });
  } catch (cause) {
    this.logger.warn(`로그 디코딩 실패로 건너뜀 — ${log.address} ${log.transactionHash}#${log.index} ...`);
    return null;
  }
}
```

**`try/catch` 하나로 끝낼 수도 있었다.** ERC-721 로그도 어차피 여기서 잡히니 완료 기준 4개가
전부 충족된다. 그런데 그러면 두 가지가 동시에 나빠진다.

1. PlayerCard 가 감시 대상이 되면 **발행마다 경고가 한 줄씩** 나온다. 정상 동작이 시끄럽다.
2. 그 소음에 **진짜 `PointToken` Transfer 의 디코딩 실패가 묻힌다.** 그게 묻히면 **충전이
   원장 줄에 연결되지 않은 채로 지나간다** — 돈이 걸린 경로다.

그래서 **알아본 실패**(ERC-721 → `debug`)와 **알아보지 못한 실패**(→ `warn`)를 나눴다.
테스트 실행 로그가 그 분리를 그대로 보여준다.

```
DEBUG [RpcChainAdapter] ERC-721 Transfer 로그 건너뜀 — 0xe7f1…0512 0xtx0#0
WARN  [RpcChainAdapter] 로그 디코딩 실패로 건너뜀 — 0x5FbD…0aa3 0xtx0#0 topics=3 RangeError: data out-of-bounds …
```

`null` 반환은 호출부에서 *"미등록 이벤트"* 와 같은 갈래로 합쳐지지만 **뜻은 다르다** — 그쪽은
*"우리가 안 보는 이벤트"*(정상), 이쪽은 *"보려 했는데 실패"*(비정상)다. 그래서 로그를 남기는
쪽은 `parseLogSafely` 뿐이다.

### 3-4. 테스트 — 합성 로그를 선언에서 만든다

topic0 를 테스트에도 박지 않고 선언에서 뽑는다. 그리고 주소가 **두 모양**으로 나타나는 것을
묶어 뒀다 — 로그 topic 은 32바이트 워드이고, 디코딩 결과는 20바이트 체크섬 주소다.

```ts
const USER_ADDRESS = getAddress('0x0000000000000000000000000000000000000abc');
const USER = word(USER_ADDRESS.slice(2));
```

> 이 부분에서 한 번 틀렸다. 처음에는 기대값에 32바이트 워드를 그대로 썼는데, ethers 는
> `indexed` 주소를 20바이트 체크섬 주소로 돌려준다. **코드가 아니라 단언이 틀린 것**이어서
> 테스트를 고쳤다.

테스트 4개는 각각 이렇게 대응한다.

| 테스트 | 완료 기준 |
|---|---|
| ERC-721 로그를 만나도 던지지 않는다 | 2 |
| ERC-721 은 이벤트로 나오지 않는다 | 1 |
| 같은 배치에 섞여 와도 PointToken Transfer 는 그대로 디코드된다 | 4 |
| ERC-721 이 아닌 디코딩 실패도 던지지 않고 건너뛴다 | (3-3 의 두 번째 방어선) |

**테스트를 먼저 썼고, 고치기 전에 4개 전부 `BUFFER_OVERRUN` 으로 실패하는 것을 확인했다**
(`rpc-chain.adapter.ts:332`, 예측한 그 줄).

---

## 4. 검증 결과

전부 실제로 돌린 것이다.

| 대상 | 명령 | 결과 |
|---|---|---|
| 고치기 **전** 실패 재현 | `npx jest …rpc-chain.adapter.spec.ts -t "S15P21A503-714"` | **4 failed** — 전부 `BUFFER_OVERRUN` |
| 어댑터 스펙 (기존 42 + 신규 4) | `npx jest …rpc-chain.adapter.spec.ts` | **46 passed** |
| 인덱서 · 체인 · 재조직 | `npx jest src/indexer src/clients/chain src/reorg` | **507 passed** / 27 suites |
| 백엔드 단위 전체 | `npx jest` (be) | **1609 passed** / 72 suites |
| 린트 | `pnpm lint` | **통과** (1회 실패 → 포맷 3곳 수정 → 통과) |
| 타입체크 | `pnpm typecheck` | **통과** (be · fe · shared · contracts) |

### 완료 기준 대조

| # | 기준 | 어디서 보장되나 |
|---|---|---|
| 1 | PlayerCard `Transfer` 가 충전 연결 경로로 안 들어간다 | 이벤트 자체가 만들어지지 않는다 → `chain_events` 적재도 `HANDLERS['Transfer']` 호출도 없다 |
| 2 | 그 로그로 틱이 죽지 않는다 | `getEvents` 가 던지지 않는다 → `tick()` 이 완주 → 커서 전진 |
| 3 | 합성 ERC-721 로그 테스트가 있다 | `rpc-chain.adapter.spec.ts` 의 새 `describe` 4개 |
| 4 | 기존 PointToken 처리가 그대로 동작한다 | [`transfer.spec.ts`](../../../be/src/indexer/handlers/transfer.spec.ts) 를 **한 줄도 고치지 않고** 통과 |

---

## 5. 아직 안 끝난 것 · 남은 위험

### 5-1. 실행하지 못한 검증

- **e2e 를 돌리지 않았다.** `pnpm test` 의 `be test:e2e` 는 `.env.test` 로 DB 를 동기화해야
  하는데 로컬 인프라가 떠 있지 않다. **다만 이 변경은 `CHAIN_ADAPTER=rpc` 경로에만 있고
  테스트 환경은 `mock` 어댑터를 쓴다** — e2e 가 이 코드를 지나가지 않는다. CI 에서 확인된다.
- **실제 ERC-721 로그로 확인하지 못했다.** PlayerCard 가 아직 배포되지 않았고
  `CHAIN_PLAYER_CARD_ADDRESS` 도 env 에 없다. 검증은 전부 **합성 로그**다 — 티켓이 그렇게
  하라고 적었고, 합성 로그의 모양(topic 4개 · 빈 data)은 ERC-721 표준이 강제하는 것이라
  실물과 다를 여지가 좁다.
- **인덱서 레벨 커서 전진 테스트를 따로 쓰지 않았다.** 쓰려 했지만 **의미가 없다** —
  `indexer.service.spec.ts` 는 `ChainPort` 를 목으로 갈아 끼우므로 *"ERC-721 로그"* 라는
  개념이 그 층에는 존재하지 않는다. 디코딩은 전부 어댑터 안에서 일어난다. 그 층에 테스트를
  두면 **방어선이 아닌 곳을 지키는 시늉**이 된다.

### 5-2. 남은 위험

- 🟡 **`debug` 는 기본 로그 레벨에서 안 보인다.** PlayerCard 가 감시 대상이 되고 나서
  *"발행했는데 아무 일도 안 일어난다"* 를 디버깅할 때, 이 줄이 안 보이면 원인을 못 찾는다.
  후속 티켓(감시 주소 추가)이 이 로그를 실제로 볼 수 있는지 먼저 확인해야 한다.
- 🟡 **이 변경은 ERC-721 을 "무시"할 뿐 "읽지" 않는다.**
  [ADR-0014 §근거 4](../../adr/0014-nft-image-pin-on-mint.md) 는 인덱서가
  `Transfer(0x0 → 사용자, tokenId)` 로 `tokenId` 를 기록하기로 정했다. **그 작업은 이 티켓이
  하지 않았고, 티켓도 아직 없다**(§5-3).
- 🟢 **`> 3` 판별이 표준 밖 로그도 걸러낸다.** topic0 가 `Transfer` 인데 topic 이 5개 이상인
  비표준 로그가 오면 ERC-721 로 분류돼 `debug` 로 조용히 넘어간다. 실제로 그런 컨트랙트를
  감시할 일은 없지만, 생긴다면 `warn` 이 아니라 `debug` 라 눈에 안 띈다.

### 5-3. 이어서 필요한 티켓 (에픽에 아직 없다)

| 티켓(안) | 내용 |
|---|---|
| `[BE] PlayerCard 를 인덱서 감시 주소에 추가` | `WatchedAddress.label` 유니온 확장 · `CHAIN_PLAYER_CARD_ADDRESS` env 추가 · 커서 시작 블록 |
| `[BE] PlayerCard Transfer 로 tokenId 기록` | 이 티켓이 건너뛰는 자리에 이름을 붙여 원장에 넣고 핸들러를 등록 (ADR-0014 §근거 4) |

두 번째가 **이 변경 위에 얹힌다** — `isErc721Transfer` 가 `true` 인 자리에서 `continue` 대신
`NftTransfer` 같은 이름으로 내보내면 된다.

### 5-4. 범위 밖에서 발견한 것 (고치지 않았다)

- 🟡 `pnpm lint` 에 **`fe` 경고 1건**이 있다 —
  `fe/src/features/event-comments/hooks/useEventComments.ts:90` 의
  `react(purity): Date.now is an impure function`. **이 티켓과 무관한
  [-724](https://ssafy.atlassian.net/browse/S15P21A503-724) 작업**이고, 경고라 빌드를 막지
  않는다. 해당 담당자에게 알리는 것이 맞다.

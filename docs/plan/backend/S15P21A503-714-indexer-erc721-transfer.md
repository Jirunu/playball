# [S15P21A503-714] 인덱서의 ERC-721 Transfer 로그 분기 처리 — 계획서

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-714](https://ssafy.atlassian.net/browse/S15P21A503-714) |
| 제목 | [BE] 인덱서의 ERC-721 Transfer 로그 분기 처리 |
| 상위 에픽 | [S15P21A503-698](https://ssafy.atlassian.net/browse/S15P21A503-698) `[DEV-블록체인] 카드 NFT 발행` |
| 브랜치 | `bugfix/S15P21A503-714-indexer-erc721-transfer` (`develop` 기준) |
| 담당 | 이예준 (티켓 담당자) |
| 우선순위 · SP | **High** · 3 |
| 링크 | **blocks** [-704](https://ssafy.atlassian.net/browse/S15P21A503-704) `[블록체인] 전체 컨트랙트 Amoy 재배포` |
| 근거 문서 | [`adr/0015-player-card-contract.md`](../../adr/0015-player-card-contract.md) §결과 · [`adr/0014-nft-image-pin-on-mint.md`](../../adr/0014-nft-image-pin-on-mint.md) §근거 4 |

**완료 기준(티켓 원문)**

1. PlayerCard 주소에서 온 `Transfer` 로그가 **포인트 충전 연결 경로로 들어가지 않는다**
2. 그 로그로 **인덱서 틱이 죽지 않는다** (커서가 정상 전진한다)
3. **합성 ERC-721 Transfer 로그**(topic 4개 · 빈 data)로 위 두 가지를 재현하는 테스트가 있다
4. 기존 PointToken `Transfer` 처리(충전 연결 · 소각 무시 · 대사 경고)가 **그대로 동작한다**

---

## 1. 왜 이 작업이 필요한가

### 1-1. 두 표준이 같은 이름을 쓴다

ERC-20 과 ERC-721 의 `Transfer` 는 **시그니처 문자열이 글자 그대로 같다** —
`Transfer(address,address,uint256)`. 로그의 신원은 그 문자열의 keccak 해시(`topic0`)인데,
**둘의 `topic0` 가 같은 값**이다.

```
0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef
```

다른 것은 `indexed` 배치뿐이다.

| | 세 번째 인자 | topics | data |
|---|---|---|---|
| ERC-20 | `uint256 value` (non-indexed) | **3개** | 32바이트 (금액) |
| ERC-721 | `uint256 indexed tokenId` | **4개** | **비어 있음** |

### 1-2. 🔴 실제로 무슨 일이 일어나는지 — 추측이 아니라 확인했다

프로젝트가 쓰는 **ethers 6.17.0** (`be/package.json:47`)으로 직접 돌려 봤다.

```
ERC-721 (topic 4개 · 빈 data) → 던짐: BUFFER_OVERRUN
                                  data out-of-bounds (buffer=0x, length=0, offset=32)
ERC-20  (topic 3개)           → 반환: Transfer ["0x0…0", "0x0…aBc", "100"]
```

`parseLog` 는 `topic0` 로 ERC-20 프래그먼트를 **찾아낸 뒤**, 빈 `data` 에서 `uint256 value` 를
꺼내려다 던진다.

> **그래서 티켓 본문의 두 시나리오 중 실제로 일어나는 것은 하나다.** *"엉뚱한 충전 줄에 온체인
> 좌표가 박힌다"* 는 파싱이 성공해야 성립하는데, 그 전에 던진다. 일어나는 것은
> **"인덱서 틱이 죽는다"** 쪽이고, 그쪽이 더 나쁘다(아래 1-4). 완료 기준 4개는 그대로 유효하다.

### 1-3. 걸러지지 않는 지점 — 네 곳을 전부 확인했다

| # | 지점 | 코드 |
|---|---|---|
| ① | `getLogs` 가 **주소로만** 거른다. topic 필터가 없다 | [`rpc-chain.adapter.ts:318-322`](../../../be/src/clients/chain/adapters/rpc-chain.adapter.ts#L318-L322) |
| ② | 파싱이 **ERC-20 프래그먼트 하나뿐인 공용 `Interface`** 다 | [`rpc-chain.adapter.ts:94`](../../../be/src/clients/chain/adapters/rpc-chain.adapter.ts#L94) · [`watched-events.ts:57`](../../../be/src/clients/chain/watched-events.ts#L57) |
| ③ | `parseLog` 에 **`try/catch` 가 없다** | [`rpc-chain.adapter.ts:332`](../../../be/src/clients/chain/adapters/rpc-chain.adapter.ts#L332) |
| ④ | 핸들러가 **이벤트 이름만** 보고 분기한다. `handleTransfer` 는 `event.address` 를 **전혀 보지 않는다** | [`handlers/index.ts:21-31`](../../../be/src/indexer/handlers/index.ts#L21-L31) · [`transfer.ts:31-45`](../../../be/src/indexer/handlers/transfer.ts#L31-L45) |

③ 이 막히면 ④ 까지 가지 않는다. 하지만 ④ 도 사실이므로 **방어를 한 겹만 두면 안 된다.**

### 1-4. 틱이 죽으면 스스로 못 빠져나온다

`getEvents` 가 던지면 `tick()` 이 통째로 실패하고, **커서가 전진하지 않으므로 다음 틱이 같은
블록 범위를 다시 물어본다.** 그 범위에 문제의 로그가 계속 있으므로 또 던진다 — **영구 정지**다.

이 저장소는 이미 같은 모양을 한 번 겪었다. `eth_getLogs` 상한 거절이 그대로 올라가 틱이 죽던
문제이고, 주석이 *"스스로 빠져나올 길이 없는 영구 정지였다"* 라고 적어 뒀다
([`rpc-chain.adapter.ts:300-310`](../../../be/src/clients/chain/adapters/rpc-chain.adapter.ts#L300-L310), S15P21A503-456).

### 1-5. ADR-0015 가 명시적으로 BE 에 인계했다

[ADR-0015 §결과](../../adr/0015-player-card-contract.md) 가 이 문제를 🔴 로 적고
*"BE 가 `PlayerCard` 주소의 `Transfer` 를 무시하게 만드는 변경이 **반드시 필요하다**"* 라고
못 박았다. 덧붙여 *"핸들러는 `(tx, event)` 만 받고 서비스 주입이 금지돼 있어 감시 주소 목록을
조회할 수 없다 — **해결 방식은 BE 가 정한다**"* 고 적었다. **그 방식을 정하는 것이 이 티켓이다.**

---

## 2. 현재 상태

### 2-1. 로그가 이벤트가 되기까지

```
indexer.service.ts:181-185   주소마다 getEvents(from, to, [주소]) 를 따로 부른다
        ↓
rpc-chain.adapter.ts:318     provider.getLogs({ address: [...], fromBlock, toBlock })
        ↓                    ← 주소 필터만. topic 필터 없음
rpc-chain.adapter.ts:332     this.iface.parseLog({ topics, data })
        ↓                    ← 🔴 여기서 던진다. try/catch 없음
        ↓                    parsed === null 이면 건너뛴다 (미등록 이벤트)
NormalizedChainEvent[]       eventName = parsed.name
        ↓
indexer.service.ts:188-196   insertIfAbsent(chain_events) → HANDLERS[event.eventName]
```

### 2-2. 감시 주소는 아직 둘뿐이다

[`chain.module.ts:47-50`](../../../be/src/clients/chain/chain.module.ts#L47-L50) 이
`market` · `token` 둘만 만든다. `WatchedAddress.label` 타입이
**`'market' | 'token'` 닫힌 유니온**이다
([`chain.port.ts:195-200`](../../../be/src/clients/chain/chain.port.ts#L195-L200)).

> 🔴 **그래서 오늘은 이 버그가 터지지 않는다.** PlayerCard 주소가 감시 목록에 들어가야
> 그 주소의 로그를 가져온다. 이 티켓은 **터지기 전에 막는 작업**이다. 티켓 본문도
> *"컨트랙트 없이도 합성 로그로 착수·검증할 수 있다"* 고 적었다.

### 2-3. 🔴 `CHAIN_PLAYER_CARD_ADDRESS` 가 아직 없다

`be/src/common/config/env.schema.ts` 를 grep 했고 **`PLAYER_CARD` 가 한 건도 없다.**
주소를 넣을 설정 경로 자체가 아직 만들어지지 않았다. 이 사실이 §3 의 방식 선택을 가른다.

### 2-4. `RpcChainAdapter` 는 감시 주소 목록을 모른다

생성자가 `(rpcUrl, chainId, connection?)` 다
([`rpc-chain.adapter.ts:95-104`](../../../be/src/clients/chain/adapters/rpc-chain.adapter.ts#L95-L104)).
`WATCHED_ADDRESSES` 는 같은 모듈이 **따로** 제공하고 어댑터에 주입되지 않는다
([`chain.module.ts:54-76`](../../../be/src/clients/chain/chain.module.ts#L54-L76)).

### 2-5. `HANDLERS` 는 세 곳이 공유한다

| 사용처 | 분기 기준 |
|---|---|
| [`indexer.service.ts:192`](../../../be/src/indexer/indexer.service.ts#L192) | 실시간. `event.eventName` |
| [`replay/replay.service.ts:137`](../../../be/src/indexer/replay/replay.service.ts#L137) | 재생. **`chain_events` 행의 `row.eventName`** |
| [`reorg/reorg.service.ts:85`](../../../be/src/reorg/reorg.service.ts#L85) | `FLAG_TARGET` 이 `HANDLERS` 와 **짝**이라고 주석이 못 박음 |

**이벤트가 `chain_events` 에 적재되는 순간부터 replay·reorg 가 함께 본다.** 그래서 *"원장에
넣을 것인가"* 가 *"어떻게 거를 것인가"* 보다 먼저 정해져야 한다.

### 2-6. 지켜야 할 회귀 테스트

[`transfer.spec.ts`](../../../be/src/indexer/handlers/transfer.spec.ts) 에 완료 기준 4 가
말하는 동작이 전부 덮여 있다 — 민팅 관측(좌표만 채움) · 충전 줄 매칭(txHash 우선 · FIFO 폴백) ·
소각 무시 · 마켓↔사용자 전송 무경고 · **대사 경고(양쪽 다 사용자)**. 이 파일은 **건드리지 않고
그대로 통과해야 한다.**

---

## 3. 무엇을 할 것인가 — 방식 선택

> ⚠️ **앞선 대화에서 내가 "구조안(주소별 종류 라우팅)"을 추천했는데, 조사 결과 그 판단을
> 바꾼다.** §2-3 과 §2-4 때문이다 — PlayerCard 는 **env 설정 경로조차 없고**, 어댑터는 주소
> 목록을 **받지도 않는다.** 지금 종류 라우팅을 만들면 *존재하지 않는 주소를 위한 갈래*를 미리
> 짓는 것이고, 이는 CLAUDE.md §2-2 *"예상에 근거한 것은 넣지 않는다"* 에 정면으로 걸린다.

### 후보 세 가지

| | 방식 | 분량 | 완료 기준 | 나중에 |
|---|---|---|---|---|
| **A** | `parseLog` 를 `try/catch` 로 감싸고 실패하면 warn + `continue` | ~8줄 | 4개 충족 | 다시 뜯는다 |
| **B (제안)** | **topic 개수로 ERC-721 을 알아보고 건너뛴다** + A 를 방어로 함께 | ~20줄 | 4개 충족 | 그 자리에 이름만 붙이면 된다 |
| **C** | `WatchedAddress` 에 종류를 달고 주소별 `Interface` 로 파싱 | ~80줄+ | 4개 충족 | 토대가 된다 |

**B 를 제안한다.**

- **A 만으로는 무시가 너무 넓다.** *"디코드에 실패하면 조용히 넘어간다"* 는 PointToken 의
  **진짜** `Transfer` 가 어떤 이유로든 실패해도 똑같이 넘긴다. 충전이 연결되지 않은 채
  지나가고, 로그 한 줄만 남는다. **돈이 걸린 경로에 뭉뚱그린 `catch` 를 두고 싶지 않다.**
- **B 는 의도가 코드에 보인다.** *"topic 이 4개다 → 이건 ERC-721 이다 → 우리 관심사가 아니다"*
  가 한눈에 읽히고, 로그 메시지도 정확해진다. 그리고 **A 를 버리는 게 아니라 그 뒤에 둔다** —
  알아본 경우는 조용히 넘기고, **알아보지 못한 실패는 따로 warn 을 남긴다.**
- **C 는 지금 지을 근거가 없다.** §2-3·§2-4. `label` 유니온을 넓히는 일은 **감시 주소를 실제로
  추가하는 티켓**(ADR-0015 §뒤따르는 결정, 아직 미등록)에서 하는 것이 맞다. 그 티켓이 B 를
  토대로 삼을 수 있다 — 건너뛰던 자리에서 `NftTransfer` 같은 이름을 붙여 내보내면 된다.

### 손댈 파일

| 파일 | 변경 |
|---|---|
| `be/src/clients/chain/adapters/rpc-chain.adapter.ts` | `getEvents` 의 로그 루프에 ERC-721 판별 + `parseLog` 방어 |
| `be/src/clients/chain/adapters/rpc-chain.adapter.spec.ts` | 합성 로그 테스트 추가 (완료 기준 3) |

**그 외 파일은 건드리지 않는다.** `watched-events.ts` · `handlers/` · `chain.port.ts` ·
`chain.module.ts` · `transfer.ts` 전부 그대로다.

### 바뀌는 동작

```
for (const log of logs) {
  ① topic0 가 Transfer 이고 topics 가 4개면 → ERC-721 로 보고 건너뛴다 (debug 로그)
  ② parseLog 를 try/catch 로 감싼다
       실패 → warn (주소·txHash·logIndex 를 남긴다) 후 건너뛴다
  ③ parsed === null → 기존대로 건너뛴다
  ④ 나머지는 기존과 완전히 동일
}
```

**원장(`chain_events`)에도 넣지 않는다.** §2-5 때문이다 — 적재하는 순간 replay 와 reorg 가
함께 보게 되고, 지금은 그 둘에 줄 의미가 없다. NFT 를 **읽어야** 할 때 그 티켓이 이름을
붙여 넣는다.

---

## 4. 검증

| 단계 | 확인 방법 |
|---|---|
| 1. 합성 ERC-721 로그가 이벤트로 나오지 않는다 | `rpc-chain.adapter.spec.ts` — topic 4개·빈 data 로그를 섞어 `getEvents` 가 그것만 뺀 배열을 돌려주는지 (완료 기준 1·3) |
| 2. 그 로그로 `getEvents` 가 던지지 않는다 | 같은 테스트에서 `resolves` 로 단언 (완료 기준 2 앞부분) |
| 3. 커서가 전진한다 | `indexer.service.spec.ts` 수준에서 틱이 완주하고 `indexerCursor.upsert` 가 불리는지 (완료 기준 2) |
| 4. 같은 배치의 ERC-20 로그는 그대로 나온다 | 한 배열에 ERC-20·ERC-721 을 섞어 ERC-20 만 정상 디코드되는지 |
| 5. 기존 Transfer 처리가 그대로다 | **`transfer.spec.ts` 를 고치지 않고** 통과 (완료 기준 4) |
| 6. 어댑터 회귀 | `rpc-chain.adapter.spec.ts` 의 기존 describe 4개(배포 검증 캐시 · 타임아웃 · 상한 반분 등) 통과 |
| 7. 범위 밖 무영향 | `pnpm test` 백엔드 전체 |
| 8. MR 직전 1회 | `pnpm lint` · `pnpm typecheck` |

**테스트를 먼저 쓴다.** 합성 로그로 실패를 재현(현재 코드에서 `BUFFER_OVERRUN`)한 뒤 고친다.

---

## 5. 하지 않을 것

- **`WatchedAddress.label` 유니온을 넓히지 않는다.** 감시 주소 추가 티켓 몫이다 (§3 의 C).
- **`chain.module.ts` 배선을 바꾸지 않는다.** 어댑터 생성자를 건드리지 않는다.
- **`getLogs` 에 topic 필터를 넣지 않는다.** 주소별 이벤트 목록 관리 비용이 생기고, 어차피
  나중에 NFT 로그는 **읽어야** 한다.
- **`handlers/` 를 건드리지 않는다.** `handleTransfer` 가 `event.address` 를 보게 만들지 않는다 —
  ③ 에서 막으면 ④ 까지 오지 않고, 핸들러는 주소 목록을 알 수 없다(ADR-0015 의 ⚠️).
- **`transfer.spec.ts` 를 고치지 않는다.** 고쳐야 한다면 회귀가 난 것이다.
- **ERC-721 로그를 `chain_events` 에 적재하지 않는다.** §3 마지막 문단.
- **`CHAIN_PLAYER_CARD_ADDRESS` 를 env 에 추가하지 않는다.** 감시 주소 추가 티켓 몫이다.

---

## 6. 함정과 대응

| 함정 | 왜 위험한가 | 대응 |
|---|---|---|
| **`try/catch` 하나로 끝내고 싶어진다** | 진짜 PointToken Transfer 의 디코드 실패까지 조용히 삼킨다. 충전이 연결 안 된 채 지나간다 | 알아본 경우(ERC-721)와 못 알아본 경우를 **로그 수준부터 나눈다** — 전자는 debug, 후자는 warn |
| **`topics.length` 만 보고 Transfer 가 아닌 로그까지 거른다** | 다른 이벤트 중 topic 4개짜리가 있으면 같이 사라진다 | **`topic0 === Transfer 해시` 인 로그에만** 개수 검사를 적용한다 |
| **원장에 넣고 핸들러에서 거르고 싶어진다** | replay(§2-5)가 같은 행을 다시 집고, reorg 의 `FLAG_TARGET` 미등록 경보가 켜진다 | 어댑터에서 끊는다. 원장에 안 들어가면 셋 다 조용하다 |
| **테스트를 `transfer.spec.ts` 에 넣고 싶어진다** | 그 파일은 **핸들러** 테스트다. 이 변경은 핸들러에 도달하지 않는다 | 어댑터 스펙에 넣는다 — 거기가 실제 방어선이다 |
| **`WATCHED_EVENT_NAMES` 를 손대게 된다** | `rpc-chain.adapter.spec.ts:67-84` 가 조각 수·이름 수를 **정확히** 단언한다. 건드리면 그 셋이 깨진다 | 프래그먼트를 **추가하지 않는다.** B 는 ABI 선언을 안 바꾼다 |
| **`parsed === null` 과 예외를 같은 갈래로 묶는다** | `null` 은 *"우리가 안 보는 이벤트"* (정상), 예외는 *"보려 했는데 실패"* (비정상)다 | 두 갈래를 분리해 유지한다 |

---

## 7. 열린 질문

### 7-1. 방식 B 로 가도 되는가 🔴

§3 의 판단(앞서 추천한 C 를 B 로 바꾼 것)에 동의하는지 확인이 필요하다. C 로 가야 한다면
분량이 SP 3 을 넘길 수 있고, `chain.port.ts`·`chain.module.ts`까지 손대게 된다.

### 7-2. 브랜치 타입을 `bugfix/` 로 잡았다 🟡

오늘 터지지 않는 결함이라 `feature/` 도 말이 된다. `bugfix/` 를 고른 이유는 **산출물이 기존
코드의 결함 제거**이기 때문이다. 커밋 타입은 `fix:` 가 된다. 바꿔야 하면 지금이 싸다.

### 7-3. 건너뛴 ERC-721 로그를 어느 수준으로 남길까 🟡

`debug` 를 제안한다. PlayerCard 가 감시 대상이 되면 **발행마다** 한 줄씩 나오는데, `log` 나
`warn` 이면 정상 동작이 계속 시끄럽다. 다만 초기에는 보이는 편이 나을 수도 있다.

---

> ⛔ **여기서 멈춘다.** §7-1 에 답을 받은 뒤 테스트부터 쓴다.

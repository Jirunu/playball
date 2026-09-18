# S15P21A503-757 — PlayerCard 발행 로그로 tokenId 기록 (계획)

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-757](https://ssafy.atlassian.net/browse/S15P21A503-757) — [BE] PlayerCard Transfer 로그로 tokenId 기록 |
| 브랜치 | `feature/S15P21A503-757-nft-token-id-indexing` |
| 담당 | 이정태 |
| 상위 에픽 | [S15P21A503-698](https://ssafy.atlassian.net/browse/S15P21A503-698) — [DEV-블록체인] 카드 NFT 발행 |
| 선행 | [-756](https://ssafy.atlassian.net/browse/S15P21A503-756) 감시 주소 추가(완료) · [-761](https://ssafy.atlassian.net/browse/S15P21A503-761) 전송 워커(완료) |

**완료 기준 (티켓 원문)**

1. PlayerCard 주소의 `Transfer` 를 **별도 이름으로 원장에 적재**하고 핸들러를 등록한다
2. 핸들러가 `nft_mints` 행에 `tokenId` · `chainId` · `txHash` · `logIndex` · `blockNumber` 를 채운다
3. 재처리에도 중복이 생기지 않는다 (멱등)
4. reorg 의 `FLAG_TARGET` 에 이 이벤트를 등록할지 **판단해 기록한다**

> 🔴 **1번을 문자 그대로 할지에 갈림길이 있다.** 티켓이 근거로 든 ADR-0014 §근거 4 보다 뒤에
> 나온 [ADR-0015 §결정 5](../../adr/0015-player-card-contract.md) 가 *"`tokenId` 기록 경로를
> 위험한 파싱에서 떼어 놓으려고 `CardMinted` 를 뒀다"* 고 적었다. §3 에서 두 안을 모두 놓고
> 묻는다 — **여기서 답을 받기 전에는 코드를 건드리지 않는다.**

---

## 1. 왜 이 작업이 필요한가

발행 파이프라인이 **`MINTING` 에서 끝난 채로 멈춰 있다.**

```text
업로드 → 관문(차감·핀) → 서명 → 릴레이어 전송 → [ 체인에 토큰 생성 ] → ???
 -758·-759      -760       -761        -761                        아무도 안 읽는다
```

- `nft_mints.tokenId` 는 **영원히 `NULL`** 이다. 워커는 `txHash` 까지만 알고, `tokenId` 는
  채굴돼야 정해진다 (ADR-0014 §근거 4 — *"온체인 데이터의 기록자는 인덱서 하나다"*).
- 상태가 `MINTED` 로 넘어가는 자리가 **코드에 한 곳도 없다.** 발행이 성공해도 행은
  `MINTING` 으로 남는다.
- 그래서 [-764](https://ssafy.atlassian.net/browse/S15P21A503-764) 가 만든 조회 API 는
  `tokenId: null` · `status: "MINTING"` 만 돌려주고, 이것을 폴링하는 FE 화면
  ([-767](https://ssafy.atlassian.net/browse/S15P21A503-767) ·
  [-768](https://ssafy.atlassian.net/browse/S15P21A503-768))은 **끝나지 않는 진행 중 화면**이 된다.

형제 티켓 둘이 이 일을 명시적으로 여기로 넘겼다.

| 문서 | 문장 |
|---|---|
| [`-761` 결과 §0-1](../../result/backend/S15P21A503-761-nft-chain-send-worker.md) | 파이프라인 그림의 마지막 칸이 *"인덱서 (-757) → `tokenId` · `MINTED`"* |
| [`-762` 계획 §6](./S15P21A503-762-nft-mint-refund.md) | *"`tokenId`·`MINTED` 전이를 건드리지 않는다. -757 몫이다"* |

## 2. 현재 상태 — 지금 무엇이 있고 무엇이 없나

### 2-1. 배관은 절반만 이어져 있다

```text
 PlayerCard(주소)  ── -756 이 WATCHED_ADDRESSES 에 넣었다 ✅  eth_getLogs 가 로그를 가져온다
        │
        ├─ Transfer(0x0 → owner, tokenId)   ERC-721
        │     └─ ❌ -714 가 topic 개수(4개)로 가려내 **건너뛴다. 원장에도 안 넣는다**
        │        (ERC-20 Transfer 와 topic0 가 같아, 두면 포인트 충전 줄에 연결을 시도한다)
        ├─ Locked(tokenId)                  ERC-5192 — 조각 없음 → parseLog null → 무시
        └─ CardMinted(tokenId, owner, cid)  ❌ WATCHED_EVENTS 에 ABI 조각이 없다 → parseLog null → 무시
```

즉 **PlayerCard 의 로그는 지금 한 줄도 `chain_events` 에 들어오지 않는다.** -756 이 늘린 것은
틱당 `eth_getLogs` 1회와 커서 행 1개뿐이다(그 결과 문서 §2-3).

### 2-2. 행을 짚을 열쇠는 이미 DB 에 있다

`-761` 워커가 **브로드캐스트 전에** `chainId` · `txHash` 를 쓴다(그 티켓의 완료 기준 그 자체).
그래서 채굴된 발행은 반드시 짝이 되는 행을 갖는다.

| `nft_mints` 칸 | 언제 채워지나 | 누가 |
|---|---|---|
| `imageCid` | 관문 통과 | -760 |
| `mintSignature` · `signatureNonce` | 서명 접수 | -761 |
| `chainId` · `txHash` · `mintRawTx` | **브로드캐스트 전** | -761 |
| `tokenId` · `logIndex` · `blockNumber` | 채굴 후 | **비어 있다 — 이 티켓** |
| `status: MINTED` | 채굴 후 | **아무도 안 쓴다 — 이 티켓** |

### 2-3. reorg 는 지금 이 이벤트를 "미매핑" 으로 본다

`ReorgService.flagOtherDomains` 는 뒤집힌 블록의 `chain_events` 를 훑어 `FLAG_TARGET` 에 없고
`LOG_ONLY` 에도 없는 이름이면 **`🔴 재조직 — 미매핑 이벤트`** 로 경보한다. 새 이름을 원장에
적재하는 순간 이 갈래가 열린다 → 완료 기준 4번이 여기를 가리킨다.

## 3. 🔴 갈림길 — 무엇을 읽어서 `tokenId` 를 얻나

컨트랙트는 발행 한 번에 로그를 **둘** 낸다. 어느 쪽을 읽어도 `tokenId` 는 나온다.

| | **A. ERC-721 `Transfer`** (티켓 문자 그대로) | **B. `CardMinted`** (ADR-0015 §결정 5) |
|---|---|---|
| 로그 | `Transfer(0x0, owner, tokenId)` | `CardMinted(tokenId, owner, cid)` |
| topic0 충돌 | 🔴 **ERC-20 과 같다** | 없다 — 이름이 겹치지 않는다 |
| 어댑터 변경 | **필요하다.** 공용 `Interface` 하나로는 못 푼다 — ERC-721 전용 `Interface` 를 따로 두고 topic 개수로 라우팅한 뒤 `CardTransfer` 같은 **가짜 이름**을 붙여야 한다 | **없다.** 조각 한 줄을 `WATCHED_EVENTS` 에 더하면 기존 `parseLog` 가 그대로 디코딩한다 |
| -714 가 세운 방어 | **다시 연다.** 가려내던 자리를 조건부로 통과시키게 된다 | 그대로 둔다 (ERC-721 `Transfer` 는 계속 건너뛴다) |
| 행 검증 수단 | `txHash` 뿐 | `txHash` + **`cid` 대조**(로그의 `cid` ↔ DB `imageCid`) |
| 티켓 완료 기준 1 | 문자 그대로 충족 | **문자 그대로는 아니다** — "별도 이름" 을 새로 만드는 대신 컨트랙트가 이미 준 이름을 쓴다 |

**B 를 권한다.** 근거는 셋이다.

1. **ADR-0015 §결정 5 가 이 이벤트를 바로 이 목적으로 만들었다.** 원문: *"`CardMinted` 는
   `tokenId` 기록 경로를 위험한 파싱에서 떼어 놓는다 … 인덱서 핸들러가 `handleTransfer` 를
   고치지 않고 새 핸들러를 붙일 수 있다."* 티켓이 근거로 든 ADR-0014 §근거 4 는 **`CardMinted`
   가 존재하기 전에 쓰인 문장**이고, ADR-0015 가 그 의존을 끊겠다고 명시했다.
   컨트랙트 주석(`PlayerCard.sol:70-88`)도 같은 말을 한다.
2. **`cid` 가 로그에 실려 있다.** 핸들러는 외부 호출이 금지돼 `tokenURI()` 를 물을 수 없으므로,
   `cid` 가 없으면 *"이 토큰이 정말 그 행의 것인가"* 를 확인할 방법이 `txHash` 하나뿐이다.
   컨트랙트가 발행당 약 2,500 가스를 더 써서 이 대조 수단을 실어 보낸 것을 안 쓸 이유가 없다.
3. **변경 표면이 작다** (CLAUDE.md §2-2). A 는 어댑터의 디코딩 경로를 수술하고 실제 로그에
   없는 이름을 만들어 원장에 넣는다. B 는 조각 한 줄 + 핸들러 한 개다.

**B 의 대가** — PlayerCard 가 `CardMinted` 를 못 내는 경로로 발행되면 `tokenId` 를 못 읽는다.
지금 그런 경로는 없다(`mintFor` 가 유일한 발행 경로이고 그 끝에서 반드시 emit 한다).
A 는 ERC-721 표준 로그라 그런 경우에도 읽힌다. **현재 컨트랙트에서는 차이가 없다.**

> ⛔ **답을 받고 진행한다.** 아래 §4 는 **B 안 기준**으로 썼다. A 로 가면 §4-1 이
> `rpc-chain.adapter.ts` 수술로 바뀌고 §4-3 의 `cid` 대조가 빠진다. 나머지(핸들러 · 멱등 ·
> reorg 판단 · 검증)는 두 안이 같다.

## 4. 무엇을 할 것인가 — 파일 단위 (B 안 기준)

### 4-1. `be/src/clients/chain/watched-events.ts` — 감시 이벤트에 `CardMinted` 추가

```ts
export const PLAYER_CARD_EVENTS = ['CardMinted'] as const;
export const PLAYER_CARD_EVENT_FRAGMENTS = [
  'event CardMinted(uint256 indexed tokenId, address indexed owner, string cid)',
] as const;
```

`WATCHED_EVENT_NAMES` 에 합치고, `rpc-chain.adapter.ts` 의 `WATCHED_EVENTS` 배열에 조각을 더한다.
어댑터 생성자가 *"선언된 이름 ⊇ `WATCHED_EVENT_NAMES`"* 를 이미 검사하므로(`:163`), 한쪽만
빠뜨리면 **부팅이 실패한다** — 새 방어를 만들 필요가 없다.

### 4-2. `be/src/indexer/handlers/args.ts` — `parseCardMinted`

`tokenId`(10진 문자열 → `bigint`) · `owner`(주소 소문자화) · `cid`(`opaqueId`, 100자 상한 —
`imageCid` 컬럼이 `VarChar(100)` 이다). 기존 파서와 같은 `ParseResult` 패턴이라 **실패해도
던지지 않는다** (던지면 커서가 멈춰 영구 정지가 된다).

### 4-3. `be/src/indexer/handlers/card-minted.ts` — 새 핸들러 (본체)

```text
① 멱등 — (chainId, tokenId) 로 이미 채워진 행이 있으면 끝
② 짚기 — chainId + txHash + tokenId IS NULL 로 행 하나
③ 대조 — row.imageCid === args.cid 아니면 **채우지 않고** warn
④ 기록 — updateMany({ where: { id, tokenId: null },
           data: { tokenId, logIndex, blockNumber, status: MINTED } })
```

- **②에서 못 찾으면 warn 만 남기고 지나간다.** `handleTransfer` 의 금액 FIFO 폴백 같은 추측
  경로를 **만들지 않는다** — 발행은 1인 1회라 "같은 금액이 둘 떠 있는" 모호함이 없고,
  `txHash` 는 워커가 브로드캐스트 전에 반드시 쓴다.
- **④가 멱등의 자물쇠다.** `where` 에 `tokenId: null` 이 실려 있어 재처리·replay 에서 대상이
  0건이 된다. 새 유니크 인덱스(마이그레이션)를 만들지 않는 이유는 §6.
- `status: MINTED` 를 여기서 쓴다 — 근거와 대안은 §7 열린 질문 2.

### 4-4. `be/src/indexer/handlers/index.ts` — 레지스트리 등록

`CardMinted: handleCardMinted`.

### 4-5. `be/src/reorg/reorg.service.ts` — 완료 기준 4의 **판단과 기록**

**`FLAG_TARGET` 에 등록하지 않고 `LOG_ONLY` 에 넣는다.**

| 안 | 판단 |
|---|---|
| `FLAG_TARGET` 에 새 갈래(`NFT_MINT`) 추가 | 🔴 **기각.** 표식을 쓸 칸이 `mintFailReason` 뿐인데, 그 칸이 채워지면 `NftRefundService` 가 그 행을 **환불하고 `imageCid` 를 비운다**(1인 1민팅 잠금 해제). 재조직 표식이 조용히 환불을 부르는 것은 -762 가 막아 둔 바로 그 사고다 |
| 손대지 않는다 (기본 갈래) | 경보는 나지만 메시지가 *"미매핑 이벤트 (누가 빠뜨렸다)"* 라 **사실과 다르다** |
| **`LOG_ONLY` 에 추가** ✅ | 경보는 그대로 나고 메시지가 *"사유 칸이 없는 도메인"* 이 된다. `EventSettled`·`EventCancelled`·`EventCreated` 와 같은 처지다 |

주석에 **왜 칸이 없는지**(위 🔴)를 적는다. 노출 자체는 `EventSettled` 등과 같은 이유로 거의
없다 — 인덱서 적재 경계와 재조직 감시 하한이 둘 다 `finalized` 라, 되돌릴 블록이 원장에 없다.

### 4-6. 테스트

| 파일 | 무엇을 막는가 |
|---|---|
| `handlers/args.spec.ts` (추가) | `cid` 100자 초과 · `tokenId` 비10진 · 주소 아님에서 **던지지 않고** 실패를 값으로 돌려주는지 |
| `handlers/card-minted.spec.ts` (신규) | 정상 기록 · `cid` 불일치 시 미기록 · 짝 없는 로그 · **두 번 실행해도 한 번만 반영**(멱등) |
| `clients/chain/adapters/rpc-chain.adapter.spec.ts` | `CardMinted` 조각이 선언돼 있고 topic0 가 ERC-20 `Transfer` 와 **겹치지 않는지** · ERC-721 `Transfer` 는 여전히 건너뛰는지(-714 회귀) |
| `test/nft-token-id.integration-spec.ts` (신규 e2e) | 목 체인에 `CardMinted` 주입 → `IndexerService.tick()` → 행에 `tokenId`·좌표·`MINTED` 가 박히는지 / **replay 를 한 번 더 돌려도 값이 그대로인지** |
| `test/reorg.integration-spec.ts` | 뒤집힌 블록의 `CardMinted` 가 **경보는 내되 `nft_mints` 를 한 칸도 안 건드리는지** |

### 4-7. 문서

- `be/src/clients/README.md` 의 PlayerCard 한 줄에 *"-757 이 `CardMinted` 를 읽는다"* 를 잇는다.
- ADR 본문은 고치지 않는다 (결정 당시의 기록이다). ADR-0015 §뒤따르는 결정의
  *"🔴 `Transfer` 충돌의 해결 방식 — BE 파트"* 가 닫혔다는 표시는 **결과 문서가 진다** (-756 과 같은 방식).

## 5. 검증 — 단계 → 확인 방법

| # | 단계 | 확인 방법 |
|---|---|---|
| 1 | 조각 추가로 부팅이 깨지지 않는다 | `pnpm --filter be test` 의 `rpc-chain.adapter.spec` (선언 ⊇ 이름 검사) |
| 2 | `CardMinted` 가 원장에 적재된다 | 신규 e2e — `chain_events` 에 `eventName='CardMinted'` 행 1건 |
| 3 | 행에 `tokenId`·`chainId`·`txHash`·`logIndex`·`blockNumber` 가 채워진다 | 신규 e2e — 다섯 칸 전부 assert (완료 기준 2) |
| 4 | 재처리해도 중복이 없다 | 신규 e2e — 같은 이벤트 2회 + replay 1회 → 값 불변 (완료 기준 3) |
| 5 | `cid` 가 어긋나면 기록하지 않는다 | `card-minted.spec` — `tokenId` 가 `null` 로 남고 warn |
| 6 | -714 의 ERC-721 건너뛰기가 그대로다 | `rpc-chain.adapter.spec` 회귀 |
| 7 | 재조직이 `nft_mints` 를 안 건드린다 | `reorg.integration-spec` (완료 기준 4) |
| 8 | 모듈 경계 | `pnpm depcruise` — 위반 0 |
| 9 | 전체 | `pnpm test` · `pnpm --filter be test:e2e` · **MR 직전 `pnpm lint` · `pnpm typecheck` 각 1회** |

## 6. 하지 않을 것

- **마이그레이션을 만들지 않는다.** `nft_mints` 에 좌표 유니크 인덱스를 새로 걸지 않는다 —
  멱등은 `where: { tokenId: null }` 이 이미 보장하고, 없는 문제에 스키마를 늘리지 않는다
  (CLAUDE.md §2-2). 대가: 서로 다른 두 로그가 같은 행을 노릴 때 DB 가 막지는 못한다. 실제로는
  `tokenId` 가 한 번 박히면 그 뒤 모든 시도가 0건이 되어 성립하지 않는다.
- **NFT 전용 확정 판정 서비스(`MintFinalityService` 같은 것)를 만들지 않는다.** 충전은 잔액이
  걸려 있어 확정 뒤에 반영하지만, 카드에는 되돌릴 잔액이 없다. 인덱서는 `finalized` 아래만 읽는다.
- **`handleTransfer`·-714 의 ERC-721 건너뛰기를 고치지 않는다.**
- **`NftChainSendWorker`·`NftRefundService`·`NftMintsService` 를 건드리지 않는다.** 워커가 직접
  쓰지 않는 것이 ADR-0002 · ADR-0014 §근거 4 다.
- **`resetProjections` 의 삭제 목록을 넓히지 않는다.** `nft_mints` 는 마일리지 차감·핀이 얽혀
  있어 replay 로 재구축할 수 없다 (ADR-0011).
- **FE·조회 API 를 손대지 않는다.** -764 의 응답은 이미 `tokenId`·`status` 를 내보내고 있다.
- **`Locked`(ERC-5192) 조각을 넣지 않는다.** 읽을 이유가 아직 없다.

## 7. 열린 질문 — 답을 받고 시작한다

> ✅ **2026-09-18 답을 받았다. 셋 다 권장안으로 간다** — ① **B 안(`CardMinted`)**,
> ② **`MINTED` 전이 포함**, ③ **`cid` 불일치는 채우지 않고 warn**. 아래 원문은 그대로 둔다.

1. **§3 의 A 안(ERC-721 `Transfer`) 과 B 안(`CardMinted`) 중 어느 쪽인가?**
   권장은 **B**. B 로 가면 티켓 완료 기준 1번이 *"별도 이름으로 적재"* 를 문자 그대로
   만족하지 않으므로, 결과 문서와 티켓 코멘트에 그 차이를 명시하겠다.

2. **`status` 를 `MINTED` 로 바꾸는 것을 이 티켓이 포함하는가?**
   티켓 완료 기준에는 **없다.** 그런데 `-761` 결과 문서와 `-762` 계획 §6 은 둘 다 *"`tokenId`·
   `MINTED` 는 -757 몫"* 이라고 적었고, 지금 코드에 `MINTED` 를 쓰는 자리가 **하나도 없어**
   빼면 발행이 영원히 안 끝난다. **포함을 권한다.** 빼는 쪽을 고르면 후속 티켓이 필요하다.

3. **`cid` 가 어긋난 로그를 어떻게 하나?** 권장: **채우지 않고 warn.** `handleTransfer` 가
   금액 불일치에서 하는 것과 같은 판단이다. (대안: `txHash` 만 믿고 채운다 — 대조 수단을
   버리는 것이라 권하지 않는다.)

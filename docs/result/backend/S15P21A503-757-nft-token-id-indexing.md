# S15P21A503-757 — PlayerCard 발행 로그로 tokenId 기록 (결과)

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-757](https://ssafy.atlassian.net/browse/S15P21A503-757) |
| 브랜치 | `feature/S15P21A503-757-nft-token-id-indexing` |
| 계획서 | [`docs/plan/backend/S15P21A503-757-nft-token-id-indexing.md`](../../plan/backend/S15P21A503-757-nft-token-id-indexing.md) |
| 상위 에픽 | [S15P21A503-698](https://ssafy.atlassian.net/browse/S15P21A503-698) — [DEV-블록체인] 카드 NFT 발행 |

**한 줄 결과**: 인덱서가 PlayerCard 의 **`CardMinted` 로그를 읽어** `nft_mints` 행에
`tokenId` 와 온체인 좌표를 채우고 상태를 `MINTED` 로 넘긴다. 발행 파이프라인의 **마지막
칸이 채워졌다** — 전송까지 끝난 카드가 이제 화면에서 완료로 보인다.

> ⚠️ **티켓 완료 기준 1번과 다르게 구현했다.** 티켓은 *"PlayerCard 주소의 `Transfer` 를 별도
> 이름으로 원장에 적재"* 라고 적었지만, **ERC-721 `Transfer` 대신 `CardMinted` 를 읽는다.**
> 근거와 사용자 승인 경위는 §1-2 에 있다.

---

## 0. 개념 정리 — 이 문서에 계속 나오는 말

| 말 | 뜻 |
|---|---|
| **인덱서(indexer)** | 체인 로그를 주기적으로(기본 3초) 읽어 원장에 적재하고 화면용 테이블을 갱신하는 백그라운드 서비스. `be/src/indexer/` |
| **원장(`chain_events`)** | 관측한 로그를 그대로 쌓는 불변 테이블. 프로젝션의 원본이다 |
| **프로젝션 핸들러** | 원장 한 줄을 도메인 테이블에 반영하는 순수 함수. **외부 네트워크 호출이 금지**돼 있다 |
| **`topic0`** | 로그의 첫 번째 topic. `keccak256(이벤트 시그니처)` 라 **이름·인자 타입이 같으면 값이 같다** |
| **ERC-721 `Transfer`** | NFT 발행·전송 로그. 시그니처가 ERC-20 과 같아 `topic0` 가 **겹친다** |
| **`CardMinted`** | PlayerCard 가 발행 때 따로 내는 로그. `(tokenId, owner, cid)` 를 싣는다 |
| **`cid`** | Pinata 에 핀된 이미지의 IPFS 주소. 사용자가 서명한 값이고 `nft_mints.imageCid` 에 그대로 있다 |
| **replay** | 원장을 처음부터 다시 흘려 프로젝션을 재구축하는 오프라인 작업 |
| **reorg(재조직)** | 체인이 이미 알려 준 블록을 갈아 치우는 일. 그 블록의 로그는 없던 것이 된다 |

## 1. 무엇이 문제였나

### 1-1. 발행 파이프라인의 마지막 칸이 비어 있었다

```text
업로드 → 관문(차감·핀) → 서명 → 릴레이어 전송 → [ 체인에 토큰 생성 ] → ???
 -758·-759      -760       -761        -761                        아무도 안 읽었다
```

- `nft_mints.tokenId` 가 **영원히 `NULL`** — 워커는 `txHash` 까지만 알고, `tokenId` 는 채굴돼야
  정해진다. 그 값을 쓰는 주체는 인덱서라는 것이 [ADR-0002](../../adr/0002-indexer-single-writer.md) ·
  [ADR-0014 §근거 4](../../adr/0014-nft-image-pin-on-mint.md) 다.
- `MINTED` 로 넘기는 코드가 **저장소에 한 줄도 없었다.** 성공한 발행이 `MINTING` 으로 남아
  [-764](https://ssafy.atlassian.net/browse/S15P21A503-764) 의 조회 API 가 `tokenId: null` 만
  돌려주고, 그것을 폴링하는 FE 화면이 끝나지 않았다.

### 1-2. 🔴 무엇을 읽을지에 갈림길이 있었다 — **`CardMinted` 를 골랐다**

컨트랙트는 발행 한 번에 로그를 둘 낸다. 티켓은 앞의 것을, [ADR-0015 §결정 5](../../adr/0015-player-card-contract.md) 는
뒤의 것을 가리켰다.

| | A. ERC-721 `Transfer` (티켓 문구) | **B. `CardMinted`** (채택) |
|---|---|---|
| `topic0` | 🔴 ERC-20 과 **같다** | 겹치지 않는다 |
| 어댑터 변경 | ERC-721 전용 `Interface` + topic 개수 라우팅 + 가짜 이름 부여 | **없다.** 조각 한 줄로 기존 `parseLog` 가 디코딩한다 |
| [-714](https://ssafy.atlassian.net/browse/S15P21A503-714) 의 방어 | 조건부로 **다시 연다** | 그대로 둔다 |
| 행 검증 | `txHash` 뿐 | `txHash` + **`cid` 대조** |

**채택 근거**

1. ADR-0015 §결정 5 가 *"`tokenId` 기록 경로를 위험한 파싱에서 떼어 놓는다"* 며 이 이벤트를
   **바로 이 목적으로** 만들었다. 티켓이 인용한 ADR-0014 §근거 4 는 `CardMinted` 가 생기기
   전의 문장이고, ADR-0015 가 그 의존을 끊겠다고 명시했다. 컨트랙트 주석도 같은 말을 한다
   (`PlayerCard.sol` §이벤트).
2. 핸들러는 외부 호출이 금지돼 `tokenURI()` 를 물을 수 없다. 로그에 실린 `cid` 가 *"이 토큰이
   정말 그 행의 것인가"* 를 답하는 **유일한 대조 수단**이다.
3. 변경 표면이 작다 (CLAUDE.md §2-2).

**대가** — PlayerCard 가 `CardMinted` 없이 발행되는 경로가 생기면 읽지 못한다. 지금은 없다
(`mintFor` 가 유일한 발행 경로이고 그 끝에서 반드시 emit 한다). §5-2 에 남겨 둔다.

> 이 선택은 **착수 전에 계획서 §3 으로 묻고 승인받았다.** 함께 확정한 것이 둘 더 있다 —
> `MINTED` 전이 포함, `cid` 불일치 시 기록하지 않고 warn.

## 2. 구조 — 무엇이 어디에 생겼나

### 2-1. 로그 한 줄이 지나는 길 (바뀐 지점에 ✏️)

```text
 PlayerCard 컨트랙트
   ├─ Transfer(0x0 → owner, tokenId)   ← 그대로 건너뛴다 (-714, 이 MR 이 손대지 않았다)
   ├─ Locked(tokenId)                  ← 조각 없음 → 무시
   └─ CardMinted(tokenId, owner, cid)
          │
          ▼
 RpcChainAdapter      ✏️ WATCHED_EVENTS 에 조각 한 줄 → parseLog 가 디코딩한다
          ▼
 IndexerService       (수정 없음) 원장 적재 → 핸들러 → 커서를 **한 트랜잭션**으로
          ├─ chain_events  ✏️ eventName='CardMinted' 로 한 줄
          └─ HANDLERS['CardMinted'] ✏️ handleCardMinted
                 │
                 ▼
          nft_mints  ✏️ tokenId · logIndex · blockNumber · status=MINTED
                        (chainId · txHash 는 워커가 이미 적어 둔 값 — 덮어쓰지 않는다)

 ReorgService         ✏️ LOG_ONLY 에 'CardMinted' — 경보만 낸다 (완료 기준 4의 판단)
```

### 2-2. 바뀐 파일

| 구분 | 파일 | 무엇을 |
|---|---|---|
| 코드 | [`be/src/clients/chain/watched-events.ts`](../../../be/src/clients/chain/watched-events.ts) | `PLAYER_CARD_EVENTS` · `PLAYER_CARD_EVENT_FRAGMENTS` 신설, `WATCHED_EVENT_NAMES` 확장 |
| 코드 | [`be/src/clients/chain/adapters/rpc-chain.adapter.ts`](../../../be/src/clients/chain/adapters/rpc-chain.adapter.ts) | `WATCHED_EVENTS` 에 조각 합류 (2줄) |
| 코드 | [`be/src/indexer/handlers/args.ts`](../../../be/src/indexer/handlers/args.ts) | `CardMintedArgs` · `parseCardMinted` |
| 코드 | **[`be/src/indexer/handlers/card-minted.ts`](../../../be/src/indexer/handlers/card-minted.ts)** | **신규 — 이 MR 의 본체** |
| 코드 | [`be/src/indexer/handlers/index.ts`](../../../be/src/indexer/handlers/index.ts) | 레지스트리 등록 + `resetProjections` 게이트 표에 한 줄 |
| 코드 | [`be/src/reorg/reorg.service.ts`](../../../be/src/reorg/reorg.service.ts) | `LOG_ONLY` 에 `CardMinted` + 근거 주석 |
| 테스트 | `handlers/card-minted.spec.ts` (신규) · `handlers/args.spec.ts` · `adapters/rpc-chain.adapter.spec.ts` | |
| 테스트 | `test/nft-card-minted.integration-spec.ts` (신규) · `test/reorg.integration-spec.ts` · `test/fixtures/chain-events.ts` · 그 적합성 스펙 | |
| 문서 | `be/src/clients/README.md` | 주소 설명에 -757 역할 추가 |

**마이그레이션이 없다.** 스키마를 한 칸도 늘리지 않았다 — 쓰는 칸이 전부
[-715](https://ssafy.atlassian.net/browse/S15P21A503-715) 와 -761 이 이미 만들어 둔 것이다.

## 3. 코드 — 파일별로 무엇을 왜

### 3-1. `watched-events.ts` — 조각 한 줄이 전부다

```ts
export const PLAYER_CARD_EVENT_FRAGMENTS = [
  'event CardMinted(uint256 indexed tokenId, address indexed owner, string cid)',
] as const;
```

⚠️ **`cid` 에 `indexed` 를 붙이면 안 된다.** 동적 타입을 indexed 로 두면 topic 에 원문이
아니라 **해시**가 실려 `imageCid` 와 대조할 수 없다. 컨트랙트가 그렇게 선언한 이유이고,
여기서 어긋나면 디코딩이 **조용히** 틀어진다.

이 파일에 ERC-721 `Transfer` 를 **넣지 않은 것**도 결정이다. 넣는 순간 공용 `Interface` 에
같은 `topic0` 조각이 둘이 되어 `parseLog` 가 어느 쪽을 고를지 알 수 없다.

### 3-2. `card-minted.ts` — 짚고, 대조하고, 채운다

```text
① 멱등   (chainId, tokenId) 로 이미 채워진 행이 있으면 끝
② 짚기   chainId + txHash + tokenId IS NULL 로 행 하나
③ 대조   row.imageCid === args.cid 아니면 채우지 않고 warn
④ 기록   updateMany({ where: { id, tokenId: null }, data: { tokenId, logIndex, blockNumber, status: MINTED } })
```

**② 가 성립하는 이유** — `-761` 워커가 **브로드캐스트 전에** `chainId`·`txHash` 를 쓴다.
그래서 채굴된 발행에는 반드시 짝이 되는 행이 있다. `handleTransfer` 가 가진 **금액 FIFO
폴백 같은 추측 경로를 두지 않았다** — 발행은 사용자당 1회라 *"같은 값의 요청이 둘 떠 있어
어느 쪽인지 모르는"* 모호함 자체가 없다.

**③ 이 필요한 이유** — 로그의 `cid` 와 행의 `imageCid` 는 같은 서명(`MintCard`)에서 나온
값이라 어긋날 수 없다. 어긋났다면 짚기가 틀린 것이고, 그때 `tokenId` 를 박으면 **남의 카드가
남의 행에 붙는다.** 비어 있는 편이 낫다 — `handleTransfer` 가 민팅 금액 불일치에서 하는
판단과 같다. ⚠️ 되돌려진 행은 여기서 자연히 걸러진다(`revert` 가 `imageCid` 를 비운다).

**④ 에 `chainId`·`txHash` 가 없는 것**도 의도다. 조회 조건으로 쓴 칸을 같은 값으로 덮어쓰는
셈이라, 나중에 조회 조건만 바뀌면 기록이 조용히 어긋난다.

**`MINTED` 전이가 환불 경로도 닫는다.** `NftMintsService.revert` 가 `status === MINTING` 인
행만 되돌리므로, 여기를 지난 행은 유기 회수·환불의 대상이 아니다.

### 3-3. 확정 판정 서비스를 만들지 않았다 — 충전과 다른 점

충전은 관측(`handleTransfer`)과 확정(`MintFinalityService`)을 나눈다. **되돌릴 수 없는 잔액이
걸려 있기 때문**이다. 카드에는 그런 것이 없고, 인덱서는 `finalized` 아래만 읽으므로
([-509](https://ssafy.atlassian.net/browse/S15P21A503-509)) 관측과 확정을 나눌 이유가 없다.
나누면 폴링 서비스 · 스케줄러 · 대기 상태가 늘어나는데 얻는 것이 없다 (CLAUDE.md §2-2).

### 3-4. reorg — **`FLAG_TARGET` 에 등록하지 않았다** (완료 기준 4)

티켓이 *"판단해 기록한다"* 라고 한 항목이다. 결론은 **`LOG_ONLY`** 이고, 근거는 표식을 쓸 칸이
없다는 것이다.

| 안 | 판단 |
|---|---|
| `FLAG_TARGET` 에 새 갈래 추가 | 🔴 **기각.** `nft_mints` 에서 사유를 쓸 칸은 `mintFailReason` 뿐인데 **그 칸은 표식이 아니라 방아쇠**다 — 채워지면 `NftRefundService` 가 마일리지를 돌려주고 `imageCid` 를 비워 **1인 1민팅 잠금까지 푼다.** 카드가 살아 있을 수도 있는데 그 되돌림에는 근거가 없다 |
| 손대지 않는다 | 경보는 나지만 메시지가 *"미매핑 이벤트(누가 빠뜨렸다)"* 라 사실과 다르다 |
| **`LOG_ONLY` 추가** ✅ | 메시지가 *"사유 칸이 없는 도메인"* 이 된다. `EventSettled` 등과 같은 처지다 |

노출 자체는 정산·생성과 같은 이유로 거의 없다 — 인덱서 적재 경계와 재조직 감시 하한이 둘 다
`finalized` 라 되돌릴 블록이 원장에 없다.

### 3-5. 테스트 — 픽스처가 실제 로그와 같은 모양임을 그대로 잇는다

`chain-events.ts` 에 `cardMinted()` 픽스처와 `PLAYER_CARD_ADDRESS` 를 더했다. 기존 적합성
스펙이 **픽스처를 raw log 로 인코딩했다가 어댑터와 같은 경로로 디코딩해** 원본과 비교하므로,
조각이 컨트랙트와 어긋나면 여기서 깨진다.

⚠️ **ERC-721 `Transfer` 픽스처는 만들지 않았다.** 목으로는 흐르는데 실체인에서는 어댑터가
건너뛰는 경로가 생기기 때문이다.

**기존 가드 둘이 실제로 잡았다** — 이벤트를 늘리자 (1) *"감시 목록과 픽스처 개수가 같다"* 와
(2) *"시나리오 재생이 전 이벤트를 덮는다"* 가 빨간불이 됐다. (1)은 픽스처를 만들어 풀었고,
(2)는 `NOT_IN_SCENARIOS` 에 이유를 적어 **명시적으로** 비켜 가게 했다 — 목록을 지우면 다음
이벤트가 조용히 빠진다.

## 4. 검증 결과 — 실제로 돌린 것

| 명령 | 결과 |
|---|---|
| `pnpm --filter be test` (단위 전체) | ✅ 81 suites / **1791 tests** 통과 |
| `pnpm --filter be test:e2e` | ✅ 52 suites / **1024 tests** 통과 · 44 skipped (§5-1) |
| `pnpm depcruise` | ✅ 413 modules · 위반 0 |
| `pnpm lint` | ✅ 통과 |
| `pnpm typecheck` | ✅ be · fe · contracts · shared 전부 통과 |

> ⚠️ **`pnpm lint` 는 두 번 돌렸다.** 첫 실행이 새 스펙 3건(prettier 2 · `no-unsafe-member-access` 1)을
> 잡아 고친 뒤 확인했다. *"MR 직전 한 번"* 규칙의 취지(작업 중 반복 실행 금지)는 지켰다.

**새로 추가한 검증**

| 스펙 | 무엇을 막는가 |
|---|---|
| `card-minted.spec` — 정상 기록 | `updateMany` 의 `where` 에 `tokenId: null` 이 빠지는 것 (멱등 자물쇠) |
| `card-minted.spec` — `chainId`·`txHash` 미포함 | 워커가 적어 둔 식별자를 핸들러가 덮어쓰는 것 |
| `card-minted.spec` — `cid` 불일치 · `imageCid` 없음 | **남의 행에 `tokenId` 를 박는 것** |
| `card-minted.spec` — 파싱 실패에 던지지 않음 | 커서가 멈춰 같은 범위를 영원히 다시 읽는 영구 정지 |
| `card-minted.spec` — `select` 에 `Bytes` 없음 | 로그 한 건마다 수 MB 이미지가 메모리에 올라오는 것 |
| `args.spec` — `cid` 100자 초과·빈 값·비10진 `tokenId` | `VarChar(100)` 을 넘는 값이 DB 까지 가는 것 |
| `rpc-chain.adapter.spec` — `CardMinted` topic0 고정 + `Transfer` 와 다름 | **겹침을 피하려던 설계가 조용히 무너지는 것** |
| `rpc-chain.adapter.spec` — 커밋된 `PlayerCard.json` 과 대조 | 컨트랙트가 바뀌었는데 백엔드가 모르는 상태 |
| `nft-card-minted.integration-spec` — 다섯 칸 · `MINTED` | 완료 기준 2 |
| `nft-card-minted.integration-spec` — 재틱 · replay ×2 | 완료 기준 3 (멱등) |
| `nft-card-minted.integration-spec` — 짚기 실패에도 원장·커서 전진 | 프로젝션 실패가 인덱싱을 멈추는 것 |
| `reorg.integration-spec` — 뒤집힌 `CardMinted` | **환불 방아쇠(`mintFailReason`)가 당겨지는 것** · 경보 2건 |

## 5. 아직 안 끝난 것 · 남은 위험

### 5-1. 실제 Amoy 로그로는 확인하지 못했다

로컬은 `CHAIN_ADAPTER=mock` 이고 rpc 로 띄우려면 Amoy 자격이 필요하다. `CHAIN_E2E_*` 미설정
스펙 3개(44 tests)는 **원래부터 skip** 되는 기존 상태다. 여기서 확인한 것은 *"컨트랙트 ABI 와
같은 조각으로 인코딩·디코딩이 왕복하고, 목 체인 위에서 행이 채워진다"* 까지다.
[-756 §5-1](./S15P21A503-756-indexer-player-card-address.md) 이 남긴
*"세 번째 주소로 로그가 실제로 들어오는지"* 는 **여전히 열려 있다** — 실제 발행을 한 번
태워 봐야 닫힌다.

### 5-2. `CardMinted` 가 없으면 못 읽는다 — §1-2 선택의 대가

ERC-721 `Transfer` 는 계속 건너뛴다. 컨트랙트가 `CardMinted` 를 내지 않는 경로로 발행하면
`tokenId` 가 비게 된다. 지금 그런 경로는 없지만(`mintFor` 하나뿐), **PlayerCard 를 재배포하며
이벤트를 건드리면 여기가 먼저 깨진다.** `rpc-chain.adapter.spec` 의 ABI 대조가 그 변경을
잡는다 — ⚠️ 단, 컨트랙트만 바뀐 커밋에서는 be-ci 가 깨어나지 않는다(그 스펙 주석의 구멍 E).

### 5-3. `logIndex` 는 `CardMinted` 의 것이다

한 발행이 로그를 셋 낸다(`Transfer` · `Locked` · `CardMinted`). 행에 남는 좌표는 **우리가
투영한 로그의 좌표**이므로 `Transfer` 의 것과 다르다. 폴리곤스캔에서 같은 트랜잭션을 볼 때
`logIndex` 가 어긋나 보일 수 있다 — `txHash` 는 같다.

### 5-4. `nft_mints` 에 좌표 유니크 인덱스가 없다

멱등은 `where: { tokenId: null }` 과 `(chainId, tokenId)` 선검사가 지킨다(충전 원장이 DB
유니크로 지키는 것과 다른 방식이다). **서로 다른 두 로그가 같은 행을 노리는 상황을 DB 가
막지는 못한다.** 실제로는 `tokenId` 가 한 번 박히면 그 뒤 시도가 전부 0건이라 성립하지
않지만, 방어선이 코드 쪽에 있다는 사실은 적어 둔다.

### 5-5. 이 티켓이 닫은 인계 항목

[ADR-0015](../../adr/0015-player-card-contract.md) §결과의 🔴 *"인덱서의 `Transfer` 가 겹친다 —
BE 파트에 인계한다"* 는 **-714(가려내기) + -757(대체 경로)로 닫혔다.** §뒤따르는 결정의
*"위 🔴 `Transfer` 충돌의 해결 방식 — BE 파트"* 도 같다. ADR 본문은 결정 당시의 기록이라
고치지 않았다 — 닫혔다는 표시는 이 문서가 진다 (-756 과 같은 방식).

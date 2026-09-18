# S15P21A503-761 — NFT 체인 전송 워커 구현

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-761](https://ssafy.atlassian.net/browse/S15P21A503-761) |
| 제목 | [BE] NFT 체인 전송 워커 구현 |
| 브랜치 | `feature/S15P21A503-761-nft-chain-send-worker` |
| 담당 | 이예준 |
| 상위 에픽 | [S15P21A503-698](https://ssafy.atlassian.net/browse/S15P21A503-698) — [DEV-블록체인] 카드 NFT 발행 |
| 스토리 포인트 | 5 (🔴 아래 §3-0 의 범위 확대로 실질 8 에 가깝다) |

**완료 기준** (티켓 원문)

1. `imageCid` 가 채워진 행만 전송 대상으로 집는다
2. 서명 바이트를 저장한 뒤 브로드캐스트하고, 재전송은 같은 바이트를 다시 보낸다
3. 사용자 EIP-712 서명(`MintCard`)을 검증해 릴레이어가 대납한다
4. 전송 결과를 상태에 남기고 이미 보낸 행을 다시 보내지 않는다

---

## 1. 왜 이 작업이 필요한가

[-760](https://ssafy.atlassian.net/browse/S15P21A503-760) 이 만든 민팅 API 는 **관문 통과까지**다.
`POST /users/:userId/nft-mints/:mintId/mint` 는 이미지를 Pinata 에 올리고, 마일리지를 차감하고,
`imageCid` 를 적어 1인 1민팅을 잠근 뒤 **`cid` 를 돌려주고 끝난다.** 체인에는 아무것도 가지 않는다.

그 자리에서 끝낼 수 없었던 이유가 [ADR-0015 §결정 4](../../adr/0015-player-card-contract.md) 에 있다 —
**사용자가 서명하는 `MintCard` 구조체 안에 `cid` 가 들어 있는데, 그 값은 업로드가 끝나야 존재한다.**

```text
업로드 → cid 확정 → 사용자가 cid 에 서명 → 릴레이어가 대납 전송
         ↑ -760 이 여기까지                  ↑ 이 티켓
```

그래서 발행은 두 단계다. 지금 저장소 상태는 **1단계만 있고 2단계가 통째로 비어 있다.**
사용자가 민팅을 눌러 마일리지 1,000 MLG 를 내고 이미지를 IPFS 에 영구히 올렸는데,
**NFT 는 영원히 만들어지지 않는다.** 이 티켓이 그 구멍을 메운다.

## 2. 현재 상태 — 무엇이 있고 무엇이 없는가

### 2-1. 있는 것

| 것 | 위치 | 상태 |
|---|---|---|
| `PlayerCard.mintFor` | [`contracts/contracts/PlayerCard.sol:260`](../../../contracts/contracts/PlayerCard.sol) | 구현·테스트 완료 ([-700](https://ssafy.atlassian.net/browse/S15P21A503-700)) |
| 로컬 배포 | [`contracts/scripts/deploy-local.ts`](../../../contracts/scripts/deploy-local.ts) | `PlayerCard` 포함 ([-703](https://ssafy.atlassian.net/browse/S15P21A503-703)) |
| EIP-712 타입·도메인 | [`packages/shared/src/eip712.ts:242`](../../../packages/shared/src/eip712.ts) | `MINT_CARD_EIP712_TYPES` · `buildPlayerCardEip712Domain` · `issueNonce` 전부 있다 |
| 관문 통과 행 | `nft_mints` `status='MINTING'` · `imageCid` 채움 | [-760](https://ssafy.atlassian.net/browse/S15P21A503-760) 이 만든다 |
| 릴레이어 직렬화 큐 | [`rpc-relayer-tx.adapter.ts:99-129`](../../../be/src/clients/chain/adapters/rpc-relayer-tx.adapter.ts) | `NonceManager` 하나 + 프로미스 체인 |
| 서명 → 저장 → 브로드캐스트 선례 | [`charge-mint.worker.ts`](../../../be/src/modules/point-transactions/charge-mint.worker.ts) | `AdminTxPort.signMint` / `broadcast` 분리 |

### 2-2. 🔴 없는 것 — 티켓 설명에 안 적힌 세 가지

조사하면서 나온 것이고, 이것들 때문에 이 티켓의 실질 범위가 SP 5 보다 크다.

**① 사용자 서명을 받는 경로가 어느 티켓에도 없다.**

[`nft-mints.controller.ts`](../../../be/src/modules/nft/nft-mints.controller.ts) 에 있는 것은
`@Post(':mintId/mint')` 하나이고 **body 가 없다.** FE [-767](https://ssafy.atlassian.net/browse/S15P21A503-767)
의 완료 기준은 *"민팅을 누르면 지갑으로 EIP-712 서명(MintCard)을 받아 **보낸다**"* 인데 **보낼 곳이 없다.**

**② `nft_mints` 에 서명을 담을 컬럼이 없다.**

[`schema.prisma`](../../../be/prisma/schema.prisma) 의 `NftMint` 에는 `signature`·`nonce`·`deadline`
이 없고, 재전송용 `mintRawTx`·`mintAttempts` 도 없다. `chainId`·`txHash` 는 있지만 주석이
*"인덱서가 채운다"* 로 돼 있다.

**③ BE 가 `PlayerCard` 주소를 모른다.**

[`env.schema.ts`](../../../be/src/common/config/env.schema.ts) 에 `CHAIN_MARKET_ADDRESS` ·
`CHAIN_POINT_TOKEN_ADDRESS` 는 있는데 **`CHAIN_PLAYER_CARD_ADDRESS` 가 없다.** 그리고
`RpcRelayerTxAdapter` 의 생성자는 `marketAddress` **하나만** 받아 `Contract` 를 하나만 만든다
([`:129-160`](../../../be/src/clients/chain/adapters/rpc-relayer-tx.adapter.ts)).

> 📌 [-756](https://ssafy.atlassian.net/browse/S15P21A503-756)(PlayerCard 를 인덱서 감시 주소에 추가)
> 도 같은 env 값을 필요로 한다. **이 티켓이 먼저 정의하고 -756 이 재사용한다.** -756 은
> [-704](https://ssafy.atlassian.net/browse/S15P21A503-704)(Amoy 재배포, 이정태 진행 중)에 막혀
> 있지만, 이 티켓은 로컬 배포 주소로 진행할 수 있으므로 **막히지 않는다.**

## 3. 무엇을 할 것인가

### 3-0. 사용자와 확정한 결정 세 가지

작업 착수 전에 물어 확정했다. 근거를 남긴다.

| 갈림길 | 선택 | 근거 |
|---|---|---|
| 재전송 방식 | **rawTx 저장 (ADR-0015 §결정 6 그대로)** | 아래 §4-1 |
| 서명 수신 경로 | **이 티켓에 포함** | 워커가 읽을 데이터를 만드는 일이라 같은 MR 에 있는 것이 자연스럽고, FE -767 이 기다리는 계약이 여기서 확정된다 |
| 서명 미제출 유기 행 | **[-762](https://ssafy.atlassian.net/browse/S15P21A503-762) 가 회수** | 이 티켓은 만들지 않는다 (§6) |

### 3-1. 스키마 — `NftMint` 에 컬럼 6개 추가

`be/prisma/schema.prisma`

```prisma
/// 사용자 EIP-712 `MintCard` 서명 65바이트 (`0x` + 130 hex).
/// 🔴 이 값이 채워져야 전송 대상이 된다. 릴레이어는 이것을 **바꿀 수 없다** —
/// 바꾸면 컨트랙트가 복원한 서명자가 달라져 `InvalidSignature` 로 되돌아온다.
mintSignature     String?   @db.VarChar(132)
/// 서명에 들어간 EIP-712 논스 (uint256 10진 문자열).
/// ⚠️ 트랜잭션 순번을 뜻하는 **계정 논스와 다른 것이다.** 컨트랙트의 `_usedNonces` 가 본다.
signatureNonce    String?   @db.VarChar(78)
/// 서명 만료 시각. 컨트랙트에는 unix 초로 넘어간다.
signatureDeadline DateTime? @db.Timestamptz(3)

/// 릴레이어가 서명한 트랜잭션 원본 바이트.
/// 🔴 **NULL 여부가 곧 전송 단계다** — `charge-mint.worker.ts` 의 `mintRawTx` 와 같은 규약.
mintRawTx         String?
/// 재브로드캐스트 시도 횟수. 상한을 넘기면 더 보내지 않는다.
mintAttempts      Int       @default(0)
/// 전송 실패 사유. 🔴 채워지면 전송 루프에서 빠지고 -762 의 환불 대상이 된다.
mintFailReason    String?   @db.VarChar(200)
```

기존 `chainId`·`txHash` 주석도 고친다 — *"인덱서가 채운다"* 였는데 이제 **워커가 서명 시점에
먼저 쓴다**(`charge-mint.worker.ts` 와 같다). `logIndex`·`blockNumber`·`tokenId` 는 그대로
인덱서([-757](https://ssafy.atlassian.net/browse/S15P21A503-757)) 몫이다.

마이그레이션: `pnpm migrate` 로 생성. 부분 유니크 인덱스를 손대지 않으므로 손으로 붙일 SQL 은 없다.

### 3-2. 새 상태값을 만들지 않는다

`NFT_MINT_STATUSES` 는 그대로 6개다. 관문을 지난 행은 이미 `MINTING` 이고, 그 안의 단계는
**컬럼의 NULL 여부로 읽는다** — `charge-mint.worker.ts` 가 `mintRawTx` 하나로 작업 상태를
대신한 것과 같은 판단이다.

| `mintSignature` | `mintRawTx` | `mintFailReason` | 뜻 | 누가 집나 |
|---|---|---|---|---|
| NULL | NULL | NULL | 서명 대기 (사용자가 지갑 앞에 있다) | 아무도 — -762 가 유기 판정 |
| 값 | NULL | NULL | 서명 받음. 아직 안 보냈다 | **2차 통과** (신규 서명·전송) |
| 값 | 값 | NULL | 보냈다. 채굴은 모른다 | **1차 통과** (재브로드캐스트) |
| 값 | — | 값 | 확정 실패 | **-762** (환불) |

### 3-3. 서명 수신 API

`be/src/modules/nft/nft-mints.controller.ts` — `@Post(':mintId/signature')` 추가
`be/src/modules/nft/dto/submit-mint-signature.request.dto.ts` — 신규

```jsonc
// POST /api/v1/users/{userId}/nft-mints/{mintId}/signature   → 200
{ "nonce": "12345678901234567890", "deadline": "2026-09-18T07:30:00.000Z", "signature": "0x…" }
```

**201 이 아니라 200 이다** — 리소스를 만들지 않고 기존 행을 갱신한다
([api_convention §2](../../api_convention.md)). `204` 도 쓰지 않는다: 전역
`ResponseInterceptor` 가 모든 응답에 봉투를 씌우는 구조라 본문 없는 응답이 §3 계약과 어긋난다.
갱신된 현재 상태를 그대로 돌려준다.

`deadline` 요청 값은 **UTC 오프셋이 필수**다(api_convention §5) — 없으면 서버가 자기 시간대로
해석해 마감이 흔들린다. DTO 검증에서 막는다.

`nft-mints.service.ts` 에 `submitSignature()` 추가. 검사 순서와 상태 코드
(api_convention §2 의 *"리소스 상태 때문이면 409, 요청 값 자체가 규칙 위반이면 422"*):

| # | 검사 | 실패 시 | 에러 코드 |
|---|---|---|---|
| 1 | 행이 존재하고 본인 것인가 | **404** | `NOT_FOUND` |
| 2 | `status === 'MINTING'` 이고 `imageCid !== null` | **409** | `NFT_MINT_NOT_READY` (기존) |
| 3 | `mintSignature === null` (덮어쓰기 금지) | **409** | `NFT_MINT_NOT_READY` (기존) |
| 4 | `deadline` 이 `RELAYER_EXPIRY_MARGIN_SECONDS` 여유를 두고 미래인가 | **422** | `NFT_MINT_SIGNATURE_EXPIRED` (신규) |
| 5 | 🔴 서명을 복원해 `user.walletAddress` 와 대조 (완료 기준 3) | **422** | `NFT_MINT_SIGNATURE_INVALID` (신규) |
| 6 | `updateMany` 로 세 칸 기록 (`where` 에 `mintSignature: null` — 동시 제출 경합을 DB 에 맡긴다) | 0행이면 409 | `NFT_MINT_NOT_READY` |

1 은 **없는 행과 남의 행을 구분하지 않는다** — 기존 `loadForMint` 와 같은 규약이고, 남의 발행
존재 여부를 흘리지 않기 위해서다.

신규 에러 코드 둘은 **`be/src/common/errors/codes.ts` 에만 넣는다.**
[api_convention §9-1](../../api_convention.md) 이 *"에러 코드를 공유 패키지로 올리지 않는다"* 를
근거와 함께 닫아 두었고, `fe/src/app/types.ts` 에 맞춰 적을 대상은 **공통 코드뿐**이다(§9-2).
도메인 코드를 FE 가 모르면 폴백 문구가 나간다 — *"사고가 아니라 열화"*. 실제로 `NFT_` 로
시작하는 기존 코드 셋도 FE 에 없다.

⑤ 는 `ethers.verifyTypedData` + `buildPlayerCardEip712Domain(chainId, playerCardAddress)` +
`MINT_CARD_EIP712_TYPES` 로 한다. **컨트랙트도 같은 검사를 하므로 중복이지만, 여기서 막으면
잘못된 서명 때문에 릴레이어 가스를 태우지 않는다.**

### 3-4. 포트 — `RelayerTxPort` 에 서명·브로드캐스트 분리 추가

`be/src/clients/chain/relayer-tx.port.ts`

```ts
export interface MintCardParam {
  owner: string;      // 카드를 받을 주소 = 서명자
  cid: string;        // `ipfs://` 접두사 없이
  nonce: string;      // EIP-712 비트맵 논스 (10진 문자열)
  deadline: Date;
  signature: string;
}

export interface RelayerTxPort {
  // … 기존 placeBetBatch · claimFor · withdrawFor · getTransactionReceipt

  /** `mintFor` 를 **서명만** 한다. 체인에는 아무것도 가지 않는다. */
  signMintCard(param: MintCardParam): Promise<SignedTx>;
  /** 이미 서명된 바이트를 보낸다. 논스를 소비하지 않으므로 직렬화 큐에 서지 않는다. */
  broadcast(rawTx: string): Promise<void>;
}
```

`SignedTx` 는 `admin-tx.port.ts` 의 것을 그대로 쓴다 — 이 파일은 이미 `SentTx` 를 그쪽에서
가져오고 있어 새 의존이 아니다.

### 3-5. 어댑터

`rpc-relayer-tx.adapter.ts`
- 생성자에 `playerCardAddress?: string` 추가 → `PlayerCard` 용 두 번째 `Contract` 를 **같은 `signer` 로** 만든다 (`NonceManager` 를 둘로 만들면 같은 계정에 논스를 각자 배정한다 — `rpc-admin-tx.adapter.ts:227` 의 같은 판단)
- `PLAYER_CARD_RELAYER_FUNCTIONS = ['function mintFor(address owner, string cid, uint256 nonce, uint64 deadline, bytes signature) returns (uint256)']`
- `signMintCard()` → `enqueue(() => this.signMintCardNow(...))`. 본문은 `rpc-admin-tx.adapter.ts:309-335` 의 `signMintNow` 와 같은 순서 — `getNonce('pending')` → `increment()` → `populateTransaction` → `signTransaction` → `Transaction.from(rawTx)` 으로 해시 확정
- `broadcast()` → `this.provider.broadcastTransaction(rawTx)`. **`enqueue` 를 타지 않는다**
- `playerCardAddress` 가 없으면 `signMintCard` 가 `RelayerTxError('REVERTED', …)` 로 즉시 거절

`mock-relayer-tx.adapter.ts` — 결정적인 가짜 `SignedTx` 를 돌려준다. `broadcast` 는 no-op.

`relayer-tx.module.ts` — `CHAIN_PLAYER_CARD_ADDRESS` 를 읽어 넘긴다.

### 3-6. env

`be/src/common/config/env.schema.ts`

| 키 | 기본값 | 용도 |
|---|---|---|
| `CHAIN_PLAYER_CARD_ADDRESS` | (없음, optional) | PlayerCard 주소 |
| `NFT_SEND_POLL_MS` | `3000` | 전송 폴링 주기 |
| `NFT_RESEND_AFTER_MINUTES` | `3` | 재브로드캐스트 임계 |
| `NFT_SEND_MAX_ATTEMPTS` | `5` | 재브로드캐스트 상한 |

🔴 `.refine` 로 **`CHAIN_ADAPTER=rpc` 면 `CHAIN_PLAYER_CARD_ADDRESS` 필수**. 그리고 마켓·토큰
주소와 **서로 달라야 한다** — 기존 두 주소 비교 refine 과 같은 이유다(잘못 배선하면 전송이
엉뚱한 컨트랙트로 간다).

### 3-7. 워커·스케줄러

`be/src/modules/nft/nft-chain-send.worker.ts` (신규)
`be/src/modules/nft/nft-chain-send.scheduler.ts` (신규)

`ChargeMintWorker` 의 구조를 그대로 따른다 — **1차(재브로드캐스트)가 2차(신규 서명)보다 먼저**다.

```text
runOnce()
 ├ ① rebroadcastSigned()   status=MINTING · mintRawTx≠NULL · mintFailReason=NULL
 │                          · updatedAt ≤ now−N분 · mintAttempts < 상한
 │                          → countAttempt() → broadcast(같은 바이트)
 └ ② signAndSend()         결과 불명이 하나라도 나오면 건너뛴다 (blocked)
                            status=MINTING · imageCid≠NULL · mintSignature≠NULL
                            · mintRawTx=NULL · txHash=NULL · mintFailReason=NULL
                            → signMintCard() → 🔴 UPDATE(chainId·txHash·mintRawTx·mintAttempts=1)
                            → broadcast()
```

`nft.module.ts` — `RelayerTxModule` 을 imports 에 추가하고 워커·스케줄러를 providers 에 등록한다.
🔴 **`PrismaModule` 은 이미 들어 있다** — [-760](https://ssafy.atlassian.net/browse/S15P21A503-760)
에서 이걸 빠뜨려 앱이 부팅조차 못 했고 e2e 가 그것을 잡았다. 같은 실수를 반복하지 않는다.

### 3-8. 📝 구현 중 드러난 것 — 서명 문서를 서버가 내려줘야 한다

계획서를 쓸 때 빠뜨린 것이 하나 있다. **FE 가 무엇으로 서명해야 하는지 알 방법이 없다.**

EIP-712 서명에는 도메인(`name`·`version`·`chainId`·`verifyingContract`)과 타입 정의가 필요한데,
`verifyingContract` 는 `CHAIN_PLAYER_CARD_ADDRESS` 이고 그 값은 **서버만 안다.** FE 가 따로
들고 있게 하면 주소가 두 곳에 살게 되고, 배포로 주소가 바뀌면 조용히 어긋난다.

저장소에는 이미 답이 있다 — 베팅·수령·인출이 **`intents` 엔드포인트로 서명 문서를 내려준다.**
발행에는 그 자리가 이미 있다: `POST :mintId/mint` 가 `cid` 를 확정하는 호출이고,
**`cid` 가 없으면 서명 문서를 만들 수 없으므로 그보다 먼저일 수도 없다.**

그래서 `MintNftResponseDto` 에 `signingPayload` 를 더했다.

| | 계획 | 실제 |
|---|---|---|
| 서명 문서 | (없음 — FE 가 알아서) | `POST :mintId/mint` 응답에 포함 |
| `nonce`·`deadline` | FE 가 정한다 | **서버가 발급한다** (10분, `MINT_SIGNATURE_TTL_SECONDS`) |
| 검증 코드 위치 | 서비스 안에 인라인 | `mint-card-signature.ts` 로 분리 (`claim-signature.ts` 와 같은 모양) |

**서버가 논스·마감을 정하는 것이 §7-2 의 열린 질문을 닫는다.** 클라이언트가 정하면 마감을
몇 시간으로 늘려 서명이 오래 살아 있게 만들 수 있다. 발급한 값을 **저장하지는 않는다** —
사용자가 서명과 함께 되돌려주고 서버가 그 값으로 검증한다(인출과 같은 방식).

`CHAIN_PLAYER_CARD_ADDRESS` 가 없는 mock 환경에서는 `MOCK_PLAYER_CARD_ADDRESS`
(`0x…0761`) 자리표시자를 쓴다 — `claim-signature.ts` 의 같은 규약이고, `rpc` 모드에서는
env 검증이 진짜 주소를 강제하므로 실제 체인에 가짜 주소로 붙을 수 없다.

### 3-9. 📝 새 env 필수 조건이 기존 픽스처를 깼다

`CHAIN_ADAPTER=rpc` 면 `CHAIN_PLAYER_CARD_ADDRESS` 가 필수가 되면서, 유효한 rpc 환경을
만들던 **기존 스펙 5개**가 전부 실패했다. 의도한 결과라 픽스처에 값을 더했다.

```text
be/src/clients/chain/admin-tx.module.spec.ts
be/src/clients/chain/chain.module.spec.ts
be/src/clients/chain/relayer-tx.module.spec.ts
be/src/common/config/env.schema.spec.ts
be/test/reconcile.integration-spec.ts
```

포트에 메서드 둘이 늘면서 `claims.service.spec.ts` · `withdrawals.service.spec.ts` 의
`FakeRelayer` 도 스텁 둘을 얻었다. **불리면 던지게 해 뒀다** — 그 자체가 *"이 서비스가
부르면 안 되는 것을 불렀다"* 는 신호다.

## 4. 함정과 대응

### 4-1. 🔴 왜 rawTx 를 저장해야 하는가 — "그냥 다시 호출하면 되지 않나"

처음에 *"`PlayerCard` 에는 `NonceAlreadyUsed`·`CardAlreadyMinted` 가드가 있으니
(`PlayerCard.sol:120,126`) 같은 사용자 서명으로 다시 호출해도 이중 민팅이 안 된다.
`withdrawFor` 처럼 한 방 호출로 끝내면 어댑터를 안 건드려도 된다"* 고 생각했다. **틀렸다.**

```text
① 전송 → 타임아웃 (CHAIN_UNREACHABLE — 갔는지 모른다)
② 다음 틱이 같은 사용자 서명으로 재호출
③ 그런데 ① 이 실제로는 채굴돼 있었다
④ → revert NonceAlreadyUsed
⑤ → classifyEthersError 가 REVERTED 로 분류
⑥ → REVERTED 는 FAIL_LEDGER_ON 에 있다 (-762 의 환불 조건)
⑦ 🔴 성공한 민팅을 환불하고 imageCid 를 비운다 — 그 사용자는 NFT 를 가진 채 다시 발행할 수 있다
```

**같은 rawTx 를 재브로드캐스트하면 계정 논스가 같아 두 번 채굴될 수 없다.** 그래서 ③ 이 일어나도
②는 새 트랜잭션이 아니라 같은 트랜잭션이고, ④~⑦ 이 성립하지 않는다.
`charge-mint.worker.ts` 의 `FAIL_LEDGER_ON` 주석이 같은 이유를 이미 적어 두었다.

### 4-2. 🔴 릴레이어 논스가 막히면 수령·인출도 같이 밀린다

`ChargeMintWorker` 의 `blocked` 는 **관리자** 계정을 보호하는 장치다. 이쪽은 릴레이어 계정이고,
그 계정은 배치 베팅·수령·인출도 쓴다. 막힌 논스 뒤에 새 서명을 쌓지 않는 것은 동일하게 옳지만,
**반대 방향의 영향이 새로 생긴다** — 민팅 전송이 논스를 물고 있으면 수령·인출 응답이 밀린다.

대응: 새 장치를 만들지 않는다. 어댑터의 `enqueue` 프로미스 체인이 이미 그 셋을 한 줄로 세우고
있고([`:99-129`](../../../be/src/clients/chain/adapters/rpc-relayer-tx.adapter.ts)),
`NFT_SEND_MAX_ATTEMPTS` 가 무한 재전송을 막는다. 티켓 설명의 *"큐가 길어지면 그쪽 응답이 밀린다"*
가 이미 감수하기로 한 것이다. 결과 문서에 남은 위험으로 적는다.

### 4-3. 서명 만료가 10분이 아니다

인출 서명은 마감 10분이라 `WITHDRAW_SEND_POLL_MS` 가 3초다
([`withdrawal-send.scheduler.ts:27`](../../../be/src/modules/point-transactions/withdrawal-send.scheduler.ts)).
`MintCard` 의 마감은 **FE 가 정한다** — 우리가 강제하지 않는다. 그래서 폴링 주기를 마감에
맞출 수 없다. 기본 3초로 맞춰 두고(같은 큐를 쓰므로 주기가 다를 이유가 없다), 마감이 지난
서명은 §3-3 ④ 가 **접수 단계에서** 거절한다. 접수 후 마감이 지나는 경우는 전송이 revert 로
되돌아오고 -762 가 환불한다.

### 4-4. `Bytes` 컬럼을 절대 select 하지 않는다

워커의 후보 조회에 `sourceImage`·`generatedImage` 가 딸려 오면 **틱마다 이미지 수 MB × 20행**이
메모리에 올라온다. `nft-mints.service.ts` 의 `GATE_SELECT` 와 같은 규약으로 `select` 를 명시한다.

### 4-5. 마이그레이션 drift

CI 가 `prisma migrate diff --from-migrations … --exit-code` 를 돈다. 마이그레이션 생성 후
로컬에서 같은 명령으로 "No difference detected." 를 확인한다.

### 4-6. 🔴 depcruise 가 막는 두 가지 — 워커와 **테스트 둘 다**

[`be/.dependency-cruiser.cjs`](../../../be/.dependency-cruiser.cjs) 의 규칙이 이 티켓에 직접 걸린다.

| 규칙 | 내용 | 이 티켓에서 |
|---|---|---|
| `ports-only-no-adapter-import` | `src/modules/**` 는 `src/clients/*/adapters/**` 를 import 할 수 없다 | 워커는 `RELAYER_TX_PORT` 토큰과 `relayer-tx.port.ts` 타입만 쓴다 |
| `no-cross-module-import` | `src/modules/nft/` 는 `src/modules/point-transactions/` 를 import 할 수 없다 | `charge-mint.worker.ts` 의 어떤 것도 **가져올 수 없다.** 구조를 보고 같은 판단을 다시 쓰는 것이지, 재사용이 아니다 |

⚠️ **`depcruise src` 는 `.spec.ts` 도 훑는다.** `nft-chain-send.worker.spec.ts` 가 편의로
`RpcRelayerTxAdapter` 를 import 하면 그 자리에서 위반이다. 스펙은 포트 인터페이스를 만족하는
**가짜 객체**를 직접 만든다 — `charge-mint.worker.spec.ts` 가 하는 방식과 같다.

### 4-7. 주석에 티켓 번호를 쓸 것인가

[comment_convention §3](../../comment_convention.md) 은 *"티켓 번호 나열"* 과 *"미래 티켓 지시"*
(`// -199가 여기를 채운다`)를 **금지 패턴**으로 적었다. 그런데 이 티켓이 건드릴 파일들 —
`nft-mints.service.ts` · `schema.prisma` · `relayer-tx.port.ts` · `charge-mint.worker.ts` —
**전부 티켓 번호를 달고 있다.**

CLAUDE.md §3 *"문서와 실제 설정이 다르면 코드와 설정을 먼저 믿는다"* 와 §2-3 *"주변 코드
스타일에 맞춘다"* 에 따라 **주변 스타일을 따른다.** 이 불일치는 결과 문서에 **보고만 하고**
여기서 고치지 않는다 — 컨벤션 문서를 고치는 것은 팀 합의가 필요한 별개의 일이다.

## 5. 검증

| 단계 | 확인 방법 |
|---|---|
| 스키마 | `pnpm migrate` → `pnpm generate` → `prisma migrate diff … --exit-code` 가 0 |
| 서명 검증 | `nft-mints.service.spec.ts` — 남의 지갑 서명·만료된 서명·중복 제출을 각각 거절 |
| 어댑터 서명 | `rpc-relayer-tx.adapter.spec.ts` — `signMintCard` 가 브로드캐스트 없이 `rawTx`·`txHash` 를 돌려준다 |
| 어댑터 주소 분리 | `playerCardAddress` 없이 만든 어댑터의 `signMintCard` 가 거절한다 |
| 1차 통과 | `nft-chain-send.worker.spec.ts` — `mintRawTx` 가 있는 행을 **같은 바이트로** 재전송한다 |
| 2차 통과 | 서명 없는 행·`imageCid` 없는 행을 집지 않는다 (완료 기준 1) |
| 저장 순서 | UPDATE 가 실패하면 `broadcast` 를 부르지 않는다 (완료 기준 2) |
| 중복 전송 금지 | `txHash` 가 있는 행을 2차가 집지 않는다 (완료 기준 4) |
| 결과 불명 차단 | `CHAIN_UNREACHABLE` 하나로 그 틱의 신규 서명이 멈춘다 |
| env | `CHAIN_ADAPTER=rpc` + `CHAIN_PLAYER_CARD_ADDRESS` 없음 → 부팅 실패 |
| 모듈 배선 | e2e 전체 통과 (🔴 `PrismaModule` 누락은 단위 테스트가 못 잡는다) |
| 상태 코드 | e2e — 404 / 409 / 422 가 §3-3 표대로 나온다 |
| 응답 봉투 | e2e — 서명 제출 응답이 `{ success: true, data: … }` 안에 있다 (200) |
| 시간대 | 오프셋 없는 `deadline` 문자열이 400 이다 (api_convention §5) |
| 경계 | `pnpm depcruise` 0 violations — **스펙의 어댑터 import 포함**(§4-6) |
| 최종 | `pnpm lint` · `pnpm typecheck` **각각 한 번** |

## 6. 하지 않을 것

- **환불·`FAILED` 전이를 하지 않는다.** 확정 실패는 `mintFailReason` 에 적고 전송 루프에서 빼는
  데까지만 한다. 상태를 `FAILED` 로 바꾸고 마일리지를 돌려주는 것은
  [-762](https://ssafy.atlassian.net/browse/S15P21A503-762) 다.
  ⚠️ **-761 만 머지된 시점에는 확정 실패 행이 `MINTING` 인 채 남는다.** 두 MR 사이에만 존재하는
  중간 상태이고, 그 창에서 사용자가 볼 수 있는 것은 "발행 중" 이다. 결과 문서에 명시한다.
- **서명 미제출 유기 행을 회수하지 않는다.** -762 범위다.
- **`tokenId`·`MINTED` 전이를 하지 않는다.** 체인이 정하는 값이라 인덱서
  ([-757](https://ssafy.atlassian.net/browse/S15P21A503-757))가 채운다. 워커는 `txHash` 까지만 안다.
- **`PlayerCard` 를 인덱서 감시 주소에 넣지 않는다.** [-756](https://ssafy.atlassian.net/browse/S15P21A503-756) 다.
  이 티켓은 env 키를 정의만 하고, 인덱서 쪽 배선은 건드리지 않는다.
- **`withdrawFor`·`claimFor`·`placeBetBatch` 를 고치지 않는다.** 포트에 메서드를 **더하기만** 한다.
- **`ChargeMintWorker` 를 공통화하지 않는다.** 구조가 닮았지만 대상 테이블·실패 처리·차단 의미가
  달라, 지금 추상화하면 한 번 쓰는 추상이 된다 (CLAUDE.md §2-2).

## 7. 열린 질문

1. **`NFT_SEND_MAX_ATTEMPTS` 상한을 넘긴 행은 누가 보나.** 충전 쪽에는 복구 서비스가
   `MINT_DELAY_MANUAL_REVIEW:` 를 붙여 수동 확인 목록을 만든다
   ([-359](https://ssafy.atlassian.net/browse/S15P21A503-359)). 이쪽은 그런 루틴이 없다.
   ADR-0016 §결과가 *"전송 결과가 끝내 불명인 행의 수동 처리 절차"* 를 열어 둔 채로 두었다.
   이번 범위에서는 `mintFailReason` 에 사유를 남기는 데까지만 하고 **운영 절차는 열어 둔다.**
2. **`signatureDeadline` 의 하한을 서버가 강제할까.** 지금 계획은 `RELAYER_EXPIRY_MARGIN_SECONDS`
   여유만 본다. FE 가 마감을 30초로 잡으면 전송 전에 만료될 수 있다. 상한(예: 최대 30분)도
   함께 걸지는 FE -767 과 맞춰야 정해진다 — 일단 걸지 않는다.

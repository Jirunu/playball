# [S15P21A503-196] 정산 수령 API와 확정 핸들러 구현 — 계획서

| | |
|---|---|
| **티켓** | [S15P21A503-196](https://ssafy.atlassian.net/browse/S15P21A503-196) — `[BE] 정산 수령 API와 확정 핸들러 구현` |
| **상위 에픽** | [S15P21A503-96](https://ssafy.atlassian.net/browse/S15P21A503-96) `[DEV] 1.7 사용자가 정산 결과를 수령한다.` |
| **상위 슬라이스** | [S15P21A503-139](https://ssafy.atlassian.net/browse/S15P21A503-139) `Slice 1.7.1 적중 배당을 직접 수령한다` |
| **브랜치** | `feature/S15P21A503-196-settlement-claim-api` (develop `a141bb5` 기준) |
| **담당** | 조은진 · 우선순위 High · 라벨 BE (스토리 포인트 미지정) |

### 티켓 원문

> Slice 1.7.1. 수령 서명을 받아 개별 전송을 요청하고 수령 완료를 반영한다.
> 완료 기준: 수령 가능 여부와 완료 여부를 화면에 표시할 수 있고, 확정은 지급 로그를 근거로 하며 잔액이 증가한다. 배치를 거치지 않는다.

### 완료 기준 분해

- [ ] ① 사용자가 **수령 서명**을 만들 수 있다 (EIP-712 `Claim` 문서 발급 → 서명 → 접수)
- [ ] ② 접수된 서명을 **개별 트랜잭션**으로 체인에 보낸다 — 베팅처럼 배치에 싣지 않는다
- [ ] ③ **수령 가능 여부와 완료 여부**를 화면이 조회할 수 있다 (목록 + 폴링용 단건)
- [ ] ④ 수령 **확정은 온체인 지급 로그**(`Claimed` / `Refunded`)를 근거로 한다 — API 응답이 아니다
- [ ] ⑤ 확정 시 **표시 잔액(`users.pointBalance`)이 증가**한다
- [ ] ⑥ 중복 수령이 막힌다 (API 선검사 + 핸들러 멱등성)

---

## §1 왜 이 작업이 필요한가

### 1-1. 정산은 끝났는데 돈이 안 나간다

[S15P21A503-194](https://ssafy.atlassian.net/browse/S15P21A503-194)(완료)가 `EventSettled` / `EventCancelled` 로그를 받아 **`bets.payoutAmount` 를 계산해 적어 두는 데까지** 했다. [S15P21A503-195](https://ssafy.atlassian.net/browse/S15P21A503-195)(완료)가 컨트랙트에 **`claimFor`** 를 넣어 실제 지급 경로를 열었다.

**둘 사이가 비어 있다.** 지금은

- 사용자가 `claimFor` 를 부를 방법이 없다 — 그 함수는 `msg.sender == _relayer` 를 요구하고(①권한 검사), 릴레이어 개인키는 백엔드만 갖고 있다.
- `Claimed` / `Refunded` 로그를 받는 핸들러가 없다 — `HANDLERS` 레지스트리에 등록된 것은 `EventCreated` · `BetPlaced` · `BetRejected` · `EventSettled` · `EventCancelled` · `Transfer` 여섯뿐이다.

그래서 **정산이 끝난 베팅은 `payoutAmount` 만 적힌 채 영원히 멈춰 있다.** 이 티켓이 그 구간을 잇는다.

### 1-2. 왜 pull(당겨 가기) 방식인가

정산 시점에 컨트랙트가 적중자 전원에게 자동 송금하지 않는다. 참여자가 많을수록 한 트랜잭션의 가스가 선형으로 늘고, 한 명에게 실패하면 전체가 되돌아간다. `claimFor` 는 **한 사람 한 이벤트짜리 개별 호출**이고 실패하면 그 호출만 되돌아간다 — 티켓의 *"배치를 거치지 않는다"* 가 그 뜻이다.

> **베팅(`placeBetBatch`)과 정반대다.** 베팅은 접수 시점에 이미 포인트를 깎았기 때문에 한 건이 실패해도 배치 전체를 되돌릴 수 없었다(되돌리면 거절 로그가 안 남아 환불할 자리가 사라진다). 수령에는 선지급이 없다. **실패하면 아무 일도 없었던 것이 정확한 결과**이고, 같은 서명으로 다시 부르면 된다 — 되돌아갈 때 논스 비트도 함께 풀리기 때문이다(`claimFor` 주석 ⑤).

### 1-3. 왜 서명이 필요한가 — 릴레이어가 대신 보내는데

트랜잭션을 보내는 계정은 릴레이어지만, **누가 얼마를 받는지는 서명이 정한다.** `Claim` 구조체는 `packages/shared/src/eip712.ts` 가 이미 확정했다.

```
Claim(uint256 eventId,address bettor,uint256 nonce,uint64 deadline)
```

**금액이 없다.** 지급액은 컨트랙트가 풀에서 계산하므로 사용자가 서명할 값이 아니다. 릴레이어가 고를 수 있는 값은 `eventId` 뿐이고 그것은 서명 안에 있다. **배당인지 환불인지도 없다** — 컨트랙트가 이벤트 상태를 보고 `Claimed` / `Refunded` 로 나눈다.

### 1-4. 확정의 근거는 API 응답이 아니라 로그다

추상적인 원칙이 아니라 **구체적인 금지**다.

```ts
// ❌ 이렇게 하지 않는다
await relayer.claimFor(...)
await prisma.bet.update({ where: { id }, data: { claimedAt: new Date() } })   // 금지
await prisma.user.update({ ..., data: { pointBalance: { increment: n } } })    // 금지
return { claimed: true }
```

`claimFor` 는 브로드캐스트만 성공하고 채굴에서 되돌아갈 수 있다(`NothingToClaim` · `AlreadyClaimed` · 가스 부족…). 위처럼 낙관적으로 찍어두면 **화면엔 수령 완료인데 지갑엔 돈이 없는** 상태가 되고, `claimedAt` 이 박혀 재시도 경로까지 막힌다. 되돌릴 방법이 없다.

그래서 `claimedAt` · `pointBalance` 를 쓰는 주체는 **인덱서 하나뿐**이고 근거는 체인이 실제로 발행한 로그다. 이 티켓이 새로 정하는 규칙이 아니라 [ADR-0002](../../adr/0002-indexer-single-writer.md)(온체인 데이터의 단일 기록자는 인덱서)와 `be/src/modules/README.md` 불변식 2 가 이미 정한 것이다.

> **"블록체인이 느려서" 가 아니다.** 속도만 문제면 `tx.wait()` 로 기다렸다 동기 응답을 주면 된다(로컬 하드햇은 즉시 채굴된다). 진짜 이유는 둘이다 — ① **"성공했다"고 말할 수 있는 시점이 요청-응답 밖에 있다**(브로드캐스트 ≠ 채굴 ≠ 되돌릴 수 없음), ② HTTP 가 그걸 기다리면 클라이언트 타임아웃 → 재시도 → 트랜잭션 이중 전송이 난다. 쓰기의 정본이 우리 DB 가 아니라 체인이라는 사실의 대가이고, 그래서 **베팅·충전·이벤트 생성·확정·취소가 전부 같은 2단계 모양**이다.

### 1-5. 그래서 화면도 2단계다 — 선례가 이미 돌고 있다

포인트 충전이 정확히 같은 구조이고 [`ChargeConfirmPage.tsx`](../../../fe/src/features/point-charge/components/ChargeConfirmPage.tsx) 가 그것을 구현해 뒀다. 수령은 그 값을 그대로 쓴다.

| | 충전 (구현됨) | 수령 (이 티켓) |
|---|---|---|
| 접수 응답 | `status: PAID` (처리 중) | 202 `{ chainId, txHash, nonce }` |
| 확정 근거 | `Transfer` 로그 → `COMPLETED` | `Claimed` / `Refunded` 로그 → `claimedAt` |
| 폴링 | 3초 간격 · **60초 상한** | 같다 |
| 상한 근거 | `INDEXER_POLL_MS` 기본 3000ms — 더 자주 물어도 일찍 알 수 없다 | 같다 |
| 상한 도달 시 | **실패로 단정하지 않는다** ("처리 지연") | 같다 |
| 잔액 | 확정 뒤에만 `GET /me` 를 한 번 더 읽는다 | 같다 |

### 1-6. 스키마는 이미 이 흐름을 예상해 두었다

`be/prisma/schema.prisma` 의 `Bet` 주석이 판정표를 그대로 적고 있다.

```
상태 판정: payoutAmount NULL=정산 전 / 0=종결(수령 없음)
           / 양수+claimedAt NULL=수령 가능 / 양수+claimedAt=완료
```

`payoutAmount` · `claimedAt` · `claimTxHash` 세 컬럼이 **이미 있다. 마이그레이션이 필요 없다.**

---

## §2 현재 상태

### 있는 것

| 것 | 위치 | 비고 |
|---|---|---|
| `claimFor` 컨트랙트 함수 | `contracts/contracts/PredictionMarket.sol` | -195 완료. `Claimed` / `Refunded` 분기, 중복 차단, 실패 시 revert |
| `Claim` EIP-712 타입·페이로드 | `packages/shared/src/eip712.ts` | `CLAIM_EIP712_TYPES` · `ClaimSignaturePayload` |
| 논스 발급 | `packages/shared/src/nonce.ts` (`issueNonce`) | 순서 없는 비트맵 논스 |
| `payoutAmount` 산출 | `be/src/indexer/handlers/settle.ts` | -194 완료 |
| `claimedAt` · `claimTxHash` 컬럼 | `be/prisma/schema.prisma` | 아무도 쓰지 않는 상태 |
| `Claimed` · `Refunded` 감시 등록 | `be/src/clients/chain/watched-events.ts` | 이벤트 조각까지 있다. **핸들러만 없다** |
| 테스트 픽스처 | `be/test/fixtures/chain-events.ts` | `claimed()` · `refunded()` |
| 서명 발급→접수 2단 패턴 선례 | `be/src/modules/bets/` | `bet-signature.ts` · `POST /bets/intents` → `POST /bets` |
| 처리 중 → 확정 폴링 선례 | `fe/.../ChargeConfirmPage.tsx` | 3초 / 60초 상한 (§1-5) |
| 전송 직후 `txHash` 기록 선례 | `pending_event_metadata.txHash` | S15P21A503-271 (§3-2 근거) |
| 릴레이어 포트·어댑터 | `be/src/clients/chain/relayer-tx.port.ts` 외 | **`placeBetBatch` 하나뿐** |

### 없는 것

- `RelayerTxPort.claimFor` — 포트 · rpc 어댑터 · mock 어댑터 셋 다
- 수령 서명 문서 발급 / 접수 엔드포인트와 그 모듈
- **수령 조회 API (목록·단건)** — 내 베팅을 볼 자리가 저장소 어디에도 없다
- `parseClaimed` · `parseRefunded` 파서와 `handleClaimed` · `handleRefunded` 핸들러
- `HANDLERS` 레지스트리의 `Claimed` · `Refunded` 항목
- 수령 도메인 에러 코드

---

## §3 무엇을 할 것인가

### 3-0. 전체 흐름

```
[FE] GET /me/claims                       → 화면 진입 1회. 그 경기가 CLAIMABLE 로 보인다
[FE] POST /claims/intents { eventId }
        └→ (BE) 수령 가능 판정 → EIP-712 Claim 문서 발급          ※ DB 쓰기 없음
[FE] eth_signTypedData_v4 → signature
[FE] POST /claims { eventId, nonce, deadline, signature }
        └→ (BE) 서명 검증 → 재판정 → relayer.claimFor(개별 전송)
        └→ bets.claimTxHash 기록                                  ※ 이것 하나만 쓴다
        └→ 202 { chainId, txHash, nonce }                          → 그 건이 CLAIMING
[FE] 그 건만 3초마다 GET /me/claims/{eventId} (60초 상한)   ※ 목록을 폴링하지 않는다
                    ⋮ (채굴)
[chain] Claimed(eventId, user, amount)  또는  Refunded(...)
[인덱서] handleClaimed / handleRefunded
        └→ bets.claimedAt 기록  +  users.pointBalance 증액          ※ 한 트랜잭션
[FE] 다음 폴링에서 CLAIMED → 폴링 중단, GET /me 로 잔액 한 번 더 읽기
```

### 3-1. 릴레이어 포트에 개별 수령 전송 추가

**`be/src/clients/chain/relayer-tx.port.ts`**

```ts
export interface ClaimParam {
  eventId: bigint;
  bettor: string;
  nonce: string;
  deadline: Date;
  signature: string;
}

export interface RelayerTxPort {
  placeBetBatch(requests: PlaceBetParam[]): Promise<SentTx>;
  claimFor(request: ClaimParam): Promise<SentTx>;   // 신규 — 단건
  getTransactionReceipt(txHash: string): Promise<ChainTxReceipt | null>;
}
```

**왜 `AdminTxPort` 가 아니라 `RelayerTxPort` 인가.** `claimFor` 의 ①권한 검사가 `msg.sender != _relayer` 다. 관리자 지갑으로 보내면 `NotRelayer` 로 되돌아간다. 그리고 `AdminTxPort` 주석이 이미 적어 둔 이유 — 포트를 나누면 같은 계정의 `NonceManager` 인스턴스가 둘이 되어 replacement 사고가 난다. **릴레이어 계정의 `NonceManager` 는 하나여야 한다.**

- `rpc-relayer-tx.adapter.ts`: `RELAYER_FUNCTIONS` 에 `claimFor` 시그니처 추가, 기존 `mapEthersError` 재사용
- `mock-relayer-tx.adapter.ts`: `RecordedRelayerCall.method` 를 `'placeBetBatch' | 'claimFor'` 유니온으로 넓히고 호출 기록

### 3-2. 수령 모듈 신설 — `be/src/modules/claims/`

```
be/src/modules/claims/
  claims.module.ts
  claims.controller.ts                     ← POST /claims/intents · POST /claims
  my-claims.controller.ts                  ← GET /me/claims · GET /me/claims/:eventId
  claims.service.ts
  claim-signature.ts                       ← bet-signature.ts 와 같은 역할
  claim-status.ts                          ← 판정표 → claimStatus (§3-5)
  dto/create-claim-intent.request.dto.ts
  dto/create-claim-intent.response.dto.ts
  dto/create-claim.request.dto.ts
  dto/claim-tx-receipt.response.dto.ts
  dto/my-claims.response.dto.ts
```

**왜 `bets` 모듈에 넣지 않나.** `bets.module.ts` 의 주석이 *"접수는 DB 까지만 한다 … 그래서 이 모듈에는 `RelayerTxModule` 도 `ChainModule` 도 필요 없다"* 로 못 박고 있다. 수령은 체인 전송이 본체라 그 불변식과 정면으로 부딪힌다. 모듈을 나누면 `bets` 는 그대로 두고, 새 모듈이 `PrismaModule` + `RelayerTxModule` 을 import 한다. 모듈 간 직접 import 는 없으므로 `pnpm depcruise` 의 `no-cross-module-import` 를 건드리지 않는다 (`bets` 테이블은 Prisma 로 읽는다 — 모듈 참조가 아니다).

#### A. `POST /api/v1/claims/intents` — 서명 문서 발급 (200, DB 쓰기 없음)

요청 `{ eventId }` (DB 기본키 문자열). 응답은 `eth_signTypedData_v4` 에 그대로 넘길 수 있는 문서.

```jsonc
{
  "primaryType": "Claim",
  "domain": { "name": "PredictionMarket", "version": "1", "chainId": 31337, "verifyingContract": "0x…" },
  "types": { "EIP712Domain": [...], "Claim": [...] },
  "message": { "eventId": "<온체인 번호>", "bettor": "0x…", "nonce": "…", "deadline": 1770000000 }
}
```

`bet-signature.ts` 와 같은 이유로 **서버가 문서를 통째로 만든다** — 온체인 이벤트 번호와 마켓 주소를 프론트가 알 수 없고, 틀린 값으로도 서명은 정상적으로 만들어져 수십 초 뒤 온체인 거절로만 드러난다. `MOCK_VERIFYING_CONTRACT` 폴백도 같은 규칙을 따른다.

**검사 (전부 헛서명 방지용 빠른 실패, 진짜 판정은 체인이 한다):**

| 조건 | 응답 |
|---|---|
| 그런 이벤트가 없다 / `chainEventId` 가 온체인 번호가 아니다 | 404 `NOT_FOUND` · 409 `EVENT_NOT_ON_CHAIN` |
| 내가 그 이벤트에 `CONFIRMED` 베팅을 갖고 있지 않다 | 404 `NOT_FOUND` |
| `payoutAmount` 가 아직 `NULL` (정산 전) | 409 `CLAIM_NOT_SETTLED` |
| `payoutAmount === 0` (미적중·종결) | 422 `CLAIM_NOTHING_TO_CLAIM` |
| `claimedAt` 이 이미 있다 | 409 `CLAIM_ALREADY_CLAIMED` |

`deadline` = `now + 600초`. **베팅과 달리 `closesAt` 상한을 두지 않는다** — 이미 마감·정산된 이벤트라 그 값이 과거다. 상한으로 쓰면 항상 만료된 서명이 나간다.

`nonce` = `issueNonce()`. **DB 에 저장하지 않는다.** `bets.nonce` 는 그 베팅의 접수 서명 논스라 덮어쓰면 인덱서의 확정·거절 조회 열쇠(`walletAddress, nonce`)가 깨진다. 수령 논스를 보관할 자리를 새로 만들지도 않는다 — 실패한 수령은 트랜잭션이 통째로 되돌아가 논스 비트까지 풀리므로, 재시도는 새 문서를 받으면 그만이다. 중복 수령은 `claimedAt` 과 컨트랙트의 `_claimed` 표식이 막는다.

**`CLAIMING` 인 건에도 발급을 막지 않는다.** 아래 B의 마지막 문단과 같은 이유다.

#### B. `POST /api/v1/claims` — 수령 접수 (202 접수증)

요청 `{ eventId, nonce, deadline, signature }`.

1. A와 **같은 판정 함수**로 수령 가능 여부를 다시 본다 (발급은 통과하고 접수가 막히는 조합을 만들지 않는다 — `loadBettableEvent` 가 두 단계를 공유한 것과 같은 이유)
2. `verifyTypedData` 로 서명자를 되뽑아 바인딩 지갑과 대조 → 다르면 400 `SIGNATURE_INVALID`
3. `relayer.claimFor(...)` **단건 전송**. 배치 스케줄러(`relayer.service.ts`)를 거치지 않는다
4. **전송 성공 직후 `bets.claimTxHash` 를 기록한다** (아래 참조)
5. `RelayerTxError` 매핑 → `REVERTED` 면 409 `CLAIM_CHAIN_REJECTED`, 나머지는 502 `CHAIN_SEND_FAILED`
6. 202 `{ chainId, txHash, nonce }`

**202 인 이유**는 관리자 확정·취소와 같다 — 응답 시점에 클라이언트가 가리킬 리소스가 없다. `ChainTxReceiptDto` 는 `betting-events` 모듈 소유라 직접 import 하면 모듈 경계를 넘는다. **같은 모양의 DTO 를 `claims/dto/` 에 따로 둔다** (그 DTO 주석이 "Swagger 에 남의 이름이 뜨는 것" 을 이유로 이미 같은 선택을 했다).

##### 왜 `claimTxHash` 만은 API 가 쓰는가

§1-4 가 금지한 것은 `claimedAt` 과 `pointBalance` 다. `claimTxHash` 는 다르다.

- **체인이 준 값이 아니라 우리가 보낸 값이다.** ADR-0002 가 막는 것은 체인 유래 데이터의 쓰기다.
- **선례가 있다.** `pending_event_metadata.txHash` 를 API 가 전송 직후에 쓴다(S15P21A503-271, *"결합되지 못한 대기 줄이 어느 트랜잭션이었는지 아는 유일한 단서"*). 되돌아간 수령도 똑같이 추적할 단서가 없어진다.
- **이게 없으면 UX 구멍이 생긴다.** 충전은 `point_transactions` 에 `PAID` 줄이 먼저 생겨서 "처리 중" 을 표현했다. 수령에는 그런 줄이 없어, 사용자가 수령을 누르고 새로고침하면 다시 `CLAIMABLE` 로 보이고 또 누르게 된다.

**그렇다고 중복 요청을 서버가 막지는 않는다.** `claimTxHash` 는 표시용으로만 쓴다. 막으면 체인이 되돌린 요청이 영영 재시도 불가로 잠긴다 — 되돌아간 트랜잭션은 로그를 남기지 않으므로 서버는 그 사실을 알 방법이 없다. 중복 방어는 컨트랙트의 `AlreadyClaimed` 가 이미 하고 있고, 재요청은 새 `txHash` 로 덮어쓴다.

### 3-3. 수령 확정 인덱서 핸들러 — `be/src/indexer/handlers/claim.ts`

**파서** (`args.ts`):

```ts
export interface ClaimedArgs  { eventId: string; user: string; amount: bigint; }
export function parseClaimed(args): ParseResult<ClaimedArgs>;
export function parseRefunded(args): ParseResult<ClaimedArgs>;   // 로그 모양이 같다
```

**핸들러 — 배당과 환불이 같은 처리를 한다.** 컨트랙트가 상태에 따라 로그 이름만 나눴을 뿐 백엔드가 할 일은 동일하다(수령 표시 + 잔액 증액). 공용 함수 하나에 로그 이름만 넘긴다.

```
handleClaimed(tx, event)  ─┐
                           ├→ applyClaim(tx, event, 'Claimed' | 'Refunded')
handleRefunded(tx, event) ─┘
```

`applyClaim` 절차:

1. 파싱 실패 → warn 후 반환 (다른 핸들러와 같은 규약)
2. `bettingEvent.findUnique({ chainEventId })` → 없으면 warn 후 반환 (원장 순서 지연 방어)
3. **조건부 갱신으로 멱등성을 잡는다** — 읽고 판단한 뒤 쓰면 같은 로그가 두 번 들어올 때 잔액이 두 번 오른다.

   ```ts
   const marked = await tx.bet.updateMany({
     where: { eventId: eventRow.id, walletAddress: args.user, claimedAt: null },
     data: { claimedAt: new Date(), claimTxHash: event.txHash },
   });
   if (marked.count === 0) return;          // 이미 처리됐거나 대상 베팅이 없다
   ```

   `claimTxHash` 를 여기서 **다시 쓴다.** API 가 적어 둔 값과 보통 같지만, 재시도로 여러 번 보낸 경우 **실제로 성공한 트랜잭션**은 로그가 실려 온 이것이다.

   > **왜 `chainId·txHash·logIndex` 유니크를 못 쓰나.** `bets` 의 그 세 컬럼은 **`BetPlaced` 좌표**다(접수 확정 시 인덱서가 채운다). 수령 좌표로 덮어쓰면 -189 의 확정 핸들러와 다툰다. 그래서 잠금 역할을 `claimedAt IS NULL` 조건이 대신한다 — 스키마 주석의 판정표가 정확히 그 용도로 이 컬럼을 둔 것이다.

4. `users.pointBalance` 를 **로그의 `amount` 만큼** 증액한다 (완료 기준 ⑤). `payoutAmount` 가 아니라 로그 값을 쓰는 이유: 실제로 지갑에 들어온 금액이 체인의 값이다. 둘이 다르면 산식이 어긋났다는 뜻이므로 **차이를 warn 으로 남긴다** (조용히 지나가면 -194 의 dust 정합성 회귀를 아무도 못 본다).
5. 3·4 는 인덱서가 이미 열어 둔 **한 트랜잭션 안**이다 — 되감기면 표시도 잔액도 남지 않는다.

**등록** (`handlers/index.ts`): `Claimed: handleClaimed, Refunded: handleRefunded`.

### 3-4. 에러 코드 추가 — `be/src/common/errors/codes.ts`

```
// ── 정산 수령 도메인 (S15P21A503-196) ──
CLAIM_NOT_SETTLED      409  아직 정산·취소되지 않아 수령할 것이 정해지지 않음
CLAIM_NOTHING_TO_CLAIM 422  미적중 등으로 받을 금액이 0
CLAIM_ALREADY_CLAIMED  409  이미 수령 완료
CLAIM_CHAIN_REJECTED   409  컨트랙트가 수령 요청을 되돌림
```

409/422 구분은 `api_convention` §2 를 따랐다 — 리소스 상태 때문이면 409, 요청 값 자체가 규칙 위반이면 422. `NOTHING_TO_CLAIM` 은 "그 베팅이 미적중" 이라는 값 판정이라 422 다.

### 3-5. 수령 조회 — 목록 하나, 단건 하나

완료 기준 ③ 을 채우는 자리다. **`/me/bets` 가 아니라 `/me/claims` 로 따로 낸다** — 이유는 §6 결정 1.

| 엔드포인트 | 언제 부르나 | 돌려주는 것 |
|---|---|---|
| `GET /api/v1/me/claims` | 화면 **진입 시 1회** | 목록 + 페이지 정보 |
| `GET /api/v1/me/claims/{eventId}` | **폴링** (3초 / 60초 상한) | 그 한 건 |

**폴링을 목록으로 하지 않는다.** 충전이 같은 문제를 먼저 겪고 단건 조회를 만들었다 —
`GET /point-transactions/charges/{id}`(S15P21A503-277)이고, `ChargeConfirmPage` 의 폴링이
그것을 부른다. 이유가 두 가지다.

- **낭비다.** 폴링 중 실제로 변하는 것은 `claimStatus` · `claimedAt` · `claimTxHash` 셋뿐인데,
  목록을 다시 받으면 제목 · 라벨 · 금액처럼 절대 안 변하는 값을 20건치 다시 실어 온다.
- **페이지네이션 구멍이 더 큰 문제다.** 참여 경기가 많아 방금 수령한 건이 2페이지에 있으면
  1페이지만 폴링해서는 **상태가 바뀌어도 못 본다.** `?status=CLAIMING` 필터로 우회하면 확정
  순간 그 행이 응답에서 **사라지고**, FE 는 "사라졌으니 성공" 이라고 추측해야 한다 — 상태
  전이를 추측으로 알아내게 만드는 설계다.

**키가 `eventId` 인 이유.** `POST /claims/intents` · `POST /claims` 가 둘 다 `eventId` 로 대상을
지정하고, `bets` 에 `UNIQUE(eventId, walletAddress)` 가 걸려 있어 **한 사람은 한 경기에 베팅이
하나뿐**이다. `eventId` 하나로 내 수령 건이 유일하게 정해지므로 `betId` 를 따로 노출하지 않는다.

**단건 응답은 목록 항목과 같은 클래스를 쓴다.** 상태 세 개만 담은 경량 DTO 를 따로 만들지
않는다 — 20건이 1건으로 줄어 낭비는 이미 해결됐고, 거기서 필드를 더 깎으면 FE 에 변환 코드가
한 벌 더 생긴다. `ChargeDetailResponseDto` 주석이 같은 판단을 적어 두었다
(*"화면은 신청 응답과 이 응답을 같은 렌더러로 처리한다"*).

#### 목록의 범위: 내 `CONFIRMED` 베팅 전부

정산이 끝난 것만 주면 *"내가 건 경기 결과가 아직 안 나왔다"* 를 볼 자리가 없어지고(205 는
미착수), 사용자는 자기 베팅이 사라진 것으로 본다. 화면 하나로 "내 예측 결과" 가 완결되게 한다.

#### `claimStatus` 는 서버가 계산한다

프론트가 세 컬럼 조합으로 판정하면 판정 규칙이 두 곳에 생긴다. 판정은 스키마 주석의 판정표
그대로이고, `claim-status.ts` 순수 함수 하나가 목록·단건 양쪽에 쓰인다.

| `claimStatus` | 판정 | 화면 |
|---|---|---|
| `PENDING_SETTLEMENT` | `payoutAmount` NULL | "결과 대기 중" — **폴링하지 않는다** |
| `CLAIMABLE` | `payoutAmount` > 0, `claimTxHash` NULL | 수령 버튼 |
| `CLAIMING` | `claimTxHash` 있고 `claimedAt` NULL | "처리 중" — 3초 폴링 / 60초 상한 |
| `CLAIMED` | `claimedAt` 있음 | "수령 완료" + 금액 |
| `NOTHING_TO_CLAIM` | `payoutAmount` = 0 | "미적중" |

> **정산 확정(`EventSettled`)에는 폴링을 붙이지 않는다.** 사용자가 요청한 흐름이 아니고 관리자가
> 언제 확정할지 모른다 — 60초 폴링으로는 아무것도 못 잡는다. 목록을 열었을 때의 상태가 보이면
> 충분하다. 폴링이 필요한 것은 **내가 방금 누른** 수령(`CLAIMING`) 하나뿐이다.

#### 응답(안)

항목 하나의 모양이다. 목록은 이것을 `items` 에 담고, 단건은 이것 하나를 그대로 돌려준다.

```jsonc
{
  "eventId": "3", "eventTitle": "두산 vs LG",
  "optionIndex": 0, "optionLabel": "두산 베어스",
  "amount": "1000",
  "eventStatus": "SETTLED", "winningOptionIndex": 0, "settledAt": "…",
  "payoutAmount": "2375",            // null = 정산 전
  "claimStatus": "CLAIMABLE",        // ← 폴링 중 변하는 것은
  "claimedAt": null,                 // ←   이 셋뿐이다
  "claimTxHash": null                // ←
}
```

목록은 여기에 `page` · `size` · `totalElements` · `totalPages` 를 더한다 (`-233` 확정본).

**잔액을 싣지 않는다.** 정본은 `users.pointBalance` 이고 `GET /api/v1/me` 가 돌려준다. 두 곳이
잔액을 말하면 인덱서가 원장과 잔액을 한 트랜잭션으로 바꾸는 사이에 어긋난 값이 나간다 —
`ChargeDetailResponseDto` 주석이 이미 정한 규칙이고, 충전 화면도 확정 전이를 본 뒤
`getMyProfile()` 을 한 번 더 부른다.

### 3-6. 문서 갱신

**`docs/api_convention.md` §1 유저 플로우 표를 실제 구현에 맞춘다.** 이 표는 노션 원문에서 그대로 넘어온 것이고(S15P21A503-249 가 정정한 9군데에 포함되지 않았다), **이미 베팅에서 한 번 어긋나 있다** — 표는 `POST /betting-events/{id}/bets` 인데 실제는 `POST /bets`(S15P21A503-185, 249 머지 3일 뒤라 그때는 알 수 없었다). 원저자 확인을 거쳐 정정 승인을 받았다.

| 유저 플로우 | 표 (원문) | 정정 |
|---|---|---|
| 1.4 베팅 | `POST /betting-events/{id}/bets` | `POST /bets/intents` · `POST /bets` |
| 1.7 수령 | `POST /betting-events/{id}/claims` | `POST /claims/intents` · `POST /claims` |
| 3.1 내 정보 | `GET /me`, `GET /me/bets`, `GET /me/entries` | `GET /me/claims` 추가 |

249 가 쓴 `> **⟲ 원문 정정**` 인용 블록 형식을 그대로 쓴다 — 본문은 현재 구현, 원문은 인용 블록. 노션 원문은 수정하지 않는다(249 의 결정: 저장소가 정본).

**`be/src/modules/README.md`** 에 `claims` 모듈 항목과 엔드포인트를 추가한다. 같은 파일이 *"확정된 베팅의 원금 환불은 수령 경로(Slice 1.7)이고 아직 없다"* 라고 적어 둔 줄도 현행화한다.

---

## §4 검증 계획

| # | 단계 | 확인 방법 |
|---|---|---|
| 1 | 릴레이어 `claimFor` 전송 | mock 어댑터 호출 기록에 `method: 'claimFor'` 와 넘긴 파라미터가 그대로 남는다 (`claims.service.spec.ts`) |
| 2 | 서명 문서 발급 | `POST /claims/intents` 응답을 `ethers.signTypedData` 로 서명하고 `verifyTypedData` 로 되뽑으면 요청자 지갑이 나온다 (e2e) |
| 3 | 수령 가능 판정 5종 | 정산 전 409 · 미적중 422 · 이미 수령 409 · 남의 베팅 404 · 서명자 불일치 400 각각 e2e |
| 4 | **개별 전송 (완료 기준 ②)** | `POST /claims` 뒤 `tx_batches` 행이 늘지 않고 릴레이어 호출이 단건이다 |
| 5 | 접수 직후 상태 | `POST /claims` 뒤 `GET /me/claims/{eventId}` 가 `CLAIMING` 을 준다. **`claimedAt` 은 아직 NULL** |
| 6 | **잔액 증가 (⑤)** | `Claimed` 로그 주입 → 인덱서 `tick()` → `users.pointBalance` 가 로그 `amount` 만큼 증가, `claimedAt` · `claimTxHash` 기록 (`claim.integration-spec.ts`) |
| 7 | 확정 후 상태 | 같은 흐름에서 `GET /me/claims/{eventId}` 가 `CLAIMED` 로 바뀐다 — **폴링이 멈추는 조건이 이것이다** |
| 8 | 환불 경로 | `Refunded` 로그로 6·7 을 반복. 취소 이벤트는 원금이 들어온다 |
| 9 | **멱등성 (⑥)** | 같은 `Claimed` 로그를 두 번 주입해도 잔액이 한 번만 오른다 |
| 10 | 재시도 | `CLAIMING` 인 건에 다시 `POST /claims` 를 보내도 400/409 가 아니고, `claimTxHash` 가 새 값으로 덮인다 |
| 11 | 리플레이 일관성 | `replay()` 후 `claimedAt` · 잔액이 같은 값으로 재구축된다 |
| 12 | 조회 (③) | `GET /me/claims` 가 `claimStatus` 5종을 각각 정확히 판정한다 (e2e) |
| 13 | 단건 조회 | `GET /me/claims/{eventId}` 가 목록의 같은 항목과 **동일한 모양**을 준다. 남의 건·참여 안 한 경기는 404 |
| 14 | 정적 검사 | `pnpm lint` · `pnpm typecheck` · `pnpm depcruise` — **MR 직전 각각 한 번** |

파일: `be/src/modules/claims/claims.service.spec.ts` · `be/src/modules/claims/claim-status.spec.ts` · `be/src/indexer/handlers/claim.spec.ts` · `be/test/claim.e2e-spec.ts` · `be/test/claim.integration-spec.ts`

---

## §5 하지 않을 것

- **컨트랙트 수정** — `claimFor` 는 -195 가 완료했다. 손대지 않는다
- **포인트 인출(`withdrawFor`)** — S15P21A503-198 · -199 의 범위. `Withdrawn` 핸들러도 그쪽이다
- **수령 배치·자동 수령 스케줄러** — 티켓이 *"배치를 거치지 않는다"* 로 명시적으로 금지
- **`GET /me/bets` (참여 이력 전체)** — S15P21A503-205. `QUEUED` · `REJECTED` 를 포함한 이력은 그쪽이 만든다. 이 티켓은 `CONFIRMED` 베팅의 정산·수령 뷰만
- **화면 구현** — FE 담당 영역. 이 계획서는 폴링 규약(3초 / 60초 / 확정 후 `GET /me` 재조회)을 **API 가 그 사용을 전제한다는 사실로만** 적는다
- **정산 산식 손질** — -194 가 확정했고 공용 벡터(`packages/test-vectors/payout/settlement.json`)가 고정한다
- **수령 실패 자동 재시도** — 되돌아간 트랜잭션은 사용자가 다시 누르면 된다. 재시도 큐를 만들면 논스·중복 관리가 따라붙는데 요청받지 않았다
- **노션 원문 수정** — 249 가 "저장소를 정본으로" 로 정했다. 저장소 문서만 고친다
- **거절된 베팅 재참여 / `bets` UNIQUE 완화** — S15P21A503-315 의 범위

---

## §6 결정 사항 (검토 중 확정)

### 1. 수령 목록을 `GET /me/claims` 로 따로 낸다 — 196 이 만든다

`/me/bets` 에 얹으면 S15P21A503-205(마이페이지 잔액·이력)와 같은 자리를 놓고 다툰다. 이름을 나누면 **두 티켓이 같은 파일을 고치지 않는다.**

응답 필드가 실제로 다른 것이 근거다 — 수령 화면은 `payoutAmount` · `claimStatus` 가 주인공이고 배치 상태·접수 시각을 안 쓴다. 반대로 이력 화면은 거절된 베팅도 보여줘야 하는데 수령 화면엔 그게 노이즈다. `api_convention` §1 의 *"내 것 조회는 `/me` 하위로 통일"* 안에 있어 컨벤션 위반도 아니다.

**별도 티켓으로 빼지 않은 이유**: 완료 기준 ③ 이 이 티켓 안에 있다. 빼면 196 은 자기 완료 기준을 검증할 수 없는 티켓이 된다.

### 2. URL 은 `/claims/intents` · `/claims` — 컨벤션 표를 실제에 맞춘다

베팅(`POST /bets`)과 같은 모양이라 FE 가 동일하게 다룰 수 있고, 발급 단계를 `{id}` 하위에 넣으면 `/betting-events/{id}/claims/intents` 로 한 단계 더 깊어진다.

**컨벤션 표는 §3-6 에서 함께 고친다.** 표를 저장소에 넣은 사람(이예준, S15P21A503-249)에게 확인해 *"문서도 같이 수정하면 된다"* 는 승인을 받았다. 이미 어긋나 있던 1.4 베팅 행도 같이 정정한다.

### 3. 새 `modules/claims` 를 만든다 — `bets` 를 확장하지 않는다

`bets.module.ts` 가 *"체인 포트 모듈을 import 하지 않는다"* 를 불변식으로 적어 뒀고, 수령은 체인 전송이 본체다. 근거는 §3-2 에 있다.

### 4. `claimTxHash` 만 API 가 쓴다

§1-4 의 금지 대상은 `claimedAt` 과 `pointBalance` 다. 근거와 대가는 §3-2 B 의 하위 절에 있다.

### 5. 폴링은 목록이 아니라 단건으로 한다

목록을 3초마다 다시 받으면 안 변하는 값을 계속 나르고, **페이지네이션 때문에 상태 변화를
놓칠 수 있다.** 충전이 같은 이유로 `GET /point-transactions/charges/{id}` 를 만들었다
(S15P21A503-277). 근거는 §3-5 에 있다.

---

## §7 이 계획이 남기는 위험

결과 문서에 그대로 옮겨 적을 것들이다.

| 위험 | 내용 |
|---|---|
| **되돌아간 수령이 `CLAIMING` 으로 남는다** | 체인이 revert 하면 로그가 없어 서버는 그 사실을 모른다. 화면 상한(60초)이 덮고 사용자가 재시도하면 새 `txHash` 로 덮이지만, **DB 만 보면 구분이 안 된다** |
| **`CLAIMING` 이 중복 요청을 막지 않는다** | 의도된 선택이다(§3-2 B). 방어는 컨트랙트의 `AlreadyClaimed` 하나뿐이고, 아직 채굴 전이면 논스만 태우고 되돌아간다 |
| **수령 논스를 저장하지 않는다** | 어떤 논스로 서명했는지 서버가 모른다. 되돌아간 수령의 원인 추적이 `claimTxHash` 로 체인에 직접 물어보는 것뿐이다 |
| **정산 확정 알림이 없다** | `PENDING_SETTLEMENT` → `CLAIMABLE` 전이를 사용자가 알 방법은 목록을 다시 여는 것뿐이다. 푸시·웹소켓은 범위 밖 |
| **수령 가스가 적중자 수에 비례한다** | 배치가 금지돼 `claimFor` 가 1인 1트랜잭션이다. 트랜잭션마다 기본 비용(21,000 gas)이 따로 붙어, 베팅이 20건을 한 트랜잭션으로 처리하는 것과 대비된다. **묶을 수도 없다** — 수령은 정산 후 며칠에 걸쳐 띄엄띄엄 오므로 배치가 차지 않는다([ADR-0006](../../adr/0006-chain-write-paths.md)이 배치를 만든 이유가 정확히 이 비용이다). 릴레이어 지갑이 마르면 수령이 502 `CHAIN_SEND_FAILED` 로 실패한다. **다만 배치보다 낫다** — 배치는 스케줄러가 뒤에서 돌아 조용히 멈추지만, 수령은 사용자가 방금 눌러서 즉시 화면에 드러난다 |
| **컨벤션 표 정정이 이 티켓에 묶인다** | 1.4 베팅 행 정정은 196 과 무관한 변경이다. 리뷰에서 분리 요구가 나오면 별도 `docs/` 티켓으로 뺀다 |

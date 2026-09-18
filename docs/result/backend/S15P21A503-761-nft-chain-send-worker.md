# S15P21A503-761 — NFT 체인 전송 워커

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-761](https://ssafy.atlassian.net/browse/S15P21A503-761) |
| 브랜치 | `feature/S15P21A503-761-nft-chain-send-worker` |
| 계획서 | [`S15P21A503-761-nft-chain-send-worker.md`](../../plan/backend/S15P21A503-761-nft-chain-send-worker.md) |
| 결과 | **발행 파이프라인의 마지막 구간이 이어졌다.** 사용자가 서명을 제출하는 경로와, 그 서명을 릴레이어가 체인에 보내는 워커 |

---

## 0. 개념 정리

| 용어 | 뜻 |
|---|---|
| **관문** | 마일리지를 차감하고 `imageCid` 를 적는 트랜잭션. 지나면 되돌릴 수 없다 |
| **`MintCard` 서명** | 사용자가 지갑으로 만드는 EIP-712 서명. `owner`·`cid`·`nonce`·`deadline` 네 칸에 서명한다 |
| **릴레이어** | 사용자 대신 가스를 내고 트랜잭션을 보내는 우리 계정. 수령·인출·배치와 **같은 계정**이다 |
| **계정 논스** | 트랜잭션 순번. 순차라 N 이 채굴돼야 N+1 이 채굴된다 |
| **EIP-712 논스** | 서명 재사용을 막는 값. **계정 논스와 다른 것**이고 순서가 없다 |
| **`rawTx`** | 서명된 트랜잭션 원본 바이트. 같은 바이트는 몇 번 보내도 한 번만 채굴된다 |

### 0-1. 발행이 두 단계인 이유

```text
POST :mintId/mint          업로드 → [차감 + imageCid] → cid 확정 + 서명 문서 발급
        ↓                  🔴 여기서 되돌릴 수 없게 된다
   사용자가 지갑으로 서명
        ↓
POST :mintId/signature     서명 접수  ← 이 티켓
        ↓
   NftChainSendWorker      릴레이어가 mintFor 전송  ← 이 티켓
        ↓
   인덱서 (-757)           tokenId · MINTED
```

`MintCard` 서명 안에 `cid` 가 들어 있고, `cid` 는 업로드가 끝나야 존재한다. 그래서
**핀 → 서명 → 전송** 순서가 강제된다(ADR-0015 §결정 4).

## 1. 구조

```text
be/prisma/
├── schema.prisma                            ← NftMint 에 컬럼 6개
└── migrations/20260918043833_add_nft_mint_send_columns/

be/src/clients/chain/
├── relayer-tx.port.ts                       ← MintCardParam · signMintCard · broadcast
├── relayer-tx.module.ts                     ← CHAIN_PLAYER_CARD_ADDRESS 배선
└── adapters/
    ├── rpc-relayer-tx.adapter.ts            ← PlayerCard Contract + 서명/브로드캐스트 분리
    └── mock-relayer-tx.adapter.ts           ← 결정적 가짜 rawTx

be/src/modules/nft/
├── mint-card-signature.ts                   🆕 도메인·타입·복원 (claim-signature.ts 와 같은 모양)
├── nft-chain-send.worker.ts                 🆕 1차 재브로드캐스트 · 2차 신규 서명
├── nft-chain-send.scheduler.ts              🆕 3초 폴링
├── nft-mints.service.ts                     ← buildSigningPayload · submitSignature
├── nft-mints.controller.ts                  ← POST :mintId/signature
├── nft.module.ts                            ← RelayerTxModule + 워커·스케줄러
└── dto/
    ├── submit-mint-signature.request.dto.ts 🆕
    └── mint-nft.response.dto.ts             ← signingPayload 추가

be/src/common/
├── config/env.schema.ts                     ← 주소 1 + 폴링 3 + refine 2
└── errors/codes.ts                          ← 코드 2개

be/test/nft-mint-signature.e2e-spec.ts       🆕 9 케이스
```

### 1-1. 상태값을 새로 만들지 않았다

관문을 지난 행은 이미 `MINTING` 이다. **그 안의 단계는 컬럼의 NULL 여부로 읽는다** —
`charge-mint.worker.ts` 가 `mintRawTx` 하나로 작업 상태를 대신한 것과 같은 판단이다.

| `mintSignature` | `mintRawTx` | `mintFailReason` | 뜻 | 누가 집나 |
|---|---|---|---|---|
| NULL | NULL | NULL | 서명 대기 (사용자가 지갑 앞에 있다) | 아무도 |
| 값 | NULL | NULL | 서명 받음. 아직 안 보냈다 | **2차 통과** |
| 값 | 값 | NULL | 보냈다. 채굴은 모른다 | **1차 통과** |
| 값 | — | 값 | 확정 실패 | 환불 경로(-762) |

## 2. 코드

### 2-1. 🔴 순서가 설계다 — 저장이 브로드캐스트보다 먼저

```text
① signMintCard — 서명만. 해시·논스가 여기서 확정 (체인에는 아무것도 안 갔다)
② UPDATE       — chainId · txHash · mintRawTx · mintAttempts 를 한 번에
③ broadcast    — 실패해도 식별자는 이미 DB 에 있다
```

②가 ③보다 먼저인 것이 완료 기준 그 자체다. **DB 가 실패할 수 있는 시점에는 체인에
아무것도 없고, 체인에 뭔가 있는 시점에는 식별자가 이미 DB 에 있다.** 그래서 *"보냈는지
모르는"* 행이 사라진다. ②가 실패하면 브로드캐스트하지 않고 틱을 끝낸다 — 체인에 아무것도
안 갔으므로 유실이 아니고 다음 틱이 다시 서명한다.

### 2-2. 🔴 왜 rawTx 를 저장하는가 — "그냥 다시 호출하면" 이 안 되는 이유

`withdrawFor` 처럼 한 번 호출로 끝내고 재전송은 같은 사용자 서명으로 다시 부르면 어댑터를
안 건드려도 된다. `PlayerCard` 에는 `NonceAlreadyUsed`·`CardAlreadyMinted` 가드가 있으니
이중 민팅도 안 난다. **그런데 틀렸다.**

```text
① 전송 → 타임아웃 (CHAIN_UNREACHABLE — 갔는지 모른다)
② 다음 틱이 같은 사용자 서명으로 재호출
③ 그런데 ① 이 실제로는 채굴돼 있었다
④ → revert NonceAlreadyUsed
⑤ → classifyEthersError 가 REVERTED 로 분류
⑥ → REVERTED 는 확정 실패 집합에 있다 (= -762 의 환불 조건)
⑦ 🔴 성공한 민팅을 환불하고 imageCid 를 비운다 — 그 사용자는 NFT 를 가진 채 재발행할 수 있다
```

**같은 rawTx 를 재브로드캐스트하면 계정 논스가 같아 두 번 채굴될 수 없다.** ③이 일어나도
②가 새 트랜잭션이 아니라 같은 트랜잭션이므로 ④~⑦ 이 성립하지 않는다. ADR-0015 §결정 6 이
*"서명 바이트를 저장해 같은 바이트를 재전송"* 이라고 적은 이유가 이것이다.

### 2-3. 릴레이어 어댑터에 서명/브로드캐스트 분리를 더했다

`RelayerTxPort` 는 지금까지 populate·서명·브로드캐스트를 한 번에 했다. 발행만 갈라야 해서
두 메서드를 더했다.

```ts
signMintCard(param: MintCardParam): Promise<SignedTx>;  // 논스 소비 → 직렬화 큐에 선다
broadcast(rawTx: string): Promise<void>;                // 논스 안 씀 → 큐에 서지 않는다
```

`signMintCardNow` 의 순서는 `rpc-admin-tx.adapter.ts` 의 `signMintNow` 와 같다 —
`getNonce('pending')` → `increment()` → `populateTransaction` → `signTransaction` →
`Transaction.from(rawTx)` 로 해시 확정.

🔴 **`broadcast` 는 `reset()` 을 부르지 않는다.** 그 경로는 논스를 예약하지 않았으므로,
리셋하면 in-flight 인 **남의 예약**을 지운다.

PlayerCard 는 마켓과 다른 주소라 `Contract` 를 하나 더 만들되 **같은 `signer` 를 넘긴다** —
새로 만들면 `NonceManager` 가 둘이 되어 같은 계정에 논스를 각자 배정한다.

### 2-4. 서명 수신 — 검사 순서가 곧 응답 코드다

| # | 검사 | 실패 | 코드 |
|---|---|---|---|
| 1 | 존재하고 본인 것인가 | 404 | `NOT_FOUND` |
| 2 | `MINTING` + `imageCid` 있음 | 409 | `NFT_MINT_NOT_READY` |
| 3 | 아직 서명이 없음 (덮어쓰기 금지) | 409 | `NFT_MINT_NOT_READY` |
| 4 | 마감이 여유를 두고 미래인가 | 422 | `NFT_MINT_SIGNATURE_EXPIRED` |
| 5 | 복원 주소 == 본인 지갑 | 422 | `NFT_MINT_SIGNATURE_INVALID` |
| 6 | `updateMany` (where 에 `mintSignature: null`) | 409 | `NFT_MINT_NOT_READY` |

**3 과 6 이 같은 일을 두 번 한다.** 3 은 편의이고, **경합을 실제로 막는 것은 6** 이다 —
동시 제출 둘이 오면 뒤엣것이 0행을 갱신한다. 서명을 덮어쓰면 이미 서명된 `mintRawTx` 와
어긋나므로 이 방어가 필요하다.

🔴 **5 에서 `owner` 와 `cid` 를 서버가 채운다.** 클라이언트가 보낸 값으로 검증하면
*"당신이 보낸 것에 서명했나"* 가 되어 아무것도 막지 못한다. `cid` 를 행에서 읽는 것이
**사용자가 서명하지 않은 이미지가 영구히 박히는 것**을 막는다.

컨트랙트도 같은 검사를 하지만 여기서 먼저 막는다 — 잘못된 서명이 릴레이어 가스를 태우고,
컨트랙트의 `InvalidSignature` revert 가 `REVERTED` 로 분류돼 **환불 경로를 잘못 깨우기**
때문이다.

### 2-5. 📝 계획에 없던 것 — 서명 문서를 서버가 내려준다

계획서를 쓸 때 빠뜨렸다. **FE 가 무엇으로 서명해야 하는지 알 방법이 없었다.**

EIP-712 도메인의 `verifyingContract` 는 `CHAIN_PLAYER_CARD_ADDRESS` 이고 **서버만 안다.**
FE 가 따로 들고 있게 하면 주소가 두 곳에 살고, 배포로 바뀌면 조용히 어긋난다.

저장소에 이미 답이 있다 — 베팅·수령·인출이 `intents` 로 서명 문서를 내려준다. 발행에는
그 자리가 이미 있었다: **`POST :mintId/mint` 가 `cid` 를 확정하는 호출**이고, `cid` 없이는
서명 문서를 만들 수 없으므로 그보다 먼저일 수도 없다. 그래서 그 응답에
`signingPayload` 를 더했다.

```jsonc
{ "cid": "bafkrei…", "spentMileage": "1000",
  "signingPayload": { "primaryType": "MintCard", "domain": {…}, "types": {…}, "message": {…} } }
```

**`nonce`·`deadline` 을 서버가 발급한다**(10분). 클라이언트가 정하면 마감을 몇 시간으로
늘려 서명이 오래 살아 있게 만들 수 있다. 발급한 값은 **저장하지 않는다** — 사용자가 서명과
함께 되돌려주고 서버가 그 값으로 검증한다(인출과 같은 방식). 이것이 계획서 §7-2 의 열린
질문(마감 상한)을 닫는다.

`mock` 환경에서는 `MOCK_PLAYER_CARD_ADDRESS`(`0x…0761`) 자리표시자를 쓴다 —
`claim-signature.ts` 의 같은 규약이고, `rpc` 모드에서는 env 검증이 진짜 주소를 강제하므로
**실제 체인에 가짜 주소로 붙을 수 없다.**

### 2-6. 확정 실패 판정 — 둘뿐이고 넓히지 않는다

```ts
const FAIL_ON = new Set(['REVERTED', 'INSUFFICIENT_GAS_FUNDS']);
```

이 집합이 곧 -762 의 환불 조건이 되고, 환불은 `imageCid` 를 비워 **1인 1민팅 잠금을 푼다.**
갔는지 모르는 상태에서 확정으로 읽으면 진짜 이중 민팅이다.

값이 `charge-mint.worker.ts` 의 `FAIL_LEDGER_ON` 과 같다. **우연이 아니라 ADR-0016 §결정 3 이
그것을 빌리라고 한 것**이다. 가져다 쓰지 않고 다시 선언한 이유는 `no-cross-module-import` 가
모듈 간 import 를 막기 때문이고, 합치면 한쪽을 고칠 때 다른 쪽이 조용히 따라 바뀐다.

🔴 **이 워커는 상태를 `FAILED` 로 바꾸거나 환불하지 않는다.** 사유를 `mintFailReason` 에
적어 전송 루프에서 빼는 데까지만 한다 — 되돌리는 것은 -762 다(§4-1).

## 3. 검증 결과

| 명령 | 결과 |
|---|---|
| `pnpm lint` | ✅ Done |
| `pnpm typecheck` | ✅ Done (4개 프로젝트) |
| `pnpm depcruise` | ✅ **0 violations** (408 modules, 1751 dependencies) |
| `prisma migrate status` (test DB) | ✅ 30 migrations · Database schema is up to date |
| `pnpm test` — shared | ✅ 7 suites / **98 passed** |
| `pnpm test` — BE 단위 | ✅ 79 suites / **1749 passed** |
| `pnpm test` — e2e | ✅ 50 suites / **1001 passed** (5 skipped) |

### 3-1. 새로 고정한 것

**워커 단위** (`nft-chain-send.worker.spec.ts`, 16 케이스) — 목이 `sign`·`broadcast`·`update`
를 **불린 순서대로** 기록하고 그 순서를 단정한다.

- 서명 → 저장 → 브로드캐스트 순서
- 🔴 식별 정보 네 칸이 **브로드캐스트 전에 한 UPDATE** 로 들어간다
- 🔴 저장이 실패하면 **브로드캐스트하지 않고** 틱을 끝낸다
- 🔴 재전송은 **저장된 바이트 그대로** — 새로 서명하지 않는다
- 🔴 **보내기 전에** 시도 횟수를 센다 (죽어도 상한이 찬다)
- 🔴 결과 불명 하나가 그 틱의 신규 서명을 멈춘다
- 실패 6종 × 확정 여부 — `REVERTED`·`INSUFFICIENT_GAS_FUNDS` 만 확정
- 🔴 확정 실패에도 `status`·`imageCid` 를 건드리지 않는다
- 후보 `where` 에 서명·`imageCid`·미전송·`txHash: null` 이 전부 걸려 있다
- `Bytes` 컬럼을 `select` 하지 않는다

**서명 접수 단위** (`nft-mints.service.spec.ts`, 11 케이스) — **진짜 지갑으로 서명한다.**
목으로 만들면 `verifyTypedData` 가 하는 일을 검사하지 못하고, 그 계산이 컨트랙트와 같은지가
이 티켓의 요점이다.

- 🔴 다른 `cid` 에 서명한 값 → 422 (서버가 행의 `cid` 로 검증한다)
- 남의 지갑 서명 → 422 · 형식이 깨진 서명 → **500 이 아니라 422**
- 마감이 지났거나 여유 안에 들면 → 422
- 경합 조건이 `where` 에 실린다

**e2e** (`nft-mint-signature.e2e-spec.ts`, 9 케이스) — 목으로는 볼 수 없는 것

| 본 것 | 유닛으로 안 되는 이유 |
|---|---|
| 서버 도메인으로 서명 → 서버가 검증, **한 바퀴가 닫힌다** | 앱 전체를 띄워야 도메인 조립과 검증이 같은 값을 쓰는지 보인다 |
| 접수한 값이 실제 컬럼에 들어갔다 | 목은 저장하지 않는다 |
| 두 번째 제출 409 | DB 가 0행을 갱신하는 것을 봐야 한다 |
| `deadline` 오프셋 없음 → 400, 없는 키 → 400 | 전역 파이프가 목 밖이다 |
| `mintId=abc` → 400 | 경로 DTO + 전역 파이프 |

### 3-2. 실행하지 못한 검증

- 🔴 **실제 체인에 `mintFor` 를 보내 보지 않았다.** `CHAIN_E2E` 가 미설정이라 e2e 전체가
  mock 어댑터로 돌았다. `signMintCard` 의 실제 논스 예약·`populateTransaction`·가스 추정,
  그리고 `mapEthersError` 의 실분류는 **확인되지 않았다.** 실행에는 로컬 체인과
  PlayerCard 배포가 필요하다.
- **파이프라인 전체를 이어서 돌려 보지 않았다.** 행을 만드는 -758 과 이미지를 채우는 -759 가
  아직 없어서, e2e 는 관문을 통과한 행을 직접 심어 검사했다.

## 4. 아직 안 끝난 것 · 남은 위험

### 4-1. 🔴 -762 머지 전까지 확정 실패 행이 `MINTING` 으로 남는다

이 워커는 사유만 적고 상태를 바꾸지 않는다. **-762 가 머지되기 전 그 창에서는** 전송이
확실히 실패한 행이 `MINTING` 인 채 남고, 사용자 화면에는 "발행 중" 으로 보인다. 마일리지도
아직 돌아가지 않는다.

계획 단계에서 사용자와 합의한 중간 상태다. **두 MR 을 연달아 머지하면 창이 짧다.**

### 4-2. ⚠️ 릴레이어 논스를 수령·인출·배치와 공유한다

발행 전송이 논스를 물고 있으면 **그쪽 응답이 밀린다.** 티켓 참고란이 이미 감수하기로 한
것이고, 새 장치를 만들지 않았다 — 어댑터의 직렬화 큐가 이미 넷을 한 줄로 세우고
`NFT_SEND_MAX_ATTEMPTS`(기본 5)가 무한 재전송을 막는다.

반대 방향도 사실이다: 수령·인출이 논스를 막으면 발행도 밀린다. **릴레이어 계정이 하나인
동안은 구조적으로 그렇다.**

### 4-3. 🔴 상한을 넘긴 행을 볼 사람이 없다

`mintAttempts` 가 `NFT_SEND_MAX_ATTEMPTS` 에 닿으면 재전송 후보에서 빠지고 **아무도 집지
않는다.** 충전 쪽에는 복구 서비스가 `MINT_DELAY_MANUAL_REVIEW:` 를 붙여 수동 확인 목록을
만들지만, 이쪽에는 그런 루틴이 없다.

ADR-0016 §결과가 *"전송 결과가 끝내 불명인 행의 수동 처리 절차"* 를 열어 둔 채다.
**운영 절차가 정해지기 전까지 이 행들은 로그에만 남는다.**

### 4-4. 🔴 배포 환경에 `CHAIN_PLAYER_CARD_ADDRESS` 를 넣어야 한다

`CHAIN_ADAPTER=rpc` 면 **필수**다. 없으면 부팅이 실패한다 — 조용히 도는 것보다 낫다고 보고
그렇게 만들었다. 값은 [-704](https://ssafy.atlassian.net/browse/S15P21A503-704)(Amoy 재배포,
이정태)가 확정한다.

> 📌 이전 티켓의 `PINATA_ADAPTER=http` 와 함께 **배포 전 env 점검 목록**에 올라가야 한다.
> 그쪽은 빠뜨리면 조용히 잘못 도는 쪽이라 더 위험하다.

### 4-5. `MINT_SIGNATURE_TTL_SECONDS` 를 env 로 빼지 않았다

10분 고정이다. 수령·인출과 같은 값이고 *"환경마다 달라야 할 이유가 없다"*(CLAUDE.md §2-2).
시연에서 짧게 쓰고 싶어지면 그때 판단한다.

## 5. 계획서에서 벗어난 것

| 계획 | 실제 | 이유 |
|---|---|---|
| 서명 문서를 FE 가 알아서 | **`POST :mintId/mint` 응답에 포함** | 도메인의 `verifyingContract` 를 서버만 안다 (§2-5) |
| `nonce`·`deadline` 을 FE 가 정함 | **서버 발급 (10분)** | 클라이언트가 마감을 늘릴 수 있다. §7-2 의 열린 질문을 닫는다 |
| 검증을 서비스에 인라인 | `mint-card-signature.ts` 로 분리 | `claim-signature.ts` 와 같은 모양. `as const` 를 ethers 가 받는 가변 배열로 펼쳐야 한다 |
| 주소 없으면 거절 | `MOCK_PLAYER_CARD_ADDRESS` 자리표시자 | 저장소 규약(claims·bets)을 따른다. rpc 모드는 env 가 막는다 |
| (언급 없음) | **기존 스펙 7개 수정** | 새 env 필수 조건과 포트 확장이 픽스처·가짜 구현을 깼다 (§3-9) |

계획서 §3-8·§3-9 에 같은 내용을 적어 두었다.

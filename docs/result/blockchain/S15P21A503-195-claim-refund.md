# S15P21A503-195 — 수령·환불 컨트랙트 함수 구현 (결과)

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-195](https://ssafy.atlassian.net/browse/S15P21A503-195) `[BE] 수령·환불 컨트랙트 함수 구현` |
| 상위 에픽 | [S15P21A503-96](https://ssafy.atlassian.net/browse/S15P21A503-96) `[DEV] 1.7 사용자가 정산 결과를 수령한다.` |
| 브랜치 | `feature/S15P21A503-195-claim-refund` (`develop` 기준) |
| 계획서 | [`S15P21A503-195-claim-refund.md`](../../plan/blockchain/S15P21A503-195-claim-refund.md) |
| 결과 | **`claimFor` 를 구현했다.** 예치금이 컨트랙트에서 나가는 첫 경로다. 정산 이벤트는 `Claimed`, 취소 이벤트는 `Refunded` 를 발행하고, 중복 수령은 `AlreadyClaimed` 로 막으며, 실패는 전부 되돌린다. **ABI 는 바뀌지 않았다.** |
| 검증 | `pnpm --filter contracts test` 166 passing · `pnpm lint` · `pnpm typecheck` 통과 |

---

## 0. 개념 정리 — 이 문서에 계속 나오는 말

이 프로젝트를 처음 보는 사람을 위해 먼저 잡는다. 여기 있는 용어는 전부 이 저장소가 이미 쓰던 말이다.

| 말 | 뜻 |
|---|---|
| **마켓** | `PredictionMarket` 컨트랙트. 예측 이벤트의 생성·참여·확정·정산을 담는다 |
| **포인트** | `PointToken` 컨트랙트가 관리하는 잔액. 현금이 아니라 서비스 내부 화폐다 |
| **릴레이어** | 사용자를 대신해 트랜잭션을 보내는 서버 지갑. 사용자는 **가스비를 내지 않고 서명만** 한다 |
| **EIP-712** | 사람이 읽을 수 있는 구조체에 서명하는 이더리움 표준. 릴레이어가 값을 바꿔 제출하지 못하게 막는다 |
| **논스(nonce)** | 서명 재사용 방지용 일회용 번호. 이 프로젝트는 순서 없는 **비트맵** 논스를 쓴다 (`-183`) |
| **풀(pool)** | 한 이벤트에 걸린 포인트의 합. `totalPool` 은 전체, `winnerPool` 은 적중 선택지에 걸린 몫 |
| **rake** | 풀에서 떼는 수수료 (5%) |
| **netPool** | `totalPool - rake`. 적중자들이 나눠 갖는 금액 |
| **인덱서** | 체인 로그를 읽어 DB 를 갱신하는 백엔드 컴포넌트. **로그만 보고 조회는 하지 않는다** (ADR-0002) |
| **먼지(dust)** | 내림 나눗셈으로 나눠 떨어지지 않고 남는 잔액 |

### 이 티켓 전의 상태 — 돈이 들어가기만 했다

```text
사용자 ──[placeBetBatch]──▶ 마켓          예치       ✅ -184
                            마켓          확정·취소   ✅ -190
                            마켓 ──?──▶ 사용자      지급       ❌ 출구가 없었다
```

`-184` 가 포인트를 마켓으로 옮기고 `-190` 이 결과를 확정했지만, **둘 다 돈을 내보내지 않는다.**
`cancel` 의 주석이 그 사실을 명시하고 있었다 — *"실제 환불 지급은 `-195`"*.
이 티켓이 그 화살표를 만들었다.

---

## 1. 구조 — 무엇이 어디에 생겼는가

### 1-1. 바뀐 파일

```text
contracts/
  contracts/PredictionMarket.sol      +277 / -54   ← 구현 본체
  test/PredictionMarket.ts            +805         ← 검증
packages/shared/
  src/eip712.ts                       +46          ← 수령 서명 타입 (프론트·백엔드 공용)
  src/index.ts                        +2           ← 공개 표면에 두 줄
docs/
  plan/blockchain/S15P21A503-195-claim-refund.md   ← 계획서
  result/blockchain/S15P21A503-195-claim-refund.md ← 이 문서
```

**`be/` 와 `fe/` 는 건드리지 않았다.** 인덱서 핸들러와 수령 API 는 `-196` 의 완료 기준이다.

**`contracts/abi/PredictionMarket.json` 도 건드리지 않았다.** 이것이 중요하다 — §4-1 참조.

### 1-2. `PredictionMarket.sol` 안에서 늘어난 것

| 종류 | 이름 | 무엇인가 |
|---|---|---|
| 인터페이스 함수 | `IPointToken.transfer` | 마켓이 **자기 잔액에서** 사용자에게 보낸다. 예치는 `transferFrom`, 지급은 `transfer` 다 |
| 상태 | `_claimed[eventId][bettor]` | 수령 완료 표식. 중복 수령을 막는 유일한 근거 |
| 상수 | `_CLAIM_TYPEHASH` | EIP-712 수령 서명의 구조 |
| private 함수 | `_recoverSigner` | 서명 복원. `_recoverBetSigner` 에서 **떼어냈다** |
| private 함수 | `_rake` | 수수료 식. `settle` 에서 **떼어냈다** |
| external 함수 본문 | `claimFor` | `_stub()` → 실제 구현 |

**external 함수·이벤트·에러는 하나도 늘지 않았다.** 필요한 것이 전부 `-151` 때 이미 선언돼 있었다 —
`Claimed` · `Refunded` 이벤트와 `AlreadyClaimed` · `NothingToClaim` 에러는 **선언만 있고 쓰는 코드가 없는 상태**였다.
이 티켓이 그 넷을 처음으로 사용하는 코드를 넣었다.

### 1-3. `claimFor` 가 하는 일 — 전체 그림

```text
claimFor(eventId, bettor, nonce, deadline, signature)
   │
   ├─ ① msg.sender != 릴레이어 ────────────────▶ revert NotRelayer
   ├─ ② 없는 이벤트 ──────────────────────────▶ revert EventNotFound
   ├─ ③ 서명이 bettor 의 것이 아님 ─────────────▶ revert InvalidSignature
   ├─ ④ deadline 지남 ────────────────────────▶ revert SignatureExpired
   ├─ ⑤ 논스가 이미 쓰임 ─────────────────────▶ revert NonceAlreadyUsed
   ├─ ⑥ 이미 수령함 ──────────────────────────▶ revert AlreadyClaimed
   ├─ ⑦ 참가 기록 없음 (staked == 0) ──────────▶ revert NothingToClaim
   │
   ├─ state == CANCELLED  ──▶ transfer(staked)  ──▶ emit Refunded
   ├─ state == OPEN       ──────────────────────▶ revert NothingToClaim  (아직 정산 전)
   └─ state == SETTLED
        ├─ 미적중 ─────────────────────────────▶ revert NothingToClaim
        └─ 적중  ──▶ transfer(payout) ─────────▶ emit Claimed
                     payout = staked × netPool ÷ winnerPool  (내림)
```

### 1-4. 배당 산식 — 세 곳이 같은 말을 해야 한다

```text
netPool = totalPool - rake
payout  = floor(staked × netPool ÷ winnerPool)
```

| 어디 | 무엇을 하나 |
|---|---|
| `PredictionMarket.claimFor` | **실제로 돈을 보낸다** (이 티켓) |
| `be/src/indexer/handlers/settle.ts` | 로그를 받아 DB 의 `payoutAmount` 를 채운다 (`-194`, 머지 완료) |
| `packages/test-vectors/payout/settlement.json` | 두 구현이 대조하는 기대값 4종 |

**셋이 갈라지면 화면에 뜬 금액과 지갑에 들어온 금액이 달라진다.** 그래서 이 티켓의 테스트는
공용 벡터 네 시나리오의 숫자를 그대로 재현한다 (§3-2).

---

## 2. 코드 — 파일별로 무엇을 왜 그렇게 썼는가

### 2-1. `contracts/contracts/PredictionMarket.sol`

#### (1) `IPointToken` 에 `transfer` 를 더했다

```solidity
function transfer(address to, uint256 value) external returns (bool);
```

`PointToken.transfer` 는 `onlyMarket` 이고 **호출자(= 마켓) 자신의 잔액**에서 나간다.
예치금이 마켓 이름으로 들어와 있으므로 지급은 `transferFrom` 이 아니라 이 함수다.

인터페이스가 최소 표면을 유지하는 것은 `-184` 가 정한 방침이다 —
*"필요해지는 시점에 하나씩 늘립니다"*. 남은 하나(`burnFrom`)는 `-198` 이 넣는다.

#### (2) 중복 수령 표식은 **새 매핑**이다

```solidity
mapping(uint256 => mapping(address => bool)) private _claimed;
```

`_bets[eventId][bettor].amount` 를 0 으로 지우는 방법도 있었지만 쓰지 않았다.
`amount != 0` 은 `-184` 가 **"이 사람은 참가했다"** 의 뜻으로 쓰고 있어서(`ALREADY_PARTICIPATED`
판정), 지우면 한 값이 두 가지를 뜻하게 된다. 그러면 두 번째 수령의 답이 `NothingToClaim` 이 되어
**`AlreadyClaimed` 를 발생시키는 경로가 아예 사라진다.**

사용자에게 이 둘은 다른 말이다 — "받을 게 없다" 는 미적중이고, "이미 받았다" 는 지갑을 확인하라는 뜻이다.

#### (3) 수령 서명에는 **금액이 없다**

```solidity
bytes32 private constant _CLAIM_TYPEHASH =
    keccak256("Claim(uint256 eventId,address bettor,uint256 nonce,uint64 deadline)");
```

`_BET_TYPEHASH` 는 `amount` 를 포함한다. 베팅 금액은 **사용자가 정하는 값**이라,
서명에서 빼면 릴레이어가 금액을 고쳐 걸 수 있기 때문이다.

수령에는 그 위험이 없다. **지급액은 컨트랙트가 풀에서 계산하므로 사용자가 서명할 수 있는 값이 아니다.**
릴레이어가 고를 수 있는 값은 `eventId` 뿐이고, 그것은 서명 안에 들어 있다
(§3-1 의 "eventId 바꿔치기" 테스트가 이것을 지킨다).

배당인지 환불인지도 서명에 없다. **컨트랙트가 이벤트 상태를 보고 나눈다.**
사용자는 "이 이벤트에서 받겠다" 만 서명한다.

#### (4) 검사 순서 — ③(서명)이 ⑤(논스)보다 앞이다

`placeBetBatch` 와 같은 이유다. 서명으로 확인되기 전의 `bettor` 는 릴레이어가 적어 넣은 값일 뿐이다.
논스를 먼저 소비시키면 **아무나 남의 주소로 논스를 태울 수 있고**, 그 계정의 진짜 서명이
나중에 거부된다.

#### (5) 논스는 **성공할 때만** 소비된다

배치와 결정적으로 다른 점이다.

| | `placeBetBatch` (`-184`) | `claimFor` (이 티켓) |
|---|---|---|
| 실패 처리 | `BetRejected` 로그 + 다음 항목으로 | **트랜잭션 전체 revert** |
| 실패 시 논스 | 소비된다 (같은 서명이 두 번 판정되면 안 되므로) | **풀린다** (되돌아가므로) |
| 왜 다른가 | 접수 시 잔액을 **먼저 깎아서**, 거절이 로그로 안 나오면 되돌려 줄 자리가 사라진다 | 수령에는 선지급이 없다. "아무 일도 일어나지 않음" 이 정확한 결과다 |

그래서 **일시적 실패는 같은 서명으로 재시도할 수 있다.** 정산 전에 눌러 실패해도 정산 후에
그 서명이 그대로 통한다 — `-196` 의 재시도가 이 성질에 기댄다. §3-1 의 "정산 전" 테스트가
`isNonceUsed` 가 여전히 `false` 임을 확인하고, 이어서 정산 후 같은 서명으로 성공시킨다.

그럼에도 논스가 필요한 이유는 **성공한 수령의 서명이 다시 제출되는 것**을 막기 위해서다.
`_claimed` 도 그것을 막지만, 두 방어는 서로 다른 것을 본다 — **논스는 서명, `_claimed` 는 사람**이다.
같은 사람이 **새 서명으로** 두 번 수령하려는 것은 `_claimed` 만 막는다 (§3-3).

#### (6) 0 나눗셈이 불가능한 이유

```solidity
if (bet.optionIndex != betEvent.winningOptionIndex) revert NothingToClaim();
…
uint256 payout = (staked * (totalPool - _rake(totalPool, winnerPool))) / winnerPool;
```

나눗셈 줄에 닿았다는 것은 이 사람이 **적중 선택지에 `staked` 를 걸었다**는 뜻이고,
그 금액이 `winnerPool` 에 들어 있다. 즉 `winnerPool >= staked > 0` 이다.

적중자가 0명인 정산(`winnerPool == 0`)은 그 앞의 "미적중" 줄에서 **참가자 전원이 걸러진다** —
아무도 적중 선택지에 걸지 않았으므로 이 조건을 통과하는 사람이 없다.
§3-2 의 시나리오 3 테스트가 그 사실의 증거다.

#### (7) 곱셈이 먼저다

`staked * (netPool) / winnerPool` 이지 `staked * (netPool / winnerPool)` 이 아니다.
후자로 쓰면 비율을 먼저 내려서 대부분의 배분에서 0 이 나온다. 나눗셈은 마지막 한 번뿐이어야 한다.

#### (8) 두 곳에서 떼어낸 헬퍼 — **계획서 §7 질문 2 로 확인받았다**

`_recoverSigner` 와 `_rake` 는 기존 함수의 본문을 바꾼다. `CLAUDE.md` §2-3 은
"망가지지 않은 것을 리팩터링하지 않는다" 고 하므로 착수 전에 확인을 받았다.

| 헬퍼 | 어디서 뗐나 | 복제하면 무슨 일이 나는가 |
|---|---|---|
| `_recoverSigner` | `_recoverBetSigner` (`-184`) | 65바이트 검사·`s` 가변성 검사가 두 벌이 되고, **한쪽만 고치면 다른 쪽이 조용히 뚫린다** |
| `_rake` | `settle` (`-190`) | `rake` 는 로그로만 나가고 저장되지 않는다. 식이 갈라지면 **로그에 실린 배당 총액과 실제 지급 총액이 달라지고**, 로그만 보는 인덱서는 어느 쪽이 틀렸는지 알 수 없다 |

두 함수의 **동작은 바뀌지 않았다.** `-184`·`-190` 의 기존 테스트가 그대로 통과하는 것이 그 확인이다.

### 2-2. `packages/shared/src/eip712.ts`

`CLAIM_EIP712_TYPES` 와 `ClaimSignaturePayload` 를 더하고 `index.ts` 에 공개했다.

이 파일이 이 티켓을 미리 지목하고 있었다 —
*"수령(claimFor)·인출(withdrawFor)의 타입은 여기 없다. 그 서명 구조는 S15P21A503-195·-198 이 정한다"*.
그 문장을 지금 상태에 맞게 고쳤다 (수령은 있고 인출은 아직 없다).

**세 곳이 한 글자도 다르면 안 된다** — 컨트랙트의 `_CLAIM_TYPEHASH`, 여기의 `CLAIM_EIP712_TYPES`,
그리고 테스트의 `CLAIM_TYPES`. 어긋나면 서명은 정상적으로 만들어지고 **체인만 거부**하므로
프론트에서는 원인이 보이지 않는다.

### 2-3. `contracts/test/PredictionMarket.ts`

- **§8 스텁 테스트가 하나로 줄었다.** `claimFor` 가 더 이상 `NotImplemented` 로 되돌지 않는다.
  남은 스텁은 `withdrawFor`(`-198`) 하나뿐이고, 그것이 있는 동안 `_stub()` 과 `NotImplemented` 가 살아 있다.
- **§14 `claimFor (S15P21A503-195)` 를 더했다** — 22개 테스트. 픽스처 구성은 `-190` 과 같다.

기대 지급액은 `packages/test-vectors/payout/settlement.json` 에서 왔지만 **import 하지 않았다.**
시나리오 번호를 주석으로 가리키고 숫자는 리터럴로 적었다 — `-190` 과 같은 방식이고,
`contracts` 워크스페이스에 새 의존성을 만들지 않기 위해서다 (계획서 §7 질문 3 으로 확인받았다).

---

## 3. 검증 결과

### 3-1. 실제로 돌린 명령

```bash
pnpm --filter contracts test     # 166 passing (5s)  ← 이 티켓이 22개를 더했다
pnpm --filter @app/shared test   # 50 passing
pnpm lint                        # be · @app/shared — Done
pnpm typecheck                   # contracts · @app/shared · be · fe — Done
```

> ⚠️ `pnpm typecheck` 가 처음엔 `be` 에서 실패했다 — **이 변경 때문이 아니다.**
> 로컬의 `packages/shared/dist` 가 `-184` 이전 상태로 낡아 있어 `BET_EIP712_TYPES` 를
> 내보내지 않고 있었다. `dist` 는 git 이 추적하지 않는 빌드 산출물이라
> `pnpm --filter @app/shared build` 로 다시 만든 뒤 전부 통과했다.
> **`packages/shared` 를 고친 뒤에는 `be`·`fe` 를 타입체크하기 전에 빌드가 필요하다.**

### 3-2. 새로 더한 22개 테스트

| 묶음 | 무엇을 지키나 |
|---|---|
| **14-1 권한과 대상** (2) | 릴레이어가 아니면 `NotRelayer` (**관리자도 안 된다**) · 0번과 범위 밖 id 는 `EventNotFound` |
| **14-2 서명·만료·논스** (6) | 다른 사람의 서명 · `eventId` 바꿔치기 · 0 주소 · 길이/`s` 가변성/`v` 규격 밖 → 전부 `InvalidSignature`. 만료 → `SignatureExpired` (경계는 `deadline` 그 초까지 유효). 논스 재사용 → `NonceAlreadyUsed` |
| **14-3 적중 배당** (6) | 공용 벡터 시나리오 1·2·3 · 미적중 · 미참가 · 정산 전 |
| **14-4 취소 환불** (3) | 공용 벡터 시나리오 4 · 로그 분기 · 진 쪽도 원금을 받는다 |
| **14-5 중복 수령** (2) | 배당·환불 양쪽에서 두 번째가 `AlreadyClaimed` · 수령 기록은 이벤트별로 따로다 |
| **14-6 실패는 되돌린다** (2) | 실패 후 잔액도 논스도 그대로 · 성공한 수령만 논스를 소비 |

### 3-3. 공용 벡터 4종을 그대로 재현했다

| 시나리오 | 조건 | 기대 | 결과 |
|---|---|---|---|
| 1. 나누어떨어지는 정산 | `totalPool 10000` · `winnerPool 4000` | 1000 → **2375** · 3000 → **7125** | ✅ `Claimed` 인자와 `balanceOf` 증가분이 둘 다 일치 |
| 2. 절사 먼지 | `totalPool 10000` · `winnerPool 3000` | 1000 → **3166** · 2000 → **6333** · 합계 9499 | ✅ 마켓에 **501** 남음 (수수료 500 + 먼지 1) |
| 3. 적중자 0명 | `totalPool 5000` · `winnerPool 0` | 전원 미지급 | ✅ 참가자 전원 `NothingToClaim`, 풀 5000 이 마켓에 남음 |
| 4. 경기 취소 | `totalPool 8000` | 3000 → **3000** · 5000 → **5000** | ✅ `Refunded`, 마켓 잔액 **0** (수수료 없음) |

### 3-4. 중복 수령을 막는 것이 `_claimed` 라는 사실

14-5 의 두 번째 수령은 **논스를 바꾼 새 서명**으로 보낸다.
논스만으로는 막히지 않는 경로이고, `_claimed` 가 없으면 그 자리에서 두 번째 지급이 나간다.
잔액이 늘지 않았다는 것까지 함께 확인한다.

### 3-5. ABI 가 바뀌지 않았다

테스트 §1 `abi/PredictionMarket.json 이 컴파일 산출물과 같다` 가 **손대지 않은 채로 통과했다.**
`pnpm --filter contracts export-abi` 를 돌릴 필요가 없었다.

이것이 의도된 결과다 — 함수 시그니처·이벤트·에러를 하나도 늘리지 않았기 때문이다.
`external 함수는 계획한 10개뿐이다` · `도메인 이벤트는 8종뿐이다` · 에러 셀렉터 5종 고정도
모두 그대로 통과한다. **백엔드가 박아 둔 ABI 조각을 고칠 필요가 없다.**

---

## 4. 아직 안 끝난 것 · 남은 위험

### 4-1. 완료 기준은 전부 채웠다

| # | 완료 기준 | 상태 |
|---|---|---|
| ① | 서명 기반 개별 수령 | ✅ EIP-712 `Claim` + 비트맵 논스 + 만료 |
| ② | 정산 이벤트는 배당 지급 로그를 | ✅ `Claimed(eventId, user, amount)` |
| ③ | 취소 이벤트는 원금 환불 로그를 | ✅ `Refunded(eventId, user, amount)` |
| ④ | 중복 수령 차단 | ✅ `_claimed` + `AlreadyClaimed` |
| ⑤ | 실패는 되돌린다 | ✅ 전부 revert. 거절 로그 없음 |

### 4-2. 이 티켓 뒤에 남는 것

1. **`-196` 이 아직 `Claimed`·`Refunded` 를 읽지 않는다.**
   체인은 지급하고 로그도 남기지만 DB 의 잔액·수령 상태는 그대로다.
   [`be/src/indexer/handlers/index.ts`](../../../be/src/indexer/handlers/index.ts) 에 핸들러를
   등록하고 `rpc-chain.adapter.ts` 의 `WATCHED_EVENTS` 에 두 로그를 더하는 것이 `-196` 의 몫이다.
   **그때까지 화면에는 수령 결과가 뜨지 않는다.**

2. **`withdrawFor` 는 여전히 스텁이다** (`-198`). 포인트를 소각해 외부로 인출하는 경로다.

3. **먼지와 적중자 0명 정산의 풀이 컨트랙트에 갇힌다.**
   회수 함수가 없다. `-190` 이 알고 남긴 상태이고 이 티켓의 범위가 아니었다.
   시나리오 2 에서 1 포인트, 시나리오 3 에서 5000 포인트가 마켓에 남는 것을 테스트가 못 박아 두었다 —
   나중에 회수 정책이 생기면 그 값이 얼마인지 여기서 알 수 있다.

4. **`payout == 0` 이 되는 극단값은 `NothingToClaim` 이다.**
   `minBet` 이 1 이고 `totalPool` 이 1 이면 `netPool` 이 0 이라 적중자도 0 을 받는다.
   0 을 보내고 `Claimed(…, 0)` 을 남기면 인덱서가 **"0 포인트를 수령 완료"** 로 기록해
   사용자가 다시 시도할 수 없게 되므로 되돌리는 쪽을 골랐다.
   실제 `minBet` 은 수천 단위라 도달하지 않는다. **테스트로 덮지 않은 유일한 분기다.**

### 4-3. 실행하지 못한 검증

- **`pnpm test`(백엔드 단위 + e2e)를 돌리지 않았다.** `be/` 를 한 줄도 바꾸지 않았고
  `pnpm typecheck` 가 `be` 를 포함해 통과했다. e2e 는 `pnpm infra:up` 이 필요하다.
- **로컬 체인에서 손으로 돌려 보지 않았다.** `pnpm chain:node` + `deploy:local` 로 실제
  트랜잭션을 보내는 확인은 하지 않았다. 하드햇 인메모리 체인 테스트가 같은 EVM 을 쓰고
  실제 `PointToken` 과 연결한 상태로 돌지만, 배포 스크립트 경로는 검증 범위 밖이다.
- **프론트에서 만든 서명으로 통과시켜 보지 않았다.** 테스트는 ethers 의 `signTypedData` 로
  서명을 만든다. MetaMask 가 만든 서명과 형식이 같지만(둘 다 65바이트 EIP-712),
  실제 지갑 연동 확인은 `-196` 과 프론트 티켓의 몫이다.

### 4-4. 담당자

Jira 담당은 **이정태**다. 사용자 확인을 받고 진행했다 (계획서 §7 질문 4).
MR 전에 담당자와 겹치는 작업이 없는지 확인이 필요하다.

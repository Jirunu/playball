# S15P21A503-195 — 수령·환불 컨트랙트 함수 구현 (계획서)

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-195](https://ssafy.atlassian.net/browse/S15P21A503-195) |
| 제목 | `[BE] 수령·환불 컨트랙트 함수 구현` |
| 유형 · 우선순위 | 작업 · High |
| 상위 에픽 | [S15P21A503-96](https://ssafy.atlassian.net/browse/S15P21A503-96) `[DEV] 1.7 사용자가 정산 결과를 수령한다.` |
| 담당 (Jira) | 이정태 |
| 상태 | `해야 할 일` → **`진행 중`** (이 작업에서 바꿨다) |
| 브랜치 | `feature/S15P21A503-195-claim-refund` (`develop` 기준) |
| 파트 폴더 | `blockchain` (티켓 라벨은 `BE` 지만 바뀌는 파일은 `contracts/` 와 `packages/shared/` 다 — `-173`·`-176`·`-183`·`-184`·`-190` 과 같은 상황) |

> ⚠️ **담당자가 다르다.** Jira 담당은 이정태이고 이 작업은 사용자 지시로 진행한다.
> 머지 전에 담당자와 겹치는 작업이 없는지 확인이 필요하다 (§7 질문 4).

**티켓 완료 기준 (원문)**

> Slice 1.7.1. 서명 기반 개별 수령 함수를 구현한다.
> 완료 기준: 정산 이벤트는 배당 지급 로그를, 취소 이벤트는 원금 환불 로그를 발행하도록
> 상태에 따라 분기하고, 중복 수령을 차단하며 실패는 되돌린다.

쪼개면 이렇다.

| # | 완료 기준 | 지금 상태 | 이 티켓이 하는 일 |
|---|---|---|---|
| ① | **서명 기반** 개별 수령 | `claimFor` 는 `_stub()` 이라 전부 되돌린다 | EIP-712 `Claim` 타입해시 + 논스 + 만료 검증 |
| ② | 정산 이벤트 → **배당 지급 로그** | `Claimed` 이벤트 선언만 있고 발행하는 코드가 없다 | `state == SETTLED` 이고 적중이면 `Claimed` |
| ③ | 취소 이벤트 → **원금 환불 로그** | `Refunded` 도 선언만 있다 | `state == CANCELLED` 면 원금 그대로 `Refunded` |
| ④ | **중복 수령 차단** | `AlreadyClaimed` 에러 선언만 있고 쓰는 곳이 없다 | `_claimed[eventId][bettor]` 표식 + `AlreadyClaimed` |
| ⑤ | **실패는 되돌린다** | — | 배치가 아니라 개별 호출이므로 전부 `revert`. 거절 로그를 남기지 않는다 |

---

## 1. 왜 이 작업이 필요한가

### 1-1. 예치금이 컨트랙트에 갇혀 있다

`-184`(`placeBetBatch`)가 참가자의 포인트를 마켓 컨트랙트로 옮기고, `-190`(`settle`·`cancel`)이
그 풀을 확정하거나 취소 상태로 만든다. **두 티켓 모두 돈을 내보내지 않는다.**
`cancel` 의 주석이 그 사실을 명시하고 있다:

> 예치금은 그대로 컨트랙트에 남고 실제 환불 지급은 `-195`(`claimFor` → `Refunded`)입니다.

즉 지금 체인 위에서는 **누구도 돈을 돌려받을 수 없다.** 이 티켓이 그 유일한 출구를 만든다.

### 1-2. 후속 티켓 두 개가 이 로그를 기다린다

- [`S15P21A503-196`](https://ssafy.atlassian.net/browse/S15P21A503-196) `[BE] 정산 수령 API와 확정 핸들러 구현` — 완료 기준에 *"확정은 지급 로그를 근거로 하며"* 라고 적혀 있다. 그 지급 로그가 `Claimed`·`Refunded` 다.
- [`be/src/indexer/handlers/index.ts`](../../../be/src/indexer/handlers/index.ts) 주석: *"나머지 3종(Claimed · Refunded · Withdrawn)은 각자의 티켓이 여기에 한 줄씩 더한다"*.

### 1-3. 수령 서명 구조를 정할 티켓이 여기다

[`packages/shared/src/eip712.ts`](../../../packages/shared/src/eip712.ts) 가 못 박아 두었다:

> 수령(claimFor)·인출(withdrawFor)의 타입은 여기 없다. 그 서명 구조는 S15P21A503-195·-198 이
> 정한다 — 도메인만 셋이 공유한다.

프론트가 서명을 만들고 `-196` 이 그것을 릴레이하려면 **양쪽이 같은 타입 문자열**을 써야 한다.
`_BET_TYPEHASH` 와 `BET_EIP712_TYPES` 가 그랬듯, 한 글자만 달라도 서명이 조용히 전부 거부된다.

---

## 2. 현재 상태

### 2-1. 이미 있는 것

| 자산 | 위치 | 이 티켓에서의 역할 |
|---|---|---|
| `_bets[eventId][bettor]` (`optionIndex`, `amount`) | `PredictionMarket.sol` | 누가 어디에 얼마를 걸었는지. **`-184` 가 `-195` 를 위해 `optionIndex` 를 같이 남겨 두었다** |
| `_optionPool[eventId][optionIndex]` | 〃 | `winnerPool` 의 원천 |
| `Event.totalPool` · `winningOptionIndex` · `state` | 〃 | 배당 산식의 나머지 재료 |
| `_tryUseNonce` / `isNonceUsed` | 〃 | 서명 재사용 차단. 주석이 *"되돌려야 하는 호출자(`-195`·`-198`)가 결과가 `false` 일 때 직접 revert 한다"* 고 이미 적어 두었다 |
| `_domainSeparator()` · `_recoverBetSigner` | 〃 | EIP-712 검증 골격 |
| `Claimed` · `Refunded` 이벤트, `AlreadyClaimed` · `NothingToClaim` 에러 | 〃 | `-151` 이 ABI 로 확정. **선언만 있고 쓰는 코드가 없다** |
| `PointToken.transfer(to, value)` (`onlyMarket`) | `PointToken.sol` | 마켓이 자기 잔액에서 사용자에게 보내는 유일한 경로 |
| 정산 공용 벡터 4종 | `packages/test-vectors/payout/settlement.json` | 기대 지급액의 출처 |

### 2-2. 없는 것

- `claimFor` 본문 — `_stub()` → `NotImplemented`
- `IPointToken` 인터페이스의 `transfer` — 지금은 `balanceOf`·`transferFrom` 둘뿐이다.
  인터페이스 주석이 *"`transfer`(배당 지급)는 `-195` … 각자 넣습니다"* 라고 자리를 비워 두었다
- 중복 수령 표식 — `_bets` 는 참가 여부만 알고 수령 여부는 모른다
- `Claim` EIP-712 타입 — 컨트랙트 쪽 typehash 도, `packages/shared` 쪽 타입도 없다

### 2-3. 배당 산식은 이미 확정돼 있다

두 곳이 같은 식을 말하고 있고, 이 티켓은 **그 식을 체인 위에서 다시 세울 뿐 새로 정하지 않는다.**

```text
netPool = totalPool - rake
payout  = floor(bet.amount * netPool / winnerPool)
```

- [`be/src/indexer/handlers/settle.ts`](../../../be/src/indexer/handlers/settle.ts) L19-20 · L108-120 (`-194` 가 구현, 머지 완료)
- [`packages/test-vectors/payout/settlement.json`](../../../packages/test-vectors/payout/settlement.json) 시나리오 4종

`rake` 는 **`settle` 이 로그로만 내보내고 저장하지 않는다.** 그래서 `claimFor` 는 같은 식으로
다시 계산해야 한다 — 그것이 §3-5 의 문제다.

---

## 3. 무엇을 할 것인가

### 3-1. `contracts/contracts/PredictionMarket.sol` — `IPointToken` 에 `transfer` 추가

```solidity
function transfer(address to, uint256 value) external returns (bool);
```

`PointToken.transfer` 는 `onlyMarket` 이고 `msg.sender`(= 마켓)의 잔액에서 나간다.
예치금이 마켓 이름으로 들어와 있으므로 지급도 이 함수다.

### 3-2. 중복 수령 표식 — 새 매핑

```solidity
mapping(uint256 => mapping(address => bool)) private _claimed;
```

**`_bets` 의 `amount` 를 0 으로 지우는 방법을 쓰지 않는다.** `amount != 0` 은 `-184` 가
"참가했다" 의 뜻으로 쓰고 있어서(`ALREADY_PARTICIPATED` 판정), 지우면 두 뜻이 겹친다.
그러면 두 번째 수령의 답이 `NothingToClaim` 이 되어 **`AlreadyClaimed` 에러가 영영 쓰이지 않는다** —
그 에러는 `-151` 이 ABI 에 못 박았고 테스트가 셀렉터 `0x646cf558` 을 고정하고 있다.
사용자에게 "받을 게 없다" 와 "이미 받았다" 는 다른 말이다.

### 3-3. EIP-712 `Claim` 타입

```solidity
bytes32 private constant _CLAIM_TYPEHASH =
    keccak256("Claim(uint256 eventId,address bettor,uint256 nonce,uint64 deadline)");
```

`claimFor` 인자에서 `signature` 만 뺀 전부다 — `_BET_TYPEHASH` 와 같은 규칙이다.
금액이 없는 이유: 지급액은 **컨트랙트가 계산한다.** 사용자가 서명할 수 있는 값이 아니다.

### 3-4. 서명 복원 헬퍼를 나눈다 (`_recoverBetSigner` 손봄)

지금 `_recoverBetSigner` 는 세 가지를 한 몸에 갖고 있다 — ① 65바이트 검사 ② `s` 가변성 검사
③ `\x19\x01` 다이제스트 + `ecrecover`. ①②③ 은 `Bet` 과 무관하고 `Claim` 도 똑같이 필요하다.

```solidity
function _recoverSigner(bytes32 domainSeparator, bytes32 structHash, bytes calldata signature)
    private pure returns (address)
```

를 빼고, `_recoverBetSigner` 는 `structHash` 를 만들어 그것을 부르는 형태로 줄인다.

> **왜 복제하지 않는가.** 복제하면 가변성 검사가 두 벌이 되고, 한쪽만 고치면 다른 쪽이
> 조용히 뚫린다. 두 번째 호출자가 실제로 생긴 지금이 추상화가 정당해지는 시점이다
> (`CLAUDE.md` §2-2 "한 번 쓰는 코드에 추상화를 만들지 않는다" 의 반대편).
> `-184` 의 코드를 건드리므로 **§7 질문 2** 로 확인을 받는다.

### 3-5. 수수료 계산을 한 곳으로 (`settle` 손봄)

```solidity
function _rake(uint256 totalPool, uint256 winnerPool) private pure returns (uint256) {
    return winnerPool == 0 ? totalPool : totalPool - ((totalPool * 95) / 100);
}
```

`settle` 은 이 값을 로그에 싣고, `claimFor` 는 `totalPool - _rake(...)` 로 `netPool` 을 얻는다.

> **왜 복제하지 않는가.** 두 식이 갈라지면 **로그에 실린 배당 총액과 실제 지급 총액이
> 달라진다.** 인덱서는 로그를 믿고 화면에 금액을 띄우는데 지갑에는 다른 값이 들어온다 —
> 어느 쪽이 틀렸는지 로그만 봐서는 알 수 없다. `-190` 의 `settle` 을 건드리므로
> **§7 질문 2** 로 함께 확인을 받는다.

### 3-6. `claimFor` 본문

**검사 순서**

| # | 검사 | 실패 시 |
|---|---|---|
| ① | `msg.sender` 가 릴레이어인가 | `NotRelayer` |
| ② | 이벤트가 존재하는가 | `EventNotFound` |
| ③ | 서명이 `bettor` 의 것인가 (0 주소 포함) | `InvalidSignature` |
| ④ | 만료되지 않았는가 | `SignatureExpired` |
| ⑤ | 논스가 처음 쓰이는가 | `NonceAlreadyUsed` |
| ⑥ | 아직 수령하지 않았는가 | `AlreadyClaimed` |
| ⑦ | 받을 금액이 있는가 | `NothingToClaim` |

**③ 이 ④⑤ 보다 앞인 이유**는 `placeBetBatch` 와 같다 — 서명으로 확인되기 전의 `bettor` 는
릴레이어가 적어 넣은 값일 뿐이고, 그 값으로 **남의 논스를 소비시킬 수 있으면 안 된다.**

**⑤ 는 이 함수에서 성공할 때만 소비된다.** 배치와 달리 아래 어느 검사가 실패해도 트랜잭션
전체가 되돌아가므로 비트도 함께 풀린다. 그래서 **일시적 실패는 같은 서명으로 재시도할 수 있다** —
`-196` 이 재시도 로직을 넣을 때 이 성질에 기댄다.

**분기**

```text
staked = _bets[eventId][bettor].amount
staked == 0                          → NothingToClaim   (참가 기록 없음)

state == CANCELLED                   → Refunded(eventId, bettor, staked)
state == OPEN                        → NothingToClaim   (아직 정산 전)
state == SETTLED
  optionIndex != winningOptionIndex  → NothingToClaim   (미적중)
  적중                                → Claimed(eventId, bettor, payout)
                                       payout = staked * (totalPool - _rake) / winnerPool
```

**0 나눗셈이 불가능한 이유**: 배당 분기에 도달하려면 `optionIndex == winningOptionIndex` 이고
`staked > 0` 이어야 한다. 그러면 `winnerPool = _optionPool[eventId][winningOptionIndex] >= staked > 0` 이다.
적중자 0명(`winnerPool == 0`)인 정산은 그 앞의 "미적중" 줄에서 전원 걸러진다.

**checks-effects-interactions**: `_claimed` 를 세운 **뒤에** `transfer` 를 부른다.
`PointToken` 은 사용자 코드를 부르지 않아 재진입 경로가 없지만, 순서를 지키는 편이 싸다.

### 3-7. `packages/shared/src/eip712.ts` — `Claim` 타입 공개

```ts
export const CLAIM_EIP712_TYPES = {
  Claim: [
    { name: 'eventId',  type: 'uint256' },
    { name: 'bettor',   type: 'address' },
    { name: 'nonce',    type: 'uint256' },
    { name: 'deadline', type: 'uint64'  },
  ],
} as const;

export interface ClaimSignaturePayload { … }
```

`index.ts` 에 export 를 한 줄 더한다. **`BET_EIP712_TYPES` 와 같은 모양·같은 이유**다.

### 3-8. `contracts/test/PredictionMarket.ts`

- **§8 스텁 테스트 수정** — `claimFor` 는 이제 `NotImplemented` 로 되돌지 않는다.
  `withdrawFor`(`-198`) 만 남긴다. 남은 스텁이 하나뿐이므로 `_stub()` 과 `NotImplemented` 는 유지된다.
- **`claimFor (S15P21A503-195)` describe 추가** — `-190` 의 `deployWired`·`openEvent`·`place` 와 같은 구성.

### 3-9. 문서 갱신

- `PredictionMarket.sol` 헤더의 구현 지도에서 `claimFor → -195` 를 ✅ 로 바꾼다
- `claimFor` 의 docstring 에 **`PayoutClaimed` 이라고 적힌 오기**를 실제 이벤트 이름 `Claimed` 로 고친다
  (`-151` 이 남긴 흔적이다. ABI·테스트·인덱서 주석은 전부 `Claimed` 다)

---

## 4. 검증

| # | 단계 | 확인 방법 |
|---|---|---|
| 1 | ABI 가 바뀌지 않았다 | §1 `abi/PredictionMarket.json 이 컴파일 산출물과 같다` 가 그대로 통과. **`export-abi` 를 돌릴 필요가 없어야 정상이다** — 함수 시그니처·이벤트·에러를 하나도 늘리지 않았으므로 |
| 2 | 표면 고정 | `external 함수는 계획한 10개뿐이다` · `도메인 이벤트는 8종뿐이다` · 에러 셀렉터 5종 |
| 3 | 권한·서명·논스 거절 | `NotRelayer` · `EventNotFound` · `InvalidSignature`(불일치·0주소·길이·`s` 가변성) · `SignatureExpired` · `NonceAlreadyUsed` 각각 `revertedWithCustomError` |
| 4 | 적중 배당 | 벡터 시나리오 1 (`10000/4000`, 1000→**2375**, 3000→**7125**) 과 시나리오 2 (`10000/3000`, 1000→**3166**, 2000→**6333**) 를 그대로 재현. `Claimed` 인자와 `token.balanceOf` 증가분이 둘 다 같아야 한다 |
| 5 | 절사 먼지 | 시나리오 2 에서 지급 합계 9499, 컨트랙트에 1 이 남는다 |
| 6 | 미적중 · 정산 전 · 미참가 | 셋 다 `NothingToClaim` |
| 7 | 적중자 0명 | 시나리오 3 (`5000/0`) — 참가자 전원이 `NothingToClaim` |
| 8 | 취소 환불 | 시나리오 4 (`8000`, 3000→**3000**, 5000→**5000**) — `Refunded` 발행, `Claimed` 는 발행되지 않는다 |
| 9 | 중복 수령 | 배당·환불 양쪽에서 두 번째 호출이 `AlreadyClaimed`, 잔액이 두 번 늘지 않는다 |
| 10 | 실패는 되돌린다 | 실패한 호출 뒤 `isNonceUsed` 가 여전히 `false` 이고 잔액이 그대로다 → 같은 서명으로 재시도가 성립한다 |
| 11 | 로그 분기 | 정산 이벤트 수령이 `Refunded` 를 내지 않고, 취소 이벤트 수령이 `Claimed` 를 내지 않는다 |
| 12 | 전체 | `pnpm --filter contracts test` · MR 직전 `pnpm lint` · `pnpm typecheck` 각 1회 |

**기대 지급액의 출처는 `packages/test-vectors/payout/settlement.json` 이다.** 다만 값을 `import`
하지 않고 `-190` 이 그랬듯 **주석으로 시나리오 번호를 가리키고 숫자는 리터럴로 적는다** —
`contracts` 워크스페이스는 `@app/test-vectors` 에 의존하지 않고, 이 티켓에서 의존성을 늘리지 않는다
(§7 질문 3).

---

## 5. 하지 않을 것

| 안 하는 것 | 이유 |
|---|---|
| `withdrawFor` 구현 | `-198` 의 몫. `_stub()` 과 `NotImplemented` 를 남긴다 |
| 인덱서 `Claimed`·`Refunded` 핸들러 | **`-196` 의 완료 기준**이다. `be/` 를 건드리지 않는다 |
| 수령 API · 프론트 서명 화면 | `-196` |
| `rpc-chain.adapter.ts` 의 `WATCHED_EVENTS` 에 두 로그 추가 | 〃. 백엔드 파트 영역이다 |
| 남은 먼지(dust) 회수 함수 | 완료 기준에 없다. external 함수 10개 고정 테스트가 초과를 막는다 |
| 배치 수령 | 완료 기준이 *"개별 수령"* 이고 *"실패는 되돌린다"* 다 — 배치와 양립하지 않는다 |
| `abi/PredictionMarket.json` 재생성 | ABI 가 바뀌지 않는다. 바뀌었다면 그게 버그다 (§4-1) |
| `docs/api_convention.md` · ADR 갱신 | 새 결정이 없다. 산식·이벤트·에러 전부 기존 확정을 따른다 |

---

## 6. 남은 위험

1. **`-196` 이 아직 `Claimed`·`Refunded` 를 읽지 않는다.** 이 티켓이 머지되면 체인은 지급하고
   로그도 남기지만 DB 잔액·수령 상태는 그대로다. `-196` 이 닫는다.
2. **적중자 0명 정산에서 풀이 컨트랙트에 갇힌다.** `settle` 이 `rake = totalPool` 로 두었고
   회수 함수가 없다. `-190` 이 알고 남긴 상태이며 이 티켓의 범위가 아니다.
3. **`payout == 0` 이 되는 극단값.** `minBet` 이 1 이고 `totalPool` 이 1 이면 `netPool` 이 0 이라
   적중자도 0 을 받는다. `NothingToClaim` 으로 되돌린다 — 0 을 보내고 `Claimed(…, 0)` 을 남기면
   인덱서가 "0 포인트를 수령 완료" 로 기록하기 때문이다. 실제 `minBet` 은 수천 단위라 도달하지 않는다.

---

## 7. 열린 질문 — **사용자 확인 완료 (2026-09-04)**

> 네 질문 모두 아래 제안대로 진행하기로 확인받았다.
>
> | 질문 | 결정 |
> |---|---|
> | 1. `packages/shared` 에 `CLAIM_EIP712_TYPES` | **추가한다** |
> | 2. `_recoverSigner`·`_rake` 추출 (`-184`·`-190` 손봄) | **둘 다 추출한다** |
> | 3. 테스트가 `test-vectors` 를 import | **하지 않는다** — 리터럴 + 주석 (`-190` 방식) |
> | 4. 담당자 | **계속 진행한다** |


**질문 1 — `packages/shared` 에 `CLAIM_EIP712_TYPES` 를 넣는 것이 이 티켓 범위인가?**

`eip712.ts` 의 주석은 *"그 서명 구조는 -195·-198 이 정한다"* 라고 이 티켓을 지목한다.
프론트와 `-196` 이 같은 타입 문자열을 써야 서명이 통한다.
→ **넣는 쪽을 제안한다.** 컨트랙트만 정하고 공유 패키지를 비워 두면 `-196` 담당자가
타입을 다시 추정하게 되고, 그것이 `-153` 이 셀렉터를 추정했던 상황의 반복이다.

**질문 2 — `-184`·`-190` 의 코드(`_recoverBetSigner`·`settle`)를 손대도 되는가?**

§3-4 의 서명 복원 헬퍼 분리와 §3-5 의 `_rake` 추출은 **기존 두 함수의 본문을 바꾼다.**
`CLAUDE.md` §2-3 은 "망가지지 않은 것을 리팩터링하지 않는다" 고 한다.
→ **하는 쪽을 제안한다.** 복제하면 가변성 검사와 수수료 식이 각각 두 벌이 되고,
후자가 갈라지는 순간 **로그와 실제 지급액이 달라진다.** 동작은 바뀌지 않으므로
`-190` 의 기존 테스트가 그대로 통과하는 것으로 확인한다.
→ 원치 않으면 `claimFor` 안에 두 식을 복제하고 "`settle` 과 같아야 한다" 는 주석을 단다.

**질문 3 — 테스트가 `packages/test-vectors` 를 `import` 해야 하는가?**

`test-vectors/README.md` 는 *"컨트랙트 테스트와 백엔드 계산 테스트가 같은 파일을 읽는다"* 고 하고
`contracts/package.json` 에 `@app/test-vectors` 를 추가하라고 적어 두었다. 그런데 `-190` 은
의존성을 추가하지 않고 **주석으로 시나리오를 가리키고 숫자는 리터럴**로 적었다.
→ **`-190` 의 방식을 따르는 쪽을 제안한다.** 이 티켓에서 워크스페이스 의존성 구조를 바꾸지 않는다.
→ 진짜로 한 파일을 공유해야 한다면 별도 티켓으로 `-190` 의 테스트까지 함께 옮기는 편이 맞다.

**질문 4 — Jira 담당자가 이정태다.**

이 작업을 계속 진행할지, 담당자에게 넘길지 확인이 필요하다.

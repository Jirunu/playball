# S15P21A503-198 — 인출 소각 컨트랙트 함수 구현 (계획서)

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-198](https://ssafy.atlassian.net/browse/S15P21A503-198) |
| 제목 | `[BE] 인출 소각 컨트랙트 함수 구현` |
| 유형 · 우선순위 | 작업 · High |
| 상위 에픽 | [S15P21A503-97](https://ssafy.atlassian.net/browse/S15P21A503-97) `[DEV] 1.8 사용자는 포인트를 인출한다. (모킹)` |
| 상위 스토리 | [S15P21A503-141](https://ssafy.atlassian.net/browse/S15P21A503-141) `Slice 1.8.1 보유 포인트를 인출한다` |
| 담당 (Jira) | 이정태 |
| 상태 | `해야 할 일` → **`진행 중`** (이 작업에서 바꿨다) |
| 브랜치 | `feature/S15P21A503-198-withdraw-burn` (`develop` 기준) |
| 파트 폴더 | `blockchain` (티켓 라벨은 `BE` 지만 바뀌는 파일은 `contracts/` 와 `packages/shared/` 다 — `-173`·`-176`·`-183`·`-184`·`-190`·`-195` 와 같은 상황) |

> ⚠️ **담당자가 다르다.** Jira 담당은 이정태이고 이 작업은 사용자 지시로 진행한다.
> 머지 전에 담당자와 겹치는 작업이 없는지 확인이 필요하다 (§7 질문 3).

**티켓 완료 기준 (원문)**

> Slice 1.8.1. 서명 기반 개별 인출 함수를 구현한다.
> 완료 기준: 서명과 만료, 논스, 잔액을 검증한 뒤 포인트를 소각하고 인출 로그를 발행하며,
> 실패는 되돌린다. 마켓이 소각 권한을 갖는다.

쪼개면 이렇다.

| # | 완료 기준 | 지금 상태 | 이 티켓이 하는 일 |
|---|---|---|---|
| ① | **서명** 검증 | `withdrawFor` 는 `_stub()` 이라 전부 되돌린다 | EIP-712 `Withdraw` 타입해시 + `_recoverSigner` |
| ② | **만료** 검증 | — | `block.timestamp > deadline` → `SignatureExpired` |
| ③ | **논스** 검증 | `_tryUseNonce` 가 이미 있다 (`-183`) | `false` 면 `NonceAlreadyUsed` 로 revert |
| ④ | **잔액** 검증 | — | `balanceOf(account) < amount` → `InsufficientBalance` (§7 질문 2) |
| ⑤ | 포인트를 **소각** | `PointToken.burnFrom` 은 이미 동작한다 (`-173`) | `IPointToken` 에 `burnFrom` 을 더하고 호출 |
| ⑥ | **인출 로그** 발행 | `Withdrawn` 이벤트가 선언만 있다 | `emit Withdrawn(account, amount, nonce)` |
| ⑦ | **실패는 되돌린다** | — | 배치가 아니라 개별 호출이므로 전부 `revert`. 거절 로그를 남기지 않는다 |
| ⑧ | **마켓이 소각 권한을 갖는다** | ✅ 이미 성립 (`PointToken._market`, `-173`) | 확인만 한다 — 코드 변경 없음 |

---

## 1. 왜 이 작업이 필요한가

### 1-1. 포인트가 나가는 경로가 없다

`-174`(모킹 결제 충전)가 `PointToken.mint` 로 포인트를 **넣는** 경로를 만들었다.
`-195`(`claimFor`)가 마켓에 예치된 돈을 사용자에게 **돌려주는** 경로를 만들었다.

**포인트를 서비스 밖으로 빼는 경로는 아직 없다.** `PointToken.burnFrom` 은
`-173` 이 구현해 두었지만 `onlyMarket` 이라 마켓 컨트랙트만 부를 수 있고,
마켓에는 그것을 부르는 함수가 없다. 즉 지금 `burnFrom` 은 **도달 불가능한 코드**다.
이 티켓이 그 유일한 호출자를 만든다.

### 1-2. 마지막 스텁이다

`contracts/test/PredictionMarket.ts` §8 이 그 사실을 적어 두었다.

> `cancel`·`claimFor` 를 부르던 자리다. `-190`·`-195` 가 그것들을 구현했으므로
> **남은 스텁은 `withdrawFor`(`-198`) 하나뿐이다.** … `-198` 이 머지되면
> `_stub()`·`NotImplemented`·이 테스트가 함께 사라진다.

이 티켓이 끝나면 `PredictionMarket` 의 쓰기 함수 6개가 전부 동작한다.

### 1-3. 후속 티켓이 이 로그와 서명 구조를 기다린다

- [`S15P21A503-199`](https://ssafy.atlassian.net/browse/S15P21A503-199) `[BE] 포인트 인출 API와 소각 확정 처리 구현` — *"신청 즉시 조건부 갱신으로 차감하고, **소각 확정 후** 지급 완료로 전환"*. 그 "소각 확정" 의 근거가 `Withdrawn` 로그다.
- [`packages/shared/src/eip712.ts`](../../../packages/shared/src/eip712.ts) 가 자리를 비워 두었다:
  > 인출(withdrawFor)의 타입은 아직 없다. S15P21A503-198 이 정한다 — 도메인만 셋이 공유한다.

  프론트가 서명을 만들고 `-199` 가 릴레이하려면 **양쪽이 같은 타입 문자열**을 써야 한다.
  한 글자만 달라도 서명은 정상적으로 만들어지고 체인만 거부한다.

---

## 2. 현재 상태

### 2-1. 이미 있는 것 — 이 티켓은 대부분 조립이다

| 자산 | 위치 | 이 티켓에서의 역할 |
|---|---|---|
| `withdrawFor(address,uint256,uint256,uint64,bytes)` 선언 | `PredictionMarket.sol:890` | 표면은 `-151` 이 확정. 본문만 채운다 |
| `Withdrawn(address indexed user, uint256 amount, uint256 nonce)` | 〃 `:242` | 선언만 있고 발행하는 코드가 없다 |
| `_domainSeparator()` · `_recoverSigner(도메인, 구조체해시, 서명)` | 〃 `:1029`·`:1050` | **`-195` 가 `Bet` 전용이던 것을 범용으로 떼어냈다.** 그대로 쓴다 |
| `_tryUseNonce` / `isNonceUsed` | 〃 `:962`·`:916` | 서명 재사용 차단 |
| `NotRelayer`·`InvalidSignature`·`SignatureExpired`·`NonceAlreadyUsed`·`InsufficientBalance` | 〃 `:263`~`:299` | 전부 선언돼 있다. **`InsufficientBalance` 는 아직 쓰는 곳이 없다** |
| `PointToken.burnFrom(from, amount)` (`onlyMarket`) | `PointToken.sol` | 소각 경로. 주석이 *"소각 후 오프체인 지급이 일어납니다 (S15P21A503-198)"* 라고 이미 지목한다 |
| `PointToken.balanceOf` | 〃 | 잔액 검증의 원천. `IPointToken` 에 이미 있다 |
| `Withdrawn` 이벤트 조각 | `be/src/clients/chain/watched-events.ts:17`·`:50` | 백엔드가 이미 이 topic0 을 지켜보고 있다. **백엔드 변경 불필요** |

### 2-2. 없는 것

- `withdrawFor` 본문 — `_stub()` → `NotImplemented`
- `IPointToken` 인터페이스의 `burnFrom` — 지금은 `balanceOf`·`transferFrom`·`transfer` 셋뿐이다.
  인터페이스 주석이 *"`burnFrom`(소각)은 `-198` 이 넣습니다"* 라고 자리를 비워 두었다
- `Withdraw` EIP-712 타입 — 컨트랙트 쪽 typehash 도, `packages/shared` 쪽 타입도 없다
- `withdrawFor` 동작 테스트 — 지금은 "스텁이라 되돌린다" 하나뿐이다

### 2-3. `claimFor` 와 다른 점 — 여기가 설계의 전부다

| | `claimFor` (`-195`) | `withdrawFor` (이 티켓) |
|---|---|---|
| 대상 | 이벤트 하나 (`eventId`) | 계정 자체. **이벤트 개념이 없다** |
| 금액 | 컨트랙트가 풀에서 **계산한다** | 사용자가 **정한다** → 서명 payload 에 들어가야 한다 |
| 돈의 방향 | 마켓 잔액 → 사용자 (`transfer`) | 사용자 잔액 → 소멸 (`burnFrom`) |
| 중복 차단 | 논스 + `_claimed[eventId][bettor]` 두 겹 | **논스 한 겹뿐.** 인출은 같은 사람이 여러 번 하는 것이 정상이다 |
| 상태 분기 | `SETTLED` / `CANCELLED` 로 갈린다 | 없다. 계정 잔액만 본다 |

**금액을 서명에 넣는 것이 필수다.** 컨트랙트 주석(`:888`)이 이미 그 이유를 적어 두었다 —
빼면 릴레이어가 금액을 바꿔 제출할 수 있다. `Bet` 에 `amount` 가 들어간 것과 같은 이유이고,
`Claim` 에 없었던 것은 그 값을 사용자가 정하지 않았기 때문이다.

**중복 차단이 한 겹인 것이 `claimFor` 와의 가장 큰 차이다.** 수령은 이벤트당 한 번뿐이라
"이 사람이 이 이벤트에서 이미 받았는가" 라는 두 번째 질문이 성립했다. 인출에는 그 질문이 없다 —
잔액이 있으면 몇 번이든 뺄 수 있어야 한다. 그래서 **논스가 유일한 재사용 방어**이고,
`-199` 가 논스를 매번 새로 발급해야 한다(`packages/shared/src/nonce.ts`).

---

## 3. 무엇을 할 것인가

### 3-1. `contracts/contracts/PredictionMarket.sol`

**(a) `IPointToken` 에 `burnFrom` 을 더한다**

```solidity
/// @dev 사용자 잔액에서 **없애는** 유일한 경로입니다. 인출은 마켓 밖으로 돈이 나가는 것이
///      아니라 사라지는 것입니다 — 오프체인 지급은 백엔드(`-199`)가 합니다.
function burnFrom(address from, uint256 amount) external;
```

인터페이스 주석의 *"필요해지는 시점에 하나씩 늘립니다"* 규칙을 그대로 따른다.
이것으로 `IPointToken` 이 완성되고 더 늘어날 것이 없다.

**(b) `_WITHDRAW_TYPEHASH` 를 더한다**

```solidity
bytes32 private constant _WITHDRAW_TYPEHASH =
    keccak256("Withdraw(address account,uint256 amount,uint256 nonce,uint64 deadline)");
```

- 필드 이름은 **함수 파라미터 이름과 같게** 잡는다 (`account`, `bettor` 가 아니다).
  `Bet`·`Claim` 이 `bettor` 를 쓴 것과 같은 규칙이다 — 서명 대상은 그 함수의 인자다.
  이미 커밋된 ABI 의 파라미터 이름이 `account` 이므로 바꾸지 않는다.
- `signature` 만 뺀 나머지 **네 인자 전부**가 들어간다.

**(c) `withdrawFor` 본문을 채운다** — 검사 순서는 `claimFor` 를 그대로 따른다

```
① 권한 → NotRelayer
② 서명 → InvalidSignature   (account == 0 도 함께 본다)
③ 만료 → SignatureExpired
④ 논스 → NonceAlreadyUsed
⑤ 금액 → InvalidAmount      (§7 질문 1)
⑥ 잔액 → InsufficientBalance (§7 질문 2)
──────────────────────────────
burnFrom → emit Withdrawn
```

- **② 가 ③④ 보다 앞인 이유는 `claimFor` 와 같다.** 서명으로 확인되기 전의 `account` 는
  릴레이어가 적어 넣은 값일 뿐이다. ④ 를 먼저 두면 아무나 남의 주소로 논스를 소비시킬 수 있다.
- **이벤트 존재 검사(`EventNotFound`)가 없다.** 인출에는 `eventId` 가 없다.
- 상태를 먼저 쓰고 외부 호출을 나중에 한다(checks-effects-interactions) — 논스 소비가
  `burnFrom` 보다 앞이므로 이미 성립한다. `emit` 은 `burnFrom` **뒤**에 둔다.

**(d) `_stub()` 과 `error NotImplemented()` 를 지운다**

마지막 스텁이 사라지므로 둘 다 도달 불가능해진다. **이것은 ABI 변경이다** —
`NotImplemented` 가 에러 목록에서 빠진다. `abi/PredictionMarket.json` 재생성이 따라온다.

**(e) 파일 머리 주석의 진행 표를 갱신한다** (`:37` 의 `withdrawFor → S15P21A503-198`)

### 3-2. `packages/shared/src/eip712.ts` · `index.ts`

`WITHDRAW_EIP712_TYPES` 와 `WithdrawSignaturePayload` 를 더하고 `index.ts` 에서 내보낸다.
`BET`·`CLAIM` 과 같은 모양이다.

```ts
export const WITHDRAW_EIP712_TYPES = {
  Withdraw: [
    { name: 'account', type: 'address' },
    { name: 'amount', type: 'uint256' },
    { name: 'nonce', type: 'uint256' },
    { name: 'deadline', type: 'uint64' },
  ],
} as const;

export interface WithdrawSignaturePayload {
  account: string;
  amount: string;   // uint256 은 10진수 78자리라 number 로 표현할 수 없다
  nonce: string;
  deadline: number; // 유닉스 초
}
```

파일 머리 주석의 *"인출(withdrawFor)의 타입은 아직 없다"* 문장도 함께 고친다.

### 3-3. `contracts/abi/PredictionMarket.json`

`pnpm --filter contracts export-abi` 로 재생성한다. 직접 편집하지 않는다.
바뀌는 것은 `NotImplemented` 에러 항목 하나뿐이다 — 함수·이벤트 표면은 그대로다.

### 3-4. `contracts/test/PredictionMarket.ts`

- §8 의 `'아직 구현되지 않은 쓰기 함수는 NotImplemented 로 되돌린다'` 를 **지운다.**
  스텁이 없어졌으므로 이 테스트는 성립하지 않는다.
- `describe('withdrawFor (S15P21A503-198)')` 를 §14(`claimFor`) 뒤에 더한다.
  `deployWired`·`now`·`signTypedData` 골격은 `claimFor` 블록의 것과 같은 모양으로 짜되,
  이벤트를 열 필요가 없어 훨씬 짧다 (토큰 민팅 → 서명 → 호출).

### 3-5. 문서 — 스텁이 사라져 사실이 아니게 되는 곳

| 파일 | 지금 | 왜 고쳐야 하나 |
|---|---|---|
| `contracts/scripts/deploy-local.ts:331` | *"settle·cancel·claimFor·withdrawFor 는 아직 NotImplemented() 로 되돌립니다"* | `NotImplemented` 가 컨트랙트에서 사라진다. **이 줄은 이 티켓 때문에 거짓이 된다** |
| `contracts/README.md:95~97` | `settle`·`cancel`·`claimFor`·`withdrawFor` 를 전부 `⬜ 스텁` 으로 표시 | 95·96 은 `-190`·`-195` 시점에 이미 낡았다 (§7 질문 4) |
| `contracts/README.md:248~251` | *"`PredictionMarket` 쓰기 함수는 `NotImplemented()` 로 되돌립니다"* | 위와 같다 |

### 3-6. 하지 않는 것은 §6 에 있다

---

## 4. 검증

`contracts/test/PredictionMarket.ts` 에 추가할 테스트다. **`claimFor` 블록의 구성을 따른다.**

| # | 단계 | 확인 방법 |
|---|---|---|
| 1 | 릴레이어가 아니면 거부 | 관리자·사용자 본인이 부르면 `NotRelayer` |
| 2 | 서명자가 `account` 와 다르면 거부 | 밥이 서명하고 앨리스 주소로 제출 → `InvalidSignature` |
| 3 | **금액을 바꿔치기하면 거부** | 서명은 1000, calldata 는 5000 → `InvalidSignature`. **이 티켓의 핵심 방어다** |
| 4 | `account` 가 0 주소면 거부 | `InvalidSignature` (복원 실패와 구분되지 않는 것을 막는다) |
| 5 | 길이·`s`·`v` 가 규격 밖이면 거부 | 64바이트·66바이트·`s` 뒤집기·`v` 변조 → 전부 `InvalidSignature` |
| 6 | 만료된 서명 거부 | `deadline` 을 과거로 → `SignatureExpired`. 경계(`deadline` 그 초)는 통과 |
| 7 | 같은 논스 재사용 거부 | 성공 후 같은 서명 재제출 → `NonceAlreadyUsed` |
| 8 | 잔액 초과 거부 | `balance + 1` 인출 → `InsufficientBalance`, 잔액·총발행량 불변 |
| 9 | **성공 경로** | `burnFrom` 이 돌아 `balanceOf` 가 줄고 `totalSupply` 가 같은 만큼 준다 |
| 10 | **`Withdrawn` 로그** | `(account, amount, nonce)` 가 인자 그대로 실린다 |
| 11 | **`Transfer(from, 0x0, amount)` 짝** | `PointToken` 쪽 소각 로그가 같은 트랜잭션에 함께 뜬다 |
| 12 | **여러 번 인출된다** | 논스만 다르면 같은 계정이 두 번 뺀다 — `claimFor` 와 갈리는 지점 |
| 13 | 실패는 아무것도 바꾸지 않는다 | 실패 후 잔액·`totalSupply`·`isNonceUsed` 가 전부 그대로 |
| 14 | 잔액 전액 인출 | 정확히 `balance` 만큼은 통과하고 잔액이 0 이 된다 (경계) |
| 15 | ABI 최신 | §1 의 `abi/PredictionMarket.json` 대조 테스트가 통과 |
| 16 | 표면 불변 | §3(함수 10개)·§4(이벤트 8종)·§5(indexed) 가 전부 그대로 통과 |

**명령**

```bash
pnpm --filter contracts test      # 컨트랙트 테스트 (작업 중 반복 실행)
pnpm --filter contracts export-abi
pnpm lint                          # MR 직전 한 번
pnpm typecheck                     # MR 직전 한 번
```

`pnpm test`(백엔드)는 이 티켓이 백엔드 파일을 건드리지 않으므로 대상이 아니다 —
`watched-events.ts` 의 `Withdrawn` 조각은 이미 있고 topic0 이 바뀌지 않는다.
그래도 ABI 가 바뀌므로 `rpc-chain.adapter.spec.ts` 의 topic0 고정값이 그대로인지는 확인한다.

---

## 5. 커밋 계획 (예정)

| # | type | 내용 |
|---|---|---|
| 1 | `feat` | `[S15P21A503-198] 인출 소각 함수와 인출 서명 타입 구현` — `.sol` · `eip712.ts` · `index.ts` · `abi/*.json` · 테스트 · `deploy-local.ts` · `README.md` |
| 2 | `docs` | `[S15P21A503-198] 인출 소각 계획서 및 결과 문서` |

`-195` 와 같은 2커밋 구성이다. **커밋 전에 메시지와 `git add` 목록을 다시 제시하고 허락을 받는다.**

---

## 6. 하지 않을 것

- **백엔드 인출 API·핸들러** — `-199` 의 몫이다. `be/` 를 건드리지 않는다.
  `Withdrawn` 프로젝션 핸들러(`be/src/indexer/handlers/`)도 여기서 만들지 않는다.
- **프론트 인출 화면·서명 코드** — 별도 티켓이다.
- **인출 수수료·최소/최대 인출액·1일 한도** — 티켓에도 ERD 에도 없다. 요청받지 않은 정책을 넣지 않는다.
- **인출 신청 상태 머신(PENDING/FAILED)** — 스토리 `-141` 이 말하는 *"실패 시 내역에 FAILED"* 는
  DB 상태다. 컨트랙트는 성공 아니면 revert 뿐이다.
- **일괄 인출(`withdrawBatch`)** — 표면에 없다. 함수 10개 고정 테스트가 막고 있다.
- **`PointToken` 수정** — `burnFrom` 은 이미 완성돼 있다. 한 글자도 건드리지 않는다.
- **`claimFor`·`placeBetBatch`·`settle`·`cancel` 재작업** — 이미 머지된 코드다.
- **`_recoverSigner` 를 다시 쪼개는 것** — `-195` 가 이미 범용으로 만들어 두었다.
- **`docs/adr/` 신규 문서** — 되돌리기 어려운 새 결정이 없다. 서명 구조는 `Bet`·`Claim` 의 규칙을 그대로 적용한 것뿐이다.

---

## 7. 열린 질문 — 코드 작업 전에 답이 필요하다

> ✅ **2026-09-04 사용자 답변 완료.** 1·2·4 모두 추천안(A)으로 확정했다. 각 질문 끝에 결정을 적었다.

### 질문 1. `amount == 0` 을 되돌릴 것인가?

`claimFor` 는 `payout == 0` 을 `NothingToClaim` 으로 되돌린다. 이유를 주석이 적어 두었다 —
0 을 보내고 로그를 남기면 **인덱서가 "0 포인트 수령 완료" 로 기록**해 사용자가 다시 시도할 수 없게 된다.

인출도 같은 문제가 있다. `amount = 0` 이면 `burnFrom` 은 성공하고 `Withdrawn(user, 0, nonce)` 가
발행돼 `-199` 가 0 포인트짜리 인출 내역을 만든다. 논스도 하나 소비된다.

| 안 | 내용 | 근거 |
|---|---|---|
| **A (추천)** | `error InvalidAmount()` 를 더하고 `amount == 0` 이면 revert | `claimFor` 의 선례와 같다. 에러 이름은 기존 `Invalid*` 계열과 맞는다. 한 줄이다 |
| B | 검사하지 않는다 | `CLAUDE.md` §2-2 *"일어날 수 없는 상황에 예외 처리를 넣지 않는다"*. 금액은 서명 안에 있어 릴레이어가 만들 수 없고, 사용자가 일부러 0 을 서명해야 도달한다 |

A 를 추천하는 이유: 프론트 버그로 0 이 서명 흐름에 들어가는 것은 **일어날 수 있는** 일이고,
그때 남는 것이 되돌릴 수 없는 온체인 로그다. 다만 새 에러를 하나 늘린다.

> ✅ **결정: A.** `error InvalidAmount()` 를 더하고 `amount == 0` 이면 되돌린다.

### 질문 2. 잔액 검증을 직접 할 것인가, `burnFrom` 에 맡길 것인가?

`PointToken.burnFrom` 은 잔액이 모자라면 **자기 `InsufficientBalance()` 로 되돌린다.**
`PredictionMarket` 도 같은 이름의 에러를 선언하고 있고, **커스텀 에러는 셀렉터로만 구분되므로
두 에러는 호출자 입장에서 완전히 같은 값이다.** 즉 우리가 먼저 검사하든 안 하든
`revertedWithCustomError(market, 'InsufficientBalance')` 는 똑같이 통과한다.

| 안 | 내용 | 근거 |
|---|---|---|
| **A (추천)** | `balanceOf(account) < amount` 를 직접 검사 | 티켓 완료 기준이 *"잔액을 검증한 뒤"* 라고 명시한다. 함수를 읽는 사람이 네 검사를 한자리에서 본다. `PointToken` 이 에러 이름을 바꿔도 마켓의 ABI 가 거짓이 되지 않는다 |
| B | `burnFrom` 에 맡긴다 | 같은 결과를 내는 코드가 두 벌이 된다. 어떤 테스트로도 A 와 B 를 구분할 수 없다 — `-184` 가 `v` 검사를 *"어떤 테스트로도 구분할 수 없는 코드"* 라며 지운 것과 같은 상황이다 |

`-184` 가 `placeBetBatch` 에서 잔액을 **직접** 검사한 것은 배치 전체가 되돌아가는 것을 막기
위해서였다. 개별 호출인 여기에는 그 이유가 없다. 그래서 순수하게 "읽는 사람" 과 "완료 기준
문구" 만 남는 판단이고, 그래서 물어본다.

> ✅ **결정: A.** 마켓이 `balanceOf` 로 직접 검사한다. **중복이라는 사실을 코드 주석에 적어 둔다** —
> 나중에 "왜 두 번 보나" 라는 질문이 나왔을 때 근거가 남아 있어야 한다.

### 질문 3. 담당자

Jira 담당이 이정태다. `-195` 때와 같은 상황이며, 머지 전에 중복 작업이 없는지 확인이 필요하다.

### 질문 4. 낡은 문서를 어디까지 고칠 것인가?

`contracts/README.md:95~96` 은 `settle`·`cancel`·`claimFor` 를 아직 스텁으로 적고 있다.
`-190`·`-195` 시점에 이미 낡은 줄이고 **이 티켓의 변경 때문에 낡은 것이 아니다.**
`CLAUDE.md` §2-3 은 *"인접한 코드·주석을 개선하지 않는다"* 고 한다.

다만 이 티켓이 `NotImplemented` 를 **컨트랙트에서 제거**하므로, 그 표의 `⬜ 스텁 — NotImplemented`
표기는 세 줄 모두 존재하지 않는 에러를 가리키게 된다.

| 안 | 내용 |
|---|---|
| **A (추천)** | 표의 세 줄(95·96·97)과 244~251 블록을 함께 갱신한다. 표 하나를 반만 고치면 더 헷갈린다 |
| B | 97 줄(`withdrawFor`)만 고치고 나머지는 보고만 한다 |

> ✅ **결정: A.** 표 전체를 갱신한다.

---

## 8. 예상 변경 범위

| 파일 | 변경 |
|---|---|
| `contracts/contracts/PredictionMarket.sol` | `IPointToken.burnFrom` 추가 · `_WITHDRAW_TYPEHASH` 추가 · `withdrawFor` 본문 · `_stub()`·`NotImplemented` 제거 · 머리 주석 갱신 |
| `contracts/abi/PredictionMarket.json` | 재생성 (`NotImplemented` 항목 제거) |
| `contracts/test/PredictionMarket.ts` | §8 스텁 테스트 제거 · `withdrawFor` 블록 추가 |
| `contracts/scripts/deploy-local.ts` | 마지막 안내 문구 갱신 |
| `contracts/README.md` | 구현 현황 표 · rpc 어댑터 대조 표 |
| `packages/shared/src/eip712.ts` | `WITHDRAW_EIP712_TYPES` · `WithdrawSignaturePayload` · 머리 주석 |
| `packages/shared/src/index.ts` | 위 둘 내보내기 |
| `docs/plan/blockchain/S15P21A503-198-withdraw-burn.md` | 이 문서 |
| `docs/result/blockchain/S15P21A503-198-withdraw-burn.md` | 구현 후 작성 |

`be/` · `fe/` · `ai/` · `infra/` 는 건드리지 않는다.

---

> ⛔ **여기서 멈춘다.** §7 의 질문 1·2·4 에 답을 받고 나서 코드 작업을 시작한다.

# S15P21A503-198 — 인출 소각 컨트랙트 함수 구현 (결과)

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-198](https://ssafy.atlassian.net/browse/S15P21A503-198) `[BE] 인출 소각 컨트랙트 함수 구현` |
| 상위 에픽 | [S15P21A503-97](https://ssafy.atlassian.net/browse/S15P21A503-97) `[DEV] 1.8 사용자는 포인트를 인출한다. (모킹)` |
| 브랜치 | `feature/S15P21A503-198-withdraw-burn` (`develop` 기준) |
| 계획서 | [`docs/plan/blockchain/S15P21A503-198-withdraw-burn.md`](../../plan/blockchain/S15P21A503-198-withdraw-burn.md) |
| 결과 | **`withdrawFor` 를 구현했다.** 서명·만료·논스·금액·잔액을 검증한 뒤 포인트를 소각하고 `Withdrawn` 을 발행한다. 실패는 전부 되돌린다. **`PredictionMarket` 의 마지막 스텁이 사라져 `_stub()`·`NotImplemented` 도 제거됐다.** |
| 검증 | 컨트랙트 182개 통과 (새로 더한 17개 포함) · 백엔드 체인 어댑터 108개 통과 · `pnpm lint`·`pnpm typecheck` 통과 |

---

## 0. 개념 정리 — 이 문서에 계속 나오는 말

| 말 | 뜻 |
|---|---|
| **소각(burn)** | 포인트를 없애는 것. 어디로 옮기는 것이 아니라 **총발행량 자체가 줄어든다.** `PointToken.burnFrom` 이 하고, `Transfer(from, 0x0, amount)` 로그를 남긴다 |
| **인출(withdraw)** | 사용자가 포인트를 현금성 보상으로 바꾸는 흐름. **온체인에서는 소각까지가 전부**이고 실제 지급은 오프체인(모킹)이다 |
| **릴레이어(relayer)** | 사용자 대신 트랜잭션을 보내고 가스를 대납하는 백엔드 지갑. 사용자는 **서명만** 한다 |
| **EIP-712** | 구조체를 사람이 읽을 수 있게 서명하는 표준. 무엇에 서명하는지가 지갑 화면에 뜬다 |
| **논스(nonce)** | 같은 서명이 두 번 쓰이는 것을 막는 일회용 번호. 이 프로젝트는 순서 없는 **비트맵** 방식이다 (`-183`) |
| **타입해시(typehash)** | 서명 대상 구조체의 정의 문자열을 keccak256 한 값. **한 글자만 달라도 다른 해시**가 나와 서명이 전부 거부된다 |

### 이 티켓 전의 상태 — 포인트가 나가는 문이 없었다

포인트가 **들어오는** 문은 `-174`(모킹 결제 → `mint`)가, 마켓에 예치된 돈이 사용자에게
**돌아가는** 문은 `-195`(`claimFor`)가 만들었다.

**서비스 밖으로 빼는 문은 없었다.** `PointToken.burnFrom` 은 `-173` 이 구현해 두었지만
`onlyMarket` 이라 마켓 컨트랙트만 부를 수 있고, 마켓에 그것을 부르는 함수가 없었다.
즉 `burnFrom` 은 **아무도 도달할 수 없는 코드**였다. 이 티켓이 그 유일한 호출자를 만들었다.

---

## 1. 구조 — 무엇이 어디에 생겼는가

### 1-1. 바뀐 파일

```
contracts/
  contracts/PredictionMarket.sol   ← IPointToken.burnFrom · _WITHDRAW_TYPEHASH ·
                                     error InvalidAmount · withdrawFor 본문 ·
                                     _stub()·NotImplemented 제거
  abi/PredictionMarket.json        ← 재생성 (에러 목록만 바뀜)
  test/PredictionMarket.ts         ← §8 스텁 테스트 제거 · §15 withdrawFor 17개 추가
  scripts/deploy-local.ts          ← 마지막 안내 문구
  README.md                        ← 구현 현황 표 · rpc 어댑터 대조 표

packages/shared/src/
  eip712.ts                        ← WITHDRAW_EIP712_TYPES · WithdrawSignaturePayload
  index.ts                         ← 위 둘 내보내기
```

`be/` · `fe/` · `ai/` · `infra/` 는 건드리지 않았다. **백엔드는 이미 준비돼 있었다** —
`be/src/clients/chain/watched-events.ts` 가 `Withdrawn` 조각을 들고 있었고 topic0 이 바뀌지 않았다.

### 1-2. `PredictionMarket.sol` 안에서 늘어난 것 / 사라진 것

| | 이름 | 내용 |
|---|---|---|
| ➕ | `IPointToken.burnFrom` | 인터페이스의 마지막 함수. 이것으로 마켓이 토큰에게 시키는 일 4종이 다 찼다 |
| ➕ | `_WITHDRAW_TYPEHASH` | `Withdraw(address account,uint256 amount,uint256 nonce,uint64 deadline)` |
| ➕ | `error InvalidAmount()` | 인출 금액 0 차단 |
| ➕ | `withdrawFor` 본문 | 검사 6개 → `burnFrom` → `emit Withdrawn` |
| ➖ | `_stub()` | 마지막 스텁이 사라져 부르는 곳이 없어졌다 |
| ➖ | `error NotImplemented()` | 〃 |

**새로 만든 저장 변수가 없다.** 인출은 `_events`·`_bets`·`_optionPool`·`_claimed` 를
한 번도 읽지 않는다. 쓰는 상태는 논스 비트맵 하나뿐이다.

### 1-3. `withdrawFor` 가 하는 일 — 전체 그림

```
릴레이어 ──withdrawFor(account, amount, nonce, deadline, signature)──▶ PredictionMarket
                                                                          │
   ① 권한   msg.sender != relayer            → NotRelayer                 │
   ② 서명   recover(Withdraw 구조체) != account → InvalidSignature         │
   ③ 만료   block.timestamp > deadline        → SignatureExpired          │
   ④ 논스   비트가 이미 서 있음                → NonceAlreadyUsed          │
   ⑤ 금액   amount == 0                       → InvalidAmount             │
   ⑥ 잔액   balanceOf(account) < amount       → InsufficientBalance       │
                                                                          │
                                              PointToken.burnFrom(account, amount)
                                                   │
                                                   ├─ _balances[account] -= amount
                                                   ├─ _totalSupply       -= amount
                                                   └─ emit Transfer(account, 0x0, amount)
                                                                          │
                                              emit Withdrawn(account, amount, nonce)
                                                                          │
                                                                          ▼
                                              인덱서(-199)가 "소각 확정" 으로 읽는다
```

**어느 검사가 실패해도 트랜잭션 전체가 되돌아간다.** `placeBetBatch` 처럼 거절 로그를 남기고
넘어가지 않는다 — 배치가 아니라 개별 호출이기 때문이다.

### 1-4. `claimFor` 와 무엇이 다른가 — 이 티켓 설계의 전부

| | `claimFor` (`-195`) | `withdrawFor` (이 티켓) |
|---|---|---|
| 대상 | 이벤트 하나 (`eventId`) | 계정 자체. **이벤트 개념이 없다** |
| 금액 | 컨트랙트가 풀에서 **계산한다** | 사용자가 **정한다** → 서명 안에 들어 있다 |
| 돈의 방향 | 마켓 잔액 → 사용자 (`transfer`) | 사용자 잔액 → **소멸** (`burnFrom`) |
| 총발행량 | 안 바뀐다 | **줄어든다** |
| 재사용 방어 | 논스 + `_claimed[eventId][bettor]` **두 겹** | 논스 **한 겹** |
| 횟수 | 이벤트당 한 번 | **잔액이 있으면 몇 번이든** |

마지막 두 줄이 이어져 있다. 수령이 이벤트당 한 번이라 "이 사람이 이미 받았는가" 라는 두 번째
질문이 성립했다. 인출에는 그 질문이 없다 — 잔액이 남으면 또 빼는 것이 정상이다.
그래서 **논스가 유일한 재사용 방어**이고, `-199` 는 인출 요청마다 새 논스를 발급해야 한다.

### 1-5. 세 곳이 같은 문자열을 말해야 한다

```
contracts/contracts/PredictionMarket.sol   _WITHDRAW_TYPEHASH
packages/shared/src/eip712.ts              WITHDRAW_EIP712_TYPES
contracts/test/PredictionMarket.ts §15     WITHDRAW_TYPES
```

`Withdraw(address account,uint256 amount,uint256 nonce,uint64 deadline)` —
**한 글자만 달라도 서명은 정상적으로 만들어지고 체인만 거부한다.** 화면에는 원인이 보이지 않는다.
`Bet`(`-184`)·`Claim`(`-195`)이 같은 구조로 관리되고 있고 여기가 셋째다.

---

## 2. 코드 — 파일별로 무엇을 왜 그렇게 썼는가

### 2-1. `contracts/contracts/PredictionMarket.sol`

**(a) 검사 순서 — ② 서명이 ④ 논스보다 앞이다**

`claimFor`·`placeBetBatch` 와 같은 규칙이고, 이유도 같다. 서명으로 확인되기 전의 `account` 는
**릴레이어가 적어 넣은 값일 뿐**이다. 논스를 먼저 소비하면 아무나 남의 주소로 논스를
태울 수 있고, 그 계정의 진짜 서명이 나중에 `NonceAlreadyUsed` 로 거부된다.

**(b) `amount` 가 서명 payload 에 들어간다 — 이 티켓의 핵심 방어**

```solidity
keccak256(abi.encode(_WITHDRAW_TYPEHASH, account, amount, nonce, deadline))
```

`Claim` 에 금액이 없었던 것은 지급액을 컨트랙트가 풀에서 계산했기 때문이다.
인출액은 **사용자가 정하는 값**이라 `Bet` 쪽에 가깝다.

빼면 어떻게 되나: 릴레이어가 `amount` 자리에 피해자의 **잔액 전액**을 적어 제출한다.
서명은 유효하고 논스도 처음 쓰는 값이라 전부 통과한다 — 그 사람의 포인트가 통째로 탄다.
`-198` 은 백엔드(릴레이어)를 신뢰하지 않는 것을 전제로 설계돼 있고, 이 필드가 그 전제다.
테스트 §15-2 의 `'서명된 amount 를 바꿔치기하면 InvalidSignature 로 되돌린다'` 가 이것을 못 박는다.

**(c) `account == address(0)` 을 함께 본다**

```solidity
if (account == address(0) || _recoverSigner(...) != account) revert InvalidSignature();
```

`ecrecover` 는 복원에 실패해도 `address(0)` 을 돌려준다. 0 주소 검사가 없으면
**"복원 실패" 와 "0 주소가 서명자" 가 같은 값**이 되어 통과한다. `claimFor` 와 같은 처리다.

**(d) 잔액 검사는 의도적인 중복이다 — 주석에 그렇게 적었다**

`PointToken.burnFrom` 도 잔액이 모자라면 자기 `InsufficientBalance()` 로 되돌린다.
커스텀 에러는 **4바이트 셀렉터로만 구분되므로 두 revert 는 호출자 입장에서 완전히 같은 값**이고,
이 줄을 지워도 깨지는 테스트가 없다.

그럼에도 둔 이유 둘을 코드 주석에 남겼다.

1. 티켓 완료 기준이 *"서명과 만료, 논스, 잔액을 검증한 뒤"* 라고 네 검사를 나열한다.
   함수를 읽는 사람이 그 넷을 한자리에서 봐야 한다.
2. `PointToken` 이 에러 이름을 바꾸면 이 컨트랙트가 선언한 `InsufficientBalance` 가
   아무도 던지지 않는 선언이 된다.

`-184` 가 `placeBetBatch` 에 같은 검사를 넣은 이유는 **달랐다** — 배치 전체가 되돌아가는 것을
막기 위해서였고, 거기서는 지우면 완료 기준이 실제로 깨진다. 그 차이도 주석에 적어 두었다.
(계획서 §7 질문 2 에서 사용자 결정으로 확정했다.)

**(e) `emit` 이 `burnFrom` 뒤다**

소각이 되돌면 로그도 함께 사라져야 한다. `-199` 가 이 로그를 **"소각 확정"** 의 근거로 읽으므로,
소각 없이 로그만 남는 순간이 있으면 안 된다.

**(f) `InvalidAmount` 를 새로 더했다**

`amount = 0` 이면 `burnFrom(account, 0)` 이 성공하고 `Withdrawn(account, 0, nonce)` 가
발행돼, `-199` 가 0 포인트짜리 인출 내역을 만든다. 논스도 하나 탄다.
`claimFor` 가 `payout == 0` 을 `NothingToClaim` 으로 되돌리는 것과 같은 판단이다.

릴레이어가 만들어 낼 수 있는 값은 아니다(금액은 서명 안에 있다). 막는 대상은
**0 이 서명 흐름까지 들어온 프론트·백엔드의 실수**이고, 그때 남는 것이 되돌릴 수 없는 온체인
로그라는 점이 근거다. (계획서 §7 질문 1.)

**(g) `_stub()` 과 `NotImplemented` 를 지웠다**

`withdrawFor` 가 마지막 스텁이었다. 부르는 곳이 없어진 함수와 아무도 던지지 않는 에러가
남으면 "아직 안 된 것이 있다" 는 잘못된 신호가 된다.

`_stub()` 이 굳이 상태를 한 번 썼던 이유는 ABI 정확성이었다 — 본문이 `revert` 뿐이면 컴파일러가
`view`/`pure` 로 좁히라고 권하고, 그러면 `stateMutability` 가 바뀌어 ethers 가 트랜잭션 대신
`eth_call` 을 보낸다. **이제 `withdrawFor` 가 실제로 상태를 쓰므로 그 장치가 필요 없다.**
컴파일 결과에 경고가 없는 것으로 확인했다.

### 2-2. `packages/shared/src/eip712.ts`

`BET`·`CLAIM` 과 같은 모양으로 `WITHDRAW_EIP712_TYPES` 와 `WithdrawSignaturePayload` 를 더했다.

- `amount` 를 `string` 으로 받는다. uint256 은 10진수 78자리라 `number` 로 표현할 수 없다.
  `BetSignaturePayload` 와 같은 규칙이다.
- 필드 이름이 `bettor` 가 아니라 **`account`** 다. `withdrawFor` 의 파라미터 이름이 그것이고,
  서명 대상은 그 함수의 인자다. 이름이 달라지면 타입 문자열이 달라져 서명이 전부 거부된다.
- 주석에 ⚠️ 를 달아 **인출마다 새 논스를 발급해야 한다**는 것을 적었다. 수령과 달리
  컨트랙트에 두 번째 방어(`_claimed`)가 없다는 사실이 `-199` 에게 중요하다.

파일 머리의 *"인출의 타입은 아직 없다"* 문장도 갱신했다.

### 2-3. `contracts/test/PredictionMarket.ts`

§15 를 더하고 §8(스텁 테스트)을 지웠다. §15 의 구성은 §14(`claimFor`)와 같지만
**`createEvent`·`placeBetBatch`·`settle` 이 하나도 없다** — 인출은 이벤트와 무관해서
"민팅 → 서명 → 호출" 셋이면 끝난다. `deployWired` 가 §14 의 것보다 훨씬 짧은 이유가 이것이다.

§8 은 테스트를 지우기만 하지 않고 **왜 없어졌는지**를 주석으로 남겼다. 그 자리에 있던
"스텁이 남아 있다" 는 사실을 이제는 §1(ABI 대조)과 §3(함수 10개 고정)이 대신 지킨다 —
없는 에러를 쓰는 코드가 남아 있으면 컴파일이 안 되고, 표면이 바뀌면 §1 이 먼저 깨진다.

### 2-4. `deploy-local.ts` · `contracts/README.md`

`NotImplemented` 가 컨트랙트에서 사라지면서 **이 티켓 때문에 거짓이 되는 문장**들이다.

`README.md` 의 구현 현황 표는 `settle`·`cancel`(`-190`)·`claimFor`(`-195`)까지 스텁으로
적고 있어 이미 낡아 있었다. 표 하나를 반만 고치면 더 헷갈리므로 세 줄을 함께 갱신했다
(계획서 §7 질문 4, 사용자 결정). 아래쪽 rpc 어댑터 대조 표도 같은 이유로 갱신했다.

---

## 3. 검증 결과

### 3-1. 실제로 돌린 명령

| 명령 | 결과 |
|---|---|
| `pnpm --filter contracts exec hardhat compile` | ✅ `Compiled 1 Solidity file successfully` — **경고 없음** |
| `pnpm --filter contracts export-abi` | ✅ `abi/PredictionMarket.json` 재생성 |
| `pnpm --filter contracts test` | ✅ **182 passing** (166 → 스텁 테스트 1개 제거 + 새 17개) |
| `pnpm --filter be exec jest src/clients/chain` | ✅ **108 passing / 9 suites** — 백엔드가 커밋된 ABI 를 읽는 곳 전부 |
| `pnpm lint` | ✅ 통과 (§3-4 참고) |
| `pnpm typecheck` | ✅ 통과 — `be` · `fe` · `contracts` · `packages/shared` 넷 다 (§3-4 참고) |

### 3-2. 새로 더한 17개 테스트

| 묶음 | 테스트 |
|---|---|
| 15-1 권한 | 릴레이어가 아니면 `NotRelayer` (관리자·본인 둘 다 거부, 릴레이어는 통과) |
| 15-2 서명 | 서명자 ≠ `account` · **`amount` 바꿔치기** · `nonce`·`deadline` 바꿔치기 · 0 주소 · 길이/`s`/`v` 규격 밖 |
| 15-3 만료 | 만료 서명 거부 · **`deadline` 과 같은 초는 통과** (경계) |
| 15-4 논스 | 재사용 거부 · **논스만 다르면 같은 계정이 3번 인출** |
| 15-5 금액·잔액 | `amount == 0` → `InvalidAmount` · 잔액 초과 → `InsufficientBalance` · **전액 인출은 통과**(경계) |
| 15-6 소각·로그 | 잔액과 **총발행량이 같은 만큼 줄고 마켓 잔액은 0** · `Withdrawn(account, amount, nonce)` 인자 대조 · `PointToken.Transfer(account, 0x0, amount)` 가 같은 트랜잭션에 뜸 |
| 15-7 되돌림 | 실패하면 잔액·총발행량·논스가 전부 그대로 |

두 개가 특히 이 티켓 고유다.

- **`amount` 바꿔치기** — 서명 payload 에서 금액을 뺐다면 통과했을 호출이다. 잔액이 한 포인트도
  줄지 않은 것까지 확인한다.
- **여러 번 인출** — `claimFor` 였다면 `AlreadyClaimed` 로 막혔을 흐름이 여기서는 정상이다.
  두 함수의 설계 차이를 테스트가 문서 대신 말한다.

### 3-3. ABI 가 어떻게 바뀌었나

**함수·이벤트 표면은 한 글자도 바뀌지 않았다.** 바뀐 것은 에러 목록 두 줄뿐이다.

```diff
+  { "inputs": [], "name": "InvalidAmount",   "type": "error" },
-  { "inputs": [], "name": "NotImplemented",  "type": "error" },
```

이것이 안전하다는 근거는 백엔드 쪽에서 나온다.

- `be/src/clients/chain/watched-events.ts` 는 이벤트 조각만 들고 있고 `Withdrawn` 은 그대로다 →
  topic0 불변 → 인덱서가 놓치는 로그가 없다.
- `rpc-admin-tx.adapter.ts` 의 `ADMIN_FUNCTIONS` 는 `createEvent`·`settle`·`cancel` 셋뿐이고
  `NotImplemented` 를 참조하지 않는다 (`be/src` 전체 검색으로 확인).
- 컨트랙트 테스트 §1(ABI 대조) · §3(함수 10개) · §4(이벤트 8종 topic0) · §5(indexed) 가
  전부 그대로 통과했다.

### 3-4. `pnpm lint`·`pnpm typecheck` 에서 걸린 것은 이 티켓과 무관했다

두 명령 모두 **처음 실행에서 실패**했다. 확인 결과 **둘 다 로컬 생성물이 낡아서**였고,
이 브랜치의 변경과 관계가 없었다. 커밋 대상 파일이 아니므로 코드는 고치지 않고 생성물만 다시 만들었다.

| 증상 | 원인 | 조치 |
|---|---|---|
| `be/src/modules/point-transactions/*` 에서 `no-unsafe-assignment` 3건 | `packages/shared/dist` 가 2026-09-01 빌드라 `mock-payment.ts` 가 들어 있지 않았다 → `MOCK_PAYMENT_RESULTS` 의 타입이 `error typed` 로 잡혔다 | `pnpm --filter @app/shared build` |
| `point-transactions.service.ts(182,11) TS2353: 'paymentId' does not exist` | `schema.prisma:352` 에는 `paymentId` 가 있는데 로컬 생성 Prisma Client 에는 없었다 | `pnpm generate` |

둘 다 `.gitignore` 대상(`dist/` · `generated/`)이라 **기기마다 개별로 발생할 수 있다.**
CI 는 매번 새로 빌드·생성하므로 영향이 없다.

### 3-5. 컴파일 경고가 없다는 것의 뜻

`_stub()` 이 존재했던 이유가 컴파일러 경고 2018(`view`/`pure` 로 좁혀라) 회피였다.
`withdrawFor` 가 실제로 상태를 쓰게 되면서 그 경고가 뜨지 않는다 —
`Compiled 1 Solidity file successfully` 외에 아무 줄도 나오지 않았다.
`stateMutability` 가 `nonpayable` 로 유지된 것은 테스트 §3 이 다시 확인한다.

---

## 4. 아직 안 끝난 것 · 남은 위험

### 4-1. 완료 기준은 전부 채웠다

| 완료 기준 | 상태 | 근거 |
|---|---|---|
| 서명 검증 | ✅ | `_WITHDRAW_TYPEHASH` + `_recoverSigner`. 테스트 15-2 (5개) |
| 만료 검증 | ✅ | `block.timestamp > deadline`. 테스트 15-3 (경계 포함) |
| 논스 검증 | ✅ | `_tryUseNonce`. 테스트 15-4 |
| 잔액 검증 | ✅ | `balanceOf` 직접 검사. 테스트 15-5 |
| 포인트 소각 | ✅ | `burnFrom`. 잔액·총발행량이 같은 만큼 줄어드는 것을 테스트 15-6 이 확인 |
| 인출 로그 발행 | ✅ | `Withdrawn(account, amount, nonce)` 인자 대조 |
| 실패는 되돌린다 | ✅ | 6개 검사 전부 `revert`. 테스트 15-7 이 잔액·총발행량·논스 불변 확인 |
| 마켓이 소각 권한을 갖는다 | ✅ | `PointToken._market` (`-173`). 이 티켓은 **코드를 바꾸지 않았고**, 테스트 `deployWired` 의 `setMarket` 이 없으면 §15 전체가 `NotMarket` 으로 실패한다 |

### 4-2. 이 티켓 뒤에 남는 것

- **[`S15P21A503-199`](https://ssafy.atlassian.net/browse/S15P21A503-199) 인출 API·소각 확정 처리** —
  인출 신청 → 릴레이 → `Withdrawn` 인덱싱 → 모킹 지급. `be/src/indexer/handlers/` 에
  `Withdrawn` 핸들러가 **아직 없다** (`HANDLERS` 에 미등록 → 원장에만 저장되고 프로젝션은 건너뛴다).
- **프론트 인출 화면과 서명 코드** — `WITHDRAW_EIP712_TYPES` 를 쓰면 된다.
- **`-199` 는 인출마다 새 논스를 발급해야 한다.** 컨트랙트에 두 번째 방어가 없다 (§1-4).
  같은 논스를 재사용하면 `NonceAlreadyUsed` 로 되돌아간다.

### 4-3. 남은 위험

- **논스가 유일한 재사용 방어다.** `-199` 가 논스를 재사용하거나 DB 에서 발급 이력을 잃으면
  사용자가 인출을 못 하게 된다(막히는 쪽이라 돈이 새지는 않는다). `packages/shared/src/nonce.ts` 를 쓴다.
- **소각과 오프체인 지급이 원자적이지 않다.** 소각은 성공했는데 모킹 지급이 실패하면
  포인트만 사라진다. 컨트랙트에는 소각을 되돌리는 함수가 없다 — 복구는 `mint` 로만 가능하고
  그 정책은 `-199` 의 몫이다. **이 티켓 범위 밖이지만 기록해 둔다.**
- **인출 한도·수수료가 없다.** 티켓에도 ERD 에도 없어서 넣지 않았다. 정책이 생기면
  컨트랙트를 고쳐야 하는데 업그레이드 장치가 없으므로 재배포가 필요하다(ADR-0002).

### 4-4. 실행하지 못한 검증

- **실제 노드 위 검증을 하지 않았다.** 테스트는 매번 새 인메모리 체인에서 돈다.
  `pnpm chain:node` + `pnpm chain:deploy:local` 로 `withdrawFor` 를 태워 보는 것은
  `-199` 가 릴레이 경로를 만들 때 함께 하는 편이 낫다.
- **백엔드 전체 테스트(`pnpm test`)를 돌리지 않았다.** 커밋된 ABI 를 읽는 곳
  (`src/clients/chain`, 9 suites · 108 tests)만 골라 돌렸다. `be/` 파일을 하나도 바꾸지
  않았고 ABI 변경이 에러 목록 두 줄뿐이라 그 범위로 충분하다고 판단했다.
- **`Node 22.x` 가 아닌 환경에서 검증했다.** 이 기기의 Node 는 v24.18.0 이라
  모든 pnpm 명령이 `Unsupported engine` 경고를 낸다(`.nvmrc`·`engines` 는 `>=22 <23`).
  테스트는 전부 통과했지만 **CI(Node 22)와 완전히 같은 조건은 아니다.**

### 4-5. 담당자

Jira 담당은 **이정태**이고 이 작업은 사용자 지시로 진행했다.
머지 전에 담당자와 겹치는 작업이 없는지 확인이 필요하다.

# S15P21A503-184 — 배치 베팅 컨트랙트 함수 구현 (계획서)

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-184](https://ssafy.atlassian.net/browse/S15P21A503-184) |
| 제목 | `[BE] 배치 베팅 컨트랙트 함수 구현` |
| 유형 · 우선순위 | 작업 · High |
| 상위 에픽 | [S15P21A503-11](https://ssafy.atlassian.net/browse/S15P21A503-11) `[DEV] 1.4 사용자가 포인트를 걸고 배팅을 한다.` |
| 담당 (Jira) | 이정태 |
| 상태 | `해야 할 일` → **`진행 중`** (이 작업에서 바꿨다) |
| 브랜치 | `feature/S15P21A503-184-place-bet-batch` (`develop` 기준) |
| 파트 폴더 | `blockchain` (티켓 라벨은 `BE` 지만 바뀌는 파일은 전부 `contracts/` 다 — `-173`·`-176`·`-183` 과 같은 상황) |

**티켓 완료 기준 (원문)**

> Slice 1.4.4. 서명 묶음을 받아 항목별로 검증하고 통과분만 예치한다.
> 완료 기준: 한 건이 실패해도 되돌리지 않고 거절 로그를 남긴 뒤 다음 항목으로 넘어가며,
> 마감 시각과 금액 범위, 중복 참가, 잔액 부족을 각각 사유 코드로 구분한다.

쪼개면 이렇다.

| # | 완료 기준 | 지금 상태 | 이 티켓이 하는 일 |
|---|---|---|---|
| ① | 서명 묶음을 받아 **항목별로 검증**한다 | `placeBetBatch` 는 `_stub()` 이라 전부 되돌린다 | EIP-712 검증 + 논스 소비 + 사전 조건 판정을 항목마다 돈다 |
| ② | **통과분만 예치**한다 | 컨트랙트가 `PointToken` 을 한 번도 부르지 않는다 | `transferFrom(bettor, market, amount)` 로 걷고 `BetPlaced` 를 남긴다 |
| ③ | 한 건이 실패해도 **되돌리지 않는다** | — | 항목 실패를 `revert` 가 아니라 `BetRejected` 로그로 처리한다 |
| ④ | 마감·금액 범위·중복 참가·잔액 부족을 **각각 사유 코드로** 구분한다 | 컨트랙트의 `RejectReason` enum 이 공유 패키지 표와 번호가 다르다 | 번호를 공유 패키지 표에 맞춘다 (§3-1) |

---

## 1. 왜 이 작업이 필요한가

### 1-1. 사용자는 가스를 낼 수 없다 — 이 함수가 유일한 베팅 통로다

[ADR-0006](../../adr/0006-chain-write-paths.md) 이 체인에 쓰는 경로를 둘로 정리했다.
관리자 직접 전송(`createEvent`·`settle`·`cancel`)과 **릴레이어 대납**이다. 베팅은 후자다 —
사용자는 EIP-712 서명만 만들고, 릴레이어가 여러 건을 모아 한 트랜잭션으로 보낸다.

그 트랜잭션이 부르는 함수가 `placeBetBatch` 하나다. **지금은 스텁이라 되돌린다.**
따라서 이 프로젝트에서 온체인 베팅은 현재 **한 건도 성립하지 않는다.**

### 1-2. 백엔드가 이미 이 함수의 동작을 전제로 완성돼 있다

기다리는 쪽이 이미 다 만들어져 있다는 점이 이 티켓의 성격을 정한다 — **표면을 새로 정하는
일이 아니라, 이미 합의된 표면의 본문을 채우는 일이다.**

| 티켓 | 산출물 | `placeBetBatch` 에 기대하는 것 |
|---|---|---|
| `-151` | `PredictionMarket.sol` 표면 · `abi/PredictionMarket.json` | `placeBetBatch((uint256,address,uint8,uint256,uint256,uint64,bytes)[])` 시그니처, `BetPlaced`·`BetRejected` topic0 |
| `-153` | `be/src/clients/chain/watched-events.ts` | 같은 이벤트 조각 (인덱서가 로그를 디코딩한다) |
| `-189` | [`be/src/indexer/handlers/bet.ts`](../../../be/src/indexer/handlers/bet.ts) | 한 트랜잭션 안에 `BetPlaced` 와 `BetRejected` 가 **섞여** 들어온다는 전제 |
| `-183` | `_tryUseNonce` | `placeBetBatch` 가 이 함수의 **첫 호출자**가 된다 |
| `-173` | `PointToken.transferFrom` | *"마켓이 베팅 예치를 걷는 경로입니다 (S15P21A503-184)"* — 주석에 이 티켓 번호가 박혀 있다 |

`be/src/indexer/handlers/bet.ts` 의 머리말이 특히 분명하다.

> 접수(`-185`)는 잔액을 **먼저 깎고** 요청을 대기열에 넣는다. (…) 배치가 온체인에서
> 거절되면 그 건은 체결되지 않았는데 **잔액은 이미 줄어 있다.** 여기가 되돌려 주는 유일한 자리다.

즉 **`BetRejected` 로그가 나오지 않으면 사용자 포인트가 영구히 묶인다.** 실패를 revert 로
처리하면 안 되는 이유가 가스 절약이 아니라 이것이다.

### 1-3. `-183` 이 남긴 미검증 코드를 이 티켓이 닫아야 한다

[`docs/plan/blockchain/S15P21A503-183-bitmap-nonce.md`](./S15P21A503-183-bitmap-nonce.md) §3-2 가
`_tryUseNonce` 의 동작 검증을 **명시적으로 이 티켓에 넘겼다.** `private` 함수라 부르는 external
함수가 없으면 테스트할 수단이 없기 때문이다. `PredictionMarket.sol` 헤더에도 경고가 박혀 있다.

> ⚠️ **`-184` 에게: `_tryUseNonce` 는 아직 테스트가 없습니다.** (…)
> 비트 인덱싱 실수는 **조용히** 서명 재사용을 뚫습니다.

넘겨받은 테스트 목록은 `-183` 계획서 §3-3 의 일곱 가지이고, 전부 `placeBetBatch` 로 부를 수 있다.

### 1-4. ADR-0006 이 이 함수에 요구사항을 하나 걸어 두었다

[ADR-0006 §결과 3](../../adr/0006-chain-write-paths.md) — 🔴 표시가 붙은 유일한 항목이다.

> `placeBetBatch` 는 `deadline` 이 지난 요청을 **거부해야 한다.**
> 거부하지 않고 받아들이면, 릴레이어가 이미 만료 처리한 건에 온체인 로그가 뒤늦게 도착해
> **인덱서가 그 행을 다시 쓴다.** 잔액 복구와 온체인 차감이 동시에 성립해 포인트가 새로 생겨난다.

`bets.status` 의 단일 기록자 규칙(릴레이어 구간 / 인덱서 구간이 겹치지 않는다)이 이 한 줄에
걸려 있다. **컨트랙트가 스텁이라 확인할 수 없어 요구사항으로 남겨 둔 것을 이 티켓이 닫는다.**

---

## 2. 현재 상태

### 2-1. 있는 것

| 조각 | 위치 | 상태 |
|---|---|---|
| `BetRequest` 구조체 · `placeBetBatch` 시그니처 | `PredictionMarket.sol` | 확정 (`-151`), ABI 커밋됨 |
| `BetPlaced` · `BetRejected` 이벤트 | 〃 | 확정. topic0 이 백엔드·테스트 양쪽에 리터럴로 박혀 있다 |
| `_tryUseNonce` · `isNonceUsed` | 〃 | 구현됨 (`-183`). **동작 테스트 없음** |
| `_events` · `_eventCount` · `createEvent` | 〃 | 구현됨 (`-176`). 마감·금액 범위 판정에 필요한 값이 전부 들어 있다 |
| `_token` · `_relayer` | 〃 | 저장만 (`-173`). **아직 아무도 쓰지 않는다** |
| `PointToken.transferFrom` (마켓 전용) | `PointToken.sol` | 구현됨 (`-173`). `setMarket` 연결은 `deploy-local.ts` 가 한다 |
| 거절 사유 표 | `packages/shared/src/reject-reasons.ts` | 확정. 번호 1~9 |
| EIP-712 도메인 name·version | `packages/shared/src/eip712.ts` | 확정 (`PredictionMarket` / `1`) |

### 2-2. 없는 것

1. **`placeBetBatch` 본문** — `_stub()` 이다.
2. **EIP-712 타입 정의** — 도메인만 있고 **서명할 구조체(typehash)를 아무도 정하지 않았다.**
   저장소 전체에서 `signTypedData` 를 쓰는 곳이 없다 (`fe/.../messageSigning.ts` 는 `personal_sign` 이다).
3. **컨트랙트가 `PointToken` 을 부르는 코드** — 인터페이스 선언조차 없다.
4. **참가 기록** — 같은 사람이 같은 이벤트에 두 번 걸었는지 판정할 상태가 없다.
5. **`RejectReason` enum 과 공유 패키지 표의 정합성** — 아래가 지금 상태다.

| 컨트랙트 `RejectReason` (`-151`) | 공유 패키지 `REJECT_REASONS` (`-154`) |
|---|---|
| 0 `NONE` | — |
| 1 `EVENT_CLOSED` | 1 `SIGNATURE_INVALID` |
| 2 `AMOUNT_OUT_OF_RANGE` | 2 `DEADLINE_EXPIRED` |
| 3 `DUPLICATE_BET` | 3 `NONCE_ALREADY_USED` |
| 4 `INSUFFICIENT_BALANCE` | 4 `EVENT_NOT_OPEN` |
| | 5 `ALREADY_PARTICIPATED` |
| | 6 `AMOUNT_OUT_OF_RANGE` |
| | 7 `INSUFFICIENT_BALANCE` |
| | 8 `ALREADY_CLAIMED` · 9 `NOTHING_TO_CLAIM` (수령 경로) |

**전부 어긋나 있다.** `-151` 은 이것을 알고 주석에 적어 두었다 — *"숫자 ↔ 문자열 매핑은 이
티켓이 정하지 않습니다. 여기 선언 순서는 그 결정의 입력이지 확정이 아닙니다. **`-184` 가 정합니다.**"*

---

## 3. 무엇을 할 것인가

### 3-1. 사유 번호를 공유 패키지 표에 맞춘다 — 결정

**공유 패키지가 정본이고 컨트랙트를 거기에 맞춘다.** 반대 방향이 아닌 이유가 셋이다.

1. `packages/shared/src/reject-reasons.ts` 는 **합의 가이드 §4-5** 를 옮긴 것이고 A(컨트랙트)·
   B(인덱서·릴레이어)·C(API·화면) 세 파트가 같이 보는 표다.
2. `-183` 계획서가 이미 그 번호로 문서를 썼다 — *"`BetRejected(bettor, nonce, 3)`"*.
3. 인덱서 `handleBetRejected` 가 `rejectReasonFromNumber(args.reason)` 로 그 표를 그대로 조회한다.
   번호가 어긋나면 **에러 없이** `failReason` 에 `UNKNOWN_REASON_2` 같은 문자열이 쌓인다.

바꾼 뒤 enum:

```solidity
enum RejectReason {
    NONE,                  // 0
    SIGNATURE_INVALID,     // 1
    DEADLINE_EXPIRED,      // 2
    NONCE_ALREADY_USED,    // 3
    EVENT_NOT_OPEN,        // 4
    ALREADY_PARTICIPATED,  // 5
    AMOUNT_OUT_OF_RANGE,   // 6
    INSUFFICIENT_BALANCE   // 7
}
```

> **ABI 는 바뀌지 않는다.** `BetRejected.reason` 이 `uint8` 이라 enum 은 ABI 에 나타나지 않는다.
> 8·9 를 넣지 않는 이유: 수령 경로(`claimFor`) 전용이고 그쪽은 배치가 아니라 revert 다 (`-195`).

**티켓이 요구한 네 가지가 각각 다른 번호를 받는다** — 마감 `4`, 금액 범위 `6`, 중복 참가 `5`,
잔액 부족 `7`. 완료 기준 ④ 는 이것으로 충족된다. 서명·만료·논스(`1`·`2`·`3`)는 티켓이 열거하지
않았지만 검증을 안 할 수는 없는 항목이라 표의 번호를 그대로 쓴다.

### 3-2. EIP-712 타입을 정한다

서명 대상 구조체를 이 티켓이 정한다. `BetRequest` 에서 `signature` 를 뺀 나머지 전부다.

```
Bet(uint256 eventId,address bettor,uint8 optionIndex,uint256 amount,uint256 nonce,uint64 deadline)
```

- **필드를 하나도 빼지 않는다.** 서명에 없는 필드는 릴레이어가 바꿔 제출할 수 있다.
  `-151` 이 `withdrawFor` 주석에 같은 경고를 적어 두었다 (*"아니면 릴레이어가 금액을 바꿔 제출할 수 있습니다"*).
- **`bettor` 를 payload 에 넣는다.** 서명자와 대조하는 값이라 중복처럼 보이지만, 빼면
  `ecrecover` 결과를 그대로 신뢰하게 되어 "누구의 요청인지" 를 서명이 말하지 않게 된다.
- 도메인은 `packages/shared/src/eip712.ts` 의 `name = "PredictionMarket"` · `version = "1"`,
  `chainId = block.chainid`, `verifyingContract = address(this)`.

`domainSeparator` 는 **immutable 에 캐시하지 않고 호출마다 계산한다.** 배치 한 번에 한 번만
계산하면 되고(항목마다가 아니다), 체인 포크 시 자동으로 따라간다. 캐시 + chainId 대조 패턴은
같은 안전성을 얻으면서 코드가 두 배다.

### 3-3. `placeBetBatch` 본문

```
if (msg.sender != _relayer) revert NotRelayer();     ← 이 함수의 유일한 revert
domainSeparator 를 한 번 계산
for (항목마다) {
    ① 서명 복원 → bettor 와 다르면            reject 1  SIGNATURE_INVALID
    ② block.timestamp > deadline 이면          reject 2  DEADLINE_EXPIRED   ← ADR-0006 §결과 3
    ③ _tryUseNonce 가 false 면                 reject 3  NONCE_ALREADY_USED
    ④ 이벤트가 없거나 마감됐거나
       optionIndex 가 범위 밖이면              reject 4  EVENT_NOT_OPEN
    ⑤ 이미 참가한 이벤트면                     reject 5  ALREADY_PARTICIPATED
    ⑥ amount 가 [minBet, maxBet] 밖이면        reject 6  AMOUNT_OUT_OF_RANGE
    ⑦ 잔액이 모자라면                          reject 7  INSUFFICIENT_BALANCE
    통과 → 참가 기록 → transferFrom → BetPlaced
}
```

**순서의 근거**

- **① 이 맨 앞인 이유는 가스가 아니라 신뢰다.** 서명을 확인하기 전의 `bettor` 는 릴레이어가
  적어 넣은 값일 뿐이다. ②~⑦ 의 `BetRejected(bettor, …)` 가 **서명으로 확인된 주소**를
  싣게 하려면 ① 이 먼저여야 한다.

  > **구현 중 정정.** 처음에는 ① 실패를 "로그 없이 건너뛴다" 로 잡았다 — 확인되지 않은 주소를
  > 로그에 싣지 않으려는 의도였다. **그것은 완료 기준 위반이다.** 티켓이 *"거절 로그를 남긴 뒤
  > 다음 항목으로 넘어가며"* 라고 요구한다. 조용히 건너뛰면 그 항목은 흔적 없이 사라지고
  > 접수 건은 만료될 때까지 대기 상태로 남는다. 그래서 ① 도 `SIGNATURE_INVALID`(1) 로그를
  > 남긴다 — `-151` 이 `BetRejected` 에 `eventId` 를 넣지 않은 이유로 적어 둔
  > *"서명 검증 전에 거절되는 항목"* 이 바로 이 경우다. 위조 주소를 실어도 인덱서가
  > **대기 중인 접수 건을 찾지 못하면 건너뛰므로**(`bet.ts` 의 `findBet`) 남의 행은 바뀌지 않는다.
- **② 가 ③ 보다 앞이다.** 만료된 서명은 논스를 소비시키지 않는다 — 어차피 다시 쓸 수 없는
  서명이고, 소비시키면 "왜 안 쓴 논스가 사용됨으로 보이나" 라는 상태가 생긴다.
- **③ 이 ④~⑦ 보다 앞이다.** 서명이 진짜이고 만료도 아니면 **그 요청은 이 자리에서 결론이
  난다** — 통과든 거절이든. 논스를 지금 소비해야 같은 서명이 두 번 판정되지 않는다.
  두 번 판정되면 `BetRejected` 가 두 번 나오고 인덱서가 같은 행을 두 번 본다.
- **⑦ 이 마지막인 이유**: 유일하게 외부 컨트랙트를 읽는 검사다(`balanceOf`). 앞에서 거를 수
  있는 것을 먼저 거른다.

**⑦ 을 검사하는 이유가 "예의" 가 아니다.** `PointToken._transfer` 는 잔액이 모자라면
`InsufficientBalance()` 로 **되돌린다.** 그러면 배치 전체가 되돌아가 완료 기준 ③ 이 깨진다.
`transferFrom` 을 부르기 전에 우리가 먼저 확인해야 그 revert 가 발생할 수 없다.

**④ 의 `optionIndex` 범위 검사**를 `EVENT_NOT_OPEN` 에 합친다. 표에 `INVALID_OPTION` 이 없고,
접수 API(`-185`)가 `betting_options` 로 이미 막으므로 여기 도달하려면 손으로 만든 서명이어야
한다. 표에 번호를 새로 추가하는 것보다 "받을 수 없는 요청" 으로 묶는 편이 파급이 작다.
(다른 의견이 있으면 §7 열린 질문 3)

### 3-4. 새로 만드는 상태 — 참가 기록 하나

```solidity
struct Bet {
    uint8 optionIndex;
    uint256 amount;
}
mapping(uint256 => mapping(address => Bet)) private _bets;   // eventId → bettor → 베팅
```

`amount != 0` 이 곧 "참가했다" 이므로 ⑤ 의 판정이 이 한 줄이다. `betting_events` 의
`@@unique([eventId, walletAddress])` 주석이 *"1인 1이벤트 1회 — 접수 시점에 걸린다
(**컨트랙트 체크와 이중 방어**)"* 라고 적어 둔 그 컨트랙트 체크다.

**풀 집계(`totalPool`·선택지별 합계)는 넣지 않는다.** §7 열린 질문 2 에서 다룬다.

### 3-5. `PointToken` 호출 — 최소 인터페이스

```solidity
interface IPointToken {
    function balanceOf(address account) external view returns (uint256);
    function transferFrom(address from, address to, uint256 value) external returns (bool);
}
```

`PredictionMarket.sol` 안에 선언한다. 파일을 새로 만들지 않는 이유는 지금 쓰는 곳이 여기뿐이기
때문이고, 두 함수만 넣는 이유는 `transfer`(배당 지급, `-195`)·`burnFrom`(소각, `-198`)이 그
티켓의 것이기 때문이다. 예치는 `transferFrom(bettor, address(this), amount)` — 마켓이 풀을 들고 있는다.

### 3-6. 바뀌는 파일

| 파일 | 변경 |
|---|---|
| `contracts/contracts/PredictionMarket.sol` | `RejectReason` 번호 재정렬 · `IPointToken` · EIP-712 상수 · `_bets` · `placeBetBatch` 본문 · 헤더 진행표 갱신 |
| `contracts/abi/PredictionMarket.json` | `pnpm --filter contracts export-abi` 재생성 (커스텀 에러가 늘면 반영된다) |
| `contracts/test/PredictionMarket.ts` | §11 추가 — 논스 7종(`-183` 이관) + 거절 사유 7종 + 예치·혼합 배치 |
| `contracts/scripts/deploy-local.ts` | 마지막 안내 문구 한 줄 (*"createEvent 만 동작합니다"*)이 사실이 아니게 된다 |

**하지 않는 변경**: `settle`·`cancel`·`claimFor`·`withdrawFor` 는 스텁 그대로다. `_stub()` 도 남는다.

---

## 4. 검증

`contracts/test/PredictionMarket.ts` 한 파일에 넣는다 (`-183` 계획서 §3-3 의 지시).
실제 `PointToken` 을 함께 배포하고 `setMarket` 으로 잇는 헬퍼가 새로 필요하다 — 기존
`deployMarket()` 은 토큰 자리에 임의 주소를 넣으므로 예치를 확인할 수 없다.

| # | 단계 | 확인 방법 |
|---|---|---|
| 1 | 릴레이어가 아니면 되돌린다 | `revertedWithCustomError(market, 'NotRelayer')` — 관리자도 막힌다 |
| 2 | 통과 항목이 예치된다 (완료 기준 ②) | `BetPlaced` 인자 5개 대조 + `token.balanceOf(bettor)` 감소 · `balanceOf(market)` 증가 |
| 3 | **한 건 실패가 나머지를 되돌리지 않는다** (완료 기준 ③) | 3건 배치(통과·거절·통과) → 트랜잭션 성공, 로그 3개, 통과 2건만 잔액 이동 |
| 4 | 사유 코드 7종이 각각 나온다 (완료 기준 ④) | 사유별 케이스마다 `BetRejected.withArgs(bettor, nonce, n)` |
| 5 | 만료 요청이 예치되지 않는다 (ADR-0006 §결과 3) | `deadline` 을 과거로 → `BetPlaced` 없음 · 잔액 불변 |
| 6 | 논스 7종 (`-183` §3-3 이관) | 아래 표 |
| 7 | 사유 번호가 공유 패키지 표와 같다 | 테스트 안에 표를 리터럴로 두고 `rejectReasonFromNumber` 의 값과 같은 뜻인지 주석으로 고정 |
| 8 | ABI 가 최신이다 | 기존 §1 테스트가 잡는다 (`export-abi` 재실행 필요) |
| 9 | 전체 | `pnpm --filter contracts test` · MR 직전 `pnpm lint` · `pnpm typecheck` 각 1회 |

**`-183` 에서 넘겨받은 논스 테스트 일곱 가지** (계획서 §3-3 원문 그대로)

| # | 테스트 | `placeBetBatch` 로 어떻게 부르나 |
|---|---|---|
| 1 | 처음 쓰는 논스는 통과하고 `isNonceUsed` 가 `true` 가 된다 | 정상 1건 → 조회 |
| 2 | 같은 논스를 다시 쓰면 거절된다 (사유 `3`), 조회는 여전히 `true` | 같은 서명 2회 제출 |
| 3 | 큰 값(`500`) 뒤에 작은 값(`3`) 도 통과한다 — **핵심** | 논스만 다른 2건 |
| 4 | 건너뛴 값은 계속 미사용이다 (`0`·`7`·`2**255`) | 조회만 |
| 5 | 워드 경계를 넘어도 간섭하지 않는다 (`255`·`256`·`511`·`512`) | 4건 |
| 6 | 계정이 다르면 같은 논스 값을 각자 쓸 수 있다 | 서명자 2명 |
| 7 | 같은 워드의 다른 비트를 세워도 앞 비트가 남는다 | `1`·`2` 쓴 뒤 둘 다 조회 |

> 3·5·7 은 서로 다른 **이벤트**에 걸어야 한다 — 같은 이벤트면 ⑤ `ALREADY_PARTICIPATED` 에
> 먼저 걸려 논스를 검증하지 못한다. 이벤트를 여러 개 만들어 두고 돈다.

---

## 5. 하지 않을 것

- **`settle`·`cancel`·`claimFor`·`withdrawFor` 구현** — `-190`·`-195`·`-198` 이다.
- **풀 집계 상태 추가** — §7 열린 질문 2. 기본 방침은 `-190` 에 넘긴다.
- **조회 함수 추가** — `_bets` 를 읽는 getter 를 만들지 않는다. 기존 테스트
  *"external 함수는 계획한 10개뿐이다"* 가 초과를 실패시킨다. 인덱서는 로그만 본다(ADR-0002).
- **`packages/shared` 수정** — §7 열린 질문 1 에서 확인받기 전에는 건드리지 않는다.
- **백엔드 릴레이어(`-186`) · 접수 API(`-185`)** — 다른 티켓이고 다른 파일이다.
- **`be/.../rpc-admin-tx.adapter.ts` 에 `error NotRelayer()` 조각 추가** — `-151` 주석이
  *"그 변경은 이 티켓 범위 밖"* 이라 적어 둔 것과 같은 이유로 범위 밖이다.
- **배치 크기 제한** — 묶음 편성 정책은 릴레이어(`-186`)의 몫이라고 `-151` 주석이 정했다.
- **재진입 가드** — `PointToken` 은 우리 컨트랙트이고 훅이 없다. 콜백이 없는 곳에 가드를 넣지 않는다.

---

## 6. 위험

| 위험 | 왜 위험한가 | 대응 |
|---|---|---|
| EIP-712 타입 문자열이 릴레이어·FE 와 어긋난다 | **조용히** 실패한다 — 서명은 만들어지고 컨트랙트만 전부 `SIGNATURE_INVALID` 로 거절한다 | 결과 문서에 타입 문자열을 그대로 싣는다. §7 열린 질문 1 |
| 사유 번호 재정렬을 `-186`·FE 가 모른다 | 인덱서는 표를 참조하므로 안전하지만, 번호를 하드코딩한 곳이 생기면 어긋난다 | 저장소에 숫자를 직접 쓴 곳이 없음을 확인했다 (`rejectReasonFromNumber` 경유) |
| `_bets` 만 두고 풀 집계를 미루면 `-190` 이 `placeBetBatch` 를 다시 고쳐야 한다 | 같은 쓰기 지점을 두 티켓이 건드린다 | 의도한 것이다 — §7 열린 질문 2 |

---

## 7. 열린 질문 — **확인 완료 (2026-09-03)**

세 가지 모두 답을 받았다. 각 질문의 **결정** 표시가 채택안이다.

### 질문 1. EIP-712 타입 문자열을 `packages/shared` 에도 둘까요? → **결정: (B)**

`Bet(uint256 eventId,address bettor,uint8 optionIndex,uint256 amount,uint256 nonce,uint64 deadline)`
는 컨트랙트·릴레이어(`-186`)·프론트(서명 화면)가 **한 글자도 다르지 않게** 써야 하는 값입니다.
도메인(name·version)은 이미 `packages/shared/src/eip712.ts` 에 있습니다.

- **(A) 컨트랙트에만 둔다** — 이 티켓은 `contracts/` 만 건드린다. `-186`/FE 가 결과 문서를 보고 옮겨 적는다.
- **(B) `packages/shared/src/eip712.ts` 에 타입 정의도 추가한다 ← 채택** — 도메인이 이미 거기
  있으니 같은 자리다. 대신 이 티켓이 BE 공유 패키지를 건드리게 된다.

> 그래서 §3-6 의 "바꾸는 파일" 에 `packages/shared/src/eip712.ts` · `index.ts` 가 더해지고,
> §5 의 *"`packages/shared` 수정 — 하지 않는다"* 는 **취소된다.**
> `reject-reasons.ts` 는 질문 3 의 결정에 따라 여전히 건드리지 않는다.

### 질문 2. 풀 집계를 지금 넣을까요, `-190` 에 넘길까요? → **결정: (A) `-190` 에 넘긴다**

`-190`(정산)은 `EventSettled(…, totalPool, winnerPool, rake)` 를 발행해야 하고, 그 합계는
**베팅을 받는 이 자리에서 누적하지 않으면 나중에 계산할 수 없습니다** (컨트랙트는 로그를 못 읽습니다).

- **(A) `-190` 에 넘긴다 (권장)** — 지금 넣으면 `_totalPool`·`_optionPool` 을 **검증할 수단이
  없습니다.** 조회 함수를 못 만들고(§5) 읽는 함수도 아직 없어서, `-183` 이 겪은
  "테스트 없이 머지되는 코드" 가 그대로 반복됩니다. `-190` 이 두 줄을 더하면 그 즉시
  `EventSettled` 로 검증됩니다. `-151` 도 *"그 값의 모양은 그것을 구현하는 티켓이 정하는 편이
  낫습니다(`-184`·`-190`)"* 라고 열어 두었습니다.
- **(B) 지금 넣는다** — `placeBetBatch` 를 두 번 고치지 않아도 됩니다. 대신 미검증 상태가 늘어납니다.

> 채택: **(A)**. `-190` 이 `placeBetBatch` 의 통과 분기에 누적을 더한다는 사실을 결과 문서의
> "아직 안 끝난 것" 에 남긴다.

### 질문 3. `optionIndex` 범위 밖을 어느 사유로 거절할까요? → **결정: (A) `EVENT_NOT_OPEN`(4)**

- **(A) `EVENT_NOT_OPEN`(4) 로 묶는다 (권장)** — 표를 건드리지 않는다. 접수 API 가 이미
  막으므로 실제로 도달할 일이 거의 없다.
- **(B) 표에 `INVALID_OPTION`(10) 을 새로 추가한다** — 뜻이 정확해진다. 대신 공유 패키지 ·
  화면 문구가 함께 늘고, 질문 1 의 (B) 와 같은 범위 확대다.

---

## 8. 참고

- [`docs/adr/0006-chain-write-paths.md`](../../adr/0006-chain-write-paths.md) §결과 3 — 이 함수에 걸린 요구사항
- [`docs/adr/0002-indexer-single-writer.md`](../../adr/0002-indexer-single-writer.md) — 인덱서는 로그만 본다
- [`docs/plan/blockchain/S15P21A503-183-bitmap-nonce.md`](./S15P21A503-183-bitmap-nonce.md) §3-3 — 이관받은 테스트 목록
- [`packages/shared/src/reject-reasons.ts`](../../../packages/shared/src/reject-reasons.ts) — 사유 번호 정본
- [`be/src/indexer/handlers/bet.ts`](../../../be/src/indexer/handlers/bet.ts) — 이 함수의 로그를 소비하는 쪽

# S15P21A503-190 — 결과 확정·취소 컨트랙트 함수 구현 (계획서)

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-190](https://ssafy.atlassian.net/browse/S15P21A503-190) |
| 제목 | `[BE] 결과 확정·취소 컨트랙트 함수 구현` |
| 유형 · 우선순위 | 작업 · High |
| 상위 에픽 | [S15P21A503-94](https://ssafy.atlassian.net/browse/S15P21A503-94) `[DEV] 1.5 관리자가 결과를 확정한다.` |
| 담당 (Jira) | 이정태 |
| 상태 | `해야 할 일` → **`진행 중`** (이 작업에서 바꿨다) |
| 브랜치 | `feature/S15P21A503-190-settle-cancel` (`develop` 기준) |
| 파트 폴더 | `blockchain` (티켓 라벨은 `BE` 지만 바뀌는 파일은 전부 `contracts/` 다 — `-173`·`-176`·`-183`·`-184` 와 같은 상황) |

**티켓 완료 기준 (원문)**

> Slice 1.5.1, 1.5.2. 결과 확정과 취소 함수를 구현한다.
> 완료 기준: 확정은 마감 이후 이벤트당 한 번만 가능하고 되돌리는 함수가 존재하지 않으며,
> 취소는 확정 이전에만 가능하고 수수료 없이 전액 환불 대상으로 만든다.

쪼개면 이렇다.

| # | 완료 기준 | 지금 상태 | 이 티켓이 하는 일 |
|---|---|---|---|
| ① | 확정은 **마감 이후**에만 | `settle` 은 `_stub()` 이라 전부 되돌린다 | `block.timestamp < closesAt` 이면 `EventNotClosed` |
| ② | **이벤트당 한 번만** | — | 확정 여부를 상태에 남기고 두 번째는 `AlreadySettled` |
| ③ | **되돌리는 함수가 존재하지 않는다** | 확정 상태 자체가 없다 | 되돌리는 함수를 만들지 않는다 + external 함수 10개 고정 테스트가 초과를 막는다 |
| ④ | 취소는 **확정 이전에만** | `cancel` 도 `_stub()` 이다 | 확정된 이벤트는 `AlreadySettled`, 취소된 이벤트는 `AlreadyCancelled` |
| ⑤ | 취소는 **수수료 없이 전액 환불 대상**으로 | — | `cancel` 은 수수료를 계산하지 않는다. `EventCancelled` 만 발행하고 예치금은 컨트랙트에 그대로 남는다 |

여기에 **완료 기준에 안 적혀 있지만 이 티켓이 반드시 해야 하는 일**이 하나 더 있다 — 풀 집계(§1-2).

---

## 1. 왜 이 작업이 필요한가

### 1-1. 백엔드 정산 경로가 이미 이 두 로그를 전제로 완성돼 있다

`-194`(정산 인덱서 핸들러)와 `-197`(마일리지 적립)이 **머지 완료** 상태다. 두 핸들러는
`EventSettled` · `EventCancelled` 로그를 받아 DB 상태를 전이하고 배당액을 산출한다
([`be/src/indexer/handlers/settle.ts`](../../../be/src/indexer/handlers/settle.ts)).

**그 로그를 발행하는 함수가 지금 스텁이다.** 즉 정산 경로 전체가 완성돼 있으면서 한 번도
실행될 수 없는 상태다. `-191`(관리자 확정·취소 API)도 이 함수를 부를 예정이고, `-153` 이
셀렉터를 **추정해서** 백엔드에 먼저 박아 두었다
([`rpc-admin-tx.adapter.ts`](../../../be/src/clients/chain/adapters/rpc-admin-tx.adapter.ts) 의 `ADMIN_FUNCTIONS`).

### 1-2. `-184` 가 넘긴 풀 집계를 이 티켓이 닫아야 한다

`EventSettled(…, totalPool, winnerPool, rake)` 의 세 값은 **베팅을 받는 자리에서 누적하지
않으면 나중에 계산할 수 없다.** 컨트랙트는 로그를 읽지 못하고, 참가자를 순회할 배열도 없다.

`-184` 는 이것을 **의도적으로 넘겼다** — 넣어도 검증할 수단이 없었기 때문이다(조회 함수를
늘릴 수 없고 그 값을 읽는 함수도 없었다). 그 결정을 사용자 확인까지 받아 세 곳에 남겼다:
[`-184` 계획서](./S15P21A503-184-place-bet-batch.md) §7 질문 2,
[`-184` 결과 문서](../../result/blockchain/S15P21A503-184-place-bet-batch.md) §4-1,
그리고 [`PredictionMarket.sol`](../../../contracts/contracts/PredictionMarket.sol) 헤더 주석.

> **이 티켓이 넣는 즉시 `EventSettled` 로 검증된다.** 그것이 `-184` 가 미룬 조건이었다.

### 1-3. 확정 시점에만 기록할 수 있는 값이 있다

`winningOptionIndex` 는 `-195`(수령·환불)가 "누가 적중했는지" 를 판정할 유일한 근거다.
`settle` 이 상태에 남기지 않으면 **`-195` 는 그 값을 복원할 방법이 없다** — 로그는 컨트랙트가
읽지 못한다. 풀 집계와 같은 종류의 제약이고, 그래서 이 티켓이 남긴다.

### 1-4. 확정·취소는 상호 배타적 종결 상태여야 한다

`-194` 의 핸들러는 이미 방어 코드를 갖고 있다 — *"이미 CANCELLED 된 이벤트는 SETTLED 로 바뀔 수
없다"*, 그 반대도 마찬가지다. **DB 가 막는 것으로는 부족하다.** 체인이 두 로그를 모두 발행하면
인덱서는 둘 중 하나를 경고만 남기고 버리고, 그 순간 체인과 DB 의 사실이 갈라진다.
막아야 하는 자리는 컨트랙트다.

---

## 2. 현재 상태

### 2-1. 있는 것

| 자산 | 위치 | 이 티켓과의 관계 |
|---|---|---|
| `settle`·`cancel` 선언 + 셀렉터 | `PredictionMarket.sol` | 표면은 `-151` 이 확정. **본문만 채운다** — ABI 는 바뀌지 않는다 |
| `EventSettled`·`EventCancelled` 이벤트 | 같은 파일 | 그대로 쓴다 |
| `AlreadySettled`·`AlreadyCancelled`·`EventNotClosed`·`EventNotFound`·`InvalidOption`·`NotAdmin` | 같은 파일 | **여섯 개 다 이미 선언돼 있다.** 새 에러가 필요 없다 |
| `_events` 장부 · `_bets` 참가 기록 · `_eventCount` | 같은 파일 | 확장한다 (§3-2) |
| `admin()` 판정 선례 | `createEvent` | 같은 한 줄을 쓴다 |
| 인덱서 핸들러 | `be/src/indexer/handlers/settle.ts` | **이미 완성.** 이 티켓은 건드리지 않는다 |
| 정산 공용 벡터 | `packages/test-vectors/payout/settlement.json` | 수수료 값 대조에 참고한다 (§3-1 · §7 질문 1) |
| 수수료율 | `watched-events.ts` 주석 · ADR-0005 §6 | **5%.** `totalPool × 95 / 100`, 나눗셈은 마지막에 한 번만 |

### 2-2. 없는 것

- **확정 상태.** `Event` 구조체에 종결 상태(`SETTLED`·`CANCELLED`)와 `winningOptionIndex` 가 없다.
  `-151` 이 *"그 값의 모양은 그것을 구현하는 티켓이 정하는 편이 낫다(`-184`·`-190`)"* 로 열어 두었다.
- **풀 집계.** 이벤트별·선택지별 합계에 해당하는 상태가 없다 (§1-2).
- **수수료 산식의 코드.** 5% 라는 값은 문서·주석에만 있고 컨트랙트에는 한 번도 나온 적이 없다.

---

## 3. 무엇을 할 것인가

바뀌는 파일은 **둘뿐이다.**

| 파일 | 변경 |
|---|---|
| `contracts/contracts/PredictionMarket.sol` | 상태 확장 · `placeBetBatch` 통과 분기에 누적 2줄 · `settle`·`cancel` 본문 · 헤더 주석 갱신 |
| `contracts/test/PredictionMarket.ts` | `settle`·`cancel` describe 블록 신규 · 스텁 테스트 대상 교체 |

`contracts/abi/PredictionMarket.json` 은 **바뀌지 않는다** — 함수 시그니처·stateMutability·이벤트·에러
선언을 하나도 건드리지 않기 때문이다. 테스트 1번(`abi/… 이 컴파일 산출물과 같다`)이 이 사실을 증명한다.

### 3-1. 수수료 산식 — 나눗셈은 한 번, 그리고 뺄셈

```solidity
uint256 netPool = (totalPool * 95) / 100;   // 내림. ADR-0005 §6: 반올림은 항상 내림
uint256 rake    = totalPool - netPool;      // 나머지 전부가 수수료다
```

**`totalPool * 5 / 100` 으로 계산하지 않는다.** 두 값을 각각 내림하면
`netPool + rake < totalPool` 인 조합이 생기고(예: `totalPool = 10001` → 9500 + 500 = 10000),
그 1 포인트는 어느 장부에도 없는 돈이 된다. 인덱서는 `netPool = totalPool - rake` 로 되짚으므로
([`settle.ts`](../../../be/src/indexer/handlers/settle.ts) 의 `netPool` 계산) **뺄셈으로 만든 값만이 양쪽을 일치시킨다.**

공용 벡터의 적중자 있는 시나리오와 대조한 결과: `10000 → net 9500 / rake 500`,
`3000/10000 → net 9500` (먼지 1 발생). 둘 다 일치한다.

**적중자가 0명이면 이 식을 쓰지 않는다.** 풀 전체가 남으므로 `rake = totalPool` 이고
`netPool = 0` 이 된다 — 근거와 파급은 §7 질문 1 에 있다.

```solidity
uint256 rake = winnerPool == 0 ? totalPool : totalPool - netPool;
```

### 3-2. 상태를 어떻게 늘리는가

```solidity
/// 이벤트의 생애 상태. **한 축이다** — 두 종결 상태가 동시에 성립할 수 없다는 사실을
/// 검사가 아니라 타입이 보장한다.
///
/// OPEN 이 0 이어야 한다. 구조체의 기본값이 0 이므로 `createEvent` 가 따로 대입하지 않아도
/// 새 이벤트가 열린 상태로 태어난다.
enum EventState {
    OPEN,        // 진행 중. 마감 전이면 베팅을 받는다
    SETTLED,     // 결과 확정 (settle). 되돌리는 함수가 없다
    CANCELLED    // 경기 무효 (cancel). 수수료 없이 전액 환불 대상
}

struct Event {
    bytes32 metadataHash;
    uint64 closesAt;
    uint8 optionCount;
    uint8 winningOptionIndex;   // 신규 — settle 이 기록. -195 가 적중을 판정할 유일한 근거
    EventState state;           // 신규 — 종결 상태. 1바이트(uint8)로 저장된다
    uint256 minBet;
    uint256 maxBet;
    uint256 totalPool;          // 신규 — placeBetBatch 가 누적
}

/// eventId → optionIndex → 그 선택지에 걸린 합계. winnerPool 의 원천.
mapping(uint256 => mapping(uint8 => uint256)) private _optionPool;   // 신규
```

- **`bool settled` · `bool cancelled` 두 개가 아니라 enum 한 개다.** bool 둘로 두면
  `settled && cancelled` 라는 조합이 **타입 안에 존재하고**, 그것을 막는 것은 `settle`·`cancel`
  에 넣은 검사뿐이다. 즉 상호 배타(§1-4)라는 불변식이 타입이 아니라 **코드 규율**에 얹힌다.
  나중에 상태를 세우는 세 번째 경로가 생기면(`-193`·`-195` 또는 그 뒤) 한쪽만 세워도 컴파일된다.
  enum이면 그 조합을 **표현할 수조차 없다.** 가스·슬롯 차이는 없고(같은 슬롯, enum 이 1바이트
  덜 쓴다), 조회 함수를 안 만들므로 ABI 에도 영향이 없다.
  > 이 결정은 **사용자 지적으로 바뀐 것이다.** 처음에는 *"`if (e.settled) revert AlreadySettled();`
  > 가 에러 이름과 1:1로 읽힌다"* 를 근거로 bool 둘을 골랐는데, enum도 같은 두 줄이라
  > 그 근거가 성립하지 않는다.
- **enum 이 검사도 하나 줄인다.** `_checkBet` 은 `state != OPEN` 한 줄로 끝난다 (§3-3).
  bool 방식은 `cancelled` 만 보면서 *"`settled` 는 도달 경로가 없어 안 본다"* 는 설명이 필요했다.
- **`CLOSED` 를 넣지 않는다.** DB 의 `BETTING_EVENT_STATUSES` 는 4종(`OPEN`·`CLOSED`·`SETTLED`·`CANCELLED`)
  이지만, `CLOSED` 는 [`statuses.ts`](../../../packages/shared/src/statuses.ts) 가 적어 둔 대로
  **체인 로그가 없는 유일한 상태**다 — `closesAt` 과 `block.timestamp` 의 비교로 파생되므로
  컨트랙트가 저장하면 누군가 이벤트마다 전이 함수를 불러 줘야 한다. 이 enum 은 DB 상태 목록의
  부분집합이고 1:1 대응이 아니다.
- **`totalPool` 을 따로 두는 이유.** 선택지별 합계를 순회해 더할 수도 있지만 `optionCount` 는
  최대 255 이고, 그러면 `settle` 의 가스가 선택지 개수에 비례한다. 베팅 한 건당 저장소 쓰기를
  하나 더 쓰는 편이 정산 쪽 상한을 예측 가능하게 만든다.
- **조회 함수는 만들지 않는다.** 테스트 *"external 함수는 계획한 10개뿐이다"* 가 초과를
  실패시키고, 인덱서는 조회를 하지 않는다(ADR-0002). 같은 컨트랙트의 `-195` 는 직접 읽는다.

**상태가 무엇을 뜻하는가 — `OPEN` 에서 출발해 종결 상태 하나로 들어가면 나올 수 없다.**

| 시점 | `state` | 뜻 | 이때 가능한 것 |
|---|---|---|---|
| `createEvent` 직후 | `OPEN` (기본값 0) | 진행 중 | 마감 전이면 베팅 접수 · 언제든 취소 |
| `settle` 성공 | `SETTLED` | 결과 확정 | 적중자 배당 수령 (`-195`) |
| `cancel` 성공 | `CANCELLED` | 경기 무효 | 참가자 전원 원금 환불 (`-195`) |

```text
        createEvent
             │
             ▼
          ┌──────┐   settle (마감 이후, 1회)   ┌─────────┐
          │ OPEN │ ─────────────────────────▶ │ SETTLED │ ─── 되돌리는 함수 없음
          └──────┘                            └─────────┘
             │
             │ cancel (시각 무관, 확정 전)
             ▼
       ┌───────────┐
       │ CANCELLED │ ─── 되돌리는 함수 없음
       └───────────┘
```

- **`SETTLED` 는 "결과가 정해졌다"** 다. 관리자가 승리 선택지를 넣어 확정한다. 마감 이후에만
  되고, 이벤트당 한 번뿐이고, **`SETTLED` 를 벗어나는 대입이 이 컨트랙트에 없다**(완료 기준 ③).
- **`CANCELLED` 는 "결과가 정해질 수 없다"** 다. 노게임·경기 무효처럼 승자를 정할 수 없을 때
  관리자가 취소한다. 수수료를 떼지 않고 전액이 환불 대상이 된다(완료 기준 ⑤).
- 두 함수가 서로를 막는다 — 둘 다 `state` 를 먼저 본다. **DB 가 막는 것으로는 부족한 이유가 §1-4 다.**

### 3-3. `placeBetBatch` 통과 분기 — 두 줄

```solidity
_bets[request.eventId][request.bettor] = Bet({ … });                     // 기존

_events[request.eventId].totalPool += request.amount;                    // 신규
_optionPool[request.eventId][request.optionIndex] += request.amount;     // 신규
```

거절 분기에는 **넣지 않는다.** 예치되지 않은 금액이 풀에 들어가면 지급 총액이 컨트랙트 잔액을
넘어선다. `_bets` 를 쓰는 자리와 정확히 같은 지점에 두어 "예치와 집계가 갈라질 수 없게" 한다.
오버플로는 `uint256` + Solidity 0.8 의 기본 checked 연산이 막는다.

**그리고 `_checkBet` 에 상태 검사 한 줄을 더한다.**

```solidity
if (betEvent.state != EventState.OPEN) return uint8(RejectReason.EVENT_NOT_OPEN);
```

`cancel` 은 마감과 무관하게 되므로(§3-5) **취소된 이벤트가 아직 마감 전일 수 있다.** 지금
`_checkBet` 은 마감 시각만 보고, 인덱서의 `bet.ts` 도 이벤트 상태를 보지 않고 `QUEUED → CONFIRMED`
로 넘긴다. 그러면 이런 일이 생긴다.

```text
EventCancelled 도착  → handleEventCancelled 가 그 시점의 CONFIRMED 베팅에 환불액을 넣는다
BetPlaced   도착     → bet.ts 가 그 베팅을 CONFIRMED 로 올린다 (payoutAmount 는 비어 있다)
                     → 이 베팅의 환불액을 채워 줄 핸들러가 다시 오지 않는다
```

**사용자 화면에 환불액이 영원히 안 뜬다.** 온체인 `claimFor`(`-195`)는 `_bets` 를 읽으니 환불이
가능하겠지만, DB 프로젝션이 그 사실을 모르므로 사용자는 청구할 수단을 못 본다.
막는 자리는 여기다 — 취소된 이벤트는 새 참가를 아예 받지 않는다.

`SETTLED` 도 같은 줄에 걸린다. 확정은 마감 이후에만 되고 베팅은 마감 전에만 되므로 **확정된
이벤트에 베팅이 도달하는 경로 자체가 없지만**(§6), enum 한 축이라 그 경우를 따로 빼지 않는 것이
오히려 짧다 — bool 두 개였다면 "왜 `settled` 는 안 보는가" 를 설명해야 했다.

사유를 새로 만들지 않고 기존 `EVENT_NOT_OPEN`(4)에 묶는 이유는 `-184` 가 "없는 이벤트" ·
"범위 밖 선택지" 를 같은 사유로 묶은 것과 같다 — 공유 패키지 표와 화면 문구를 건드리지 않는다.

### 3-4. `settle` 본문

```text
① msg.sender != _admin                       → NotAdmin
② eventId == 0 || eventId > _eventCount      → EventNotFound
③ e.state == CANCELLED                       → AlreadyCancelled
④ e.state == SETTLED                         → AlreadySettled
⑤ block.timestamp < e.closesAt               → EventNotClosed
⑥ winningOption >= e.optionCount             → InvalidOption
─── 기록 ───
e.state = EventState.SETTLED;  e.winningOptionIndex = winningOption;
─── 발행 ───
emit EventSettled(eventId, winningOption, totalPool, _optionPool[eventId][winningOption], rake)
```

**순서에 근거가 있다.** ①②는 "이 호출을 판정할 자격과 대상이 있는가" 다. ③④가 ⑤보다 앞인
이유는 **종결된 이벤트에 대한 답이 마감 여부와 무관하게 같아야** 하기 때문이다 — 이미 확정된
이벤트에 `EventNotClosed` 가 나오면 호출자는 "기다리면 되는 상황" 으로 오해한다.
⑥이 마지막인 이유는 그것만이 인자 자체의 문제이고, ①~⑤를 통과한 뒤에야 `optionCount` 를
신뢰할 수 있기 때문이다(존재하지 않는 이벤트의 `optionCount` 는 0 이다).

**마감 경계는 같은 초부터 열린다** — `block.timestamp == closesAt` 이면 확정 가능하다.
`_checkBet` 이 같은 초를 "닫힌 것" 으로 보므로(`>= closesAt` → `EVENT_NOT_OPEN`) 그 경계를
그대로 뒤집었다. **베팅을 받을 수 없는 순간부터 확정할 수 있다** — 두 함수가 다른 경계를 쓰면
아무도 걸 수 없고 확정도 안 되는 1초가 생긴다.

**되돌리는 함수는 만들지 않는다.** `state` 를 `SETTLED` 에서 다른 값으로 바꾸는 대입이 이
컨트랙트에 존재하지 않는다.

### 3-5. `cancel` 본문

```text
① msg.sender != _admin                       → NotAdmin
② eventId == 0 || eventId > _eventCount      → EventNotFound
③ e.state == SETTLED                         → AlreadySettled
④ e.state == CANCELLED                       → AlreadyCancelled
─── 기록 ───  e.state = EventState.CANCELLED;
─── 발행 ───  emit EventCancelled(eventId)
```

**마감 여부를 보지 않는다.** 완료 기준은 *"확정 이전에만"* 이고 시각 조건이 없다.
그리고 **KBO 의 취소는 마감 전후 양쪽에서 온다.**

| 실제 상황 | 취소가 결정되는 시점 | 온체인 마감 기준 |
|---|---|---|
| 경기 시작 전 우천 취소 | 경기 시작 전 | **마감 전** |
| 강우 노게임 (5이닝 이내 강우 취소) | **경기 진행 중** | **마감 후** — 온체인 마감은 경기 시작 전이다 |

마감 전만 허용하면 노게임을 처리할 수 없고, 마감 후만 허용하면 시작 전 취소를 처리할 수 없다.
**어느 한쪽으로 좁히면 실제로 일어나는 경우를 못 담는다.** 그래서 시각 조건을 넣지 않는다 —
`EventNotClosed` 는 `settle` 에만 쓰인다.

**수수료를 계산하지 않는다.** 수수료라는 값이 이 함수에 등장하지 않는다는 것이 완료 기준 ⑤의
구현이다. 예치금은 그대로 컨트랙트에 남고 전액이 환불 대상이 된다 — 실제 환불 지급은
`-195`(`claimFor` → `Refunded`)이고, DB 쪽 산출은 `-194` 가 이미 `payoutAmount = amount` 로 넣었다.

### 3-6. 스텁 테스트 대상 교체

기존 테스트 *"쓰기 함수는 NotImplemented 로 되돌린다"* 는 `cancel(1n)` 을 부른다. 이 티켓이
`cancel` 을 구현하므로 **남은 스텁인 `claimFor` 로 바꾼다.** `_stub()` 과 `NotImplemented` 는
`claimFor`(`-195`) · `withdrawFor`(`-198`) 가 남아 있어 그대로 둔다.

---

## 4. 검증

전부 `pnpm --filter contracts test` 로 돈다. `contracts/test/PredictionMarket.ts` 에
`describe('settle · cancel (S15P21A503-190)')` 를 새로 두고, 토큰이 실제로 움직여야 하므로
`-184` 가 만든 `deployWired()` 계열 헬퍼를 쓴다.

| # | 테스트 | 무엇을 잡나 | 완료 기준 |
|---|---|---|---|
| 1 | 관리자가 아니면 `settle`·`cancel` 둘 다 `NotAdmin` | 권한 누락 | — |
| 2 | 없는 이벤트(`0`·`count+1`)는 `EventNotFound` | 존재 판정 | — |
| 3 | 마감 전 `settle` 은 `EventNotClosed` | 시각 조건 | ① |
| 4 | `closesAt` 과 같은 초에는 확정된다 | 경계 방향 | ① |
| 5 | `winningOption >= optionCount` 는 `InvalidOption` | 범위 | — |
| 6 | 정상 확정이 `EventSettled` 를 인자 그대로 발행한다 | 로그 인자 5개 | ① |
| 7 | 두 번째 `settle` 은 `AlreadySettled` | 1회 제한 | ② |
| 8 | 확정 후 `cancel` 은 `AlreadySettled` | 확정 이전 조건 | ④ |
| 9 | `cancel` 이 `EventCancelled` 를 발행한다 | 취소 경로 | ⑤ |
| 10 | 두 번째 `cancel` 은 `AlreadyCancelled` | 중복 취소 | ④ |
| 11 | 취소 후 `settle` 은 `AlreadyCancelled` | 상호 배타 (§1-4) | ④ |
| 12 | 마감 전에도 취소된다 | §3-5 의 결정 | ④ |
| 13 | 참가 0건 확정 → `totalPool`·`winnerPool`·수수료가 전부 0 | 빈 풀 | — |
| 13-b | 승리 선택지에 아무도 안 걸면 `winnerPool = 0` · `rake = totalPool` 이다 | **적중자 0명 정책** (§7 질문 1) | — |
| 14 | 두 선택지에 여러 명이 걸면 `totalPool` = 전체 합, `winnerPool` = 승자 선택지 합 | **풀 집계** (§1-2) | — |
| 15 | 거절된 항목은 풀에 들어가지 않는다 | 누적 위치 (§3-3) | — |
| 15-b | 마감 전에 취소된 이벤트에 베팅하면 `EVENT_NOT_OPEN`(4) 로 거절되고 풀이 늘지 않는다 | 취소 검사 (§3-3) | ⑤ |
| 16 | 수수료가 `totalPool - (totalPool × 95 / 100)` 이다 (공용 벡터의 10000·5000 + 내림이 생기는 조합) | 산식 (§3-1) | — |
| 17 | 취소 후에도 컨트랙트 토큰 잔액이 예치 총액과 같다 — 수수료가 빠지지 않는다 | 전액 환불 대상 | ⑤ |
| 18 | 기존 *"external 함수는 계획한 10개뿐"* · *"도메인 이벤트는 8종뿐"* · ABI 일치 테스트가 그대로 통과한다 | 되돌리는 함수 부재 · ABI 무변경 | ③ |

MR 직전 저장소 루트에서 `pnpm lint` · `pnpm typecheck` 를 **각각 한 번** 돈다.

---

## 5. 하지 않을 것

- **`-193`(이벤트별 예치 잔액 상한 검사)** — 별 티켓이고 에픽도 다르다(1.6). 이 티켓은 집계를
  *만들고*, 그 값으로 상한을 *검사*하는 것은 `-193` 이다.
- **`-195`(`claimFor`) 구현** — 확정 상태를 읽어 실제로 지급하는 것은 다음 티켓이다. 이 티켓은
  `-195` 가 읽을 값을 남기는 데서 멈춘다.
- **조회 함수 추가** — `getEvent`·`totalPoolOf` 같은 것을 만들지 않는다 (§3-2).
- **`packages/test-vectors` 수정 및 `contracts` 에 그 의존성 추가** — 공용 벡터를 채우고 양쪽이
  같은 파일을 읽게 만드는 것은 `-192` 다. 이 티켓의 테스트는 벡터 값을 리터럴로 대조한다
  (`-184` 가 거절 사유 번호를 그렇게 다룬 것과 같다). 적중자 0명 시나리오의 수정은 `-290` 이 한다.
- **`be/` 수정 — 적중자 0명 정책 전환 포함.** 정산·마일리지 핸들러는 `-290`·`-291` 로 넘겼다
  (§7 질문 1). `ADMIN_FUNCTIONS` 에 `error NotAdmin()` 조각을 넣는 일(§6)도 `-191` 의 몫이다.
  **이 티켓은 `contracts/` 밖으로 나가지 않는다.**
- **수수료 처분 경로 결정** — ADR-0005 §6 의 미결 항목이다. 이 티켓은 5% 를 컨트랙트에 남기는
  현재 상태(= 정하지 않으면 자동으로 그렇게 되는 쪽)를 그대로 구현한다.

---

## 6. 위험

| 위험 | 영향 | 대응 |
|---|---|---|
| `-153` 이 **추정한 셀렉터** 가 틀렸다면 백엔드가 이 함수를 못 부른다 | `-191` 이 막힌다 | 기존 셀렉터 테스트(`0xf0d82e27`·`0x40e58ee5`)가 이미 고정하고 있다. 본문만 채우므로 값이 바뀌지 않는다 |
| ethers 가 커스텀 에러의 `reason` 을 채우지 않는다 | `-191` 이 `NOT_ADMIN` 을 구분하지 못한다 | 컨트랙트 주석에 이미 적혀 있다. `ADMIN_FUNCTIONS` 에 `'error NotAdmin()'` 추가가 필요하고 **`-191` 에 넘긴다** (결과 문서에 남긴다) |
| **확정** 후에도 그 이벤트에 베팅이 들어와 풀이 늘어난다 | 확정 로그와 실제 예치가 갈라진다 | **겹치는 구간이 없다** — 확정은 마감 이후에만, 베팅은 마감 전에만 되고 두 조건이 같은 경계를 쓴다. 이 사실을 결과 문서에 남긴다 |
| **취소** 후에도 그 이벤트에 베팅이 들어온다 (마감 전 취소) | 그 베팅은 DB 에서 환불액을 못 받는다 — 사용자가 청구 수단을 못 본다 | §3-3 의 `state != OPEN` 검사로 막는다. **처음 계획에서 "환불 대상이라 손실이 없다" 고 적었던 것은 틀렸다** — 환불 산출은 취소 로그가 도착한 시점에 한 번만 돈다 |
| 풀 누적이 `-184` 의 함수를 다시 건드린다 | 기존 배치 테스트 회귀 | 통과 분기에만 두 줄을 더한다. `-184` 의 테스트 전체를 그대로 돌려 확인한다 |
| **`-290` 머지 전까지 적중자 0명 정산에서 체인과 DB 가 다른 값을 말한다** | 체인은 `netPool = 0`(전원 미지급), DB 는 전액 환불액을 기록 | 이 티켓 범위 밖이라 티켓으로 넘겼다(§7 질문 1). 결과 문서의 "남은 위험" 에 명시하고, 그 사이 적중자 0명 이벤트를 시연에 쓰지 않는다 |

---

## 7. 열린 질문

### 질문 1. 적중자가 0명(`winnerPool == 0`)일 때 → **결정: 전원 미지급 · `rake = totalPool` (2026-09-03 확인)**

**정책이 바뀌었다.** 승리 선택지에 아무도 걸지 않으면 **아무도 맞추지 못했으니 참가자 전원이
잃는다.** 처음 이 계획서가 전제했던 "전액 원금 환불" 은 폐기된다.

컨트랙트가 그 정책을 표현하는 방법은 로그 값 하나다.

```solidity
uint256 winnerPool = _optionPool[eventId][winningOption];

// 나눠줄 대상이 없으므로 풀 전체가 마켓에 남는다. netPool = totalPool - rake = 0 이 된다.
uint256 rake = winnerPool == 0 ? totalPool : totalPool - ((totalPool * 95) / 100);
```

**`rake = totalPool` 을 고른 이유.** 인덱서는 `netPool = totalPool - rake` 로 되짚는다
([`settle.ts`](../../../be/src/indexer/handlers/settle.ts)). 그 식에 `rake = totalPool` 을 넣으면
`netPool = 0` — **"나눠줄 돈이 없다" 가 산식으로 표현된다.** 5% 만 실으면 남은 95% 가 로그상
지급 대상인데 실제로는 아무도 못 받는, 설명해야만 이해되는 상태가 된다.

> `totalPool == 0`(참가 0건)도 같은 식으로 `rake = 0` 이 되어 특수 분기가 필요 없다.

**백엔드는 이 티켓 범위 밖이다 — 티켓 두 개로 넘겼다.** 지금 저장소는 전액 환불로
구현·검증·문서화돼 있고(`-194`·`-197` 모두 `완료`), 두 곳이 뒤집혀야 한다.

| 넘긴 티켓 | 무엇을 | 근거 |
|---|---|---|
| [S15P21A503-290](https://ssafy.atlassian.net/browse/S15P21A503-290) `[BE] 적중자 0명 정산 산출을 전원 미지급으로 전환` (에픽 1.6 · High · SP 2) | `settle.ts` 의 `winnerPool === 0n` 분기를 전원 `payoutAmount = 0` 으로. 공용 벡터 시나리오 3과 스펙 동반 수정 | 체인이 `netPool = 0` 을 실어도 DB 가 환불액을 기록하면 두 장부가 갈라진다 |
| [S15P21A503-291](https://ssafy.atlassian.net/browse/S15P21A503-291) `[BE] 적중자 0명 이벤트의 마일리지 적립 여부 재조정` (에픽 1.7 · Medium · SP 1) | `mileage.ts` 의 `winnerPool === 0n` 미적립 가드 제거 | `-197` 의 미적립 근거가 *"원금이 전액 환불되므로 실제 지출이 0"* 이었다. 몰수면 지출이 실재한다 |

**그래서 이 티켓이 끝난 뒤에도 `-290` 이 머지되기 전까지는 적중자 0명 정산에서 체인과 DB 가
다른 값을 말한다.** 그 사실을 결과 문서의 "남은 위험" 에 남긴다.

`-195`(수령)는 `winnerPool == 0` 일 때 **아무것도 지급하지 않는 분기**를 구현해야 한다 —
`netPool = 0` 이므로 산식만 따라가도 0 이 나오지만, 0 지급 요청을 revert 로 막을지
(`NothingToClaim`) 0 을 지급할지는 그 티켓의 결정이다.

### 질문 2. 취소를 마감 전에도 허용하는 것이 맞습니까? → **결정: 마감 무관 (2026-09-03 확인)**

§3-5 대로 간다 — **마감 여부를 보지 않고 확정 전이면 취소된다.** 완료 기준에 시각 조건이 없고,
우천 취소는 경기 시작 전(= 마감 전)에 결정되는 것이 정상이기 때문이다. 검사는 §3-5 의 네 줄뿐이고
`EventNotClosed` 는 `settle` 에만 쓰인다.

---

## 8. 참고

- [`docs/adr/0002-indexer-single-writer.md`](../../adr/0002-indexer-single-writer.md) — 로그에 없는 값은 재구축 때 복원되지 않는다
- [`docs/adr/0005-closed-point-token.md`](../../adr/0005-closed-point-token.md) §6 — 반올림은 항상 내림 · 수수료 5% 처분 경로 미결
- [`docs/adr/0006-chain-write-paths.md`](../../adr/0006-chain-write-paths.md) — `settle`·`cancel` 은 관리자 직접 전송
- [`-184` 결과 문서](../../result/blockchain/S15P21A503-184-place-bet-batch.md) §4-1 — 이 티켓에 넘긴 풀 집계
- [`-194` 결과 문서](../../result/backend/S15P21A503-194-settlement-indexer-handler.md) — 두 로그를 소비하는 쪽의 산식

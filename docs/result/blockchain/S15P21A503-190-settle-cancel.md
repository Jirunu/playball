# S15P21A503-190 — 결과 확정·취소 컨트랙트 함수 구현 (결과)

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-190](https://ssafy.atlassian.net/browse/S15P21A503-190) `[BE] 결과 확정·취소 컨트랙트 함수 구현` |
| 상위 에픽 | [S15P21A503-94](https://ssafy.atlassian.net/browse/S15P21A503-94) `[DEV] 1.5 관리자가 결과를 확정한다.` |
| 브랜치 | `feature/S15P21A503-190-settle-cancel` (`develop` 기준) |
| 계획서 | [`docs/plan/blockchain/S15P21A503-190-settle-cancel.md`](../../plan/blockchain/S15P21A503-190-settle-cancel.md) |
| 바뀐 파일 | 2개 (+704 −29). 컨트랙트 1 · 테스트 1 |
| 넘긴 티켓 | [S15P21A503-290](https://ssafy.atlassian.net/browse/S15P21A503-290) · [S15P21A503-291](https://ssafy.atlassian.net/browse/S15P21A503-291) (백엔드 정책 전환) |

**한 줄 결과** — `settle`·`cancel` 을 채워 **정산 경로가 처음으로 끝까지 이어진다.** 확정은
마감 이후 한 번만 되고 되돌리는 함수가 없으며, 취소는 시각과 무관하게 확정 전이면 되고
수수료를 떼지 않는다. `-184` 가 넘긴 **풀 집계**도 함께 닫아 `EventSettled` 의 세 값이
비로소 실제 예치액을 말한다.

**ABI 는 바뀌지 않았다.** 함수 표면·이벤트·에러 선언을 하나도 건드리지 않고 본문만 채웠다 —
`contracts/abi/PredictionMarket.json` 은 이 MR 의 변경 파일에 없다.

---

## 0. 개념 정리 — 이 문서에 계속 나오는 말

**확정(settle)** — 관리자가 "어느 선택지가 적중인지" 를 온체인에 못 박는 일. 이 순간
배당 계산에 필요한 값이 로그로 발행되고, **이후 아무도 결과를 바꿀 수 없다.**

**취소(cancel)** — 승자를 정할 수 없어 이벤트를 무효로 만드는 일(우천 취소·노게임).
수수료 없이 참가자 전원의 원금이 환불 대상이 된다.

**풀(pool)** — 한 이벤트에 모인 예치금. 두 종류를 구분해야 한다.

| 이름 | 뜻 | 어디서 오나 |
|---|---|---|
| `totalPool` | 그 이벤트에 걸린 **전체** 금액 | 베팅을 받을 때 이벤트별로 누적 |
| `winnerPool` | **적중 선택지**에 걸린 금액 | 베팅을 받을 때 선택지별로 누적 |
| `rake` | 수수료. 나눠주지 않고 마켓에 남는 몫 | `settle` 이 계산 |

**왜 "베팅을 받을 때" 누적해야 하나** — 컨트랙트는 **자기가 발행한 로그를 읽지 못한다.**
참가자를 순회할 배열도 없다. 그래서 나중에 합계를 구할 방법이 아예 없고, 받는 자리에서
더해 두는 것이 유일한 방법이다. 이 사실이 `-184` → `-190` 인계의 핵심이었다.

**netPool** — 배당으로 나눠줄 몫. `totalPool - rake` 다. 컨트랙트는 이 값을 저장하지 않고,
인덱서가 로그의 두 값으로 되짚는다(`be/src/indexer/handlers/settle.ts`).

**되돌리다(revert)** — 조건이 어긋나면 트랜잭션 전체를 없던 일로 만드는 것. `settle`·`cancel`
은 배치가 아니라 단건 호출이므로, 잘못된 요청은 로그가 아니라 revert 로 거부한다.

---

## 1. 구조 — 무엇이 어디에 생겼나

```text
contracts/contracts/PredictionMarket.sol      (+202 −22)
│
├── enum EventState { OPEN, SETTLED, CANCELLED }        ← 신규. 종결 상태를 한 축으로
│
├── struct Event                                        ← 필드 3개 추가
│      winningOptionIndex   settle 이 기록 (-195 가 읽는다)
│      state                종결 상태
│      totalPool            placeBetBatch 가 누적
│
├── mapping _optionPool[eventId][optionIndex]            ← 신규. winnerPool 의 원천
│
├── createEvent()            ← 이름 있는 생성에 새 필드 3개를 명시 (기본값)
├── settle()                 ← 스텁 제거. 본문 구현
├── cancel()                 ← 스텁 제거. 본문 구현
├── placeBetBatch()          ← 통과 분기에 누적 2줄
└── _checkBet()              ← `state != OPEN` 검사 1줄

contracts/test/PredictionMarket.ts            (+531 −7)
│
├── §8  스텁 테스트 대상을 `cancel` → `claimFor`·`withdrawFor` 로 교체
└── §13 describe('settle · cancel (S15P21A503-190)')     ← 신규 19개
```

**바뀌지 않은 것** — `contracts/abi/PredictionMarket.json`, 배포 스크립트, `be/`, `packages/`.
계획서 §5 그대로 `contracts/` 밖으로 나가지 않았다.

### 1-1. 이벤트 하나의 생애

```text
        createEvent
             │
             ▼
          ┌──────┐   settle (마감 이후 · 1회)   ┌─────────┐
          │ OPEN │ ───────────────────────────▶ │ SETTLED │ ─── 되돌리는 함수 없음
          └──────┘                              └─────────┘
             │                                   배당 수령 (-195)
             │ cancel (시각 무관 · 확정 전)
             ▼
       ┌───────────┐
       │ CANCELLED │ ─── 되돌리는 함수 없음
       └───────────┘
        원금 환불 (-195)
```

`OPEN` 은 값이 0 이다. 구조체의 기본값이 0 이므로 **새 이벤트는 열린 상태로 태어난다.**

### 1-2. 두 함수가 서로를 막는 방식

| 호출 | `OPEN` | `SETTLED` | `CANCELLED` |
|---|---|---|---|
| `settle` | 마감 이후면 확정 | `AlreadySettled` | `AlreadyCancelled` |
| `cancel` | 취소 | `AlreadySettled` | `AlreadyCancelled` |
| `placeBetBatch` | 마감 전이면 접수 | `EVENT_NOT_OPEN`(4) | `EVENT_NOT_OPEN`(4) |

**왜 컨트랙트가 막아야 하나.** 인덱서는 두 로그가 모두 오면 나중에 온 것을 경고만 남기고
버린다(`-194` 의 방어 코드). 그 순간 체인은 "확정+취소", DB 는 하나만 갖게 되어 사실이
갈라진다. DB 가 막는 것으로는 부족하고, 막을 수 있는 자리는 컨트랙트뿐이다.

---

## 2. 코드 — 무엇을 왜 그렇게 썼나

### 2-1. bool 두 개가 아니라 enum 한 개

```solidity
enum EventState { OPEN, SETTLED, CANCELLED }
```

처음 계획서는 `bool settled` · `bool cancelled` 였다. **사용자 지적으로 바뀌었다.**

bool 둘로 두면 `settled && cancelled` 라는 조합이 **타입 안에 존재하고**, 그것을 막는 것은
각 함수에 넣은 검사뿐이다. 즉 "확정과 취소는 상호 배타" 라는 불변식이 타입이 아니라 **코드
규율**에 얹힌다 — 나중에 상태를 세우는 세 번째 경로가 생기면 한쪽만 세워도 컴파일된다.
enum 이면 그 조합을 **표현할 수조차 없다.**

처음 근거였던 *"`if (e.settled) revert AlreadySettled();` 가 에러 이름과 1:1로 읽힌다"* 는
성립하지 않는다 — enum 도 같은 두 줄이다.

```solidity
if (betEvent.state == EventState.CANCELLED) revert AlreadyCancelled();
if (betEvent.state == EventState.SETTLED) revert AlreadySettled();
```

그리고 **검사가 하나 줄었다.** `_checkBet` 은 `state != OPEN` 한 줄로 끝난다. bool 두 개였다면
"왜 `cancelled` 만 보고 `settled` 는 안 보는가" 를 설명해야 했다.

가스·슬롯은 손해가 없다. `closesAt`(64) + `optionCount`(8) + `winningOptionIndex`(8) +
`state`(8) 가 한 슬롯에 들어가고, enum 은 bool 둘보다 1바이트 덜 쓴다. 조회 함수를 만들지
않으므로 ABI 에도 영향이 없다.

**`CLOSED` 는 넣지 않았다.** DB 의 `BETTING_EVENT_STATUSES` 는 4종이지만
[`statuses.ts`](../../../packages/shared/src/statuses.ts) 가 적어 둔 대로 `CLOSED` 는 **체인 로그가
없는 유일한 상태**다 — `closesAt` 과 `block.timestamp` 의 비교로 파생되므로 컨트랙트가
저장하면 누군가 이벤트마다 전이 함수를 불러 줘야 한다. 이 enum 은 DB 상태 목록의
**부분집합이고 1:1 대응이 아니다.**

### 2-2. 검사 순서에는 근거가 있다

```text
settle:  ① 권한  ② 존재  ③ 취소됨  ④ 확정됨  ⑤ 마감 전  ⑥ 선택지 범위
cancel:  ① 권한  ② 존재  ③ 확정됨  ④ 취소됨
```

**③④ 가 ⑤ 보다 앞이다.** 종결된 이벤트에 대한 답은 마감 여부와 무관하게 같아야 한다.
이미 확정된 이벤트에 `EventNotClosed` 가 나오면 호출자는 **"기다리면 되는 상황" 으로
오해한다** — 실제로는 영원히 되지 않는다.

**⑥ 이 마지막이다.** 그것만이 인자 자체의 문제이고, ①~⑤ 를 통과한 뒤에야 `optionCount` 를
신뢰할 수 있다. 존재하지 않는 이벤트의 `optionCount` 는 0 이라, 순서를 바꾸면 "없는 이벤트"
가 `InvalidOption` 으로 보고된다.

**마감 경계는 같은 초부터 열린다.** `_checkBet` 이 `block.timestamp >= closesAt` 을 "닫힘" 으로
보므로 그 경계를 그대로 뒤집어 `< closesAt` 을 거부했다. 두 함수가 다른 경계를 쓰면
**아무도 걸 수 없고 확정도 안 되는 1초**가 생긴다.

### 2-3. 취소는 시각을 보지 않는다

완료 기준은 *"확정 이전에만"* 이고 시각 조건이 없다. 그리고 KBO 의 취소는 마감 전후
양쪽에서 온다.

| 실제 상황 | 결정 시점 | 온체인 마감 기준 |
|---|---|---|
| 경기 시작 전 우천 취소 | 경기 시작 전 | 마감 **전** |
| 강우 노게임 (5이닝 이내 강우 취소) | **경기 진행 중** | 마감 **후** |

마감 전만 허용하면 노게임을 못 담고, 마감 후만 허용하면 시작 전 취소를 못 담는다.
`packages/shared/src/statuses.ts` 의 전이 표기에 `OPEN → CANCELLED` 가 따로 있는 것도 같은
사실이다. 그래서 `EventNotClosed` 는 `settle` 에만 쓴다.

**수수료를 계산하지 않는다.** `cancel` 본문에 수수료가 등장하지 않는다는 것이 완료 기준
"수수료 없이 전액 환불 대상" 의 구현이다. 예치금은 그대로 컨트랙트에 남고, 실제 환불
지급은 `-195`(`claimFor` → `Refunded`)다.

### 2-4. 수수료는 나눗셈 뒤 뺄셈이다

```solidity
uint256 rake = winnerPool == 0
    ? totalPool
    : totalPool - ((totalPool * 95) / 100);
```

**`totalPool * 5 / 100` 으로 구하지 않는다.** 배당분과 수수료를 각각 내리면 둘의 합이
`totalPool` 보다 작아지는 조합이 생긴다.

| `totalPool` | 배당분 `×95/100` | 5% 로 구한 수수료 | 합 | 뺄셈으로 구한 수수료 |
|---|---|---|---|---|
| 10000 | 9500 | 500 | 10000 ✅ | 500 |
| **10001** | 9500 | 500 | **10000 ❌ (1 사라짐)** | **501** |

인덱서는 `netPool = totalPool - rake` 로 되짚으므로(`settle.ts`) **뺄셈으로 만든 값만이
양쪽을 일치시킨다.** 나눗셈은 마지막에 한 번만 한다(ADR-0005 §6: 반올림은 항상 내림).

**적중자가 0명이면 풀 전체가 수수료다.** 아무도 맞추지 못했으므로 참가자 전원이 잃고,
나눠줄 대상이 없어 풀이 그대로 마켓에 남는다. `rake = totalPool` 이면 인덱서가 되짚는
`netPool` 이 0 이 되어 **"나눠줄 돈이 없다" 가 산식으로 표현된다.** 5% 만 실으면 남은 95%
가 로그상 지급 대상인데 실제로는 아무도 받지 못하는, 설명해야만 이해되는 상태가 된다.

`totalPool == 0`(참가 0건)도 같은 식으로 0 이 되어 특수 분기가 필요 없다.

> ⚠️ 이 정책은 **저장소의 기존 구현과 반대 방향**이다. §4-1 을 반드시 읽을 것.

### 2-5. 풀 집계는 `_bets` 를 쓰는 자리에 붙였다

```solidity
_bets[request.eventId][request.bettor] = Bet({ … });                  // 기존

_events[request.eventId].totalPool += request.amount;                 // 신규
_optionPool[request.eventId][request.optionIndex] += request.amount;  // 신규
```

**거절 분기에는 없다.** 예치되지 않은 금액이 풀에 섞이면 지급 총액이 컨트랙트 잔액을
넘어선다. `_bets` 기록과 정확히 같은 지점에 두어 **예치와 집계가 갈라질 수 없게** 했다.
오버플로는 Solidity 0.8 의 기본 checked 연산이 막는다.

**`totalPool` 을 `_optionPool` 순회로 구하지 않은 이유** — `optionCount` 는 최대 255 이고,
그러면 `settle` 의 가스가 선택지 개수에 비례한다. 베팅 한 건당 저장소 쓰기를 하나 더 쓰는
편이 정산 쪽 상한을 예측 가능하게 만든다.

### 2-6. 취소된 이벤트는 새 참가를 받지 않는다 — 계획에 없던 한 줄

```solidity
if (betEvent.state != EventState.OPEN) return uint8(RejectReason.EVENT_NOT_OPEN);
```

계획을 쓰는 중에 발견한 구멍이다. `cancel` 은 마감과 무관하게 되므로 **취소된 이벤트가
아직 마감 전일 수 있다.** 그 이벤트가 베팅을 계속 받으면 이렇게 된다.

```text
EventCancelled 도착  → 인덱서가 그 시점의 확정 베팅에 환불액을 넣는다
BetPlaced      도착  → 그 베팅이 CONFIRMED 로 올라간다 (payoutAmount 는 빈 채로)
                     → 환불액을 채워 줄 핸들러가 다시 오지 않는다
```

`handleEventCancelled` 는 취소 로그가 도착한 시점에 **한 번만** 돈다. 그 뒤에 확정된 베팅은
`payoutAmount` 가 영영 비어 있고, **사용자 화면에 환불액이 뜨지 않는다.** 온체인
`claimFor`(`-195`)는 `_bets` 를 읽으니 환불 자체는 가능하겠지만, DB 프로젝션이 그 사실을
모르므로 사용자는 청구 수단을 못 본다.

사유는 새로 만들지 않고 기존 `EVENT_NOT_OPEN`(4)에 묶었다 — `-184` 가 "없는 이벤트" ·
"범위 밖 선택지" 를 같은 사유로 묶은 것과 같다. 공유 패키지 표와 화면 문구를 건드리지 않는다.

`SETTLED` 도 같은 줄에 걸린다. 확정은 마감 이후에만, 베팅은 마감 전에만 되므로 도달 경로
자체가 없지만, 상태가 한 축이라 그 경우를 따로 빼지 않는 편이 짧다.

---

## 3. 검증 결과

### 3-1. 실행한 명령

| 명령 | 결과 |
|---|---|
| `pnpm --filter contracts compile` | 성공 (경고 없음) |
| `pnpm --filter contracts test` | **145개 통과** (신규 19개 포함) |
| `pnpm typecheck` | `contracts` · `packages/shared` · `fe` 통과. `be` 는 §4-3 참조 |
| `pnpm lint` | §4-3 참조 (`be`·`@app/shared` 만 대상 — 이 MR 에 해당 파일 변경 없음) |

`contracts/abi/PredictionMarket.json` 이 변경 목록에 없다 — 테스트 1번
(*"abi/PredictionMarket.json 이 컴파일 산출물과 같다"*)이 통과했으므로 **ABI 무변경이
증명됐다.** `export-abi` 를 돌릴 필요가 없었다.

### 3-2. 완료 기준 대조

| # | 완료 기준 | 상태 | 증명 |
|---|---|---|---|
| ① | 확정은 **마감 이후**에만 | ✅ | `마감 전 확정은 EventNotClosed 로 되돌린다` · `마감 시각과 같은 초부터 확정할 수 있다` |
| ② | **이벤트당 한 번만** | ✅ | `두 번째 확정은 AlreadySettled 로 되돌린다` (승자를 바꿔 불러도 같다) |
| ③ | **되돌리는 함수가 존재하지 않는다** | ✅ | `state` 를 `SETTLED` 에서 바꾸는 대입이 없다 + `external 함수는 계획한 10개뿐이다` 통과 |
| ④ | 취소는 **확정 이전에만** | ✅ | `확정된 이벤트는 취소할 수 없다` · `취소된 이벤트는 확정할 수 없다` · `두 번째 취소는 AlreadyCancelled` |
| ⑤ | 취소는 **수수료 없이 전액 환불 대상** | ✅ | `취소 후에도 예치금이 컨트랙트에 그대로 남는다` (토큰 잔액 5000 → 5000) |
| — | 풀 집계 (`-184` 인계분) | ✅ | `확정 로그에 totalPool·winnerPool·rake 를 그대로 싣는다` 외 5개 |

### 3-3. 풀 집계를 어떻게 증명했나

조회 함수가 없어 `EventSettled` 로그로만 관찰된다. **그것이 `-184` 가 집계를 미룬 이유였고**
(검증 수단 없음), `settle` 이 첫 독자가 되면서 닫혔다.

| 테스트 | 무엇을 잡나 |
|---|---|
| 공용 벡터 시나리오 1과 같은 배분 → `(10000, 4000, 500)` | 합계·수수료가 백엔드 벡터와 같은 값인가 |
| 같은 배분의 두 이벤트를 승자만 바꿔 확정 → `4000` vs `6000` | `_optionPool` 의 **두 번째 키(선택지)** 를 빼먹지 않았나 |
| 참가 0건 → `(0, 0, 0)` | 빈 풀에서 특수 분기 없이 성립하는가 |
| 적중자 0명 → `(5000, 0, 5000)` | 전원 미지급 정책 |
| 금액 범위 위반 항목을 섞은 배치 → 통과분만 합계 | 누적을 거절 분기에 잘못 넣지 않았나 |
| `totalPool` 10000·5000·10001 → `rake` 500·250·**501** | 5% 를 따로 내리지 않는가 (§2-4) |

`10001 → 501` 이 산식을 가르는 행이다. `totalPool * 5 / 100` 이면 500 이 나와 이 테스트가 깨진다.

### 3-4. 스텁 테스트를 옮겼다

기존 *"쓰기 함수는 NotImplemented 로 되돌린다"* 는 `cancel(1n)` 을 부르고 있었다. 이 티켓이
`cancel` 을 구현했으므로 **남은 스텁인 `claimFor`·`withdrawFor` 둘 다**를 부르도록 바꿨다.
`_stub()` 과 `NotImplemented` 는 두 함수가 남아 있는 동안 그대로 산다.

---

## 4. 아직 안 끝난 것 · 남은 위험

### 4-1. 🔴 적중자 0명 정책이 백엔드와 반대다 — `-290`·`-291` 이 닫는다

**이 컨트랙트는 전원 미지급을 말하고, 이미 머지된 백엔드는 전액 환불을 말한다.**

| 위치 | 현재 동작 | 넘긴 티켓 |
|---|---|---|
| `be/src/indexer/handlers/settle.ts` | `winnerPool === 0n` → 전원 `payoutAmount = amount` (전액 환불) | [S15P21A503-290](https://ssafy.atlassian.net/browse/S15P21A503-290) |
| `be/src/indexer/handlers/mileage.ts` | `winnerPool === 0n` → 마일리지 **미적립** (*"환불되니 지출이 0"*) | [S15P21A503-291](https://ssafy.atlassian.net/browse/S15P21A503-291) |
| `packages/test-vectors/payout/settlement.json` | 시나리오 3 = "전액 원금 환불" | `-290` 이 함께 고친다 |

**`-290` 이 머지되기 전까지 적중자 0명 정산에서 체인과 DB 가 다른 값을 말한다.**
체인은 `netPool = 0`(아무도 못 받음), DB 는 원금 환불액을 기록한다. 그 사이
**적중자 0명 이벤트를 시연에 쓰면 안 된다.**

`-291` 은 유도된 결과다 — `-197` 이 적립을 건너뛴 근거가 *"원금이 전액 환불되므로 실제 포인트
지출이 0"* 이었으므로, 몰수 정책에서는 지출이 실재해 적립 대상이 된다고 봤다. 이 해석이
다르면 그 티켓의 완료 기준을 바꿔야 한다.

### 4-2. `-195`(수령)가 반드시 해야 하는 일

이 티켓은 `-195` 가 읽을 값을 남기는 데서 멈췄다. `claimFor` 는 세 가지를 분기해야 한다.

| `state` | `winnerPool` | 지급 |
|---|---|---|
| `SETTLED` | > 0 | `bet.amount × netPool / winnerPool` (내림). 적중 선택지가 아니면 0 |
| `SETTLED` | **0** | **아무것도 지급하지 않는다** (§4-1 의 정책) |
| `CANCELLED` | — | 원금 전액 (`Refunded` 로그) |

`netPool` 은 저장하지 않았다 — `totalPool` 과 같은 식(`×95/100`)으로 다시 구하면 되고,
값이 두 곳에 있으면 갈라질 여지가 생긴다. 0 지급 요청을 `NothingToClaim` 으로 되돌릴지
0 을 지급할지는 `-195` 의 결정이다.

### 4-3. 검증하지 못한 것 · 환경 문제

**`pnpm lint`·`pnpm typecheck` 가 처음엔 실패했다. 원인은 이 MR 이 아니다.**

- `pnpm lint` 는 `be`·`@app/shared` 만 검사한다. **이 MR 에는 두 곳의 변경이 한 줄도 없다**
  (`git diff develop -- be packages` 가 비어 있다). `contracts` 워크스페이스에는 lint 스크립트
  자체가 없고, 타입 검사는 `pnpm --filter contracts typecheck`(= `hardhat compile && tsc --noEmit`)가 한다.
- 실패 내용은 `be/src/modules/betting-events/betting-events.service.ts` 의 `chainId`·`txHash`
  타입 오류였고, **낡은 로컬 Prisma Client** 때문이었다(`-271` 이 스키마에 넣은 필드).
  `pnpm generate` 후 `be` 의 lint·typecheck 모두 통과했다. `be/src/generated` 는 `.gitignore`
  대상이라 **저장소에는 아무 변경이 없다.**
- 즉 `pnpm generate` 를 돌리지 않은 개발 환경에서는 `be` 검증이 실패한다. 이 티켓의 산출물과
  무관하지만, 같은 곳에서 막히는 사람이 있을 것이므로 적어 둔다.

**`pnpm test` 전체(백엔드 단위·e2e)는 돌리지 않았다.** 변경이 `contracts/` 안에만 있고
백엔드는 커밋된 ABI 조각으로 컨트랙트를 보는데 그 ABI 가 바뀌지 않았기 때문이다.
`pnpm --filter contracts test` 는 전부 돌렸다.

**노드 버전이 어긋난 상태로 검증했다.** 저장소는 22.x 고정(`engines`)인데 실행 환경은
v24.18.0 이어서 pnpm 이 매 명령마다 `Unsupported engine` 경고를 냈다. 테스트·컴파일은
정상 통과했지만, 22.x 에서 다시 확인하는 편이 안전하다.

### 4-4. 다른 티켓에 남는 항목

- **`-191`(확정·취소 API)**: ethers 는 ABI 를 모르는 커스텀 에러에 `error.reason` 을 채우지
  않는다. `NOT_ADMIN` 을 구분하려면 `ADMIN_FUNCTIONS` 에 `'error NotAdmin()'` 조각을 추가해야
  한다. 셀렉터(`0xf0d82e27`·`0x40e58ee5`)는 이 티켓 이후에도 그대로다.
- **`-193`(이벤트별 예치 잔액 상한)**: 이 티켓이 집계를 *만들었고*, 그 값으로 상한을
  *검사*하는 것은 `-193` 이다. 지금은 지급이 예치액을 넘는지 확인하는 코드가 없다.
- **`-192`(정산 테스트 벡터)**: `contracts` 는 아직 `@app/test-vectors` 에 의존하지 않는다.
  이 티켓의 테스트는 벡터 값을 **리터럴로** 대조했다(`-184` 가 거절 사유 번호를 다룬 방식).
  양쪽이 같은 파일을 읽게 만드는 것은 `-192` 다.
- **수수료 처분 경로**: ADR-0005 §6 의 미결 항목. 이 티켓은 5% 를 컨트랙트에 남기는 현재
  상태를 그대로 구현했다. 적중자 0명이면 **풀 전체**가 남으므로 그 금액도 인출 경로 없이
  잠긴다 — 정책 결정과 함께 다뤄야 한다.

### 4-5. 보고만 하고 고치지 않은 것

`relayer()` 의 주석이 *"아직 검사에 쓰이지 않습니다. `onlyRelayer` 는 `-184`·`-195`·`-198` 이
넣습니다"* 로 남아 있다. `-184` 가 이미 `placeBetBatch` 에서 쓰고 있어 사실과 다르다.
이 티켓의 변경과 무관한 주석이라 건드리지 않았다.

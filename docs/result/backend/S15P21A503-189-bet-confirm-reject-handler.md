# [S15P21A503-189] 베팅 확정·거절 인덱서 핸들러 — 결과

| | |
|---|---|
| **티켓** | [S15P21A503-189](https://ssafy.atlassian.net/browse/S15P21A503-189) — `[BE] 베팅 확정·거절 인덱서 핸들러 구현` |
| **상위 에픽** | [S15P21A503-11](https://ssafy.atlassian.net/browse/S15P21A503-11) `[DEV] 1.4 사용자가 포인트를 걸고 배팅을 한다` |
| **브랜치** | `feature/S15P21A503-189-bet-confirm-reject-handler` |
| **계획서** | [`docs/plan/backend/S15P21A503-189-bet-confirm-reject-handler.md`](../../plan/backend/S15P21A503-189-bet-confirm-reject-handler.md) |
| **담당** | 이예준 · SP 3 |

**한 줄 결과** — `BetPlaced` · `BetRejected` 핸들러를 만들어 접수 건을 확정·무효로
전환하고 **거절 시 깎인 잔액을 복구한다.** 테스트 82건을 더했고, 착수 중에
**replay 가 `bets` 때문에 깨지는 것을 실측으로 확인**해 [`-263`](https://ssafy.atlassian.net/browse/S15P21A503-263)으로 분리했다.

---

## §0 개념 정리 — 세 낱말

처음 보는 사람을 위해 이 문서에 계속 나오는 것부터 잡는다.

| 낱말 | 뜻 |
|---|---|
| **접수** | 사용자가 베팅을 신청하는 것. `bets` 행이 `QUEUED` 로 생기고 **잔액이 즉시 깎인다** |
| **배치** | 릴레이어가 접수 여러 건을 한 트랜잭션(`placeBetBatch`)으로 체인에 보내는 것 |
| **확정 / 거절** | 체인이 개별 건의 성패를 로그로 알려 주는 것. `BetPlaced` / `BetRejected` |

### 0-1. 왜 이 핸들러가 없으면 포인트가 사라지나

```
접수        pointBalance −300   ·  bets.status = QUEUED
배치 제출   placeBetBatch
거절 로그   BetRejected(bettor, nonce, reason)
            ↑ 이것을 아무도 처리하지 않으면 잔액은 영원히 −300 인 채로 남는다
```

스키마가 그 전제를 못 박아 두었다 — *"접수 즉시 pointBalance 차감 (단일 트랜잭션)"*.
되돌려 주는 자리가 이 티켓이고, **지금까지 그 경로가 존재하지 않았다.**

### 0-2. "확정 판단은 릴레이어가 아니라 로그가 근거다" (완료 기준 ③)

릴레이어는 배치를 보낼 뿐 개별 건의 성패를 모른다. 합의 가이드 §4-5 —
**배치는 한 건이 실패해도 되돌리지 않는다.**

```
placeBetBatch 한 트랜잭션 (txHash 하나)
  ├─ logIndex 0   BetPlaced    A 통과
  └─ logIndex 1   BetRejected  B 잔액 부족
```

**트랜잭션 성공 ≠ 전건 성공.** 그래서 릴레이어의 "보냈다" 를 근거로 삼을 수 없고
개별 로그만이 근거다.

---

## §1 구조 — 무엇이 어디에 생겼나

```text
be/src/indexer/handlers/
├── args.ts                        수정  parseBetPlaced · parseBetRejected · nonce()
├── args.spec.ts                   수정  파서 테스트 +21건
├── bet.ts                         신규  핸들러 둘 (245줄)
├── bet.spec.ts                    신규  유닛 36건 — "쓰지 않는다" 를 본다
└── index.ts                       수정  HANDLERS 2줄 + replay 주석

be/test/
└── bet-confirm-reject.integration-spec.ts   신규  통합 25건 — 실제 잔액·좌표
```

### 1-1. 한 파일에 핸들러 둘을 둔 이유

`BetRejected` 에는 **`eventId` 가 없다.**

```solidity
event BetPlaced(uint256 indexed eventId, address indexed bettor,
                uint8 optionIndex, uint256 amount, uint256 nonce)
event BetRejected(address indexed bettor, uint256 nonce, uint8 reason)
```

거절은 이벤트 단위가 아니라 요청 단위이기 때문이다. 그래서 두 로그가 접수 건을
되짚는 **공통 열쇠가 `(bettor, nonce)` 하나**다. 조회와 대조 규칙이 같아서 파일을
나누면 `findBet` 을 어디 둘지 애매해지고 세 번째 파일이 생긴다.

### 1-2. 흐름

```
BetPlaced
  파싱 → (walletAddress, nonce) 조회 → 상태 게이트 → 로그·DB 대조
       → status = CONFIRMED + chainId · txHash · logIndex · blockNumber
       (잔액은 건드리지 않는다 — 접수 때 이미 깎였다)

BetRejected
  파싱 → 같은 열쇠로 조회 → 상태 게이트
       → status = REJECTED + failReason
       → users.pointBalance += bet.amount
```

---

## §2 코드 — 무엇을 왜 그렇게 썼나

### 2-1. `args.ts` — 논스를 **10진 문자열**로 정규화한다

```ts
function nonce(args: Record<string, unknown>, key: string): string {
  return decimal(args, key).toString();
}
```

한 줄이지만 이 티켓에서 가장 조심한 부분이다.

`bets.nonce` 가 `String @db.VarChar(78)` 이고 **78 은 `2^256 − 1` 의 10진 자릿수**다.
즉 스키마가 이미 "10진 문자열" 을 뜻하고 있었다. `decimal()` 로 검증(10진수만 통과)한
뒤 다시 문자열로 만드는 **왕복이 정규형을 만든다** — 앞자리 0 도 `0x` 도 남지 않는다.

> **왜 이것이 위험한가.** 다른 필드는 어긋나면 파싱이 실패하거나 타입이 잡는다. 논스는
> **표기가 달라도 파싱은 성공하고 조회만 0건이 된다.** 확정도 거절도 조용히 일어나지
> 않고, 사용자 포인트는 깎인 채 남는다. 에러가 안 나므로 테스트가 유일한 방어다.

접수 쪽(`-185`, 조은진 님)이 같은 정규형으로 저장해야 성립하므로 **그 티켓에 코멘트로
규약을 남겼다** (계획서 결정 B-1).

### 2-2. `bet.ts` — 조회는 `findFirst` 가 아니라 `findMany({ take: 2 })`

```ts
const rows = await tx.bet.findMany({ where: { walletAddress, nonce }, take: 2, ... });
const [first] = rows;
if (first === undefined) return 'none';
if (rows.length > 1) return 'ambiguous';
```

`(walletAddress, nonce)` 에 **유니크 제약이 없다.** `bets` 의 유니크는
`[eventId, walletAddress]` 와 `[chainId, txHash, logIndex]` 둘뿐이고, 논스는 온체인에서
계정당 고유하지만(`isNonceUsed`) DB 는 강제하지 않는다.

`findFirst` 로 하나만 집으면 중복이 있어도 **조용히 첫 줄에 쓴다.** 두 줄을 가져와 개수를
보면 그 상황이 드러난다. 스키마를 건드리지 않고 얻을 수 있는 최선이고(계획서 결정 A-1),
근본 해결은 `-185` 에 넘겼다.

### 2-3. 🔴 상태 게이트 — 이 핸들러의 위험은 "쓰면 안 될 때 쓰는 것"이다

| 로그 | 현재 상태 | 처리 | 왜 |
|---|---|---|---|
| `BetPlaced` | `QUEUED` | **확정** | 정상 |
| `BetPlaced` | `CONFIRMED` · 같은 좌표 | 조용히 건너뜀 | replay 정상 경로 |
| `BetPlaced` | `CONFIRMED` · 다른 좌표 | warn + 건너뜀 | 두 로그가 같은 건을 주장 |
| `BetPlaced` | `REJECTED` | **warn + 건너뜀** | 🔴 아래 |
| `BetRejected` | `QUEUED` | **무효 + 잔액 복구** | 정상 |
| `BetRejected` | `REJECTED` | 조용히 건너뜀 | replay 정상 경로 |
| `BetRejected` | `CONFIRMED` | **warn + 건너뜀** | 🔴 아래 |

**`REJECTED` 인 건을 확정하면 포인트가 생겨난다.** 릴레이어가 만료로 처리해 잔액을
복구한 뒤 그 요청이 온체인에서 체결됐다는 뜻이고, 복구와 온체인 차감이 동시에 성립한다.
ADR-0006 §결과 3 이 이 경로를 막는 전제를 컨트랙트에 요구했다 — `placeBetBatch` 는
`deadline` 이 지난 요청을 거부해야 한다. 여기서 확정해 주면 **그 사고가 조용히 묻힌다.**

반대로 **`CONFIRMED` 인 건을 거절하면 체결된 베팅의 돈이 돌아간다.**

### 2-4. 멱등성을 상태로 잡은 이유 — `-175` 의 자물쇠를 쓸 수 없다

잔액 복구는 `increment` 라 본질적으로 멱등하지 않다. `-175`(민팅 확정)는
`point_transactions` 의 `@@unique([chainId, txHash, logIndex])` 를 자물쇠로 썼지만
**여기서는 못 쓴다** — `bets` 의 같은 유니크는 *확정 건*의 좌표를 담는 자리이고
(스키마 주석 *"프로젝션 공통 4종 — CONFIRMED 시 인덱서가 채운다"*), 거절 건에 좌표를
채우면 그 규약과 어긋난다.

그래서 **상태 자체가 자물쇠**다. `-175` 의 `status: PAID` 게이트와 같은 모양이다.

### 2-5. 로그와 DB 가 어긋나면 **덮지 않는다**

```ts
bet.event.chainEventId === args.eventId
bet.optionIndex        === args.optionIndex
bet.amount             === args.amount
```

셋 중 하나라도 다르면 릴레이어가 DB 에 적힌 것과 다른 것을 보냈다는 뜻이다. 로그 값으로
덮지 않는 이유가 둘이다.

1. 그 세 컬럼은 **접수가 소유하는 DB 원본**이다 (ADR-0006 소유권 분류). 인덱서가 덮으면
   소유하지 않은 컬럼을 쓰는 것이 된다.
2. `amount` 를 덮으면 **이미 깎인 잔액과 어긋난다.**

`warn` + 건너뛰면 그 줄이 `QUEUED` 로 남아 사람 눈에 드러난다.

### 2-6. 모르는 사유 번호는 **번호를 남긴다**

```ts
const unknownReason = (reason: number) => `UNKNOWN_REASON_${reason}`;
```

`rejectReasonFromNumber` 가 `undefined` 를 돌려주는 것은 **컨트랙트가 사유를 먼저 늘리고
백엔드가 나중에 따라가는 정상 순서**에서 일어난다(그 함수 주석). 던지면 원장 적재가
통째로 막히고, 빈 값을 넣으면 왜 거절됐는지가 영구히 사라진다.

`failReason` 에 넣는 것은 번호가 아니라 **코드 문자열**이다 — `@app/shared` 의
`RejectReasonCode` 주석이 그 이유를 적어 두었다(번호는 재배치될 수 있고, DB 를 열어 본
사람이 `7` 보다 `INSUFFICIENT_BALANCE` 를 알아보기 쉽다).

---

## §3 검증 결과

### 3-1. 테스트 82건 추가 — 전부 통과

```
packages/shared    50 passed                (변화 없음)
be 유닛           274 → 331 passed          (+57)
be e2e·통합       140 → 165 passed (+6 todo) (+25)
```

| 파일 | 건수 |
|---|---|
| `args.spec.ts` | 14 → **35** (+21) |
| `bet.spec.ts` | **36** (신규) |
| `bet-confirm-reject.integration-spec.ts` | **25** (신규) |

```
pnpm lint       Done (be · @app/shared)
pnpm typecheck  Done (be · fe · contracts · @app/shared)
pnpm depcruise  ✔ no dependency violations (122 modules, 361 dependencies)
```

### 3-2. 🔴 심은 위반이 잡히는지 실측했다 — 9개 변형

계획서 §4 의 9번이다. `-257` 에서 **측정 스크립트 자체가 잘못돼 3~4건이 무효였던** 일이
있어서, 이번에는 치환 전후 개수를 매번 출력해 변형이 실제로 적용됐는지 확인했다.

| 심은 위반 | 유닛 | 통합 |
|---|---|---|
| 파서 — 논스 정규화 제거 | **4 실패** | — |
| 확정 — 대기 아님 게이트 제거 (REJECTED 를 확정) | **2 실패** | — |
| 확정 — 로그·DB 대조 제거 | **4 실패** | **2 실패** |
| 확정 — 같은 로그 조용히 건너뛰기 제거 | **1 실패** | — |
| 거절 — `=== REJECTED` 분기만 제거 | **1 실패** | 0 |
| 거절 — `!== QUEUED` 방어만 제거 | **1 실패** | — |
| 🔴 거절 — **잔액 자물쇠 완전 제거** (두 게이트 모두) | **2 실패** | **2 실패** |
| 거절 — 모르는 사유 폴백을 빈 값으로 | **1 실패** | — |
| 조회 — 논스 중복 탐지 제거 (`take: 2` → `1`) | **1 실패** | — |

**전부 잡혔다.** 복원 후 기준선(71 / 25)으로 돌아온 것도 확인했다.

### 3-3. 측정하면서 알게 된 것 세 가지

**① `=== REJECTED` 분기는 자물쇠가 아니다 — warn 억제일 뿐이다.**

그 분기만 지웠을 때 통합 25건이 **그대로 통과**했다. 처음에는 테스트가 약한 줄 알았는데,
읽어 보니 그 분기를 지우면 흐름이 다음 게이트(`!== QUEUED`)로 떨어져 **잔액은 여전히
보호된다.** 즉 변형이 잔액에 대해 **동작 중립**이었다. 실제 자물쇠는 `!== QUEUED` 이고,
둘을 함께 지우는 변형을 따로 만들어 잔액 이중 복구를 잡아냈다.

**② 첫 측정 스크립트는 unit 을 한 번도 실행하지 않았다.**

`--testPathPatterns "handlers/(args|bet)\.spec\.ts"` 의 `|` 를 cmd.exe 가 **파이프로**
먹었다. 요약 줄이 없어서 알아차렸다 — 실행 실패를 "0건 실패" 로 읽지 않도록 요약 줄이
없으면 출력 꼬리를 찍게 해 둔 것이 살렸다. 테스트 경로를 위치 인자로 넘겨 해결했다.

**③ 통합 커버리지 공백을 하나 발견해 채웠다.**

"확정 — 로그·DB 대조 제거" 가 처음에는 유닛 4건만 잡고 통합은 0건이었다. 유닛은
"update 를 안 불렀다" 를 보지만 **"행이 QUEUED 로 남아 드러난다" 는 주장은 실 DB 에서만
확인된다.** 금액 불일치 통합 테스트 2건을 더한 뒤 재측정해 통합도 2건 잡는 것을 확인했다.

### 3-4. 유닛과 통합을 나눈 기준

| 완료 기준 | 어디서 | 왜 |
|---|---|---|
| ① 확정 시 체인 식별 정보를 채운다 | 통합 | 실제 컬럼 값을 봐야 한다 |
| ② 거절 시 사유 + 잔액 복구 | 통합 | `increment` 는 목으로 못 본다 |
| ③ 로그가 근거다 | 통합 | 한 배치가 둘로 갈리는 것을 실제 행으로 |
| 쓰면 안 될 때 쓰지 않는다 | **유닛** | "쓰지 않았다" 는 **호출이 없었다** 는 사실이다 |

네 번째가 이 티켓에서 특히 중요하다. 실 DB 로는 "값이 안 바뀌었다" 까지만 알 수 있고,
`update` 를 시도했다가 조건에 안 걸린 것과 구분되지 않는다.

---

## §4 아직 안 끝난 것 · 남은 위험

### 4-1. 완료 기준 대비

| 완료 기준 | 상태 |
|---|---|
| ① 확정 시 체인 식별 정보를 채운다 | ✅ 4종 정확한 값으로 단언 |
| ② 거절 시 사유를 기록하고 잔액을 복구한다 | ✅ 코드 문자열 + 정확한 잔액 |
| ③ 확정 판단은 릴레이어가 아니라 로그가 근거다 | ✅ `rejectedScenario()` 로 한 배치가 둘로 갈림 |

**전부 충족했다.**

### 4-2. 🔴 replay 가 `bets` 때문에 깨진다 — 실측 확인 후 [`-263`](https://ssafy.atlassian.net/browse/S15P21A503-263) 으로 분리

계획서 §6-3 의 결정 C-1 대로 **추정으로 남기지 않고 확인했다.**

```
PrismaClientKnownRequestError:
Invalid `tx.bettingEvent.deleteMany()` invocation in
  be/src/indexer/handlers/index.ts:54
Foreign key constraint violated on the constraint: `bets_eventId_fkey`
```

`resetProjections()` 가 `betting_events` 를 통째로 지우는데 `bets.eventId` 의 FK 가
`ON DELETE RESTRICT` 다. 같은 통합 블록의 두 번째 테스트가 **"`bets` 가 없으면 replay 가
정상 동작한다"** 를 확인해 원인을 FK 로 좁혔다. 지금은 `bets` 를 만드는 코드가 없어
드러나지 않고, **`-185` 가 머지되는 순간 replay 가 동작하지 않게 된다.**

> **이 결함이 이미 이 티켓에 피해를 줬다.** 멱등 테스트를 `replay.run()` 으로 쓰려 했으나
> 쓸 수 없어서, `prisma.$transaction` 으로 핸들러를 직접 두 번 부르는 방식으로 우회했다.
> 즉 **"replay 를 돌려도 잔액이 두 번 복구되지 않는다" 를 replay 로 증명한 곳이 지금 없다.**
> 게이트 자체는 같은 코드가 통과하므로 검증으로는 오히려 더 좁지만, replay 경로 전체를
> 본 것은 아니다. `-263` 의 완료 기준에 그 테스트를 되돌리는 항목을 넣었다.

고치는 갈래가 셋이고 어느 쪽이든 ADR-0002·0006 의 소유권 논의를 다시 열어야 해서
이 티켓에서 고치지 않았다(계획서 §5).

### 4-3. 남은 위험

| 위험 | 내용 |
|---|---|
| **논스 표기 규약이 코드로 강제되지 않는다** | `-185` 가 `0x` 나 앞자리 0 으로 저장하면 **조회 0건 · 에러 없음**이다. 통합 테스트 3건(`논스 표기가 어긋나면 아무 일도 일어나지 않는다`)이 그 결과를 실물로 고정해 두었고 Jira 코멘트로 알렸지만, **막는 장치는 없다** |
| **`(walletAddress, nonce)` 중복을 막지 못한다** | 탐지는 하지만(`take: 2`) 예방은 `-185` 의 몫이다. 중복이 생기면 그 요청은 확정도 거절도 되지 않고 `QUEUED` 로 남는다 |
| **릴레이어 만료와 온체인 거절을 구분하지 못한다** | 둘 다 `REJECTED` 이고(가이드 D5), 먼저 온 쪽의 `failReason` 이 남는다. ADR-0006 §결정 3 이 두 구간이 겹치지 않는다고 논증했으므로 지금은 충분하다고 봤다 — **그 논증이 틀리면 조용히 어긋난다** |
| **잔액 거울의 어긋남을 감지하지 못한다** | `users.pointBalance` 는 표시용이고 원본은 체인 `balanceOf` 다. `-165` 결과 문서에서 이미 보고한 기존 한계다 |
| **컨트랙트가 스텁이라 로그 모양을 실물로 못 봤다** | `PredictionMarket.sol` 의 `placeBetBatch` 가 `revert NotImplemented()` 다. 픽스처가 `-158` 의 왕복 인코딩 증명으로 실제 로그와 같은 모양임을 보장하지만, **실제 컨트랙트가 낸 로그로 확인한 것은 아니다** |

### 4-4. 하지 않은 것

- **베팅 접수 API를 만들지 않았다** (`-185`, 조은진 님). 통합 테스트가 `bets` 행을 직접 넣는다.
- **`bets` 스키마를 바꾸지 않았다.** 유니크 추가는 `-185` 의 판단으로 넘겼다.
- **릴레이어 만료 처리를 만들지 않았다** (`-186`). 이 티켓은 로그 근거 경로만 만든다.
- **`EventSettled` · `Claimed` 를 건드리지 않았다** (`-194` · `-196`).
- **`payoutAmount` · `claimedAt` · `claimTxHash` 를 채우지 않았다.** 수령 계열이다.

# S15P21A503-585 — rpc-chain 통합 스펙이 실제 체인에서 실패하는 문제 수정

| | |
|---|---|
| 티켓 | [S15P21A503-585](https://ssafy.atlassian.net/browse/S15P21A503-585) |
| 상위 에픽 | [S15P21A503-440](https://ssafy.atlassian.net/browse/S15P21A503-440) — [DEV-BE] 백엔드 전수 감사 결함 수정 |
| 브랜치 | `bugfix/S15P21A503-585-rpc-chain-spec-fixtures` |
| 계획서 | [`docs/plan/backend/S15P21A503-585-rpc-chain-spec-fixtures.md`](../../plan/backend/S15P21A503-585-rpc-chain-spec-fixtures.md) |

**결과 한 줄** — 실패는 2건이 아니라 **3건**이었고 셋 다 **테스트 픽스처 결함**이었다.
프로덕션 코드는 한 줄도 고치지 않았고, `be/test/rpc-chain.integration-spec.ts` 한 파일을
고쳐 실제 체인에서 **15건 전부 통과**한다.

---

## 0. 개념 정리 — 이 문서에 계속 나오는 것들

처음 보는 사람을 위해 네 개만 먼저 잡는다.

| 용어 | 뜻 |
|---|---|
| **인덱서(indexer)** | 체인 로그를 읽어 DB에 "프로젝션"(사람이 읽는 행)을 만드는 폴링 루프 |
| **핸들러(handler)** | 로그 한 줄을 받아 DB를 고치는 순수 함수. **외부 네트워크 호출이 금지돼 있다** |
| **Soft / Hard 잔액** | Soft = 결제는 끝났지만 체인 확정 전 · Hard = 체인 확정을 확인함. 베팅 접수는 Soft로도 되지만, 인출과 온체인 전송은 Hard만 쓴다 |
| **예약(reservation)** | 접수가 잔액을 **깎지 않고 잠그는** 것. `가용액 = (soft − softReserved) + (hard − hardReserved)` |

그리고 이 티켓의 무대가 되는 파일:

**`be/test/rpc-chain.integration-spec.ts`** — 저장소에서 **유일하게 "진짜 체인 → 프로젝션"을
검증하는 스펙**이다. 나머지 검증 고리는 전부 목(mock) 어댑터 위에서 성립한다.

```text
실제 체인 로그 ↔ 픽스처        S15P21A503-158
픽스처 ↔ 파서                  args.spec.ts
파서 ↔ 프로젝션                핸들러 통합 스펙
실제 체인 → 프로젝션           ← 이 파일
```

🔴 **이 파일은 `CHAIN_E2E_*` 환경변수가 없으면 통째로 `describe.skip` 된다.** 그래서 CI에서도
로컬 `pnpm test`에서도 **실패가 드러나지 않는다.** 이 사실이 이 티켓의 모든 것을 설명한다.

## 1. 무엇이 문제였나 — 결함 셋

티켓은 2건을 적었다. 재현해 보니 **1건이 더 있었고**, 그 1건이 앞을 막아 티켓의 실패 ①은
아직 관측조차 되지 않은 상태였다.

```
(수정 전)  Tests: 8 failed, 7 passed, 15 total
```

| | 증상 | 뿌리 | 티켓에 있었나 |
|---|---|---|---|
| **A** | `createEvent`가 `InvalidClosesAt()`으로 리버트 | 마감·서명 만료를 **낡은 블록 머리**에서 계산 | ❌ 재현 중 발견 |
| **B** | `charge.status`가 `COMPLETED`가 아니라 `PAID` | 스펙이 `MintFinalityService`를 **배선하지 않음** | ✅ 실패 ① |
| **C** | 거절 뒤 가용액이 `700`이 아니라 `0` | 픽스처가 **옛 잔액 모델**(차감)에 남아 있음 | ✅ 실패 ② |

### 완료 기준 ①에 대한 답 — 뿌리는 둘인가 하나인가

**B와 C는 서로 다른 두 뿌리다.** 하나는 배선 누락, 하나는 픽스처의 잔액 모델이다. 고치는
자리도 단정도 겹치지 않는다.

**다만 셋을 같은 모양으로 만든 메타 원인은 하나다.** 이 파일이 기본적으로 건너뛰어지므로,
프로덕션 모델이 두 번 바뀌는 동안(민팅 확정 분리 · 예약 모델 도입) **함께 끌려오지 않았다.**
A도 같은 성질이다 — 갓 띄운 노드에서만 통과하는 코드가 아무에게도 들키지 않았다.

### 결함 A — 마감을 낡은 블록 머리에서 계산했다

```
execution reverted (unknown custom error) data="0xbb201321"   ← InvalidClosesAt()
```

컨트랙트는 두 자리에서 시각을 검사한다.

| 검사 | 되돌리는 오류 |
|---|---|
| `closesAt <= block.timestamp` | `InvalidClosesAt` ([`PredictionMarket.sol:532`](../../../contracts/contracts/PredictionMarket.sol#L532)) |
| `deadline < block.timestamp` | `SignatureExpired` |

스펙은 `provider.getBlock('latest').timestamp + 3600`으로 마감을 잡았다. 문제는 **머리의
시각과 다음 블록의 시각이 같지 않다**는 것이다. 하드햇은 새 블록을
`max(벽시계, 직전 + 1)`로 찍으므로 둘은 **양쪽으로** 벌어진다.

| 상황 | 머리가 | 실측 |
|---|---|---|
| 노드가 놀고 있었다 | 벽시계보다 **뒤** | −5시간 |
| `hardhat_mine`을 많이 썼다 | 벽시계보다 **앞** | +190초 |

뒤처진 쪽이 실제로 스펙을 깼다. 이번 재현 환경은 5시간 전 배포 때 찍힌 블록 3이 머리였고,
`head.timestamp + 3600` = `2026-09-15T03:00:54Z`가 벽시계(약 5시간 뒤)에는 지난 마감이었다.

앞선 쪽도 실재한다. `hardhat_mine(10)`이 체인 시계를 16초 미는 것을 재서 확인했다 — 스펙 한
번에 `mineBlocks(10)`을 두 번 부르므로 실행마다 30초쯤 **영구히** 앞서 나간다. 이 문서를 쓰는
시점의 노드가 +190초였다. 그래서 *"벽시계를 쓰면 된다"* 도 답이 아니다.

> 진단을 뒷받침하는 정황: **뒤의 배치 describe는 같은 패턴인데도 통과했다.** 그때는 앞
> describe의 트랜잭션이 이미 벽시계 시각으로 블록을 찍어 머리가 따라잡혀 있었기 때문이다.

### 결함 B — `PAID`가 정상이었다. 단정만 옛말을 하고 있었다

**프로덕션 코드가 맞다.** [`transfer.ts`의 `linkMint`](../../../be/src/indexer/handlers/transfer.ts)는
일부러 온체인 좌표만 채우고 상태를 `PAID`로 남긴다.

> 로그를 봤다는 것과 그 블록이 최종 확정됐다는 것은 다르다. 재조직으로 블록이 사라지면
> 확정 근거가 없어지는데, 잔액을 이미 올려 두었다면 되돌릴 방법이 없다.

핸들러는 외부 네트워크 호출이 금지된 순수 프로젝션 함수라 확정을 판정할 수 없다. 그래서
`COMPLETED` 전이와 Soft→Hard 전환은
[`MintFinalityService`](../../../be/src/indexer/mint-finality.service.ts)가 **별도 폴링**으로
맡는다 (S15P21A503-453).

그런데 이 스펙의 `buildModule`은 `IndexerService`만 넣었다. **판정 틱이 한 번도 돌지 않으니
`PAID`에 머무는 것이 정상 동작이었다.**

### 결함 C — 풀 예약이 없으면 풀 것도 없다

ADR-0009 / S15P21A503-354·355가 접수를 **차감에서 예약으로** 바꿨다.

```text
옛 모델:  접수 → 잔액 −  ⋯ 거절 → 잔액 +   (두 번 움직인다)
새 모델:  접수 → 예약 +  ⋯ 거절 → 예약 −   (잔액은 안 움직인다)
```

스펙은 User B를 `hardBalance: 0n`으로만 심고 주석에 *"700이 이미 차감된 상태 표현"* 이라고
적어 두었다 — 옛 모델의 말이다. 예약 칸(`users.hardReserved` · `bets.reservedHard`)이 비어
있으니 `handleBetRejected` → `releaseReservation`이 **뺄 것이 없다.** 그 함수는 설계상
**증액하지 않으므로**(이중 지급을 구조적으로 막는 성질) 가용액은 0에 머물렀다.

## 2. 구조 — 무엇이 어디에 생겼나

변경은 **한 파일**이다.

```
be/test/rpc-chain.integration-spec.ts     (+267 / −184)
```

그 안에 헬퍼 셋이 새로 생겼고, 중복 시딩 한 벌이 사라졌다.

```text
maybe('실제 체인 어댑터 (통합)')
├── chainClockNow()             ← 신규. 결함 A. 블록을 찍고 그 시각을 준다
├── mineBlocks()                   (기존)
├── buildModule()               ← 수정. MintFinalityService 배선 추가
├── tickAll()                   ← 신규. 결함 B. 인덱서 틱 + 민팅 확정 틱
│
├── describe('실제 컨트랙트가 낸 로그로…')
│   └── beforeAll               ← tickAll 사용, chainClockNow 사용
│
└── maybeBatch('배치 베팅 제출·거절…')
    ├── seedBatchRows()         ← 신규. 결함 C. 두 벌이던 시딩을 한 벌로
    ├── reserveHard()           ← 신규. 결함 C. 진짜 예약 상태를 만든다
    ├── beforeAll               ← seedBatchRows(실체인 좌표) 호출
    └── it('동일 시나리오를 목…')  ← seedBatchRows(가짜 좌표) 호출
```

**시딩이 두 벌에서 한 벌이 된 것이 구조 변경의 핵심이다.** 아래 §3-3에 그 이유가 있다.

## 3. 코드 — 파일별로 무엇을 왜 그렇게 썼나

### 3-1. 결함 A — `chainClockNow()`

**재지 않고 맞춘다.** 시각을 읽기 전에 블록을 하나 찍어 머리를 현재로 끌어온다.

```ts
async function chainClockNow(): Promise<number> {
  await mineBlocks(1);

  const head = await provider.getBlock('latest');
  if (head === null) throw new Error('최신 블록을 읽지 못했습니다');

  return head.timestamp;
}
```

찍고 나면 *"머리 = 방금 찍힌 시각"* 이 되어 **원래 코드의 가정이 복원된다.** 그 뒤로는
머리만 보면 되고, 읽는 사람이 시계 두 개를 견주지 않아도 된다.

> **처음에는 `Math.max(머리, 벽시계)`로 구현했다가 바꿨다.** 둘 다 §1의 양방향 어긋남을
> 처리하지만, 블록을 찍으면 `max`가 **항상 머리를 고르게 되어 아무 일도 하지 않는 방어**가
> 된다. 그런 코드는 지워도 테스트가 안 깨져 있으나 마나 해진다. 결정 기록은
> [계획서 §7-1](../../plan/backend/S15P21A503-585-rpc-chain-spec-fixtures.md).

⚠️ **`beforeEach`가 아니라 `beforeAll`이다.** 15개 테스트마다 찍으면 실행당 15블록이 더
쌓이는데, 정작 시각이 필요한 곳은 이벤트를 만드는 `beforeAll` 두 곳뿐이다. 블록을 늘리는 데에는
값이 붙는다 — `hardhat_mine`은 체인 시계를 앞으로 밀고(§1), `cleanUp`이 커서를 지워 **매 실행
블록 1부터 다시 훑기** 때문이다.

두 호출처가 이 값을 쓴다.

| 호출처 | 쓰임 |
|---|---|
| 첫 describe | `closesAt = 기준 + 3600` |
| 배치 describe | `closesAt = 기준 + 3600` · **`deadline = 기준 + 1800`** |

> 🔴 배치 쪽의 `deadline`도 같은 기준으로 옮겼다. 원래는 마감만 고치면 되는 줄 알았는데,
> 같은 낡은 `now`에서 서명 만료도 계산하고 있었다. 마감만 고쳤다면 `InvalidClosesAt` 대신
> `SignatureExpired`로 옮겨갔을 뿐이다.

### 3-2. 결함 B — `MintFinalityService` 배선과 `tickAll()`

`buildModule`의 providers에 `MintFinalityService`를 넣고, 틱을 한 쌍으로 묶었다.

```ts
async function tickAll(built: {
  indexer: IndexerService;
  mintFinality: MintFinalityService;
}): Promise<void> {
  await built.indexer.tick();
  await built.mintFinality.tick();
}
```

**호출처를 둘 다 바꿔야 한다.** 실체인 경로와 목 비교 경로 중 한쪽만 바꾸면
`같은 시나리오를 목 어댑터로 돌리면 프로젝션이 같다`가 깨진다 — 두 스냅샷이 어긋나기 때문이다.

추가 설정은 필요 없었다. `FINALITY_PORT`가 이미 `MockFinalityAdapter`로 배선돼 있고 그 기본
판정이 `FINAL`이다 (목 체인에는 재조직이 없으므로 그것이 옳은 기본값이다).

⚠️ **한 가지 조건을 주석으로 못 박아 두었다.** `MintFinalityService`는 설정값 `CHAIN_ID`와
같은 줄만 판정 대상으로 집는다. `.env.test`의 `CHAIN_ID`(31337)와 `CHAIN_E2E_CHAIN_ID`(기본
31337)가 어긋나면 이 틱이 **아무것도 집지 않고 조용히 `PAID`로 남는다.**

### 3-3. 결함 C — `seedBatchRows()` + `reserveHard()`

먼저 잔액을 예약 모델로 옮겼다.

```ts
async function reserveHard(betId, owner, amount) {
  await prisma.bet.update({ where: { id: betId }, data: { reservedHard: amount } });
  await prisma.user.update({
    where: { id: owner },
    data: {
      hardBalance: { increment: amount },
      hardReserved: { increment: amount },
    },
  });
}
```

**총액과 잠금을 같은 금액만큼 함께 올린다.** 그래야 가용액이 예약 전 그대로이고, 거절이
잠금만 풀었을 때 정확히 그 금액만큼 는다.

```text
가용 = (hardBalance + amount) − (hardReserved + amount) = 예약 전 가용액
```

(같은 이름·같은 모양의 헬퍼가 [`bet-confirm-reject.integration-spec.ts`](../../../be/test/bet-confirm-reject.integration-spec.ts)에
이미 있다. 그쪽이 정본이고 여기가 따라간 것이다.)

그 결과 픽스처의 값은 이렇게 된다.

| | `hardBalance` 리터럴 | `reserveHard` 뒤 총액 | 잠금 | 가용액 |
|---|---|---|---|---|
| User A | `9700n` | 10,000 | 300 | 9,700 |
| User B | `0n` | 700 | 700 | 0 |

> ⚠️ **리터럴은 그대로인데 뜻이 바뀌었다.** 이제 그 값은 *"예약을 뺀 가용액"* 이고, 총액은
> `reserveHard`가 얹은 뒤의 값이다. 주석에 그 사실을 적어 두었다 — 숫자만 보고 옛 뜻으로
> 읽으면 다음 사람이 또 틀린다.

덤으로 **User A의 총액 10,000이 온체인 민팅액과 일치한다** (정책 I7 `hardBalance = balanceOf`).
확정(`consumeReservation`)이 총액과 잠금을 함께 줄여 9,700이 되고, 이 역시 온체인 잔액과 맞는다.

#### User B의 `hardBalance` 700이 온체인 0과 어긋나는 것은 의도다

체인이 `INSUFFICIENT_BALANCE`로 거절했다는 사실 자체가 **DB 미러가 체인과 어긋나 있었다**는
뜻이다. 그리고 릴레이어는 `reservedSoft > 0`인 건을 배치에 싣지 않으므로
([`ledger.ts`의 `consumeReservation` 주석](../../../be/src/balance/ledger.ts)), **B가 체인까지
갔다는 사실이 그 예약이 Hard였음을 함의한다.** Soft로 심으면 그 경로가 재현되지 않는다.

#### 시딩을 한 벌로 모은 이유 — 조용한 통과를 막는다

배치 describe는 같은 시딩을 **두 벌** 갖고 있었다 (`beforeAll` · 목 비교 테스트).

🔴 **한쪽만 고치면 실패가 아니라 조용한 통과로 끝난다.** 비교 테스트는 *"두 스냅샷이
같다"* 만 보므로 **양쪽이 나란히 틀려도 초록불이 켜진다.** 실제로 수정 전 상태가 정확히
그랬다 — 두 벌 다 옛 모델이라 `userBBalance`가 양쪽 `"0"`으로 **일치했고, 그 비교 테스트는
통과하고 있었다.**

`seedBatchRows(seed)` 하나로 모으고 좌표·서명만 인자로 받게 했다. 이제 비대칭 드리프트가
구조적으로 불가능하다.

## 4. 검증 결과 — 실제로 돌린 것

체인 · DB · 컨트랙트를 모두 띄운 상태에서 돌렸다.

| 대상 | 값 |
|---|---|
| RPC | `http://127.0.0.1:8545` (chainId 31337, **5시간 놀고 있던 노드** — 결함 A의 조건) |
| DB | `db-test` (5443) |
| 컨트랙트 | `contracts/deployments/31337.json` — PointToken `0x5FbD…0aa3` · PredictionMarket `0xe7f1…0512` |
| 키 | 하드햇 기본 계정 #0(admin) · #1(relayer) — **실행 시 환경변수로만** 넘겼다. 저장소에 쓰지 않았다 |

### 4-1. 수정 전 (재현)

```
Tests:       8 failed, 7 passed, 15 total

● … › 거절 건은 REJECTED + failReason 이 채워지고 잔액이 복구된다 (완료 기준 ②)
    Expected: 700n
    Received: 0n                                    ← 티켓의 실패 ②

● … › 실제 컨트랙트가 낸 로그로 프로젝션이 만들어진다 › (beforeAll 전체)
    execution reverted … data="0xbb201321"          ← 결함 A. 실패 ①을 가리고 있었다
```

### 4-2. 수정 후

```
Tests:       15 passed, 15 total
```

**연속 2회 실행도 통과했다** (로컬 체인은 영속이라 앞 실행의 로그가 원장에 함께 들어온다 —
잔재에 걸리지 않는지 본 것이다).

```
=== run 1 ===   Tests: 15 passed, 15 total
=== run 2 ===   Tests: 15 passed, 15 total
```

### 4-3. 🔴 단정이 살아 있는지 역으로 확인했다

"통과"만으로는 **단정이 실제로 그 값을 보고 있다**는 증거가 안 된다. 특히 결함 B는 배선을
추가한 것이라, 배선이 없어도 우연히 통과할 여지가 있는지 확인해야 했다.

`COMPLETED` 단정을 일부러 `PAID`로 뒤집어 돌렸다.

```
● … › 민팅이 원장 줄을 완료 처리하고 잔액을 늘린다
    Expected: "PAID"
    Received: "COMPLETED"       ← 실체인 경로가 진짜로 COMPLETED 를 만들고 있다
```

확인 후 되돌렸다. 결함 C는 §4-1에서 `0n`으로 실패하는 것을 이미 봤으므로 같은 성질의 증거가
있다.

### 4-4. 목 경로 회귀

```
npx jest --config ./test/jest-e2e.json \
  test/mint-confirm test/bet-confirm-reject test/balance-ledger test/indexer

Test Suites: 5 passed, 5 total
Tests:       115 passed, 115 total
```

### 4-5. 완료 기준 ③에 대한 답 — **이미 충족돼 있었다. 새 테스트를 만들지 않았다**

티켓은 *"같은 어긋남이 목 어댑터 경로에서도 잡히도록 단위 테스트를 보강한다"* 를 요구했다.
확인해 보니 **두 동작 다 목 어댑터 + 실 DB 경로에 이미 단정이 있다.**

| 동작 | 목 경로 단정 |
|---|---|
| 민팅 → `COMPLETED` + 잔액 증가 | `mint-confirm.integration-spec.ts:313` · `:318` |
| 거절 → 예약 해제로 가용액 복구 | `bet-confirm-reject.integration-spec.ts:358` · `:371` |

**즉 "실체인에서만 드러나는 상태"는 없었다.** 프로덕션 동작에는 목이 못 잡는 구멍이 없고,
B와 C는 프로덕션 결함이 아니라 이 파일 하나의 낡은 픽스처였다. 단정을 더 쓰면 같은 사실을
세 곳에서 주장하게 되고, 동작이 바뀔 때 세 곳을 고쳐야 한다.

**그 자리를 §3-3의 시딩 일원화로 대신했다.** 이 티켓에서 실제로 위험했던 것은 "목이 못
잡는 동작"이 아니라 **"양쪽이 나란히 틀리면 조용히 통과하는 비교"** 였고, 헬퍼 추출이 그것을
구조적으로 없앤다. (사용자 확인을 받은 결정이다 — 계획서 §7)

### 4-6. 전체 백엔드 스위트

```
pnpm test

Test Suites: 4 skipped, 44 passed, 44 of 48 total
Tests:       39 skipped, 3 todo, 844 passed, 886 total
```

(출력에 `ERROR [SettleHandler] … PAYOUT_OVERFLOW` 같은 줄이 보이지만 **실패가 아니다** —
오버플로 방어 경로를 일부러 밟는 통과 테스트의 로그다.)

### 4-7. 린트 · 타입체크

MR 직전 각 1회.

```
pnpm lint       → be · packages/shared · fe 전부 Done
pnpm typecheck  → be · fe · contracts · packages/shared 전부 Done
```

> 첫 `pnpm lint`는 **실패했다.** 베팅 두 건을 헬퍼로 옮기면서 `batchEventRowId`가 쓰이지 않게
> 됐다 (`@typescript-eslint/no-unused-vars`). 내 변경 때문에 죽은 변수라 지웠고, 아무도 읽지
> 않게 된 `seedBatchRows`의 `eventRowId` 반환값도 함께 뺐다. 그 뒤 스펙을 다시 돌려 15/15을
> 확인했다.

### 4-8. 결함 A의 방법을 바꾼 뒤 다시 검증했다

`max` 비교에서 블록 찍기로 바꾼 뒤(§3-1) 전 항목을 다시 돌렸다.

```
rpc-chain (실체인)   15/15 · 연속 2회 통과
pnpm lint            전부 Done
pnpm typecheck       전부 Done
```

두 방식 모두 통과하는 것을 확인한 뒤 찍는 쪽을 남겼다.

## 5. 아직 안 끝난 것 / 남은 위험

### 5-1. 이 스펙은 여전히 기본적으로 건너뛰어진다

**이번 수정은 세 결함을 고쳤을 뿐, 다음 드리프트를 막지 못한다.** `CHAIN_E2E_*` 없이는
`describe.skip`이고, CI는 체인·컨트랙트를 띄우지 않는다. 프로덕션 모델이 또 바뀌면 이 파일은
또 조용히 뒤처진다 — **이번 세 결함이 생긴 방식이 정확히 그것이다.**

🔴 **이 파일만의 문제가 아니다.** CI는 GitLab CI가 아니라 Jenkins인데
(`infra/jenkins/Jenkinsfile.be.ci`), 그 잡은 postgres 컨테이너만 띄운다. `test:e2e`의
`testRegex`가 `rpc-*`와 `amoy-*` 스펙을 **집기는 하지만** `CHAIN_E2E_*`가 없어 전부 스킵으로
떨어진다. 감사 문서가 이미 *"지금은 스킵이 성공과 구분되지 않는다"* 로 적어 두었고
(`raw/TST-test-suite.md`), `-371` 결과 문서도 *"이 스펙도 CI가 돌리지 않는다"* 로 같은 말을 한다.

CI에서 이 스펙을 돌리게 만들려면 하드햇 노드 기동 + 배포 + DB가 파이프라인에 들어가야 한다.
범위가 커서 이 티켓에서 하지 않았다.

➡️ **후속 티켓 [S15P21A503-623](https://ssafy.atlassian.net/browse/S15P21A503-623)** —
*[BE] rpc 통합 스펙이 테스트 실행 시 로컬 체인을 직접 띄우도록 하네스 구축*. 그 티켓이
들어오면 §3-1의 `chainClockNow()`는 **불필요해져 지워진다** (완료 기준에 넣어 두었다).
앞 실행 로그를 걸러내는 필터도 함께 사라진다.

⚠️ 그 티켓이 **덮지 않는 것 둘**:

- **DB 공유.** `db-test`는 계속 공유되고, 여러 스펙이 `chainEvent.deleteMany({})`처럼 범위
  없이 지우고 있어 지금은 `maxWorkers: 1` 덕에 안전한 것뿐이다.
- **`amoy-*` 스펙.** 그쪽은 로컬 체인이 아니라 **실 Amoy RPC와 시크릿 주입**이 필요해
  별개 문제다 (§5-2). 로컬 하네스로는 해결되지 않는다.

### 5-2. Amoy 테스트넷은 이 스펙의 몫이 아니다 — 빚이 아니다

> 📝 이 절은 초안의 정정이다. 처음에는 *"Amoy에서 실측하지 못했다"* 를 **남은 위험**으로
> 적었는데, 확인해 보니 **없는 빚을 만들어 낸 표현**이었다.

`rpc-chain`은 **구조적으로 로컬 전용 스펙이다.** 두 가지가 Amoy를 막는다.

| 막는 것 | 왜 |
|---|---|
| `mineBlocks` (`hardhat_mine`) | 하드햇 전용 RPC다. 스펙 주석이 이미 *"테스트넷에서는 기다려야 한다"* 고 적어 두었다 |
| `cleanUp`이 커서를 지운다 | 매 실행 **블록 1부터 다시 훑는다.** Amoy의 4,700만 블록에는 성립할 수 없다 |

둘 다 **이번 변경이 만든 제약이 아니다.** `chainClockNow()`가 `hardhat_mine`을 하나 더
부르지만, 그 의존은 원래부터 있었다.

**Amoy 커버리지는 다른 스펙이 맡고 있고, 실제로 돌고 있다.**

| 스펙 | 티켓 | 무엇을 | 상태 |
|---|---|---|---|
| `amoy-finality.integration-spec.ts` | `-369` | 실 Amoy RPC로 확정 판정 · Soft→Hard 전환 (10건) | develop 머지됨 |
| `amoy-reconcile.integration-spec.ts` | `-371` | 실 Amoy `balanceOf`로 원장 대사 I7 (5건) | ⚠️ 원격 브랜치에만 |

그 둘이 Amoy에서 도는 이유는 **하드햇 전용 RPC를 하나도 쓰지 않기 때문이다.** 시간을 밀지
않고 확정 경계를 매번 읽어 그 위아래로 좌표를 잡으며, `balanceOf`가 view 호출이라 개인키도
받지 않는다. 온체인 **쓰기**가 필요한 인수 항목(충전·베팅·인출)은 자동화하지 않고
`-371` 결과 문서의 **담당자 실행 플레이북**으로 넘겼다.

즉 **"`rpc-chain`을 Amoy에서 돌린다"는 목표 자체가 없다.** 로컬 체인과 실 테스트넷은 서로
다른 스펙이 나눠 맡는 구조다.

### 5-3. 검증하지 못한 것

| 항목 | 이유 |
|---|---|
| **`CHAIN_ID` 불일치 상황** | `.env.test`와 `CHAIN_E2E_CHAIN_ID`가 어긋나면 민팅 확정이 조용히 `PAID`로 남는다. 주석으로만 경고했고 **테스트로 막지 않았다** |
| **Jenkins 전역 크리덴셜 주입 여부** | `infra/jenkins/`에 `CHAIN_E2E_*`가 없는 것은 확인했지만, **서버 설정은 볼 수 없다.** 감사 문서(`raw/TST-test-suite.md`)도 같은 한계를 남겼다 |

### 5-4. 보고만 하고 고치지 않은 것

- `contracts/deployments/31337.json`의 배포는 **2026-09-15T02:00Z 것이다.** 노드를 재시작하면
  주소의 코드가 사라져 이 스펙이 `컨트랙트 코드가 없습니다`로 실패한다. 스펙이 그 상황을
  이미 진단 메시지로 안내하고 있어 손대지 않았다.

### 5-5. 완료 기준 대조

| 완료 기준 | 상태 |
|---|---|
| ① 두 실패의 원인 규명 (한 뿌리인지 둘인지) | ✅ **뿌리는 둘**, 메타 원인은 하나. 3번째 결함도 함께 규명 (§1) |
| ② rpc-chain 스펙이 실제 체인에서 전부 통과 | ✅ 15/15, 연속 2회 (§4-2). *"실제 체인"* = 로컬 하드햇이다 — 이 스펙은 구조적으로 그쪽 몫이고 Amoy는 `amoy-*`가 맡는다 (§5-2) |
| ③ 목 어댑터 경로 보강 | ⚠️ **이미 충족돼 있어 새 테스트를 만들지 않았다.** 대신 시딩 일원화로 대체 (§4-5) |

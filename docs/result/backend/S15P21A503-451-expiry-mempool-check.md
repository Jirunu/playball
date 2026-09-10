# S15P21A503-451 결과 — 만료 판정에 멤풀 조회를 넣어 유령 tx 창 차단

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-451](https://ssafy.atlassian.net/browse/S15P21A503-451) `[BE] 만료 판정에 멤풀 조회를 넣어 유령 tx 창 차단` |
| 브랜치 | `bugfix/S15P21A503-451-expiry-mempool-check` (base `develop` = `81d5e46`) |
| 계획서 | [S15P21A503-451-expiry-mempool-check.md](../../plan/backend/S15P21A503-451-expiry-mempool-check.md) |
| 상위 에픽 | [S15P21A503-440](https://ssafy.atlassian.net/browse/S15P21A503-440) `[DEV-BE] 백엔드 전수 감사 결함 수정` |
| 선행 | [S15P21A503-443](https://ssafy.atlassian.net/browse/S15P21A503-443) (완료) |
| 해소 | 감사 `RLY-17` 🔴 |

**한 줄 결과**
> 릴레이어가 만료로 예약을 놓기 전에 `isNonceUsed(..., 'pending')` 로 체인에 물어, **이미 나간 서명의 예약은 놓지 않는다.** 예약 모델에 남아 있던 마지막 자금 누수 창이 닫혔다.

---

## 0. 개념 정리 — 이 문서를 읽는 데 필요한 다섯 가지

이 프로젝트를 처음 보는 사람을 위한 것이다. 이미 아는 항목은 건너뛰어도 된다.

| 용어 | 뜻 |
|---|---|
| **릴레이어** | 사용자가 지갑으로 **서명만** 한 베팅을 서버가 모아서 대신 체인에 보내는 컴포넌트. 사용자는 가스를 내지 않는다 |
| **예약(reservation)** | 접수 시점에 잔액을 **깎지 않고 잠그는** 것. 실제 차감은 온체인 확정 때 일어난다 (ADR-0009) |
| **`hardBalance`** | 체인의 `balanceOf` 를 DB 에 투영한 값. **불변식 I7: 이 둘은 항상 같아야 한다** |
| **논스(nonce)** | 서명 하나마다 붙는 고유값. 컨트랙트가 비트맵으로 소비 여부를 기록해 **같은 서명이 두 번 먹히지 않게** 한다 |
| **유령 tx** | 서버는 "전송 실패" 로 판단했지만 **실제로는 노드가 받아서 멤풀에 살아 있는** 트랜잭션 |

그리고 **만료(expire)** 는 이렇다. 서명에는 `deadline` 이 있다. 그 시각이 임박했는데 아직 체인에 못 보냈으면, 릴레이어가 포기하고 베팅을 `REJECTED` 로 바꾸고 **예약을 놓는다.**

---

## 1. 무엇이 문제였나 — 다섯 걸음

```
① 배치를 전송했는데 응답이 유실됐다 (또는 180초 미채굴)
       → 서버는 실패로 보고 bets.batchId 를 null 로 되돌린다
       ⚠️ 하지만 그 트랜잭션은 멤풀에 살아 있다
②  deadline 이 임박했다 → 만료 판정이 REJECTED + 예약 해제
       hardReserved −= A · hardBalance 는 그대로
③ 유령 tx 가 deadline **이전에** 채굴됐다 → 컨트랙트가 받아들인다
       실제로 A 토큰이 사용자 지갑에서 빠져나간다
④ 인덱서가 BetPlaced 로그를 받는다 → 그런데 그 행은 이미 REJECTED 다
       indexer/handlers/bet.ts:134-140 → warn 남기고 return
⑤ consumeReservation 이 실행되지 않는다 → hardBalance 가 안 줄었다
```

**결과**: 체인은 −A, DB 는 ±0. **사용자가 같은 A 를 한 번 더 쓸 수 있다.** 불변식 **I7** 이 깨진다.

### 왜 이것이 "마지막" 창인가

감사 §F 가 정리한 바가 있다. 예약 모델로 바꾸면서 *"잔액을 두 번 늘린다"* 류의 누수는 전부 막혔고, 남은 것은 **"줄여야 할 때 안 줄인다"** 하나였다. 그 하나가 정확히 이 경로이고, 폭이 `RELAYER_EXPIRY_MARGIN_SECONDS`(로컬 10초 / Amoy 20초)였다.

`deadline` 을 **지나서** 채굴된 tx 는 컨트랙트가 거절하고 인덱서가 멱등 스킵하므로 무해하다. 위험한 것은 마진 안에서 채굴되는 tx 뿐이었다.

### 탐지도 안 됐다

- 잔액 대사 잡이 없다 (`462` 예정)
- **불변식 I4·I5 는 여전히 성립한다** — 해제가 사용자 집계와 행별 예약을 같이 줄였기 때문이다. 대사 잡이 생겨도 **I7 로만** 잡힌다
- 인덱서의 마지막 관문(`bet.ts:135-140`)은 `logger.warn` 한 줄이 전부다 (`460` 예정)

---

## 2. 구조 — 무엇이 어디에 생겼나

### 2-1. 릴레이어에 "조회하는 손" 이 하나 붙었다

```
RelayerModule
 ├── PrismaModule
 ├── RelayerTxModule   ── RELAYER_TX_PORT      전송 (기존)
 └── ChainModule ⬅ 신규 ── CHAIN_PORT          조회 (isNonceUsed)
                        └─ WATCHED_ADDRESSES   인덱서가 감시하는 주소
```

**전송과 조회가 다른 포트다.** 릴레이어는 원래 `RelayerTxPort`(개인키를 들고 트랜잭션을 보내는 쪽)만 갖고 있었다. 이번에 붙은 `ChainPort` 는 **읽기 전용**이고 개인키가 없다.

### 2-2. 한 틱 안에서 달라진 자리

```
processBatches(now)
 1. expireStaleBets(now)              ⬅ 여기에 논스 조회가 들어갔다
      후보 조회 → 건별로 체인에 물음 → 안 갔으면 만료 · 갔으면 보류
 2. closeExpiredEvents(now)
 3. drainClosedEventsBatches(now)     ⬅ now 를 받게 됐다 + 만료 임박 제외
 4. recoverStaleSubmittedBatches(now)
 5. planAndSubmitBatch(now)           ⬅ 만료 임박 제외
```

### 2-3. 파일별 변경

| 파일 | 변경 |
|---|---|
| `be/src/relayer/relayer.module.ts` | `ChainModule` import |
| `be/src/relayer/relayer.service.ts` | 생성자 2인자 · 만료 판정에 논스 조회 · 편성 쿼리 2곳에 `deadline` 필터 · `pendingOnChainCount` |
| `be/src/relayer/relayer.service.spec.ts` | `FakeChain` 스텁 · 신규 테스트 5건 |
| `be/test/relayer.integration-spec.ts` | `CHAIN_PORT`·`WATCHED_ADDRESSES` 제공 · 신규 테스트 1건 |
| `be/src/common/config/env.schema.ts` | `RELAYER_EXPIRY_MARGIN_SECONDS` 주석 |

**DB 스키마 변경 없음. 마이그레이션 없음. API 계약 변경 없음.**

---

## 3. 코드 — 무엇을 왜 그렇게 썼나

### 3-1. 만료 판정 — 놓기 전에 묻는다

`relayer.service.ts` `expireStaleBets`

```ts
for (const bet of staleBets) {
  // 트랜잭션 **바깥**에서 묻는다. RPC 왕복 동안 DB 트랜잭션을 붙잡고 있으면 안 된다.
  let reachedChain: boolean;
  try {
    reachedChain = await this.chain.isNonceUsed(
      this.marketAddress, bet.walletAddress, bet.nonce, 'pending',
    );
  } catch (error: unknown) {
    // 건별로 감싼다 — 한 건의 체인 오류가 나머지 후보를 막지 않게 한다.
    this.logger.error(`만료 논스 조회 실패 — betId=${bet.id} ...`);
    continue;
  }

  if (reachedChain) {
    heldIds.push(bet.id);
    continue;
  }

  await this.prisma.$transaction(async (tx) => { /* 기존 만료 처리 그대로 */ });
}
```

**`true` 를 "체인에 닿았다" 로 읽어도 되는 이유**: 컨트랙트의 `_tryUseNonce`(`sol:737`)가 `_checkBet` **보다 먼저** 실행된다. 그래서 그 베팅이 성사되든(`BetPlaced`) 거절되든(`BetRejected`) **논스는 소비된다.** 어느 쪽이든 로그가 나오고, 그 로그를 받은 인덱서가 상태를 끝낸다. 여기서 손댈 일이 없다.

**조회 실패를 "안 갔다" 로 해석하지 않는다.** 인출 복구가 쓰는 것과 같은 문장이다 — *"판별하지 못한 건을 만료시키면 안 된다."* 아무것도 바꾸지 않고 다음 틱에 다시 본다.

### 3-2. 조회 주소는 **인덱서가 감시하는 주소**다

```ts
// 조회용 주소는 설정에서 새로 읽지 않는다 — `bets.service.ts` 와 같은 출처다
// (S15P21A503-317 과 같은 판단). 여기서 묻는 질문이 *"인덱서가 볼 로그가
// 생겼는가"* 이므로, **인덱서가 감시하지 않는 컨트랙트에 물으면 안 된다.**
// 갈라지면 영원히 오지 않을 로그를 기다리며 베팅을 붙잡아 두게 된다.
const market = watched.find((address) => address.label === 'market');
```

저장소에 선례가 **둘** 있었고 갈렸다.

| 곳 | 출처 | 근거 |
|---|---|---|
| `withdrawals.service.ts:150` | 서명 도메인의 `verifyingContract` | *"서명 도메인과 같은 주소를 쓴다"* |
| `bets.service.ts:132-137` | **`WATCHED_ADDRESSES`** | *"인덱서가 보는 주소와 갈라지면 풀은 A 에 묻고 로그는 B 에서 받는 셈"* |

정상 설정에서는 셋 다 같은 값이다. 갈라졌을 때 **틀린 답을 주는 쪽**이 다르고, 이 조회의 질문이 인덱서에 관한 것이므로 후자를 골랐다.

### 3-3. 🔴 보류된 건이 **재전송되지 않게** 막았다 — 이 티켓의 숨은 절반

계획서 §3-4 에서 발견한 것이고, 구현에서 가장 신경 쓴 부분이다.

**451 이전에는 두 편성 쿼리에 `deadline` 조건이 없어도 됐다.** `expireStaleBets` 가 틱의 1번으로 돌면서 만료 임박 건을 전부 `REJECTED` 로 치웠으므로, 편성 쿼리까지 내려올 수가 없었다. **암묵적 불변식이었다.**

**451 이 그 불변식을 깬다.** 보류된 건은 `QUEUED` + `batchId: null` 로 남는다. 그대로 두면 `planAndSubmitBatch` 와 `drainClosedEventsBatches` 가 그 건을 새 배치에 실어 **같은 서명·같은 논스를 다시 보낸다.** 논스가 이미 소비됐으니 반드시 거절되고, 가스만 태우고 `BetRejected` 로그를 하나 더 만든다.

```ts
// 🔴 만료 임박 건은 싣지 않는다 (S15P21A503-451).
//
// 451 이전에는 이 조건이 필요 없었다 — `expireStaleBets` 가 틱 1번으로 돌며
// 만료 임박 건을 전부 `REJECTED` 로 치웠으므로, 여기까지 내려올 수가 없었다.
// **암묵적 불변식이었다.**
//
// 이제는 *"논스가 이미 체인에 있어 보류된 건"* 이 `QUEUED` + `batchId: null` 로
// 남는다. 명시하지 않으면 **같은 서명·같은 논스를 다시 보낸다** ...
deadline: { gt: expiryThreshold },
```

`drainClosedEventsBatches` 는 `now` 를 받지 않았으므로 `processBatches` 에서 넘기도록 시그니처를 바꿨다(호출부 1곳).

> **이것이 451 의 필수 절반이다.** 이 두 줄이 없으면 451 은 *"이중 지급 창 하나를 닫고 중복 전송 창 하나를 여는"* 변경이 된다.

### 3-4. 보류 건을 **회수하지 않는다** — 그리고 그래도 되는 이유

보류된 건에 시간 상한을 두고 강제 만료하는 코드를 **일부러 넣지 않았다.** 넣으면 RLY-17 을 그대로 되살리기 때문이다. 대신 확인한 것은, 보류가 네 갈래로 **스스로 풀린다**는 점이다.

| 유령 tx 의 운명 | 결말 |
|---|---|
| `deadline` 안에 채굴 · 수용 | 인덱서 `BetPlaced` → `CONFIRMED` + `consumeReservation` ✅ |
| 채굴됐지만 거절(만료·잔액) | 인덱서 `BetRejected` → `REJECTED` + 예약 해제 ✅ |
| 멤풀에서 드롭 | 다음 틱 `isNonceUsed` 가 `false` → 정상 만료 ✅ |
| 조회 실패 | 다음 틱 재조회 → 위 셋 중 하나 ✅ |

보류된 건은 `deadline ≤ now + margin` 이 계속 참이므로 **매 틱 후보에 다시 들어온다.** 그래서 네 갈래 모두가 실제로 작동한다.

**영구히 묶이는 경우는 하나뿐이다** — 논스는 소비됐는데 인덱서가 그 로그를 못 붙이는 경우(인덱서 정지, `findBet` 이 `none`/`ambiguous`). 그것은 인덱서 결함이고 `450`(회수기)·`460`(대사 경고)의 몫이다. **자금 손실이 아니라 가용성 문제**다.

### 3-5. 로그는 틱당 한 줄

```ts
if (heldIds.length > 0) {
  // 틱당 한 줄이다. 건별로 남기면 보류가 이어지는 동안 폴링 주기마다 같은
  // 경고가 반복된다 — 그 자체가 또 하나의 로그 홍수다.
  this.logger.warn(
    `논스가 이미 체인에 있어 만료를 보류함 — count=${heldIds.length} ` +
      `betIds=[${heldIds.join(',')}] (인덱서 확정 대기)`,
  );
}
```

보류 건은 인덱서가 처리할 때까지 **매 틱(기본 3초) 후보로 다시 잡힌다.** 건별 `warn` 이면 초당 반복이다(감사 RLY-05 가 지적한 것과 같은 종류).

### 3-6. `pendingOnChainCount`

`ProcessBatchResult` 에 필드를 하나 더했다. 인출 복구의 `WithdrawalRecoveryResult.pendingOnChain` 과 같은 이름·같은 뜻이다 — *"우리가 손댈 일이 아니라 인덱서가 끝낼 일로 넘긴 건수."*

`expireStaleBets` 의 반환도 `number` 에서 `{ expiredCount, pendingOnChainCount }` 로 바뀌었다.

> **`pendingOnChainCount` 와 "조회 실패" 는 다른 숫자다.** 조회 실패는 어느 쪽 카운터에도 안 들어가고 `logger.error` 로만 남는다. 섞으면 *"체인에 있어서 안 만료함"* 과 *"몰라서 안 만료함"* 이 한 숫자가 돼 경보 근거가 흐려진다. 단위 테스트가 이것을 못 박았다.

### 3-7. 테스트 — `FakeChain` 을 따로 둔 이유

`MockChainAdapter` 를 쓰지 않았다. 443 이 그 어댑터에서 **`blockTag` 를 아예 선언하지 않기로** 했기 때문이다(mock 에는 멤풀이 없으므로). 그래서 *"`pending` 으로 물었는가"* 를 그것으로는 단정할 수 없다.

단위 스펙에는 받은 인자를 전부 기록하는 `FakeChain` 을 뒀고 — 443 이 `withdrawals.service.spec.ts` 에 만든 것과 같은 모양이다 — 통합 스펙은 `MockChainAdapter.markNonceUsed()` 로 *"체인에 있다"* 만 만든다(실 DB 검증에는 시점 구분이 필요 없다).

---

## 4. 검증 결과

### 4-1. 테스트

| 대상 | 결과 |
|---|---|
| `packages/shared` | **51 passed** (4 suites) |
| `be` 단위 | **941 passed** (46 suites) — +5 |
| `be` e2e·통합 | **707 passed** · 29 skipped · 6 todo (35/38 suites) — +1 |

신규 테스트 6건:

| # | 테스트 | 잠그는 것 |
|---|---|---|
| 1 | 🔴 논스가 이미 체인에 있으면 만료시키지 않고 예약도 놓지 않는다 | `updateMany`·`$executeRaw`·`bet.update` **전부 미호출** |
| 2 | 🔴 만료 판정은 pending 시점으로, 인덱서가 감시하는 주소에 묻는다 | 호출 인자 4개 전체를 `toEqual` 로 |
| 3 | 🔴 논스 조회가 실패하면 만료시키지 않는다 | `expiredCount 0` · `pendingOnChainCount 0` (두 숫자 분리) |
| 4 | 한 건의 조회 실패가 나머지 후보를 막지 않는다 | 2건 중 1건 실패 → 나머지 1건은 만료 |
| 5 | 🔴 보류된 건이 다시 편성되지 않도록 두 편성 조회가 만료 임박 건을 제외한다 | 두 `findMany` 의 `where.deadline` |
| 6 | 🔴 (통합, 실 DB) 논스가 이미 체인에 있으면 만료시키지 않고 예약을 유지한다 | `status QUEUED` · `reservedHard 1000` · `hardReserved 1000` · `batchId null` |

6번은 바로 위 기존 테스트(*"만료 임박 대기 건을 거절하고 예약을 해제한다"*)와 **조건이 같고 논스 소비 여부만 다르다.** 같은 자리에서 해제와 비해제가 갈리는 것을 보여 준다.

### 4-2. 변이 실측 — 3건 전부 의도한 것만 깨졌다

| 되돌린 것 | 결과 |
|---|---|
| 만료 조회의 `'pending'` → `'latest'` | **1 failed / 25 passed** — 2번만 |
| `if (reachedChain) continue;` → `continue` 삭제 | **단위 1 failed / 25 passed** (1번) · **통합 1 failed / 11 passed** (6번) |
| 두 편성 쿼리의 `deadline` 필터 삭제 | **1 failed / 25 passed** — 5번만 |

셋 다 원복 후 전체 통과 확인.

### 4-3. 정적 검사

| 명령 | 결과 |
|---|---|
| `pnpm lint` | 0 (shared · be) |
| `pnpm typecheck` | 0 (shared · contracts · be · fe) |
| `pnpm depcruise` | **violations 0** (274 modules / **1,143** dependencies) — `relayer → clients/chain` 이 허용 경계임을 확인 |

`pnpm lint` 는 처음에 2건 실패했다 — 신규 테스트에서 `mockBetFindMany.mock.calls[1]?.[0]` 를 인덱싱하며 `@typescript-eslint/no-unsafe-member-access` 가 났다. **억제 주석을 쓰지 않고** `as unknown[][]` 로 한 번 받아 낸 뒤 접근하는 기존 관용구로 고쳤다.

### 4-4. 역방향 잠금 — 없었다

예상대로 기존 릴레이어 스펙은 하나도 안 깨졌다. `FakeChain` 과 `MockChainAdapter` 모두 심지 않은 논스에 `false` 를 주므로, **기존 시나리오에서는 동작이 그대로**다. 만료 임계선을 못 박은 기존 테스트(`만료 기준선이 정확히 now + margin 이고 경계를 포함한다`)도 `findMany` 1번 호출을 보는 것이라 영향이 없었다.

---

## 5. 계획서에서 달라진 것

**없다.** §3-1 ~ §3-8 을 그대로 구현했다.

한 가지만 계획서 문면과 다르게 정리했다 — 계획서 §3-3 의 의사코드는 `pendingOnChainCount` 를 별도 변수로 세었는데, 구현은 `heldIds` 배열 하나만 두고 `heldIds.length` 를 반환한다. 로그에 betId 목록을 실어야 해서 어차피 배열이 필요했고, 같은 값을 두 곳에서 세는 것보다 낫다고 판단했다. **동작 차이는 없다.**

---

## 6. 아직 안 끝난 것 / 남은 위험

### 6-1. ⚠️ 만료 루프에 상한이 없다 — `449` 가 필요하다 (성능)

**이번 변경이 실제로 만든 유일한 회귀 위험이고, 계획서 §6-함정2 가 예고한 그대로다.**

`expireStaleBets` 의 후보 조회에는 `take` 가 없다(감사 `RLY-19`). 지금까지는 DB 쓰기만 하는 루프였는데, 여기에 **건당 네트워크 왕복**이 들어갔다.

- Amoy `eth_call` 왕복 ≈ 100–300ms
- 마감 직전 Soft 백로그가 한꺼번에 만료 대상이 되는 것이 **설계상 정상**이다
- 그동안 `isProcessing = true` → **마감 플러시·편성·복구가 전부 정지**

200건이면 20–60초짜리 틱이 될 수 있다. `RELAYER_POLL_MS` 는 3초다.

> **[S15P21A503-449](https://ssafy.atlassian.net/browse/S15P21A503-449)** 가 `take` 상한을 넣으면 해소된다. **449 를 다음에 잡는 것을 권한다.**
>
> 🔴 **449 를 구현할 때 반드시 지킬 것**: 후보 조회에 `select` 를 붙이게 되면 **`walletAddress` 와 `nonce` 를 반드시 남겨야 한다.** 이번 논스 조회가 그 둘을 쓴다. 코드에도 그 자리에 주석으로 남겼다.
>
> ```ts
> // ⚠️ `select` 를 붙이게 되면 `walletAddress` 와 `nonce` 를 반드시 남겨야 한다
> // (S15P21A503-449 예정). 아래 논스 조회가 그 둘을 쓴다.
> ```

시연 규모(동시 사용자 소수)에서는 문제가 되지 않는다. 부하가 걸리는 상황에서만 드러난다.

### 6-2. ⚠️ `pending` 도 확정이 아니다 (443 에서 그대로 물려받음)

공개 RPC 는 노드 여러 대로 로드밸런싱된다. 방금 나간 트랜잭션을 못 본 노드에 걸리면 `isNonceUsed('pending')` 가 여전히 `false` 를 준다 — 그러면 만료가 진행되고 RLY-17 이 그대로 일어난다.

**창이 좁아질 뿐 0 은 아니다.** 443 결과 문서와 `chain.port.ts` 의 `NonceBlockTag` 주석, `.env.example:221-224` 가 같은 함정을 기록하고 있다.

**443 계획서 Q1(연속 두 틱 확정)을 여기서도 하지 않았다.** 판단이 같다 — 직전 틱 결과를 컬럼이나 프로세스 메모리에 들고 있어야 하는데, 후자는 재기동에 사라져 결국 지금과 같아진다. 다만 **Amoy 로드밸런싱이 실제로 얼마나 심한지는 여전히 측정한 적이 없다.** 시연에서 오판이 관측되면 이 판단을 다시 봐야 한다.

### 6-3. ⚠️ 실체인 검증을 못 했다

*"멤풀에 있는 베팅 tx 를 `pending` 은 보고 `latest` 는 못 본다"* 를 실제 체인에서 확인하지 못했다. 443 과 같은 이유다.

- 로컬 하드햇에 컨트랙트가 배포돼 있지 않다 (`eth_getCode` 0 바이트, `deployments/31337.json` 은 2026-09-02 자)
- 실체인 스펙은 `CHAIN_E2E` 없이는 스킵된다 (감사 `TST-06`, `463` 예정)

지금 보증하는 것은 **스텁 수준**이다 — *"만료 판정이 `pending` 을 넘긴다"*(단위) 와 *"논스가 소비된 건은 만료되지 않고 예약이 유지된다"*(실 DB 통합). `eth_call` 이 `blockTag` 를 실제로 싣는지는 443 의 어댑터 테스트가 이미 잡아 두었다.

### 6-4. 보류된 건이 오래 묶일 수 있다 (가용성)

인덱서가 멈추거나 로그를 못 붙이면 보류 건이 `QUEUED` 로 계속 남고 그만큼 예약이 잠긴다. **자금 손실이 아니라 자금 동결**이다. 의도한 트레이드오프이고, `450`(회수기)·`460`(인덱서 대사 경고)이 담당한다.

### 6-5. 손대지 않은 것

| 항목 | 왜 |
|---|---|
| `env.schema.ts` 의 `WITHDRAW_RECOVER_AFTER_MINUTES` 주석 — *"그 답이 판정을 확정한다"* | 443 이후 여전히 과장된 서술이다(`pending` 은 확정이 아니다). **인출 쪽 서술**이라 이 MR 의 diff 가 두 도메인에 걸치게 되므로 남겼다. **별도로 정리가 필요하다** |
| 인덱서 `bet.ts:135-140` 의 `warn` 을 경보로 | `460` |
| I7 대사 잡 | `462` |
| 릴레이어 README | `464` |
| `RLY-18`(바인딩 `count` 미검증) · `RLY-05`(실패 배치 무한 생성) | 별개 결함 |

---

## 7. 이 티켓이 남기는 것

```
443 ✅  멤풀을 볼 수 있게 만들었다
477 ✅  UNKNOWN 배치를 되돌리지 않게 했다 (유령 tx 의 공급을 줄였다)
451 ✅  유령이 이미 나간 건의 예약을 놓지 않는다 ← 여기
449 ⬅   만료 루프에 상한을 넣는다 (451 이 만든 성능 위험 해소 · §6-1)
450     보류된 채 인덱서가 끝내 주지 않는 건을 걷어 간다
460     인덱서가 로그를 못 붙인 사실 자체를 경보로 만든다
462     I7 대사 — 그래도 어긋난 것을 찾는다
```

**RLY-17 의 자동 누수 경로는 닫혔다.** 남은 것은 ① 로드밸런싱으로 인한 잔여 확률(§6-2) ② 인덱서가 멈췄을 때의 자금 동결(§6-4) ③ 만료 루프의 상한 부재(§6-1) 이고, 셋 다 자금 **손실**은 아니다.

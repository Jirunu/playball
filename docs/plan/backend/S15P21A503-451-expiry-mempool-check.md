# S15P21A503-451 — 만료 판정에 멤풀 조회를 넣어 유령 tx 창 차단

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-451](https://ssafy.atlassian.net/browse/S15P21A503-451) |
| 제목 | `[BE] 만료 판정에 멤풀 조회를 넣어 유령 tx 창 차단` |
| 브랜치 | `bugfix/S15P21A503-451-expiry-mempool-check` (base `develop` = `81d5e46`) |
| 담당 | 이예준 |
| 상위 에픽 | [S15P21A503-440](https://ssafy.atlassian.net/browse/S15P21A503-440) `[DEV-BE] 백엔드 전수 감사 결함 수정` |
| SP | 3 |
| 선행 | [S15P21A503-443](https://ssafy.atlassian.net/browse/S15P21A503-443) `isNonceUsed 에 blockTag 추가` — **완료** |
| 해소 대상 | 감사 `RLY-17` 🔴 (`RLY-06`·`RLY-02`·`RLY-03` 이 만든 창의 마지막 관문) |

**완료 기준 (티켓 원문)**

> 만료 판정 직전에 `isNonceUsed('pending')` 를 조회해, 멤풀에 떠 있으면 만료시키지 않는다. 인출 도메인이 이미 같은 일을 하므로 그 방식을 따른다. `isNonceUsed` 가 `true` 를 주면 만료 직전 베팅이 살아남는지 단위 테스트로 확인한다.

---

## 1. 왜 이 작업이 필요한가

### 1-1. 지금 새는 경로 — 다섯 걸음

감사 `RLY-relayer.md` `[RLY-17]` 이 경로를 다섯 걸음으로 적어 두었다. 코드로 다시 확인했다.

```
① placeBetBatch 전송 → 응답 유실(CHAIN_UNREACHABLE) 또는 180초 미채굴
       relayer.service.ts:604-617 (catch) · :217-226 (recoverStaleSubmittedBatches)
       ↓  477 이 들어와 UNKNOWN·CHAIN_UNREACHABLE 은 이제 holdBatch 로 간다.
          그래도 tx 자체는 멤풀에 살아 있다 — 유령이 사라진 게 아니다
② deadline ≤ now + 10s  →  expireStaleBets 가 REJECTED + releaseReservation
       relayer.service.ts:330-375
       hardReserved −= A · bets.reservedHard = 0 · hardBalance 그대로
③ 유령 tx 가 deadline **이전에** 채굴 → 컨트랙트 수용 → A 토큰 실제 유출
④ 인덱서가 BetPlaced 를 받는다 → bet.status 는 이미 REJECTED
       indexer/handlers/bet.ts:134-140  status !== QUEUED → warn 후 return
⑤ :180 consumeReservation 미실행 → hardBalance 가 안 줄었다
```

**결과**: 체인 `balanceOf` 는 −A, DB `hardBalance` 는 ±0. **사용자가 같은 A 를 한 번 더 쓸 수 있다.** 불변식 **I7**(`hardBalance = balanceOf(wallet)`)이 깨진다.

### 1-2. 예약 모델이 막지 못하는 **유일한** 창이다

감사 §F 의 결론이 이렇다.

> **막힌 것**: 만료가 증액에서 해제로 바뀌어 멱등이 됐고 `hardBalance` 를 늘리는 코드는 `confirmToHard` 하나뿐인데 릴레이어는 그것을 안 부른다.
> **안 막힌 것**: 새는 지점이 "잔액을 두 번 늘린다" 에서 **"줄여야 할 때 안 줄인다"** 로 옮겼을 뿐.

그리고 그 창의 폭이 정확히 `RELAYER_EXPIRY_MARGIN_SECONDS`(로컬 10초 / Amoy 20초)다. deadline 을 **지나서** 채굴된 tx 는 컨트랙트가 거절하고(`sol:731-733`) 인덱서가 멱등 스킵하므로(`bet.ts:213-215`) 무해하다. 위험한 것은 **deadline 직전 마진 안에서 채굴되는 tx** 뿐이다.

### 1-3. 통합 테스트가 이미 이 위험을 적어 놓고도 만료 경로가 그 해제를 한다

`test/relayer.integration-spec.ts:376-388` 의 주석 —

> *"여기서 예약을 놓아 주면 그 트랜잭션이 실제로 채굴됐을 때 같은 Hard 를 두 번 쓰게 된다"*

배치 실패 경로는 그래서 예약을 유지한다. **그런데 그 다음 틱의 만료 판정이 바로 그 해제를 한다.** 한쪽 문을 잠그고 옆문을 열어 둔 상태다.

### 1-4. 탐지 수단이 없다

- 잔액 대사 잡 없음 (`462` 예정). `hardBalance > balanceOf` 를 찾는 코드가 저장소에 없다.
- **불변식 I4·I5 는 여전히 성립한다** — 사용자 집계 = 행별 예약 합. 해제가 양쪽을 같이 줄였기 때문이다. 그래서 대사 잡이 생겨도 I4/I5 로는 안 잡히고 **I7 로만** 잡힌다.
- 인덱서의 마지막 관문(`bet.ts:135-140`)은 `logger.warn` 한 줄이 전부다(감사 §C-1).

### 1-5. 파생 피해

④ 로 체인에 참가 기록이 남으므로, 사용자가 재활용(`-315`)으로 다시 걸면 `ALREADY_PARTICIPATED`(`sol:1306`)로 거절된다 — **그 경기에 영영 참가할 수 없는데 DB 잔액만 부풀어 있다.**

---

## 2. 현재 상태

### 2-1. `expireStaleBets` 는 체인을 전혀 보지 않는다

`be/src/relayer/relayer.service.ts:330-375`

```ts
private async expireStaleBets(now: Date): Promise<number> {
  const expiryThreshold = new Date(now.getTime() + this.expiryMarginSeconds * 1000);

  const staleBets = await this.prisma.bet.findMany({
    where: { status: 'QUEUED', batchId: null, deadline: { lte: expiryThreshold } },
  });                                      // ← take·select 없음 (RLY-19)

  for (const bet of staleBets) {
    await this.prisma.$transaction(async (tx) => {
      const res = await tx.bet.updateMany({
        where: { id: bet.id, status: 'QUEUED', batchId: null },   // ← deadline 가드 없음 (RLY-20)
        data: { status: 'REJECTED', failReason: 'DEADLINE_EXPIRED' },
      });
      if (res.count > 0) {
        await releaseReservation(tx, 'BET', bet.id);   // ← 🔴 무조건 놓는다
        ...
      }
    });
  }
}
```

`batchId: null` 이라 **배치에 실려 있는 건은 만료시키지 않는다.** 문제는 477 이후 유령 tx 를 남긴 배치가 `batchId` 를 풀어 주는 경로 — `UNBIND_ON`(`REVERTED`·`INSUFFICIENT_GAS_FUNDS`) — 와, 그 이전부터 있던 `recoverBuildingBatchesOnBoot`(`:188-196`) 다. 여기를 지난 건이 `batchId: null` 로 돌아와 이 루프의 대상이 된다.

> ✅ **477 이 이미 창을 좁혀 놓았다.** `CHAIN_UNREACHABLE`·`UNKNOWN`·`NONCE_CONFLICT` 는 이제 `holdBatch` 로 가서 `batchId` 가 안 풀린다. 남은 진입로는 ① `UNBIND_ON` 둘(체인에 안 갔음이 확실하므로 유령이 없다) ② 부팅 복구(**여기는 확실하지 않다**) ③ `recoverStaleSubmittedBatches` 의 180초 경로. 즉 **부팅 복구가 지금 가장 현실적인 진입로**이고, 이 티켓이 그것까지 덮는다.

### 2-2. 릴레이어는 `ChainPort` 를 갖고 있지 않다

`relayer.module.ts` 는 `PrismaModule` 과 `RelayerTxModule` 만 가져온다. `RelayerService` 생성자는 `PrismaService` · `RELAYER_TX_PORT` · `ConfigService` 셋이다. **`isNonceUsed` 를 부를 손이 없다.**

### 2-3. 인출 도메인에 완성된 선례가 있다 (443 이 만든 것)

`withdrawals.service.ts:424-443`

```ts
const used = await this.chain.isNonceUsed(
  this.marketAddress, row.user.walletAddress, row.nonce, 'pending',
);
if (used) { pendingOnChain += 1; continue; }   // 손대지 않는다 — 인덱서가 끝낸다
await this.restore(...);
```

- 건별 `try/catch` — 한 건의 체인 오류가 나머지 후보를 막지 않는다
- 조회 실패는 **아무것도 바꾸지 않고** 다음 틱으로 넘긴다 (*"판별하지 못한 줄을 복구하면 안 된다"*)
- 결과에 `pendingOnChain` 카운터를 둔다

**이 티켓은 같은 관용구를 베팅 도메인에 심는다.** 티켓 설명도 *"인출 도메인이 이미 같은 일을 하므로 그 방식을 따른다"* 라고 못 박았다.

### 2-4. 조회 주소는 어디서 오는가 — 선례가 **둘**이고 갈린다

| 곳 | 출처 | 근거 |
|---|---|---|
| `withdrawals.service.ts:150` | `buildWithdrawDomain(...).verifyingContract` | *"서명 도메인과 같은 주소를 쓴다"* |
| `bets.service.ts:132-137` | **`WATCHED_ADDRESSES` 의 `market`** | *"조회용 주소는 설정에서 새로 읽지 않는다. 인덱서가 보는 주소와 갈라지면 풀은 A 컨트랙트에 묻고 로그는 B 에서 받는 셈이 된다"* (S15P21A503-317) |

**이 티켓은 후자를 쓴다.** 여기서 묻는 질문이 정확히 *"인덱서가 볼 로그가 생겼는가"* 이기 때문이다. 인덱서가 감시하지 않는 컨트랙트에 물어서 `true` 를 받으면, 영원히 오지 않을 로그를 기다리며 베팅을 붙잡아 두게 된다. 베팅 도메인 안에서 `bets.service` 와 같은 출처를 쓰는 것이기도 하다.

### 2-5. `_tryUseNonce` 가 `_checkBet` 보다 먼저다 — 그래서 판정으로 쓸 수 있다

컨트랙트(`sol:737`)가 논스를 먼저 소비하고 나서 베팅 조건을 검사한다. 즉 **성사(`BetPlaced`)든 거절(`BetRejected`)이든 논스는 소비된다.** `isNonceUsed === true` 는 *"이 서명이 체인에 도달했다"* 를 뜻하고, 그 뒤는 어느 쪽이든 **인덱서가 끝낸다.** 여기서 만료시킬 이유가 없다.

---

## 3. 무엇을 할 것인가

### 3-1. `relayer.module.ts` — `ChainModule` 을 가져온다

```ts
imports: [PrismaModule, RelayerTxModule, ChainModule],
```

`ChainModule` 은 `CHAIN_PORT` 와 `WATCHED_ADDRESSES` 를 내보낸다. 순환 의존은 없다(`ChainModule` 은 `ConfigService` 만 쓴다). `pnpm depcruise` 로 확인한다.

### 3-2. `relayer.service.ts` — 생성자에 조회 손을 붙인다

```ts
/** 논스를 물어볼 마켓 주소. mock 모드에서는 자리표시자다. */
private readonly marketAddress: string;

constructor(
  private readonly prisma: PrismaService,
  @Inject(RELAYER_TX_PORT) private readonly relayerTx: RelayerTxPort,
  @Inject(CHAIN_PORT) private readonly chain: ChainPort,
  @Inject(WATCHED_ADDRESSES) watched: readonly WatchedAddress[],
  private readonly config: ConfigService<Env, true>,
) {
  ...
  // bets.service.ts 와 같은 출처다 — 인덱서가 보는 주소에 물어야
  // "곧 로그가 온다" 는 판정이 성립한다 (S15P21A503-317 · -451).
  const market = watched.find((a) => a.label === 'market');
  if (market === undefined) throw new Error('감시 주소 목록에 market 이 없습니다');
  this.marketAddress = market.address;
}
```

`ChainPort` 를 `RelayerTxPort` **뒤**에 넣는다. 기존 인자 순서를 흔들지 않기 위해서다.

### 3-3. `expireStaleBets` — 판정 직전에 묻는다

```ts
let expiredCount = 0;
let pendingOnChainCount = 0;
const heldIds: bigint[] = [];

for (const bet of staleBets) {
  // 🔴 만료시키기 전에 체인에 묻는다 (S15P21A503-451, 감사 RLY-17).
  //
  // 예약을 놓는 순간 되돌릴 수 없다 — 유령 tx 가 deadline 안에 채굴되면
  // 토큰은 나갔는데 hardBalance 는 그대로다. 그래서 **조금이라도 모르면
  // 놓지 않는다.**
  //
  // `_tryUseNonce`(sol:737)가 `_checkBet` 보다 먼저 돌아 성사·거절 어느 쪽이든
  // 논스가 소비된다. true 는 "체인에 닿았다" 는 뜻이고, 그 뒤는 인덱서가 끝낸다.
  let reachedChain: boolean;
  try {
    reachedChain = await this.chain.isNonceUsed(
      this.marketAddress, bet.walletAddress, bet.nonce, 'pending',
    );
  } catch (error: unknown) {
    // 판별 실패는 체인 사정이다. 아무것도 바꾸지 않고 다음 틱에 다시 본다 —
    // **판별하지 못한 건을 만료시키면 안 된다** (인출 복구와 같은 판단).
    this.logger.error(`만료 논스 조회 실패 — betId=${bet.id} ${String(error)}`);
    continue;
  }

  if (reachedChain) {
    pendingOnChainCount++;
    heldIds.push(bet.id);
    continue;
  }

  await this.prisma.$transaction(async (tx) => { /* 기존 그대로 */ });
}

if (heldIds.length > 0) {
  // 틱당 한 줄이다. 건별로 남기면 3초 폴링에 같은 경고가 초당 반복된다.
  this.logger.warn(
    `논스가 이미 체인에 있어 만료를 보류함 — count=${heldIds.length} ` +
      `betIds=[${heldIds.join(',')}] (인덱서 확정 대기)`,
  );
}
```

`try/catch` 를 **건별로** 감싼다. 트랜잭션 **바깥**에서 조회한다 — RPC 왕복 동안 DB 트랜잭션을 붙잡고 있으면 안 된다.

### 3-4. 🔴 만료를 건너뛴 건이 **재전송되지 않게** 막는다 (이 티켓의 숨은 절반)

**지금까지 아무도 `deadline` 필터를 안 걸어도 됐던 이유가 있다.** `expireStaleBets` 가 틱의 **1번**으로 돌면서 `deadline ≤ now + margin` 인 건을 전부 `REJECTED` 로 치웠기 때문에, 그 뒤의 편성 쿼리에는 **애초에 만료 임박 건이 남아 있지 않았다.** 암묵적 불변식이다.

**451 이 그 불변식을 깬다.** 보류된 건은 `QUEUED` + `batchId: null` 로 남고, 두 편성 쿼리는 `deadline` 을 보지 않는다.

| 함수 | where 절에 `deadline` | 결과 |
|---|---|---|
| `planAndSubmitBatch` (`:499-517`) | ❌ 없음 | 보류 건을 새 배치에 싣는다 |
| `drainClosedEventsBatches` (`:443-465`) | ❌ 없음 | 마감 이벤트면 즉시 싣는다 |

그러면 **같은 서명·같은 논스가 다시 나간다.** 논스는 이미 소비됐으므로 그 tx 는 반드시 거절되고 — 가스만 태우고 `BetRejected` 로그를 하나 더 만든다. 477 이 막으려던 것과 같은 종류의 중복 전송이다.

**그래서 두 쿼리에 만료 임박 제외 조건을 넣는다.**

```ts
// 만료 임박 건은 싣지 않는다 (S15P21A503-451).
// 451 이전에는 expireStaleBets 가 틱 1번에서 전부 치워 이 조건이 필요 없었다.
// 이제는 "논스가 이미 체인에 있어 보류된 건" 이 QUEUED 로 남으므로, 명시하지
// 않으면 같은 논스를 다시 보내게 된다.
deadline: { gt: expiryThreshold },
```

`drainClosedEventsBatches` 는 지금 `now` 를 받지 않으므로 `processBatches` 에서 넘기도록 시그니처를 바꾼다(호출부 1곳).

> ⚠️ 이것이 **범위 확대인가**: 기능 추가가 아니라 451 이 깬 불변식을 복구하는 것이다. 이 두 줄이 없으면 451 은 "이중 지급 창 하나를 닫고 중복 전송 창 하나를 여는" 변경이 된다. 계획서 §7 에 확인 항목으로 올린다.

### 3-5. `ProcessBatchResult` 에 `pendingOnChainCount` 를 더한다

인출의 `WithdrawalRecoveryResult.pendingOnChain` 과 같은 이름·같은 뜻이다.

```ts
export interface ProcessBatchResult {
  expiredCount: number;
  pendingOnChainCount: number; // ← 451 신설: 멤풀에 떠 있어 만료가 보류된 건수
  closedEventCount: number;
  forcedBatchCount: number;
  forcedItemCount: number;
  recoveredBuildingCount: number;
  recoveredSubmittedCount: number;
  submittedBatchId: bigint | null;
  submittedItemCount: number;
  failedBatchId: bigint | null;
}
```

`expireStaleBets` 의 반환 시그니처도 `{ expiredCount: number; pendingOnChainCount: number }` 로 정밀화하여 `processBatches` 가 이 값을 투명하게 전달한다.

> **423 규칙 — "값을 늘리려면 그 값을 쓰는 코드를 함께 넣어라."**
> 쓰는 코드는 §3-3 의 요약 `logger.warn` 이다. 스케줄러는 결과를 버리므로(`relayer.scheduler.ts:59`) 이 필드를 로그의 근거로 삼지 않는다 — 로그는 함수 안에서 직접 남기고, 필드는 **스펙이 단정할 표면**으로 둔다. 기존 필드들도 전부 그 용도다.

### 3-6. 하지 않는 것 — 보류된 건을 **회수**하는 일

보류된 건은 세 갈래로 스스로 풀린다.

| 유령 tx 의 운명 | 다음 틱 | 결말 |
|---|---|---|
| deadline 안에 채굴 · 수용 | — | 인덱서 `BetPlaced` → `CONFIRMED` + `consumeReservation` ✅ |
| 채굴됐지만 거절(만료·잔액) | — | 인덱서 `BetRejected` → `REJECTED` + 예약 해제 ✅ |
| 멤풀에서 드롭 | `isNonceUsed` 가 `false` | 정상 만료 ✅ |
| 조회 실패 | 재조회 | 체인이 돌아오면 위 셋 중 하나 ✅ |

**영구히 묶이는 경우는 하나뿐이다** — 논스는 소비됐는데 인덱서가 그 로그를 못 붙이는 경우(`bet.ts:104-108` `none`/`ambiguous`, `:155-161` 불일치 `return`, 또는 인덱서 자체 정지). 그것은 인덱서 결함이고 **[450]** 회수기와 **[460]** 인덱서 대사 경고가 담당한다. 여기서 시간 상한을 두고 강제 만료하면 **RLY-17 을 그대로 되살린다.**

### 3-7. 문서 — `RELAYER_EXPIRY_MARGIN_SECONDS` 주석 보강

`be/src/common/config/env.schema.ts:98-113` 의 `RELAYER_EXPIRY_MARGIN_SECONDS` JSDoc 에 만료 판정 시 `isNonceUsed('pending')` 조회를 거쳐 멤풀에 체류 중인 트랜잭션의 조기 예약 해제(RLY-17)를 원천 차단한다는 설명을 추가한다.

### 3-8. 변경 대상 파일 및 커밋 계획 (claude-work-rule 준수)

| 파일 | 구분 | 작업 내용 |
|---|---|---|
| `be/src/relayer/relayer.module.ts` | **MODIFY** | `ChainModule` import 추가 |
| `be/src/relayer/relayer.service.ts` | **MODIFY** | `CHAIN_PORT`, `WATCHED_ADDRESSES` 주입, `expireStaleBets` 멤풀 조회 및 요약 warn 로깅, 두 편성 쿼리 `deadline: { gt: expiryThreshold }` 추가, `ProcessBatchResult` 에 `pendingOnChainCount` 반영 |
| `be/src/relayer/relayer.service.spec.ts` | **MODIFY** | `FakeChain` 추가, 생성자 인자 갱신, 멤풀 보류(`isNonceUsed=true`) 및 정상 만료(`false`) 단위 테스트 추가 |
| `be/test/relayer.integration-spec.ts` | **MODIFY** | `CHAIN_PORT`·`WATCHED_ADDRESSES` mock providers 등록, 실 DB 기반 멤풀 보류 통합 테스트 추가 |
| `be/src/common/config/env.schema.ts` | **MODIFY** | `RELAYER_EXPIRY_MARGIN_SECONDS` 설명 주석에 451 창 차단 원리 반영 |
| `docs/plan/backend/S15P21A503-451-expiry-mempool-check.md` | **NEW** | 본 계획서 |
| `docs/result/backend/S15P21A503-451-expiry-mempool-check.md` | **NEW** | 결과 문서 |

- **커밋 메시지 계획**:
  ```text
  fix: [S15P21A503-451] 만료 판정에 멤풀 조회를 넣어 유령 tx 창 차단 및 만료 임박 베팅 재전송 방지
  ```
- **`git add` 대상 파일 목록**:
  ```text
  be/src/relayer/relayer.module.ts
  be/src/relayer/relayer.service.ts
  be/src/relayer/relayer.service.spec.ts
  be/test/relayer.integration-spec.ts
  be/src/common/config/env.schema.ts
  docs/plan/backend/S15P21A503-451-expiry-mempool-check.md
  docs/result/backend/S15P21A503-451-expiry-mempool-check.md
  ```

---

## 4. 검증

| # | 단계 | 검증 명령 | 기대 결과 |
|---|---|---|---|
| 1 | 보류 동작 단위 검증 | `pnpm --filter be test be/src/relayer/relayer.service.spec.ts` | `isNonceUsed('pending') === true` 인 건이 `QUEUED` 로 남고 `$executeRaw` (예약 해제) 0회 호출 |
| 2 | 정상 만료 단위 검증 | 상동 | `isNonceUsed === false` 인 건은 `REJECTED` + `DEADLINE_EXPIRED` + 예약 해제 정상 수행 |
| 3 | `pending` 인자 전달 검증 | 상동 | `FakeChain` 에 전달된 `blockTag` 가 반드시 `'pending'` 임을 단정 |
| 4 | 체인 오류 격리 검증 | 상동 | `isNonceUsed` reject 시 만료 중단(`pendingOnChainCount: 0, expiredCount: 0`), error 로깅, 다음 틱으로 이월 |
| 5 | 건별 독립성 검증 | 상동 | 2건 중 1건 RPC 실패 시 나머지 1건은 정상 만료 처리 |
| 6 | 재전송 억제 검증 | 상동 | 두 편성 쿼리의 `where.deadline` 이 `{ gt: expiryThreshold }` 로 필터링됨을 단정 |
| 7 | 감시 주소 정합성 검증 | 상동 | `isNonceUsed` 1번 인자가 `WATCHED_ADDRESSES` 의 `market` 주소와 일치 |
| 8 | 실 DB 통합 검증 | `pnpm --filter be test be/test/relayer.integration-spec.ts` | 논스가 쓰인 건의 틱 처리 시 `bet.status === 'QUEUED'` 및 `user.hardReserved` 유지 확인 |
| 9 | 전체 백엔드 회귀 | `pnpm test` | 전체 단위 및 통합 테스트 통과 |
| 10 | 모듈 경계 검사 | `pnpm depcruise` | violations 0 |
| 11 | 정적 검사 (MR 직전 1회) | `pnpm lint` · `pnpm typecheck` | 오류 0 |

**실행하지 못할 검증**: 실체인에서 *"멤풀에 있는 베팅 tx 를 `pending` 은 보고 `latest` 는 못 본다"* 는 443 과 같은 이유로 통합 테스트에 포함하지 못한다(로컬 체인에 컨트랙트 미배포, `CHAIN_E2E` 환경 부재 시 스킵). 결과 문서에 명시한다.

---

## 5. 하지 않을 것

- ❌ **보류 건의 강제 회수·시간 상한** — §3-6. `450` 의 몫이고, 여기서 하면 RLY-17 이 되살아난다
- ❌ **`RLY-19`(조회 상한) · `RLY-20`(갱신 `deadline` 가드)** — `449` 의 몫 (§7-Q1 결정 참조)
- ❌ **`RLY-18`(바인딩 `count` 미검증) · `RLY-05`(실패 배치 무한 생성)** — 별개 결함
- ❌ **인덱서 `bet.ts:135-140` 에 경보 추가** — `460` 의 몫
- ❌ **잔액 대사(I7) 구현** — `462` 의 몫. 이 티켓은 **어긋남을 만들지 않는 쪽**이고 대사는 **어긋남을 찾는 쪽**이다
- ❌ **`env.schema.ts:230-234` 의 "그 답이 판정을 확정한다" 문장 정정** — 인출 쪽 서술이고 443 이 남긴 것이다. 손대면 이 MR 의 diff 가 두 도메인에 걸친다. 결과 문서에 **남은 일**로 적는다
- ❌ 릴레이어 README 갱신 (`464`)

---

## 6. 함정과 대응

### 함정 1 — `pending` 은 확정이 아니다 (443 에서 그대로 물려받는다)

`.env.example:221-224` 와 `chain.port.ts` 의 `NonceBlockTag` 주석이 이미 기록해 두었다. 공개 RPC 는 노드 여러 대로 로드밸런싱되므로 **그 tx 를 못 본 노드에 걸리면 `false`** 가 온다.

**인출과 만료는 방향이 다르다.** 인출은 *"틀려도 다음 틱에 다시 본다"* 가 성립한다(줄이 `REQUESTED` 로 남는다). 만료는 **한 번 지나가면 끝**이므로 그 논리를 그대로 쓸 수 없다 — 이것을 확인했다.

| 오판 | 인출 (443) | 만료 (451) |
|---|---|---|
| `false` 인데 실제로는 갔다 | 차감 되살림 → 🔴 | **예약 해제 → 🔴 RLY-17 그대로** |
| `true` 인데 실제로는 안 갔다 | 다음 틱 재시도 ✅ | 다음 틱에 다시 묻는다. 드롭되면 `false` → 정상 만료 ✅ |

**두 번째 줄이 만료에서도 성립한다** — deadline 이 지나도 그 건은 `QUEUED` 로 남아 매 틱 후보에 다시 들어오기 때문이다(`deadline: { lte: threshold }` 는 계속 참이다). 즉 *"한 번 지나가면 끝"* 이라는 우려는 **틀렸고**, 비대칭은 인출과 같은 방향이다. 그래서 443 의 판단을 그대로 쓴다.

**남은 위험**: 로드밸런싱으로 `false` 가 나와 만료가 진행되는 경우. 창이 좁아질 뿐 0 은 아니다. 443 계획서 Q1(연속 두 틱 확정)이 여기서 다시 올라올 수 있고, **판단은 같다** — 상태를 어디 들고 있어야 하는 비용에 비해 측정된 근거가 없다. 결과 문서에 미측정 항목으로 남긴다.

### 함정 2 — 만료 루프에 RPC 왕복이 들어간다 (성능 · `449` 와 겹친다)

`expireStaleBets` 의 `findMany` 에는 **`take` 가 없다**(RLY-19). 지금은 DB 쓰기만 하는 루프라 그나마 빠르지만, 여기에 **건당 네트워크 왕복**이 들어간다.

- Amoy `eth_call` 왕복 ≈ 100–300ms (370 실측 범위)
- 마감 직전 Soft 백로그가 한꺼번에 만료 대상이 되는 것이 **설계상 정상**이다(감사 RLY-19)
- 그동안 `isProcessing = true`(`:88`) → **마감 플러시·편성·복구가 전부 정지**

200건이면 20–60초짜리 틱이 된다. `RELAYER_POLL_MS` 는 3초다.

**대응**: `449`(`take` 상한)가 바로 이것을 고친다. 451 은 449 의 선행 또는 후속으로 깔끔하게 연계된다 → §7-Q1.

### 함정 3 — `walletAddress` · `nonce` 가 조회 결과에 있어야 한다

지금 `findMany` 는 `select` 가 없어 전체 행을 가져오므로 둘 다 들어 있다. **`449` 가 `select: { id, userId, amount }` 를 붙이면 그 순간 이 티켓이 깨진다.** 두 티켓이 같은 쿼리의 같은 줄을 만진다 → §7-Q1.

**스키마를 확인했다** (`be/prisma/schema.prisma:344,356`) — 둘 다 **NOT NULL** 이다.

```prisma
walletAddress String @db.VarChar(42)
nonce         String @db.VarChar(78)
```

인출 원장의 `nonce` 는 `String?` 이라 `row.nonce === null` 방어가 필요했지만 **베팅은 필요 없다.** 방어 코드를 넣지 않는다(CLAUDE §2-2: *"일어날 수 없는 상황에 예외 처리를 넣지 않는다"*).

### 함정 4 — 새 생성자 인자가 스펙 2곳을 깬다

| 곳 | 방식 | 대응 |
|---|---|---|
| `relayer.service.spec.ts:129` | `new RelayerService(...)` 직접 | 인자 2개 추가 (`FakeChain`, `[{label:'market',address:MARKET}]`) |
| `test/relayer.integration-spec.ts:34-41` | Nest 모듈, `RELAYER_TX_PORT` 를 수동 제공 | `CHAIN_PORT`(=`MockChainAdapter`)·`WATCHED_ADDRESSES` 를 같은 방식으로 제공 |

`AppModule` 을 통째로 띄우는 e2e 는 `RelayerModule → ChainModule` 로 자동 해결된다.

### 함정 5 — mock 어댑터로는 시점 차이를 못 만든다

`MockChainAdapter.isNonceUsed` 는 443 에서 **`blockTag` 를 선언조차 하지 않는다**(mock 에 멤풀이 없으므로). 그래서 *"`pending` 으로 물었는가"* 는 mock 으로 단정할 수 없다.

**대응**: 단위 스펙에 전용 `FakeChain` 을 둔다 — `withdrawals.service.spec.ts` 가 443 에서 만든 것과 같은 모양(`lastBlockTag` 기록 + `markPendingOnly`). 통합 스펙은 `MockChainAdapter.markNonceUsed()` 로 "체인에 있다" 만 만든다(시점 구분 없이 충분하다).

### 함정 6 — `drainClosedEventsBatches` 에 `now` 가 없다

§3-4 의 필터를 넣으려면 `now` 가 필요한데 현재 인자가 없다. `processBatches` 에서 넘긴다. 호출부는 `:127` 한 곳이다.

### 함정 7 — 로그 홍수

보류 건은 인덱서가 처리할 때까지 **매 틱(3초) 후보로 다시 잡힌다.** 건별로 `warn` 하면 초당 반복이다(RLY-05 가 지적한 것과 같은 종류). **틱당 한 줄 요약**으로 낸다(§3-3).

---

## 7. 열린 질문 및 확정된 결정

### Q1. `449`(만료 조회 상한 + 갱신 `deadline` 가드)와의 분리 여부

- **결정: 451 단독으로 명확히 완결짓는다.**
  컨벤션 원칙("1 티켓 = 1 브랜치/MR")을 준수하여 451 작업을 본 브랜치에서 독립적으로 완료한다.
  449 티켓 구현 시 `select` 절을 도입할 때 `walletAddress`와 `nonce`가 반드시 포함되어야 함을 JSDoc 및 결과 문서에 불변식으로 명시하여 충돌을 사전에 예방한다.

### Q2. §3-4 의 `deadline` 필터 두 줄 포함 여부

- **결정: 포함한다 (확정).**
  보류된 건이 `QUEUED` + `batchId: null` 로 남아 다음 틱의 `planAndSubmitBatch` 및 `drainClosedEventsBatches` 에 의해 재전송되는 치명적인 중복 전송 창을 차단하기 위해, 두 쿼리에 `deadline: { gt: expiryThreshold }` 조건을 추가하는 것은 451 의 필수 완결 요건이다.

### Q3. 조회 주소 출처

- **결정: `WATCHED_ADDRESSES` 의 `market` 주소 확정.**
  인덱서가 감시하는 동일 컨트랙트 주소에 질문해야 "곧 인덱서 로그가 도달한다"는 전제가 성립한다.

### Q4. `pendingOnChainCount` 필드 추가 여부

- **결정: `ProcessBatchResult` 에 추가 확정.**
  인출의 `pendingOnChain` 과 대칭을 이루며, 단위/통합 테스트에서 보류 건수를 단정하는 공식 관측 표면으로 활용한다.

---

## 8. 이 티켓이 남기는 것

```
443 ✅  멤풀을 볼 수 있게 만들었다
477 ✅  UNKNOWN 배치를 되돌리지 않게 했다 (유령 tx 의 공급을 줄였다)
451 ⬅   유령이 이미 나간 건의 예약을 놓지 않는다 (RLY-17 의 마지막 관문)
450     보류된 채 인덱서가 끝내 주지 않는 건을 걷어 간다
460     인덱서가 로그를 못 붙인 사실 자체를 경보로 만든다
462     I7 대사 — 그래도 어긋난 것을 찾는다
```

451 이 끝나면 **RLY-17 의 자동 누수 경로는 닫힌다.** 남는 것은 *"인덱서가 멈췄을 때 예약이 오래 묶인다"* 는 가용성 문제이고, 그것은 자금 손실이 아니다.

---

> ⛔ **여기서 멈춘다.** 계획서 확인 후 사용자 허락을 받아 코드 작업을 시작한다.

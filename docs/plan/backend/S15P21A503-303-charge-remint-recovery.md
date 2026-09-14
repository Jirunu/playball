# [S15P21A503-303] 미전송 충전 건 재민팅 복구 루틴 구현 — 계획서

| 항목 | 내용 |
|---|---|
| **티켓** | [S15P21A503-303](https://ssafy.atlassian.net/browse/S15P21A503-303) — `[BE] 미전송 충전 건 재민팅 복구 루틴 구현` |
| **구현 스토리** | `implements` [S15P21A503-269](https://ssafy.atlassian.net/browse/S15P21A503-269) `Slice 1.0.3 결제 성공분을 PointToken으로 민팅한다` |
| **관련** | `relates to` [S15P21A503-277](https://ssafy.atlassian.net/browse/S15P21A503-277) (완료) |
| **브랜치** | `feature/S15P21A503-303-charge-remint-recovery` (`origin/develop` 기준) |
| **담당** | 이예준 · **우선순위** Medium · **SP** 3 |

---

## 완료 기준 (티켓 명시)

1. 오래 `PAID` 로 남은 건에 민팅을 **재전송**한다
2. **이미 체인에 나갔던 건에는 재전송하지 않아 이중 지급이 없다**

---

## 1. 왜 이 작업이 필요한가 (배경)

**결제는 됐는데 포인트가 없는 상태**가 지금 아무도 손대지 않은 채 영구히 남는다.

```
POST charges → ① 원장 INSERT(PAID) → ② adminTx.mint() → ③ txHash 기록 → 응답
                                          │
                                          └─ CHAIN_UNREACHABLE · NONCE_CONFLICT 로 실패
                                             → 원장은 PAID + txHash NULL 로 남는다
```

`-174` 가 그 둘을 `FAILED` 로 바꾸지 않은 것은 **갔는지 알 수 없어서**다. 실제로 갔다면 인덱서가 짝을 찾아 `COMPLETED` 로 자가 복구한다. 안 갔다면 **로그가 생기지 않아 영원히 `PAID`** 다.

---

## 2. 현재 상태

### 2-1. 재전송 판정에 쓸 재료

| 컬럼 | 미전송 건의 값 |
|---|---|
| `status` | `PAID` |
| `txHash` | **`NULL`** |
| `updatedAt` | 마지막 시도 시각 (2-5 참고) |

`txHash` 가 `NULL` 이라는 것이 결정적이다 — **영수증을 물어볼 대상이 없다.**

### 2-2. 따라야 할 선례는 둘인데 **둘 다 그대로는 못 쓴다**

[relayer.service.ts](../../../be/src/relayer/relayer.service.ts) 가 두 가지 복구를 한다.

| 선례 | 판정 방법 | 이 티켓에 쓸 수 있나 |
|---|---|---|
| `recoverBuildingBatchesOnBoot` | 부팅 시 `BUILDING` 을 무조건 해체 | ❌ 충전은 "전송 전"이 아니라 "전송 결과 불명"이다 |
| `recoverStaleSubmittedBatches` | **체인 영수증**(`getTransactionReceipt`)을 조회 | ❌ `txHash` 가 없어 조회할 수 없다 |

**시각 임계값만 남는다.** 그래서 이 티켓의 핵심은 *"얼마나 기다려야 안 갔다고 단정해도 되는가"* 다.

다만 **구조는 `recoverStaleSubmittedBatches` 를 그대로 베낀다** — 임계값으로 후보를 뽑고, `take` 로 한 틱 처리량을 묶고, 건별로 try/catch 해서 한 건의 실패가 나머지를 막지 않게 하는 모양이다.

### 2-3. 🔴 티켓 전제가 사실과 다르고, **코드 주석도 같이 틀려 있다**

티켓 설명: *"판별 조회는 S15P21A503-277 이 따로 만든다."*

**`-277` 은 그것을 만들지 않았다.** 실제로 만든 것은 `GET /point-transactions/charges/:id` — 사용자가 자기 충전 건 하나를 조회하는 **화면용 API** 다(`getCharge`, `userId` 로 좁히고 남의 건은 404). *"오래 `PAID` 로 남은 건 목록"* 조회는 없다.

그리고 [point-transactions.service.ts](../../../be/src/modules/point-transactions/point-transactions.service.ts) 의 **두 군데 주석**이 같은 착오를 담고 있다:
1. **상단 JSDoc (64~73행)**: *"시간 기준이 필요하고 그것은 S15P21A503-277 의 몫이다... 복구 루틴은 그쪽 담당자에게 인계한다"*
2. **`toSendError` 내부 (371행)**: *"txHash 가 NULL 이고, S15P21A503-277 이 경과 시간으로 걸러낸다."*

**이 문장들은 지금 거짓이다.** 경과 시간으로 걸러내고 복구하는 주체는 이 티켓(`-303`)이다. 후보 조회를 새로 만들면서 **이 두 곳 주석도 함께 최신화한다**(3-0).

### 2-4. 이중 지급이 실제로 어떻게 일어나는가

인덱서 [transfer.ts](../../../be/src/indexer/handlers/transfer.ts) 의 짝짓기:

```ts
const charge = await tx.pointTransaction.findFirst({
  where: { userId, direction: CHARGE, status: PAID, amount: args.value },
  orderBy: { createdAt: 'asc' },   // FIFO
});
if (charge === null) { logger.warn('짝이 되는 PAID 충전 줄이 없어 건너뜀'); return; }
```

원래 트랜잭션이 **늦게** 채굴되고 우리가 그 사이 재전송했다면 민팅 로그가 **둘** 도착한다.

```
로그 1 → PAID 줄과 짝 → COMPLETED, pointBalance += amount
로그 2 → 짝이 없음 → warn 남기고 건너뜀
```

**DB 는 1회분만 기록하는데 체인 잔액은 2배가 된다.** 베팅은 온체인 잔액으로 하므로 사용자는 공짜 포인트를 얻는다. `pointBalance` 는 *"표시용 선반영"* 이라 DB 만 봐서는 드러나지도 않는다.

### 2-5. `updatedAt` 이 후보 조건이 될 수 있는지 확인했다

`toSendError` 는 `CHAIN_UNREACHABLE`·`NONCE_CONFLICT` 일 때 **원장 줄을 건드리지 않고 그냥 반환한다**(`FAIL_LEDGER_ON` 에 없어서 early return). 따라서 미전송 후보 줄은 `updatedAt == createdAt` 이다.

**둘 중 `updatedAt` 을 쓴다.** `createdAt` 은 고정값이라 한 번 임계를 넘으면 매 틱 영원히 후보가 되고, 전송이 계속 실패하면 **60초마다 민팅을 시도하는 폭주**가 된다. `updatedAt` 을 쓰고 실패한 시도마다 그 값을 갱신하면 그것이 곧 백오프가 된다(3-2).

---

## 3. 무엇을 할 것인가

### 3-0. 파일

```text
be/src/modules/point-transactions/
├── point-transactions.service.ts      [MODIFY] recoverUnsentCharges() 추가
│                                               + 상단 JSDoc 및 toSendError 의 낡은 -277 주석 정정 (2-3)
├── point-transactions.service.spec.ts [MODIFY] recoverUnsentCharges 단위 테스트
├── charge-recovery.scheduler.ts       [NEW]    주기 실행 (isProcessing 가드, NODE_ENV test 가드)
└── point-transactions.module.ts       [MODIFY] ChargeRecoveryScheduler 등록

be/src/common/config/env.schema.ts     [MODIFY] CHARGE_REMINT_AFTER_MINUTES, CHARGE_RECOVERY_POLL_MS 추가
be/src/common/config/env.schema.spec.ts [MODIFY] MOCK/RPC fixture 갱신 및 필수/유효성 테스트 추가
be/.env.example                        [MODIFY] 새 변수 안내
be/test/charge-recovery.integration-spec.ts [NEW] 실 DB 기반 복구/백오프/재전송 검증
```

`FAIL_LEDGER_ON` 과 `truncate` 는 이 파일의 모듈 스코프라 export 없이 그대로 재사용한다.

### 3-1. 후보 선정과 메서드 시그니처

```ts
export interface ChargeRecoveryResult {
  scanned: number;
  recovered: number;
  failed: number;
}

// now 기본 매개변수를 두어 테스트에서 임의 시각으로 임계값 전후를 자유롭게 검증할 수 있게 한다
// (relayer.service.ts 의 recoverStaleSubmittedBatches 선례)
async recoverUnsentCharges(now: Date = new Date()): Promise<ChargeRecoveryResult> {
  const thresholdMs = this.config.get('CHARGE_REMINT_AFTER_MINUTES', { infer: true }) * 60 * 1000;
  const threshold = new Date(now.getTime() - thresholdMs);

  const stale = await this.prisma.pointTransaction.findMany({
    where: {
      direction: CHARGE,
      status: PAID,
      txHash: null,                          // 전송 결과 불명인 줄만
      updatedAt: { lte: threshold },
    },
    orderBy: { updatedAt: 'asc' },           // 오래된 것부터
    take: 20,                                // 한 틱 상한 (relayer 와 동일)
    select: {
      id: true,
      amount: true,
      user: { select: { walletAddress: true } },   // mint(to, …) 에 필요하다
    },
  });
  ...
}
```

**`txHash: null` 로 좁히는 것이 이중 지급 1차 방어다.** `txHash` 가 있는 `PAID` 줄은 전송이 성공했고 채굴을 기다리는 중이라 건드리면 안 된다.

`walletAddress` 를 조인해서 가져온다 — `point_transactions` 에 지갑 컬럼이 없고 `mint(to, amount)` 가 주소를 요구한다. 가입 때 바인딩되고 변경 API 가 없으므로 그 시점 주소가 곧 현재 주소다.

> 🔴 `-277` 티켓이 남긴 경고와 구분해야 한다. 그쪽은 *"`txHash IS NOT NULL` 로 좁히면 안 된다"* 였는데, 그건 **화면에 보여줄 미확정 목록**(어느 쪽이든 보여야 한다) 이야기다. **재전송 대상**은 반대로 `txHash IS NULL` 만이다 — 해시가 있으면 이미 나갔다.

### 3-2. 재전송과 실패 처리

`AdminTxPort.mint(walletAddress, amount)` 를 그대로 쓴다.

| 결과 | 원장 처리 | 왜 |
|---|---|---|
| 성공 | `chainId`·`txHash` 기록 | 다음 틱의 `txHash: null` 조건에서 빠진다 = 재시도 안 됨 |
| `REVERTED` · `INSUFFICIENT_GAS_FUNDS` | `status: FAILED` + `failReason` | 브로드캐스트 전 확실한 실패. `FAIL_LEDGER_ON` 과 같은 판단 |
| `CHAIN_UNREACHABLE` · `NONCE_CONFLICT` | **`PAID` 유지 + `failReason` 갱신** | 여전히 불명. 다음 임계값 뒤 재시도 |

**세 번째 줄이 백오프 장치다.** `failReason` 을 쓰면 `@updatedAt` 이 함께 갱신되어 그 줄은 다시 `CHARGE_REMINT_AFTER_MINUTES` 만큼 후보에서 빠진다. 별도 재시도 카운터 컬럼이 필요 없고, *"마지막에 왜 실패했나"* 가 원장에 남는다.
- ⚠️ `failReason` 은 `@db.VarChar(255)` 이므로, `createCharge` 와 마찬가지로 기존의 **`truncate(detail)` 함수를 거쳐서 기록**해야 길이 초과로 인한 DB 오류를 방지할 수 있다.

건별로 try/catch 한다 — 한 건의 체인 오류가 나머지 후보를 막지 않게 한다(`recoverStaleSubmittedBatches` 와 같은 모양).

### 3-3. 주기 실행

`@nestjs/schedule` 을 쓰지 않는다. [indexer.scheduler.ts](../../../be/src/indexer/indexer.scheduler.ts) · [relayer.scheduler.ts](../../../be/src/relayer/relayer.scheduler.ts) 의 `setInterval` + `OnModuleInit`/`OnModuleDestroy` + `NODE_ENV === 'test'` 가드 + in-flight 대기 패턴을 그대로 따른다.

**동시 실행을 막는 `isProcessing` 가드를 반드시 둔다.** 한 틱이 주기보다 길어지면(체인 응답이 느릴 때 충분히 가능하다) 두 틱이 겹쳐 **같은 줄에 민팅을 두 번 보낸다** — 이 티켓이 막으려는 바로 그 사고다. `RelayerService.processBatches` 가 같은 이유로 그 플래그를 갖고 있다.

**부팅 시에도 한 번 돌린다.** `setInterval` 은 첫 발화가 주기 뒤라, 서버가 내려가 있던 동안 쌓인 줄이 그만큼 더 기다린다. 임계값을 넘긴 줄만 집으므로 부팅 직후 실행이 위험을 늘리지 않는다.

### 3-4. 새 환경변수 둘

| 이름 | 뜻 | 기본값 |
|---|---|---|
| `CHARGE_REMINT_AFTER_MINUTES` | 이만큼 `PAID` 로 남으면 안 나간 것으로 본다 | **없음 (필수)** — Q1 |
| `CHARGE_RECOVERY_POLL_MS` | 복구 루틴 주기 | `60000` |

단위를 **분**으로 둔다. `_MS` 로 하면 30분이 `1800000` 이 되어 `.env` 에서 자릿수를 세게 된다. 폴링 주기는 기존 `INDEXER_POLL_MS`·`RELAYER_POLL_MS` 와 맞춰 `_MS` 로 둔다.

```ts
// env.schema.ts 추가 형태
CHARGE_REMINT_AFTER_MINUTES: z.coerce
  .number({
    error: 'CHARGE_REMINT_AFTER_MINUTES 는 필수입니다 (기본값 없음). 예: 30',
  })
  .int()
  .min(1),
CHARGE_RECOVERY_POLL_MS: z.coerce.number().int().min(1000).default(60000),
```

⚠️ `CHARGE_REMINT_AFTER_MINUTES` 가 기본값 없는 필수로 추가되므로:
- `be/.env.example` 에 안내 추가
- 작업자의 로컬 `.env` 에 `CHARGE_REMINT_AFTER_MINUTES=30` 추가 필요
- `env.schema.spec.ts` 의 fixture(`MOCK`, `RPC`)에 해당 변수를 채우고 스키마 검증 테스트 추가 필요 (누락 시 기존 단위 테스트 실패 방지)

---

## 4. 검증 계획

```text
1. [단위] 후보 선정 조건 (txHash 있는 줄 제외 · 임계 전 줄 제외 · walletAddress 조인)
         재전송 성공 시 chainId·txHash 기록
         REVERTED → FAILED 확정 / CHAIN_UNREACHABLE → PAID 유지 + failReason 갱신
         한 건이 던져도 나머지 후보를 계속 처리하는가
   - 검증 명령: pnpm --filter be test -- point-transactions.service.spec.ts
2. [환경변수] env.schema.spec.ts — 필수 여부 및 유효값/경계값 검증
   - 검증 명령: pnpm --filter be test -- env.schema.spec.ts
3. [통합] 실 DB 로 임계 전/후 줄이 각각 안 집히고 집히는지
         재전송 성공 뒤 그 줄이 **다음 틱에 다시 안 집히는지** (이중 지급 방어의 핵심)
         실패 뒤 updatedAt 이 밀려 즉시 재시도되지 않는지 (백오프)
   - 검증 명령: pnpm --filter be test:e2e charge-recovery
4. [회귀] pnpm --filter be test && pnpm --filter be test:e2e
5. [경계] pnpm --filter be depcruise
6. [정적] MR 직전 각각 한 번만 — pnpm lint / pnpm typecheck
```

기존 [mint-confirm.integration-spec.ts](../../../be/test/mint-confirm.integration-spec.ts) 가 **민팅 확정(인덱서 쪽)** 을 이미 검증한다. 새 스펙은 그것과 겹치지 않게 **재전송 판정과 원장 갱신**만 본다.

> 루트 `pnpm typecheck` 는 이제 통과한다 — `develop` 의 FE 선재 오류가 `97fece8`(`-283`)로 해소됐다.

---

## 5. 하지 않을 것 (범위 제한)

- **인출(`WITHDRAW`) 복구** — 이 티켓은 `CHARGE` 만이다
- **관리자 조회 API** — 복구는 배치가 한다. 화면이 필요해지면 별도 티켓
- **인덱서 `transfer.ts` 수정** — ADR-0002 단일 쓰기 원칙. **`COMPLETED` 전이와 `pointBalance` 증액은 계속 인덱서만 한다.** 이 루틴이 쓰는 것은 `chainId`·`txHash`·`failReason`·(확실한 실패에 한해) `status: FAILED` 뿐이고, 그 셋은 `createCharge` 가 이미 쓰는 컬럼이다
- **`createCharge` 등 기존 충전 경로의 동작 변경** — 낡은 주석만 고치고 로직은 그대로 둔다
- **새 DB 마이그레이션(인덱스 추가)** — 현재 `point_transactions` 에 `(direction, status, txHash, updatedAt)` 복합 인덱스가 없으나, 프로토타입 범위에서 미확정 건수가 극소수이므로 새 스키마 마이그레이션 없이 쿼리한다
- **알림** — `NOTI_ADAPTER` 가 `console` 뿐이다. 로그로 남긴다

---

## 6. 열린 질문 — **착수 전 확인 필요**

### Q1. `CHARGE_REMINT_AFTER_MINUTES` 를 얼마로 둘 것인가?

**이 값이 이 티켓의 안전성 전부다.** 짧으면 아직 채굴 중인 트랜잭션을 재전송해 **이중 지급**이 나고, 길면 사용자가 그만큼 포인트 없이 기다린다.

관련 값: `INDEXER_POLL_MS`(기본 3000) · `CHAIN_CONFIRMATIONS`(로컬 0 / 테스트넷 5). Sepolia 블록 12초 × 5 확정 ≈ 1분 + 인덱서 폴링.

| 안 | 값 | 성격 |
|---|---|---|
| 가 | 5 | 빠른 복구. 멤풀 지연 트랜잭션과 겹칠 위험 |
| **나 (권장)** | **30** | 정상 채굴이면 이미 끝났을 시간. 시연 중 재현도 가능 |
| 다 | 120+ | 가장 안전. 시연에서 복구를 보여줄 수 없다 |

**나를 권한다.** 그리고 `CLOSE_MARGIN_SECONDS` 처럼 **기본값 없이 필수**로 두는 것이 좋다고 본다 — 환경마다 맞는 값이 다르고 틀려도 조용히 오작동한다(`.env.example` 이 그 함정을 이미 지적한다).

### Q2. 잔여 이중 지급 위험을 감수할 것인가?

시각 임계값만으로는 **멤풀에 오래 걸린 트랜잭션이 임계값 뒤에 채굴되는 경우**를 막지 못한다. 완전히 막으려면 재전송 직전에 체인에 물어봐야 하는데, `txHash` 가 없어 조회 키가 없다.

| 안 | 내용 | 비용 |
|---|---|---|
| **가 (권장)** | 임계값으로 충분하다고 보고 **잔여 위험을 문서화** | 없음 |
| 나 | 재전송 전에 그 지갑의 온체인 잔액·민팅 로그를 대조 | 조회 로직 추가. 동시 베팅으로 잔액이 움직여 정확도가 낮다 |
| 다 | 전송 실패 시에도 논스를 확보해 `txHash` 를 남기도록 `-174` 를 고친다 | **근본 해결이지만 범위 밖** — 별도 티켓 |

**가를 권하되 다를 후속 티켓으로 남기는 것**이 맞다고 본다. 프로토타입 범위에서 임계값 30분이면 실질 위험이 매우 낮고, 근본 해결은 전송 경로 자체를 바꿔야 한다.

> **Q1·Q2 는 안전성과 직결된다.** 조용히 고르지 않고 여기서 멈춘다.

---

## 7. 남은 위험 (미리 기록)

- **`pointBalance` 는 표시용이라 이중 지급이 DB 에서 안 보인다.** 체인 잔액이 정본이므로 사고가 나도 조용하다 — 로그 경고가 유일한 단서다
- **같은 금액의 `PAID` 줄이 둘이면 인덱서 짝짓기가 임의다**(FIFO). 재전송이 어느 줄을 확정시킬지 보장할 수 없다. 사용자 총액은 맞으므로 실害는 없지만 **줄 단위 추적이 어긋날 수 있다**
- **백오프가 임계값과 같은 주기다.** 체인이 오래 죽어 있으면 복구가 그만큼 느리다. 임계값을 크게 잡을수록 이 지연도 커진다 — Q1 이 두 가지를 동시에 정한다는 뜻이다

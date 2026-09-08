# [S15P21A503-303] 미전송 충전 건 재민팅 복구 루틴 구현 — 결과

| 항목 | 내용 |
|---|---|
| **티켓** | [S15P21A503-303](https://ssafy.atlassian.net/browse/S15P21A503-303) — `[BE] 미전송 충전 건 재민팅 복구 루틴 구현` |
| **계획서** | [S15P21A503-303-charge-remint-recovery.md](../../plan/backend/S15P21A503-303-charge-remint-recovery.md) |
| **브랜치** | `feature/S15P21A503-303-charge-remint-recovery` |
| **후속 티켓** | [S15P21A503-336](https://ssafy.atlassian.net/browse/S15P21A503-336) — 전송 실패 시에도 txHash 확보 (Q2-다) |

---

## 1. 완료 기준 대조

| 티켓 완료 기준 | 결과 | 근거 |
|---|---|---|
| ① 오래 `PAID` 로 남은 건에 민팅을 **재전송**한다 | ✅ | `charge-recovery.integration-spec.ts` — *"임계값을 넘긴 PAID + txHash NULL 줄을 재민팅하고 해시를 남긴다"* |
| ② **이미 체인에 나갔던 건에는 재전송하지 않아 이중 지급이 없다** | ✅ | 같은 스펙 — *"txHash 가 있으면 아무리 오래됐어도 건드리지 않는다"*, *"재전송에 성공한 줄은 다음 틱에 다시 집히지 않는다"* |

---

## 2. 무엇을 만들었나

### 2-1. 이중 지급을 막는 세 겹

계획서가 지목한 사고는 *"원래 트랜잭션이 늦게 채굴되고 그 사이 재전송하면 민팅 로그가 둘 도착해 체인 잔액이 2배가 된다"* 였다. 세 곳에서 막는다.

| 겹 | 장치 | 어디 |
|---|---|---|
| 1 | `txHash: null` 로 후보를 좁힌다 — 해시가 있으면 전송이 성공한 것이다 | `recoverUnsentCharges` 의 `where` |
| 2 | 재전송 성공 시 해시를 즉시 기록해 **다음 틱의 후보에서 빠지게** 한다 | `recordSentTx` 재사용 |
| 3 | 스케줄러 `isRunning` 가드 — 틱이 주기보다 길어져 겹칠 때 같은 줄을 두 번 집는 것을 막는다 | `charge-recovery.scheduler.ts` |

세 번째가 실제로 필요하다. 체인 응답이 느리면 한 틱이 60초를 넘기는 것이 충분히 가능하고, 그때 겹친 두 틱은 **아직 `txHash` 가 비어 있는 같은 줄**을 각자 후보로 집는다.

### 2-2. 백오프를 별도 컬럼 없이 만들었다

실패한 재전송은 `failReason` 만 갱신한다. `updatedAt` 이 `@updatedAt` 이라 그 UPDATE 가 시각을 밀고, 그 줄은 다시 `CHARGE_REMINT_AFTER_MINUTES` 만큼 후보에서 빠진다. 재시도 카운터 컬럼도, 마이그레이션도 필요 없고 *"마지막에 왜 실패했나"* 가 원장에 남는다.

후보 조건을 `createdAt` 이 아니라 `updatedAt` 으로 잡은 이유가 이것이다. `createdAt` 은 고정값이라 한 번 임계를 넘으면 매 틱 영원히 후보가 되고, 체인이 계속 죽어 있으면 폴링 주기마다 민팅을 시도하는 폭주가 된다.

### 2-3. 원장에 쓰는 것을 넷으로 제한했다

`chainId` · `txHash` · `failReason` · (브로드캐스트 전 확실한 실패에 한해) `status: FAILED` 뿐이다. `COMPLETED` 전이와 `pointBalance` 증액은 계속 인덱서만 한다(ADR-0002 단일 쓰기). 통합 스펙이 *"표시 잔액을 건드리지 않는다"* 로 잠갔다.

---

## 3. 변경 파일

| 파일 | 내용 |
|---|---|
| `be/src/modules/point-transactions/point-transactions.service.ts` | `recoverUnsentCharges()` · `markRemintFailure()` 추가, `ChargeRecoveryResult` export, `ConfigService` 주입, 낡은 주석 정정 |
| `be/src/modules/point-transactions/charge-recovery.scheduler.ts` | **[신규]** 부팅 1회 + 주기 폴링, `isRunning` 가드, `NODE_ENV=test` 가드 |
| `be/src/modules/point-transactions/point-transactions.module.ts` | 스케줄러 등록 |
| `be/src/common/config/env.schema.ts` | `CHARGE_REMINT_AFTER_MINUTES`(필수) · `CHARGE_RECOVERY_POLL_MS`(기본 60000) |
| `be/src/modules/point-transactions/point-transactions.service.spec.ts` | 복구 단위 테스트 10건 + 생성자 변경 반영 |
| `be/src/common/config/env.schema.spec.ts` | 새 변수 검증 7건 + `BASE` fixture |
| `be/src/clients/chain/{admin-tx,chain,relayer-tx}.module.spec.ts` | `BASE` fixture에 새 필수 변수 추가 |
| `be/test/charge-recovery.integration-spec.ts` | **[신규]** 실 DB 통합 테스트 13건 |
| `be/.env.test` · `be/.env.example` | 새 변수 |

---

## 4. 계획서와 달라진 점

### 4-1. `isProcessing` 가드를 서비스가 아니라 스케줄러에 뒀다

계획서 §3-0 이 스케줄러 파일에 배치했고 그대로 따랐다. 선례인 `RelayerService.processBatches` 는 **서비스**에 플래그를 갖고 있어 모든 호출자를 보호하지만, `recoverUnsentCharges` 의 운영 호출자는 스케줄러 하나뿐이라 커버 범위가 같다. 통합 테스트가 서비스를 직접 순차 호출하는데, 서비스에 뒀다면 그 호출들이 가드에 걸리지 않도록 신경 써야 했다.

**나중에 이 메서드를 부르는 곳(관리자 API 등)이 생기면 가드를 서비스로 내려야 한다.**

### 4-2. 🔴 해시 기록 실패 경로를 고쳤다 — 계획서에 없던 결함

계획서 §3-1 의 골격대로 쓰면 성공 경로의 `UPDATE(chainId, txHash)` 가 `mint()` 와 **같은 `try` 안**에 들어간다. 그러면:

```
mint() 성공 → UPDATE 가 DB 사정으로 실패 → catch → markRemintFailure()
  → 민팅이 이미 나갔는데 "재전송 실패" 로 기록되고
  → txHash 가 여전히 NULL 이라 다음 틱에 또 후보 → 같은 금액을 두 번 민팅
```

이 티켓이 막으려는 사고가 복구 루틴 자신에게서 난다. 성공 경로를 기존 `recordSentTx`(실패를 삼키고 warn 만 남긴다)로 돌려 `try` 안에서 던질 수 있는 것을 `mint()` 하나로 줄였다. 단위 스펙 *"해시 기록이 실패해도 재전송 실패로 적지 않는다"* 가 이 동작을 잠근다.

### 4-3. env fixture를 세 파일 더 고쳐야 했다

계획서는 `env.schema.spec.ts` 만 짚었는데, `clients/chain/` 아래 모듈 배선 스펙 셋도 각자 `BASE` 를 들고 있어 새 필수 변수가 없으면 부팅이 실패한다. 회귀 실행에서 20건이 깨져 드러났다.

### 4-4. 코드 주석에서 티켓 번호를 뺐다

계획서 §3-0 이 지시한 두 곳(상단 JSDoc · `toSendError`)의 낡은 `-277` 서술을 정정하면서, `docs/comment_convention.md` §3 *"티켓 번호 나열 금지"* 에 맞춰 새로 쓴 주석에는 번호를 넣지 않고 `{@link}` 로 가리켰다. `FAIL_LEDGER_ON` JSDoc 의 *"복구 경로가 없다"* 제목도 이 티켓이 거짓으로 만들었으므로 함께 고쳤다.

---

## 5. 검증 결과

| 항목 | 명령 | 결과 |
|---|---|---|
| 단위 (복구 10건 + env 7건 포함) | `pnpm --filter be test` | ✅ 30 suites / **590 passed** |
| e2e·통합 (복구 13건 포함) | `pnpm --filter be test:e2e` | ✅ 26 passed, 1 skipped / **428 passed**, 13 skipped, 6 todo |
| 모듈 경계 | `pnpm depcruise` | ✅ no violations (202 modules) |
| 린트 | `pnpm lint` | ✅ |
| 타입체크 | `pnpm typecheck` | ✅ (be · fe · contracts · shared) |

통합 테스트는 `.env.test` 의 값에 기대지 않는다 — `CHARGE_REMINT_AFTER_MINUTES` 를 `ConfigService` 에서 읽어 그 기준으로 줄을 심으므로 값이 바뀌어도 유효하다.

### 실행하지 못한 검증

- **실제 체인(Sepolia)에서의 재전송** — mock 어댑터로만 확인했다. 멤풀 지연이 실제로 임계값을 넘는지는 시연 리허설에서만 관찰할 수 있다
- **스케줄러 자체의 주기 동작** — `NODE_ENV=test` 가드 때문에 테스트에서 뜨지 않는다. 인덱서·릴레이어 스케줄러와 같은 상태이고, 검증 대상인 판정 로직은 서비스 메서드에 있다

---

## 6. 남은 위험

1. **멤풀 지연 트랜잭션과의 경합** (Q2 가 안, 의도적으로 감수) — 임계값 30분 뒤에 원래 트랜잭션이 채굴되면 민팅 로그가 둘 도착한다. 인덱서는 첫 로그만 짝을 찾고 둘째는 건너뛰므로 **DB 는 1회분, 체인 잔액은 2배**가 된다.

   > 🔧 **[S15P21A503-336](https://ssafy.atlassian.net/browse/S15P21A503-336)에서 이 위험의 범위를 좁혔다.** 네 실패 사유 중 **`CHAIN_UNREACHABLE` 이 broadcast 단계에서 터진 경우 하나**에만 해당한다 — `REVERTED`·`INSUFFICIENT_GAS_FUNDS` 는 서명 전에 터져 체인에 아무것도 없고, `NONCE_CONFLICT` 은 노드가 명시적으로 거절한 것이라 멤풀에 들어가지 않은 것이 확정이다.
   >
   > 이 티켓이 원래 근본 해결로 제안했던 *"전송 실패 시 `txHash` 를 확보해 조회로 판정"* 은 **채택하지 않았다.** `getTransactionReceipt` 는 "안 보냈다" 와 "보냈는데 pending" 에 똑같이 `null` 을 주고, `eth_getTransactionByHash` 는 로드밸런싱된 공개 RPC 에서 신뢰할 수 없다. 근거는 [S15P21A503-336 결과 문서](./S15P21A503-336-tx-failure-classification.md) §2 에 있다.
2. **`recordSentTx` 가 삼킨 해시 기록 실패는 여전히 후보로 남는다** — 재전송 성공 직후 DB 쓰기가 실패하면 그 줄은 `txHash` NULL 인 채 임계값 뒤 다시 재전송된다. 4-2 가 *"실패로 오기록하는 것"* 을 막았을 뿐 이 창은 그대로다. `createCharge` 가 원래 갖고 있던 창이지만, 복구 루틴이 생기면서 **자동 재민팅으로 이어지게 됐다**는 점이 달라졌다
3. **`pointBalance` 는 표시용이라 이중 지급이 DB 에서 안 보인다** — 체인 잔액이 정본이므로 사고가 나도 조용하다. `미전송 충전 재민팅` warn 로그가 유일한 단서다
4. **같은 금액의 `PAID` 줄이 둘이면 인덱서 짝짓기가 임의다**(FIFO) — 재전송이 어느 줄을 확정시킬지 보장할 수 없다. 사용자 총액은 맞지만 줄 단위 추적이 어긋날 수 있다
5. **백오프 주기 = 임계값** — 체인이 오래 죽어 있으면 복구가 그만큼 느리다. `CHARGE_REMINT_AFTER_MINUTES` 를 키우면 안전해지는 대신 이 지연도 함께 커진다
6. **복합 인덱스 없이 조회한다** — `(direction, status, txHash, updatedAt)` 인덱스를 만들지 않았다(계획서 §5). 미확정 건수가 극소수인 프로토타입 전제이고, 원장이 커지면 60초마다 풀스캔이 된다

### 작업자 조치 필요

`CHARGE_REMINT_AFTER_MINUTES` 는 **기본값이 없는 필수 값**이다. 로컬 `be/.env` 에 `CHARGE_REMINT_AFTER_MINUTES=30` 을 넣지 않으면 서버가 뜨지 않는다. `.env.example` 에 안내와 근거를 적어 두었다.

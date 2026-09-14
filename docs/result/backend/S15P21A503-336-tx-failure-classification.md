# [S15P21A503-336] 민팅 전송 실패 사유 분류 주석 정정 — 결과

| 항목 | 내용 |
|---|---|
| **티켓** | [S15P21A503-336](https://ssafy.atlassian.net/browse/S15P21A503-336) — `[BE] 민팅 전송 실패 사유 분류 주석 정정` |
| **계획서** | [S15P21A503-336-tx-failure-classification.md](../../plan/backend/S15P21A503-336-tx-failure-classification.md) |
| **브랜치** | `docs/S15P21A503-336-tx-failure-classification` |
| **관련** | [S15P21A503-303](https://ssafy.atlassian.net/browse/S15P21A503-303) (재민팅 복구 루틴) |

**한 줄 결과** — `FAIL_LEDGER_ON` 주석이 `NONCE_CONFLICT` 를 *"갔는지 알 수 없다"* 로 잘못 서술하고 있었다. 사유별 판정 근거를 정확히 다시 적었고, **코드 동작은 0줄 바뀌지 않았다.**

---

## §0 이 티켓은 원래 다른 일이었다

원래 범위는 *"전송 실패 시에도 `txHash` 를 확보해, 복구 루틴이 경과 시간 대신 영수증 조회로 판정하게 한다"* 였다. `-303` 을 끝내며 잔여 이중 지급 위험의 **근본 해결**로 등록한 것이다.

착수 전 필요성 검토에서 **그 해법이 성립하지 않는다**는 것이 드러났다(§2). 그래서 티켓을 새로 만들지 않고 **범위를 갈아끼웠다** — 남는 실질 산출물은 *"판정 근거를 정확히 적는 것"* 하나다.

> 이 문서의 주목적은 §2 를 보존하는 것이다. 같은 아이디어가 다시 나왔을 때 처음부터 다시 조사하지 않아도 되게 한다.

---

## §1 무엇이 틀렸었나

### 1-1. 문제의 문장

[`point-transactions.service.ts`](../../../be/src/modules/point-transactions/point-transactions.service.ts) 의 `FAIL_LEDGER_ON` JSDoc:

> 나머지 둘(`NONCE_CONFLICT` · `CHAIN_UNREACHABLE`)은 **갔는지 알 수 없다.**

`NONCE_CONFLICT` 에 대해 이 문장은 **사실이 아니다.**

### 1-2. 전송은 서명 전후로 갈린다

ethers v6 의 `contract.mint(to, amount)` 는 세 단계로 나뉜다.

```
populate  ── getTransactionCount · getFeeData · estimateGas   (전부 RPC 호출)
   │
sign      ── 로컬 서명. 여기서 비로소 txHash 가 존재한다
   │
broadcast ── eth_sendRawTransaction                            (RPC 호출)
```

[`rpc-admin-tx.adapter.ts`](../../../be/src/clients/chain/adapters/rpc-admin-tx.adapter.ts) 의 `mapEthersError` 가 매핑하는 네 사유를 이 단계에 대보면:

| 사유 | ethers 코드 | 터지는 자리 | 체인에 갔나 |
|---|---|---|---|
| `REVERTED` | (default 분기) | `estimateGas` — 서명 전 | 안 갔다 |
| `INSUFFICIENT_GAS_FUNDS` | `INSUFFICIENT_FUNDS` | 대개 `estimateGas` — 서명 전 | 안 갔다 |
| `NONCE_CONFLICT` | `NONCE_EXPIRED` · `REPLACEMENT_UNDERPRICED` | broadcast — **노드가 거절** | **안 갔다** |
| `CHAIN_UNREACHABLE` | `NETWORK_ERROR` · `SERVER_ERROR` · `TIMEOUT` | populate **또는** broadcast | **모른다** |

### 1-3. `NONCE_CONFLICT` 이 "안 갔다" 확정인 이유

`NONCE_EXPIRED`(*nonce too low*)와 `REPLACEMENT_UNDERPRICED` 는 `eth_sendRawTransaction` 에 대한 **노드의 에러 응답**이다. 응답을 받았다는 것은 두 가지를 동시에 뜻한다.

1. 노드와 통신이 성공했다 — 네트워크 불명이 아니다
2. 노드가 그 트랜잭션을 **명시적으로 거절했다** — 멤풀에 들어가지 않았다

같은 논스로 **우리가 앞서 보낸 트랜잭션**이 성공해서 `NONCE_EXPIRED` 가 날 수도 있지만, 그때 성공한 것은 다른 호출(예: `createEvent`)이고 **이번 민팅은 여전히 안 갔다.** `send()` 가 실패마다 `signer.reset()` 을 부르므로 다음 시도는 논스를 체인에서 다시 읽는다.

→ **`-303` 의 재민팅은 `NONCE_CONFLICT` 에 대해 이중 지급 위험이 0 이다.**

### 1-4. 🔴 그런데 분류는 바꾸지 않았다 — 기준이 "갔는가" 가 아니기 때문이다

*"안 갔다가 확정이면 `FAIL_LEDGER_ON` 에 넣어 `FAILED` 로 확정해야 하지 않나?"* — **아니다. 그러면 더 나빠진다.**

```
현재:   NONCE_CONFLICT → PAID 유지 → -303 이 재전송 → 사용자가 포인트를 받는다   ✅
바꾸면: NONCE_CONFLICT → FAILED 확정 → -303 이 안 집는다 → 결제했는데 못 받는다  ❌
```

`FAIL_LEDGER_ON` 의 실제 판단 기준은 *"안 갔는가"* 가 아니라 **"재전송할 가치가 있는가"** 다.

| 사유 | 다시 보내면 | 처리 |
|---|---|---|
| `REVERTED` | 또 revert 한다 | `FAILED` 확정 |
| `INSUFFICIENT_GAS_FUNDS` | 가스가 없는 동안 또 실패한다 | `FAILED` 확정 |
| `NONCE_CONFLICT` | 논스를 다시 읽어 성공한다 | `PAID` 유지 |
| `CHAIN_UNREACHABLE` | 성공할 수 있다 | `PAID` 유지 |

**분류 자체는 처음부터 옳았다. 그것을 설명하는 문장이 틀렸을 뿐이다.** 그래서 이 티켓은 집합을 건드리지 않았다.

---

## §2 원래 해법을 채택하지 않은 이유 — 보존용

*"전송 실패 시 `txHash` 를 확보해 조회로 판정한다"* 를 다시 검토하지 않아도 되도록 근거를 남긴다.

| # | 문제 |
|---|---|
| 1 | 네 사유 중 둘(`REVERTED`·`INSUFFICIENT_GAS_FUNDS`)은 **서명 전**에 터진다. `txHash` 를 남기고 싶어도 **존재하지 않는다** |
| 2 | `NONCE_CONFLICT` 은 `txHash` 가 있어도 쓸모없다 — 안 갔다는 것이 이미 확정이다(§1-3) |
| 3 | 🔴 **`getTransactionReceipt` 로는 구분이 안 된다.** "안 보냈다" 와 "보냈는데 아직 pending" 에 **똑같이 `null`** 을 준다. 우리가 가르려는 바로 그 두 경우다 |
| 4 | 🔴 `eth_getTransactionByHash` 를 써도 **공개 RPC 에서는 신뢰할 수 없다.** [`be/.env.example`](../../../be/.env.example) 의 Sepolia 엔드포인트(`ethereum-sepolia-rpc.publicnode.com`)는 로드밸런싱되는 공개 노드라, pending 조회가 그 트랜잭션을 본 적 없는 노드로 가면 `null` 이 온다 → "안 갔다" 로 오판 → **막으려던 이중 지급이 그대로 난다** |
| 5 | 비용도 작지 않다. `send()` 를 populate/sign/broadcast 로 분해해야 하는데 이 메서드는 `createEvent`·`settle`·`cancel` 과 **공유**한다. `AdminTxPort` 에는 조회 메서드가 아예 없고(`getTransactionReceipt` 는 `RelayerTxPort` 에만 있다) 포트·어댑터 둘·스펙의 fake 구현을 전부 늘려야 한다 |

**3 과 4 가 결정적이다.** 기계장치는 늘어나는데 보장은 생기지 않는다 — 근본 해결처럼 보였지만 실제로는 보장 없는 복잡도였다.

### 2-1. 그래서 남는 위험은 정확히 무엇인가

**`CHAIN_UNREACHABLE` 이 broadcast 단계에서 터진 경우 하나뿐이다.** populate 단계에서 끊겼으면 서명 전이라 안 간 것이고, broadcast 에서 응답을 못 받았으면 노드가 받았을 수도 있다. ethers 의 오류 코드로는 그 둘이 구분되지 않는다.

닫으려면 **로드밸런싱되지 않는 전용 RPC 엔드포인트**가 전제되어야 하고, 그건 코드가 아니라 인프라 결정이다.

### 2-2. 실제 발화 조건은 겹겹이다

- 기본 어댑터가 `mock` 이고, [`mock-admin-tx.adapter.ts`](../../../be/src/clients/chain/adapters/mock-admin-tx.adapter.ts) 는 `failNext()` 로 주입할 때만 실패한다 — **mock 에서는 `PAID` + `txHash` NULL 상태가 생기지 않는다**
- `rpc` 모드는 ADR-0003 대로 통합 검증·시연 전용이다
- 그 창 안에서 broadcast 타임아웃이 나고 + 노드가 실제로 받았고 + 그 트랜잭션이 30분 넘게 안 채굴되어야 사고가 성립한다

---

## §3 구조 — 무엇이 바뀌었나

```text
be/src/modules/point-transactions/point-transactions.service.ts   수정  FAIL_LEDGER_ON JSDoc 교체
docs/result/backend/S15P21A503-303-charge-remint-recovery.md      수정  §6 잔여 위험 ① 범위 한정
docs/plan/backend/S15P21A503-336-tx-failure-classification.md     신규  계획서
docs/result/backend/S15P21A503-336-tx-failure-classification.md   신규  본 문서
```

**코드 동작 0줄, 마이그레이션 0건, 테스트 0건 변경.**

### 3-1. `FAIL_LEDGER_ON` JSDoc

*"나머지 둘은 갔는지 알 수 없다"* 한 문장을 **사유별 표 두 개**로 바꿨다.

- 네 사유가 각각 어느 단계에서 터지는지 (§1-2)
- `NONCE_CONFLICT` 이 왜 "안 갔다" 확정인지 (§1-3)
- 그럼에도 `PAID` 로 두는 이유가 *"재전송할 가치가 있어서"* 라는 것 (§1-4)
- `txHash` 조회 판정을 왜 안 쓰는지 두 줄 (§2 의 3·4)

`docs/comment_convention.md` 에 맞춰 **티켓 번호를 넣지 않았고**, 구현 실패 일화가 아니라 현재 코드가 지켜야 하는 규칙으로 썼다.

### 3-2. `-303` 결과 문서 §6

잔여 위험 ①에 인용 블록을 붙여, 그 위험이 **`CHAIN_UNREACHABLE` 의 broadcast 단계 하나로 한정**된다는 것과 원래 후속 해법을 채택하지 않은 이유를 적고 이 문서로 링크했다.

---

## §4 검증 결과

### 4-1. 동작 불변을 diff 로 증명했다

계획서는 *"테스트 건수가 `-303` 직후와 같은지"* 로 검증하려 했는데, **그 기준을 쓸 수 없었다.** `develop` 이 그 사이 크게 움직여(`-191`·`-196`·`-330` 등) 단위 테스트가 590 → 635 로 늘었기 때문이다. 건수 비교로는 내 변경의 영향을 가려낼 수 없다.

대신 **diff 자체를 검증했다.** `.ts` 변경분에서 주석(`*`) 이외의 줄을 걸러 보면 아무것도 남지 않는다.

```powershell
git diff -- be/src/modules/point-transactions/point-transactions.service.ts |
  Select-String "^[+-]" | Select-String -NotMatch "^[+-]{3}|^[+-]\s*\*|^[+-]\s*/\*\*"
# → 출력 없음
```

JSDoc 블록 안에서만 바뀌었으므로 런타임에 도달하는 변경이 **없다.** 건수 비교보다 강한 근거다.

### 4-2. 실행한 검증

| 항목 | 명령 | 결과 |
|---|---|---|
| 단위 | `pnpm --filter be test` | ✅ 33 suites / **635 passed** |
| e2e·통합 | `pnpm --filter be test:e2e` | ✅ 27 passed, 2 skipped / **455 passed**, 19 skipped, 6 todo |
| 린트 | `pnpm lint` | ✅ |
| 타입체크 | `pnpm typecheck` | ✅ (be · fe · contracts · shared) |

`.ts` 파일을 건드렸으므로 `-312`·`-313` 과 달리 린트·타입체크가 실행 대상이다.

### 4-3. ⚠️ `@app/shared` 재빌드가 필요했다 — 다른 사람도 밟는다

첫 실행에서 `claims.service.spec.ts` 가 **스위트 단위로 실패**했다.

```
TypeError: Cannot read properties of undefined (reading 'Claim')
  at modules/claims/claim-signature.ts:56  →  CLAIM_EIP712_TYPES.Claim
```

`develop` 이 `@app/shared` 에 `CLAIM_EIP712_TYPES` 를 추가했는데 로컬 `packages/shared/dist` 가 그 전 산출물이어서 `undefined` 가 들어온 것이다. **이 티켓의 변경과 무관한 환경 문제**이며, `pnpm --filter @app/shared build` 로 해소된다.

`pnpm install` 이 자동으로 shared 를 빌드하지 않으므로, **`develop` 을 당긴 뒤 테스트가 이 모양으로 깨지면 먼저 shared 를 빌드한다.** 이 세션에서 두 번째로 겪었다.

---

## §5 아직 안 끝난 것 / 남은 위험

### 5-1. `CHAIN_UNREACHABLE` 의 broadcast 단계 사고는 열려 있다

이 티켓은 그 위험을 **정확히 서술할 뿐 닫지 않는다.** 닫으려면 전용 RPC 엔드포인트가 필요하고 그건 인프라 결정이다(§2-1). 프로토타입 범위에서는 발화 조건이 겹겹이라(§2-2) 감수한다.

### 5-2. `INSUFFICIENT_GAS_FUNDS` 의 단계 판정은 단정하지 않았다

가스비 부족이 `estimateGas` 에서 나는지 `eth_sendRawTransaction` 에서 나는지는 노드 구현에 따라 갈릴 수 있다. 주석에 *"대개"* 로 적었다. 만약 broadcast 단계에서 나는 노드가 있다면 그 경우 `FAILED` 확정이 과할 수 있는데, 실제로는 가스가 없으면 서명된 트랜잭션도 노드가 받지 않으므로 결론은 같다.

### 5-3. 주석이 길어졌다

`FAIL_LEDGER_ON` JSDoc 이 표 두 개를 포함해 60줄 가까이 된다. 판단 근거를 코드 옆에 두는 것이 이 저장소의 스타일이지만, 더 늘어나면 ADR 로 옮기는 편이 낫다.

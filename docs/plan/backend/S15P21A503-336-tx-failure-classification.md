# [S15P21A503-336] 민팅 전송 실패 사유 분류 주석 정정 — 계획서

| 항목 | 내용 |
|---|---|
| **티켓** | [S15P21A503-336](https://ssafy.atlassian.net/browse/S15P21A503-336) — `[BE] 민팅 전송 실패 사유 분류 주석 정정` |
| **상위 에픽** | [S15P21A503-92](https://ssafy.atlassian.net/browse/S15P21A503-92) `[DEV] 1.0 사용자가 포인트를 충전한다. (모킹 PG)` |
| **관련** | `relates to` [S15P21A503-303](https://ssafy.atlassian.net/browse/S15P21A503-303) (재민팅 복구 루틴, 완료) · `implements` [S15P21A503-269](https://ssafy.atlassian.net/browse/S15P21A503-269) |
| **브랜치** | `docs/S15P21A503-336-tx-failure-classification` (`develop` 기준) |
| **담당** | 이예준 · **우선순위** Medium · **SP** 1 |

**완료 기준 (티켓 명시)**

1. `FAIL_LEDGER_ON` 주석이 사유별 판정 근거를 정확히 서술한다
2. `-303` 결과 문서의 잔여 위험이 `CHAIN_UNREACHABLE` 의 broadcast 단계로 한정된다
3. **동작 변경이 없다** (테스트 결과가 그대로다)

> **이 티켓은 로직을 바꾸지 않는다.** 주석과 문서만 고친다. 코드 동작이 한 줄이라도 바뀌면 범위를 벗어난 것이다.

---

## 0. 이 티켓은 원래 다른 일이었다

원래 범위는 *"전송 실패 시에도 txHash 를 확보해, 복구 루틴이 경과 시간 대신 영수증 조회로 판정하게 한다"* 였다. `-303` 을 끝내며 잔여 위험(Q2-다)의 근본 해결로 등록한 것이다.

착수 전 필요성 검토에서 **그 해법이 성립하지 않는다**는 것이 드러나(2번) 범위를 교체했다. 남는 실질 산출물은 *"판정 근거를 정확히 적는 것"* 하나다.

---

## 1. 왜 이 작업이 필요한가

[`point-transactions.service.ts`](../../../be/src/modules/point-transactions/point-transactions.service.ts) 의 `FAIL_LEDGER_ON` JSDoc 이 이렇게 적혀 있다.

> 나머지 둘(`NONCE_CONFLICT` · `CHAIN_UNREACHABLE`)은 **갔는지 알 수 없다.**

**`NONCE_CONFLICT` 에 대해서는 이 문장이 틀렸다**(2-2). 틀린 서술이 남아 있으면:

- 재민팅이 실제보다 위험해 보인다 — `-303` 결과 문서의 잔여 위험이 실제보다 넓게 적혀 있다
- **그 서술을 근거로 잘못된 작업이 만들어진다.** 실제로 이 티켓이 그렇게 태어났다

주석이 사실과 다른 것은 코드가 틀린 것과 같은 종류의 결함이다 — 다음 사람이 그 위에서 판단한다.

---

## 2. 조사 결과

### 2-1. 전송 실패는 서명 전후로 갈린다

ethers v6 의 `contract.mint(to, amount)` 는 내부적으로 세 단계다.

```
populate  ── getTransactionCount · getFeeData · estimateGas   (전부 RPC 호출)
   │
sign      ── 로컬 서명. **여기서 비로소 txHash 가 존재한다**
   │
broadcast ── eth_sendRawTransaction                            (RPC 호출)
```

[`rpc-admin-tx.adapter.ts:69-92`](../../../be/src/clients/chain/adapters/rpc-admin-tx.adapter.ts#L69-L92) 의 `mapEthersError` 매핑을 이 단계에 대보면:

| 사유 | 어느 단계 | txHash | 체인에 갔을 수 있나 | 현재 원장 처리 |
|---|---|---|---|---|
| `REVERTED` (default 분기) | `estimateGas` — **서명 전** | 없음 | 없음 | `FAILED` 확정 |
| `INSUFFICIENT_GAS_FUNDS` | 대개 `estimateGas` — **서명 전** | 없음 | 없음 | `FAILED` 확정 |
| `NONCE_CONFLICT` | broadcast — **노드가 거절** | 있음 | **없음** (2-2) | `PAID` 유지 |
| `CHAIN_UNREACHABLE` | populate **또는** broadcast | 갈린다 | **broadcast 단계에서만** | `PAID` 유지 |

### 2-2. `NONCE_CONFLICT` 은 "안 갔다"가 확정이다

`NONCE_EXPIRED`(*"nonce too low"*)와 `REPLACEMENT_UNDERPRICED` 는 **`eth_sendRawTransaction` 에 대한 노드의 에러 응답**이다. 에러 응답을 받았다는 것은 두 가지를 동시에 뜻한다.

1. 노드와 통신이 성공했다 (네트워크 불명이 아니다)
2. 노드가 그 트랜잭션을 **명시적으로 거절했다** — mempool 에 들어가지 않았다

`NONCE_EXPIRED` 는 그 논스가 이미 소비됐다는 뜻이고, `REPLACEMENT_UNDERPRICED` 는 같은 논스의 pending 트랜잭션이 있는데 우리 것이 더 싸서 거절됐다는 뜻이다. 어느 쪽이든 **이번 민팅은 체인에 없다.**

> 한 가지 확인: 같은 논스로 **우리가 이전에 보낸 트랜잭션**이 성공해서 `NONCE_EXPIRED` 가 날 수 있다. 그 경우에도 성공한 것은 다른 호출(예: `createEvent`)이고 **이번 민팅은 여전히 안 갔다.** `send()` 가 실패 때마다 `signer.reset()` 을 부르므로 논스는 체인에서 다시 읽힌다.

**따라서 `-303` 의 재민팅은 `NONCE_CONFLICT` 에 대해 이중 지급 위험이 0 이다.**

### 2-3. 동작은 바꾸지 않는다 — `PAID` 유지가 맞다

*"안 갔다"가 확정이면 `FAIL_LEDGER_ON` 에 넣어 `FAILED` 로 확정해야 하지 않나?* — **아니다. 그러면 더 나빠진다.**

```
현재:  NONCE_CONFLICT → PAID 유지 → -303 이 재전송 → 사용자가 포인트를 받는다   ✅
바꾸면: NONCE_CONFLICT → FAILED 확정 → -303 이 안 집는다 → 결제했는데 못 받는다  ❌
```

`FAIL_LEDGER_ON` 의 판단 기준은 *"안 갔는가"* 가 아니라 **"재전송할 가치가 있는가"** 다. `REVERTED` 는 다시 보내도 또 revert 하므로 확정이 맞고, `NONCE_CONFLICT` 는 다시 보내면 성공하므로 `PAID` 유지가 맞다.

→ **주석이 그 판단 기준을 잘못 설명하고 있었을 뿐, 분류 자체는 옳다.** 고칠 것은 설명이다.

### 2-4. 원래 해법(txHash + 영수증 조회)이 성립하지 않는 이유 — 기록해 둔다

같은 판단이 다시 열리지 않도록 근거를 남긴다.

| # | 문제 |
|---|---|
| 1 | 4개 사유 중 둘(`REVERTED`·`INSUFFICIENT_GAS_FUNDS`)은 **서명 전**에 터져 txHash 가 존재할 수 없다 |
| 2 | `NONCE_CONFLICT` 은 txHash 가 있어도 쓸모없다 — 안 갔다는 것이 이미 확정이다 (2-2) |
| 3 | 🔴 **`getTransactionReceipt` 로는 구분이 안 된다.** "안 보냈다"와 "보냈는데 pending"에 똑같이 `null` 을 준다 — 우리가 가르려는 바로 그 두 경우다 |
| 4 | 🔴 `eth_getTransactionByHash` 를 써도 **공개 RPC 에서는 신뢰할 수 없다.** [`.env.example`](../../../be/.env.example) 의 Sepolia 엔드포인트는 로드밸런싱되는 공개 노드라, pending 조회가 그 트랜잭션을 본 적 없는 노드로 가면 `null` 이 온다 → "안 갔다"로 오판 → **막으려던 이중 지급이 그대로 난다** |
| 5 | 비용도 크다. `send()` 를 populate/sign/broadcast 로 분해해야 하는데 `createEvent`·`settle`·`cancel` 과 **공유하는 메서드**다. `AdminTxPort` 에 조회 메서드가 없어(`getTransactionReceipt` 는 `RelayerTxPort` 에만 있다) 포트·어댑터 둘·스펙의 fake 구현을 전부 늘려야 한다 |

3·4 가 결정적이다. **기계장치는 늘어나는데 보장은 생기지 않는다.**

### 2-5. 발화 조건

기본 어댑터는 `mock` 이고 [`mock-admin-tx.adapter.ts`](../../../be/src/clients/chain/adapters/mock-admin-tx.adapter.ts) 는 `failNext()` 로 주입할 때만 실패한다 — **mock 에서는 `PAID` + `txHash` NULL 상태가 생기지 않는다.** `rpc` 모드는 ADR-0003 대로 통합 검증·시연 전용이다.

---

## 3. 무엇을 할 것인가

```text
be/src/modules/point-transactions/point-transactions.service.ts   [수정] FAIL_LEDGER_ON JSDoc
docs/result/backend/S15P21A503-303-charge-remint-recovery.md      [수정] §6 잔여 위험 ①
docs/result/backend/S15P21A503-336-tx-failure-classification.md   [신규] 결과 문서
```

### 3-1. `FAIL_LEDGER_ON` JSDoc

지금 문장(*"나머지 둘은 갔는지 알 수 없다"*)을 **사유별 표**로 바꾼다. 담을 것:

- 네 사유가 각각 어느 단계에서 터지는지 (2-1)
- `NONCE_CONFLICT` 이 왜 "안 갔다" 확정인지 (2-2)
- 그럼에도 `PAID` 로 두는 이유는 *"재전송할 가치가 있어서"* 라는 것 (2-3)

주석 컨벤션에 맞춘다 — **티켓 번호를 넣지 않고**, 구현 실패 일화가 아니라 현재 코드가 지켜야 하는 규칙으로 쓴다.

### 3-2. `-303` 결과 문서 §6 잔여 위험 ①

현재: *"멤풀 지연 트랜잭션과의 경합 — 임계값 30분 뒤에 원래 트랜잭션이 채굴되면…"*

고칠 것:
- 이 위험이 **`CHAIN_UNREACHABLE` 이 broadcast 단계에서 터진 경우로 한정**된다는 것
- 후속 티켓 링크 옆에 **그 후속(txHash 확보)이 왜 답이 아닌지**(2-4) 한 줄

### 3-3. 결과 문서

`-336` 의 결론과 근거. **2-4 를 온전히 담는 것이 이 문서의 주목적**이다 — 같은 아이디어가 다시 나왔을 때 참조할 곳이 있어야 한다.

---

## 4. 검증

```text
1. 동작 변경 0줄 확인 → pnpm --filter be test 가 590 passed 그대로인가
   (주석만 고치므로 숫자가 바뀌면 실수한 것이다)
2. 주석이 comment_convention 을 지키는가 — 티켓 번호 없음, 코드 번역 아님
3. 인용한 파일·행이 실제와 일치하는가
```

> ⚠️ **1번 기준은 실제로 쓸 수 없었다.** `develop` 이 그 사이 움직여(`-191`·`-196`·`-330`) 단위
> 테스트가 590 → 635 로 늘었기 때문이다. 건수 비교로는 내 변경의 영향을 가려낼 수 없으므로,
> **`.ts` diff 에 주석 이외의 줄이 없다는 것**을 대신 확인했다 — 결과 문서 §4-1 참고.
> 건수 비교보다 강한 근거다.

`pnpm lint` · `pnpm typecheck` 는 **실행한다** — `.ts` 파일을 건드리므로 `-312`·`-313` 과 달리 대상이다. MR 직전 각각 한 번.

---

## 5. 하지 않을 것

- **`FAIL_LEDGER_ON` 집합 변경** — 2-3 에서 확인했듯 현재 분류가 옳다. 주석만 고친다
- **전송 경로 분해 (원래 범위)** — 2-4
- **`AdminTxPort` 확장** — 조회 메서드를 추가하지 않는다
- **`-303` 의 로직·테스트** — 결과 문서 §6 한 항목만 손댄다
- **`mapEthersError` 수정** — 매핑 자체는 맞다

---

## 6. 열린 질문

없다. 필요성 검토에서 방향이 정해졌고, 남은 것은 사실을 정확히 적는 일이다.

---

## 7. 남은 위험

- **`CHAIN_UNREACHABLE` 의 broadcast 단계 사고는 여전히 열려 있다.** 이 티켓은 그것을 **정확히 서술할 뿐 닫지 않는다.** 닫으려면 전용 RPC 엔드포인트(로드밸런싱 없는)가 전제되어야 하고, 그건 인프라 결정이다
- **`estimateGas` 단계 판정이 ethers 버전에 의존한다.** `INSUFFICIENT_FUNDS` 가 어느 단계에서 나오는지는 노드 구현에 따라 갈릴 수 있다. 주석에 *"대개"* 로 적고 단정하지 않는다

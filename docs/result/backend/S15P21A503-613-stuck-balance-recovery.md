# S15P21A503-613 결과 — 전송 실패로 묶인 잔액의 회수 대기 시간 단축

| | |
|---|---|
| **티켓** | [S15P21A503-613](https://ssafy.atlassian.net/browse/S15P21A503-613) |
| **브랜치** | `feature/S15P21A503-613-stuck-balance-recovery` (base `develop` = `9bb76ea9`) |
| **계획서** | [`docs/plan/backend/S15P21A503-613-stuck-balance-recovery.md`](../../plan/backend/S15P21A503-613-stuck-balance-recovery.md) |
| **한 줄 결과** | **범위를 다시 재 보니 절반은 이미 다른 티켓이 해결했다.** 남은 절반 — *사용자가 회수 시점을 아는 것* — 을 인출 조회 응답의 `recoverBy` 필드 하나로 채웠다. |

---

## §0 개념 정리 — 이 문서에 계속 나오는 말

처음 보는 사람을 위해 먼저 잡고 간다.

| 말 | 뜻 |
|---|---|
| **인출(Withdraw)** | 서비스 안의 포인트를 지갑의 토큰으로 바꿔 빼 가는 것. 온체인 **소각(burn)** 이 확정돼야 끝난다 |
| **예약(reserved)** | 인출을 접수하면 그 금액을 **쓰지 못하게 잠가 둔다.** 총 잔액은 그대로인데 *쓸 수 있는* 잔액만 준다 |
| **`deadline`** | 사용자가 지갑으로 서명할 때 함께 서명한 **만료 시각**(접수 시점 + 600초). 이걸 넘기면 컨트랙트가 그 서명을 거절한다 |
| **배출기(drain)** | `drainQueuedWithdrawals`. 3초마다 돌면서 *아직 체인에 안 보낸* 인출을 집어 보내거나, 마감이 지났으면 **예약을 풀어 준다** |
| **`txHash` 가 `null`** | "안 보냈다" 가 아니라 **"보냈는지 모른다"** 일 수 있다. 이 구분이 이 티켓 전체의 축이다 |

---

## 1. 🔴 이 티켓의 주된 산출물은 코드가 아니라 **범위 재측정**이다

티켓 본문이 직접 그렇게 지시했다.

> 🔴 S15P21A503-608 과 같은 사건의 앞뒤다. … **608 을 먼저 하고 남는 범위를 다시 재는 것이 낫다**

608 은 머지됐다. 재 보니 **전제가 두 번 바뀌었고 방향이 서로 반대였다.**

### 1-1. ❌ 608 은 이 문제를 줄이지 않았다

608 의 결과 문서가 스스로 그렇게 적어 두었다:

> 🔴 **이 티켓은 "잔액 잠김" 을 줄이지 않는다.** … **613 과의 `blocks` 링크는 사실상 성립하지 않는다**

608 은 RPC 429 를 `RATE_LIMITED` 로 **분류만** 했고, 어느 복구 판정에도 넣지 않았다.
게이트웨이가 요청을 노드에 넘긴 **뒤에도** 429 를 줄 수 있어서, 429 를 *"확실히 안 갔다"* 로
보고 예약을 풀면 **이중 지급**이 되기 때문이다.

다만 608 이 재시도 대기를 실제 백오프로 고쳤으므로, **애초에 이 상황에 빠지는 빈도**는 줄었다.

### 1-2. ✅ 그런데 인출 경로는 609/693 이 이미 해결했다

609 가 인출 전송을 큐 방식으로 바꾸면서 만든 배출기가 이 티켓의 사례를 덮는다.

```text
접수 ──▶ deadline = 접수 + 600초 (SIGNATURE_TTL_SECONDS)
          │
          ├─ drainQueuedWithdrawals   3초마다
          │    REQUESTED + txHash NULL 인 줄을 집어
          │      마감 지났나? ──▶ restore() 로 예약 즉시 해제   ◀── 최대 ~10분
          │      아니면       ──▶ 전송 재시도
          │
          └─ recoverStrandedWithdrawals   60초마다, updatedAt > 30분
               isNonceUsed 로 체인에 물어본 뒤 restore       ◀── 배출기가 죽었을 때의 최후 보루
```

**티켓이 든 실제 사례(인출 id 6, `txHash` NULL, 30분 대기)는 이제 최대 ~10분이다.**

### 1-3. 🔴 충전 경로에는 애초에 "잠긴 돈" 이 없다

티켓은 인출과 충전을 함께 묶었는데, 둘은 성질이 반대다.

| | 인출 | 충전 |
|---|---|---|
| 접수 시 | `hardReserved` 로 **묶인다** | `softBalance` 로 **선지급받는다** |
| 전송이 지연되는 동안 | 그 돈을 못 쓴다 | **이미 그 포인트로 베팅할 수 있다** |
| 지연의 실제 제약 | 인출이 늦어진다 | Hard 전환(= 다시 인출)만 잠시 안 된다 |

그래서 `CHARGE_REMINT_AFTER_MINUTES` 를 줄이는 것은 *"잠긴 돈을 푸는 일"* 이 아니다.
오히려 **아직 멤풀에 살아 있는 민팅을 실패로 성급히 단정**해 이중 민팅 위험만 키운다.

### 1-4. 그래서 남은 범위 — 완료 기준 ② 하나

| 완료 기준 | 상태 | 이 티켓이 한 일 |
|---|---|---|
| ① 전송 실패 확실 건을 임계 전에 판별 | **이미 충족** — 인출은 609(10분), 충전은 잠김 자체가 없음 | 코드에 근거를 주석으로 고정 |
| ② **사용자가 잠긴 금액과 회수 예정을 안다** | ❌ **비어 있었다** | **`recoverBy` 필드 신설** |

---

## 2. 구조 — 무엇이 어디에 생겼나

바뀐 파일은 둘, 테스트가 둘이다. **새 엔드포인트도 새 컬럼도 없다.**

```text
be/src/modules/point-transactions/
├── dto/my-withdrawals.response.dto.ts   MyWithdrawalItemDto 에 recoverBy 추가
└── withdrawals.service.ts               WITHDRAWAL_SELECT 에 deadline 추가
                                         recoverBy() 판정 함수 신설
                                         toWithdrawalItem() 이 그것을 싣는다
be/
├── src/.../withdrawals.service.spec.ts  단위 2건
└── test/withdrawal.e2e-spec.ts          e2e 1건 + 목록 단언 1줄
```

응답이 나가는 자리는 **두 곳인데 변환기는 하나**다.

```text
GET /users/{userId}/withdrawals       ──┐
                                        ├──▶ toWithdrawalItem(row) ──▶ MyWithdrawalItemDto
GET /users/{userId}/withdrawals/{id}  ──┘
```

목록과 단건이 같은 DTO·같은 `select`·같은 변환기를 쓰도록 이미 설계돼 있었다(199).
그래서 **한 함수만 고치면 양쪽에 동시에 실린다** — 이 티켓이 SP 1 로 끝난 이유다.

---

## 3. 코드 — 무엇을 왜 그렇게 썼나

### 3-1. `recoverBy()` — 판정은 한 곳에서만

```ts
function recoverBy(row: {
  status: string;
  txHash: string | null;
  deadline: Date | null;
}): string | null {
  if (row.status !== REQUESTED || row.txHash !== null) return null;
  return row.deadline?.toISOString() ?? null;
}
```

세 조각이 각각 이유가 있다.

**① `status !== REQUESTED` → `null`**
`COMPLETED` · `FAILED` 는 이미 종결됐다. 풀 예약이 없으니 회수할 것도 없다.

**② `txHash !== null` → `null`**
🔴 **이게 핵심이다.** 체인에 나간 줄은 배출기가 아예 집지 않는다. 소각이 성사됐는지는
논스 판정(`isNonceUsed`)이 정하고, 그 답은 체인에 물어봐야 나온다 — **예정 시각을 말할 수 없다.**
여기서 마감 시각을 주면 *"그때 돈이 돌아온다"* 는 **거짓말**이 된다.

**③ `deadline` 이 `null` → `null`**
서명 재료가 없는 줄은 배출기가 `인출 배출 불가` 로 걸러 내고 지나간다. 자동 회수가
일어나지 않는 줄이므로 **없는 시각을 지어내지 않는다.**

### 3-2. 왜 30분이 아니라 마감(10분)인가

`WITHDRAW_RECOVER_AFTER_MINUTES`(30분)는 **배출기가 죽어 있을 때의 안전망**이다.
정상 상황에서 `txHash` NULL 인 줄은 그 임계에 닿기 전에 배출기가 마감으로 정리한다.

```text
30분을 안내하면 → 실제보다 3배 비관적인 값을 사용자에게 말하게 된다
```

### 3-3. `WITHDRAWAL_SELECT` 에 `deadline: true`

```ts
  failReason: true,
  // 회수 예정 시각(`recoverBy`)의 재료다 (S15P21A503-613). 접수 때만 채워지므로
  // 충전 줄이나 옛 줄에서는 NULL 일 수 있다.
  deadline: true,
```

🔴 **빠뜨리면 조용히 `null` 이 된다.** 타입은 통과하고 테스트도 (모의 행에 `deadline` 을
넣어 두면) 통과한다. 그래서 단위 테스트가 **`select` 에 `deadline: true` 가 들어갔는지를
직접 단언한다** — 이게 없으면 이 실수를 아무도 못 잡는다.

### 3-4. 컨트롤러는 건드리지 않았다

컨트롤러는 `@ApiEnvelope(MyWithdrawalItemDto, …)` 로 DTO **클래스**를 가리킬 뿐이다.
필드 설명을 컨트롤러에도 쓰면 두 곳이 갈라진다.

---

## 4. 검증 결과

### 4-1. TDD — RED 를 실제로 봤다

```text
$ npx jest src/modules/point-transactions/withdrawals.service.spec.ts -t "S15P21A503-613"

● 🔴 아직 안 나간 인출은 회수 예정 시각을 준다 (S15P21A503-613)
    Expected: "2026-09-07T08:51:12.482Z"
    Received: undefined
● 🔴 이미 보낸 건과 끝난 건은 회수 대상이 아니다 (S15P21A503-613)
    Received: undefined

Tests: 2 failed, 34 skipped, 36 total
```

필드가 없어서 실패했다 — 오타나 설정 문제가 아니다. 구현 후 36건 전부 통과.

### 4-2. 변이 검사 — 테스트가 진짜인지 확인했다

`recoverBy()` 에서 `|| row.txHash !== null` 을 **지웠다.**

```text
● 🔴 이미 보낸 건과 끝난 건은 회수 대상이 아니다 (S15P21A503-613)
Tests: 1 failed, 35 passed, 36 total
```

정확히 1건이 잡혔다. 되돌렸다.

### 4-3. 전체 테스트

| 명령 | 결과 |
|---|---|
| `npx jest` (단위) | ✅ **68 suites · 1415 tests** 전부 통과 |
| `npx jest --config test/jest-e2e.json` (전체 e2e) | ✅ **46 suites · 899 tests** 통과, 실패 0 |
| `npx jest --config test/jest-e2e.json test/withdrawal.e2e-spec.ts` | ✅ **31 tests** 통과 |
| `pnpm lint` | ✅ 통과 (be · @app/shared · fe) |
| `pnpm typecheck` | ✅ 통과 (be · fe · contracts · shared) |

⚠️ **실행하지 못한 검증**: e2e 51개 스펙 중 **5개를 건너뛰었다.** `CHAIN_E2E_*` 환경변수가
없어 `rpc-chain` · `rpc-claim` · `rpc-withdrawal` 등 실어댑터 스펙이 스킵된다 — 원래
그렇게 동작하는 것이고 이 티켓이 만든 상태가 아니다. 이 티켓의 변경은 조회 응답 한 필드라
체인 경계를 타지 않는다.

🔴 **`pnpm lint` 를 두 번 돌렸다.** 첫 실행에서 내가 쓴 테스트가
`@typescript-eslint/no-unsafe-assignment` 에 걸렸다 — 중첩한 `expect.objectContaining` 이
`any` 를 낳는다. 단언을 `mock.calls` 에서 직접 꺼내 타입을 붙이는 방식으로 바꾸고,
**그 단언이 여전히 `select` 누락을 잡는지 변이로 다시 확인한 뒤**(§4-2 와 같은 방법,
`deadline: true` 를 지우자 정확히 1건 실패) 재실행해 통과시켰다.

### 4-4. 계획서 검증 항목 대조

| # | 시나리오 | 어디서 | 결과 |
|---|---|---|---|
| 1 | `REQUESTED` + `txHash` NULL → `recoverBy` = 마감 | 단위 · e2e | ✅ |
| 2 | `REQUESTED` + `txHash` 있음 → `null` | 단위 | ✅ |
| 3 | `COMPLETED` / `FAILED` → `null` | 단위 · e2e | ✅ |
| 4 | 목록·단건이 같은 값을 준다 | e2e 양쪽 | ✅ |
| 5 | `select` 에 `deadline` 이 실제로 들어간다 | 단위 | ✅ |
| 6 | 접수 → 확정 전이에서 값이 사라진다 | e2e | ✅ |

---

## 5. Jira 정리

**608↔613 링크는 애초에 없었다.** 계획서는 608 결과 문서의 권고(*"`blocks` 를 `relates to` 로
바꿔라"*)를 따르려 했는데, 실제 이슈를 열어 보니 **두 티켓 사이에 링크 자체가 존재하지 않는다**
— `blocks` 는 613 티켓 *설명 본문*에 쓰인 말이었지 링크가 아니었다.

대신 **범위를 실제로 줄인 티켓과의 관계를 남겼다**: `S15P21A503-609` ↔ `S15P21A503-613`
(`relates to`). 이 링크가 없으면 *"613 이 왜 SP 3 짜리에서 필드 하나로 줄었나"* 를
나중에 아무도 되짚을 수 없다.

---

## 6. 하지 않은 것

| 제외 | 이유 |
|---|---|
| `WITHDRAW_RECOVER_AFTER_MINUTES` 단축 | 배출기가 이미 마감(10분)에 정리한다. 줄여도 실익이 없고, 안전망만 얇아진다 |
| `CHARGE_REMINT_AFTER_MINUTES` 단축 | §1-3 — 잠긴 돈이 없다. 줄이면 이중 민팅 위험만 커진다 |
| FE 화면 | 다른 파트다. `recoverBy` 를 주는 것까지가 BE 몫이다 |
| 502 응답 본문 변경 | 오류 시점에는 그 인출의 DB 상태를 특정할 수 없다. 조회 API 가 정본 자리다 |

---

## 7. 남은 위험

- 🔴 **`txHash` 가 있는 줄은 여전히 회수 예정을 말할 수 없다.** `recoverBy` 가 `null` 이고,
  화면은 *"언제 풀리는지 모른다"* 를 그대로 보여주게 된다. 이 줄들은 30분 복구 루틴이
  논스를 물어봐야 결말이 나는데, **그 시각은 예측 대상이 아니라 판정 대상**이다.
  예정 시각을 지어내지 않는 쪽을 택했다.
- 🟡 **`recoverBy` 는 초 단위 약속이 아니다.** 배출기 주기(`WITHDRAW_SEND_POLL_MS`, 기본 3초)
  만큼 늦을 수 있다. DTO 설명에 *"수 초 안에"* 로 적었다.
- 🟡 **FE 가 이 필드를 쓰지 않으면 완료 기준 ② 는 사용자에게 도달하지 않는다.** BE 는
  값을 줄 뿐이고, *"N분 뒤 자동으로 돌아옵니다"* 를 실제로 말하는 것은 화면이다.
- 🟡 **`MyWithdrawalItemDto` 가 `null` 을 두 가지 뜻으로 쓴다** — "회수 대상 아님"(대부분)과
  "서명 재료가 깨져 자동 회수가 안 일어남"(§3-1 ③). 후자는 정상 흐름에 나오지 않지만
  구분이 필요해지면 필드를 나눠야 한다.

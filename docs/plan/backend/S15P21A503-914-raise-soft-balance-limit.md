# S15P21A503-914 — Soft 총액 상한을 100만으로 상향 (계획서)

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-914](https://ssafy.atlassian.net/browse/S15P21A503-914) |
| 제목 | [블록체인] SOFT_LIMIT_EXCEED 기준을 100만으로 상향 |
| 유형 · 라벨 | 작업 · `BE` |
| 브랜치 | `feature/S15P21A503-914-raise-soft-balance-limit` (from `develop`) |
| 담당 | 이정태 |
| 상위 에픽 | 없음 (에픽 미연결 티켓) |
| 완료 기준 | **1,000,000까지 허용되고 초과 값은 기존 정책대로 제한된다** |

> ⚠️ 제목은 `[블록체인]` 이지만 라벨은 `BE` 이고, 바꿀 코드는 **전부 `be/` 와 `packages/shared`** 다.
> 컨트랙트(`contracts/`)에는 이 상수가 없다. 그래서 계획서·결과 문서를 `backend` 폴더에 둔다.

> ⚠️ 티켓이 적은 이름은 `SOFT_LIMIT_EXCEED` 지만, 코드의 실제 식별자는 **`SOFT_LIMIT_EXCEEDED`** 다
> ([`be/src/balance/ledger.ts:315`](../../../be/src/balance/ledger.ts)). 아래에서는 실제 이름을 쓴다.

---

## 1. 왜 이 작업이 필요한가

`SOFT_LIMIT_EXCEEDED` 는 **Soft 총액 상한**(`SOFT_BALANCE_MAX_PER_USER`, 기본 `100,000`)을 넘는
선지급을 거절할 때 나오는 사유다. Soft 는 *결제 검증은 끝났지만 체인 최종 확정 전인 포인트* 라
상한이 곧 **체인 장애 시 회수해야 할 손실의 상한**이다 (정책 §5-3).

시연·데모 환경에서 이 값이 실제로 걸린다. 이미 같은 이유로 **일일 충전 한도는
S15P21A503-908 에서 사실상 무제한(1조)으로 풀렸다.** 남은 병목이 Soft 총액 상한과 건당 상한이다.

거절의 대가가 크다는 점도 이유다. 결제는 **이미 승인된 뒤** API 가 호출되므로 한도에 걸려도
요청을 되돌릴 수 없다 — `FAILED` + `failReason = 'REFUND_REQUIRED: SOFT_LIMIT_EXCEEDED …'` 로
남고 **사람이 환불**해야 한다. 데모 중에 이게 나면 수습이 안 된다.

---

## 2. 현재 상태

### 2-1. 한도 네 개가 서로 맞물려 있다

| 한도 | 현재값 | 출처 | 세는 대상 |
|---|---|---|---|
| **Soft 총액 상한** | `100,000` | `SOFT_BALANCE_MAX_PER_USER` (env, 기본값) | 지금 미확정인 Soft 총액. 확정되면 풀린다 |
| 미확정 건수 상한 | `5` | `SOFT_PENDING_MAX_COUNT` (env, 기본값) | `PAID` 상태 충전 **건수** |
| 일일 충전 한도 | `1조` | `DAILY_CHARGE_MAX_PER_USER` (env, 기본값) | 하루 누적 금액. **사실상 무제한** (908) |
| **1회 충전 상한** | `100,000` | `CHARGE_AMOUNT_MAX` (공유 상수) | 요청 한 건의 `amount` |

판정은 [`ledger.ts`](../../../be/src/balance/ledger.ts) 의 `grantSoft` 한 문장이 하고,
값은 [`point-transactions.service.ts`](../../../be/src/modules/point-transactions/point-transactions.service.ts)
의 `softGrantLimits()` 가 `ConfigService` 에서 읽어 넘긴다.

### 2-2. 🔴 Soft 총액 상한만 올리면 그 한도는 **도달 불가능**해진다

지금 두 상한이 **똑같이 `100,000`** 이라, 기존 e2e 스펙이 이렇게 적어 두었다:

> 건당 상한(`CHARGE_AMOUNT_MAX`)이 Soft 총액 상한과 같은 `100,000` 이라, `SOFT_MAX + 1` 짜리
> 요청은 여기 오기 전에 **400 으로 끊긴다.** 그래서 **누적**으로 넘긴다.
> — [`be/test/charge-soft-grant.e2e-spec.ts:260-268`](../../../be/test/charge-soft-grant.e2e-spec.ts)

`CHARGE_AMOUNT_MAX` 를 그대로 둔 채 Soft 총액 상한만 `1,000,000` 으로 올리면:

```text
한 번에 최대      100,000
미확정 건수 최대  5건
────────────────────────
쌓을 수 있는 Soft 최대 = 100,000 × 5 = 500,000  <  1,000,000
```

**`SOFT_LIMIT_EXCEEDED` 가 영영 나지 않는다.** 먼저 `SOFT_PENDING_LIMIT_EXCEEDED` 가 난다.
한도가 죽고, 그것을 검증하던 e2e 케이스 두 개(총액 초과 · 동시 요청)도 **표현할 방법이 없어진다.**

### 2-3. 값이 박혀 있는 자리

| 파일 | 줄 | 현재 |
|---|---|---|
| [`be/src/common/config/env.schema.ts`](../../../be/src/common/config/env.schema.ts) | 392 | `.default(100_000)` |
| [`be/.env.test`](../../../be/.env.test) | 35 | `SOFT_BALANCE_MAX_PER_USER=100000` |
| [`be/.env.example`](../../../be/.env.example) | 305–306 | 주석 + `# SOFT_BALANCE_MAX_PER_USER=100000` |
| [`be/test/charge-soft-grant.e2e-spec.ts`](../../../be/test/charge-soft-grant.e2e-spec.ts) | 38, 53 | `SOFT_MAX = 100_000n` |
| [`be/src/modules/users/users.service.spec.ts`](../../../be/src/modules/users/users.service.spec.ts) | 44 | `SOFT_BALANCE_MAX_PER_USER: 100_000` |
| [`be/src/modules/point-transactions/point-transactions.service.spec.ts`](../../../be/src/modules/point-transactions/point-transactions.service.spec.ts) | 72 | `SOFT_BALANCE_MAX_PER_USER: 100_000` |
| [`packages/shared/src/charge-amount.ts`](../../../packages/shared/src/charge-amount.ts) | 41 | `CHARGE_AMOUNT_MAX = '100000'` |
| [`fe/src/features/point-charge/model/types.ts`](../../../fe/src/features/point-charge/model/types.ts) | 37 | `CHARGE_AMOUNT_MAX = '100000'` (**FE 자체 사본**) |

`softLimit` 은 `GET /users/me/balance` 응답 필드로도 나간다
([`users.service.ts:419`](../../../be/src/modules/users/users.service.ts)) — 화면이 이 값을 그대로 쓴다.

---

## 3. 🔴 열린 질문 — 여기서 결정이 필요하다

**"1,000,000까지 허용"이 무엇을 뜻하는가?** 두 해석이 갈리고, 작업 범위가 달라진다.

### 안 A — Soft 총액 상한만 올린다 (최소 변경)

`SOFT_BALANCE_MAX_PER_USER` 만 `1,000,000`. `CHARGE_AMOUNT_MAX` 는 `100,000` 유지.

- ✅ 바꾸는 파일이 `be/` 안에만 있다. FE·공유 패키지를 안 건드린다
- ✅ "누적 100만까지 Soft 를 들고 있을 수 있다"는 뜻으로는 맞다
- ❌ **§2-2 그대로** — 건수 상한(5)에 먼저 걸려 100만에 도달할 수 없다. 한도가 죽는다
- ❌ e2e 총액-초과 케이스를 **표현할 수 없어** 삭제하거나 `.env.test` 만 100,000 으로 남겨야 한다
  (그러면 테스트 환경과 프로덕션 기본값이 갈린다 — `.env.test` 가 일부러 피하던 상황이다)
- ❌ 사용자 입장에서 **바뀌는 게 없다.** 여전히 한 번에 10만까지만 충전된다

### 안 B — 두 상한을 같이 올린다 (권고)

`SOFT_BALANCE_MAX_PER_USER` **와** `CHARGE_AMOUNT_MAX` 를 함께 `1,000,000`.

- ✅ **"한 번에 100만까지 충전된다"** — 사용자가 체감하는 변화가 생긴다. 티켓 문구에 가장 가깝다
- ✅ 두 값이 같다는 **현재 불변식이 보존된다.** 단일 충전으로 총액 상한에 정확히 닿는다
- ✅ e2e 스펙 구조를 그대로 두고 상수만 바꾸면 된다 (`SOFT_MAX = 1_000_000n`)
- ✅ 일일 한도(1조)가 이미 무제한이라 **누적 한도와 충돌하지 않는다**
  (`charge-amount.ts` 가 경고하는 *"통과한 금액이 누적 한도에서 떨어지는"* 상황이 아니다)
- ⚠️ `packages/shared` + `fe/src/features/point-charge/model/types.ts` 를 건드린다 — **FE 영역**
- ⚠️ 장애 시 회수 위험 노출이 사용자당 10만 → 100만으로 커진다 (의도된 상향)

> **권고는 안 B 다.** 안 A 는 완료 기준의 *"1,000,000까지 허용"* 을 실제로 만들지 못한다.
> 다만 FE 상수를 건드리므로 **`CLAUDE.md` §3 "다른 파트 영역을 요청 없이 건드리지 않는다"** 에
> 걸린다. 그래서 조용히 고르지 않고 여기서 묻는다.

### 부수 질문 — `SOFT_PENDING_MAX_COUNT`(5)는 그대로 두는가?

안 B 라면 100만 한 건으로 총액 상한에 닿으므로 건수 상한은 병목이 아니다. **그대로 둔다**는
전제로 계획을 짰다. 다르게 원하면 알려 달라.

---

## 4. 무엇을 할 것인가 — 안 B 기준

> 안 A 로 결정되면 4-2 · 4-3 을 빼고, 4-4 의 e2e 는 `.env.test` 를 100,000 에 묶는 방향으로 바꾼다.

### 4-1. 한도값 (BE)

| 파일 | 변경 |
|---|---|
| `be/src/common/config/env.schema.ts` | `.default(100_000)` → `.default(1_000_000)`. JSDoc 에 상향 근거·티켓 번호 추가 |
| `be/.env.test` | `SOFT_BALANCE_MAX_PER_USER=1000000` + 주석 갱신 |
| `be/.env.example` | 주석의 *"생략하면 100000"* → `1000000` |

### 4-2. 1회 충전 상한 (공유 상수)

| 파일 | 변경 |
|---|---|
| `packages/shared/src/charge-amount.ts` | `CHARGE_AMOUNT_MAX = '100000'` → `'1000000'`. 「값의 근거」 문단에 914 추가 |

### 4-3. FE 사본

| 파일 | 변경 |
|---|---|
| `fe/src/features/point-charge/model/types.ts` | `CHARGE_AMOUNT_MAX = '100000'` → `'1000000'` |

> FE 는 공유 상수를 import 하지 않고 **자체 사본**을 둔다. 사본의 주석이 *"상한은 서버의
> 1회 접수 상한과 같은 값이어야 한다"* 고 못박고 있으므로, 상한을 올릴 때 **반드시 함께**
> 움직여야 한다. 하한(`'10000'`)은 서버 `'1000'` 보다 **일부러 빡빡한 화면 정책**이라
> 건드리지 않는다.
>
> 프리셋(`CHARGE_AMOUNT_PRESETS`)은 확인만 하고, 새 상한 밖으로 나가지 않으면 손대지 않는다.

### 4-4. 테스트

| 파일 | 변경 |
|---|---|
| `be/test/charge-soft-grant.e2e-spec.ts` | `SOFT_MAX = 1_000_000n`. 머리말 주석의 `=100000` 표기 갱신. §260-268 의 *"두 상한이 같아 누적으로 넘긴다"* 주석은 **상한이 같은 상태가 유지되므로 그대로 맞다** — 숫자만 고친다 |
| `be/test/point-charge.e2e-spec.ts` | `CHARGE_AMOUNT_MAX` 를 **상수로 참조**하므로 수정 불필요. 확인만 한다 |

> 📌 **계획 수정 (구현 중 확인).** 처음에는 `users.service.spec.ts` · `point-transactions.service.spec.ts`
> 의 목 config 도 `1_000_000` 으로 바꿀 생각이었으나 **건드리지 않기로 했다.** 그 값들은
> 실제 기본값의 사본이 아니라 **스펙 안에서만 닫힌 픽스처**다 — 근거는 같은 객체의
> `DAILY_CHARGE_MAX_PER_USER: 100_000` 이 실제 기본값(1조)과 **이미 다르다**는 점이다.
> 단언도 픽스처 값에 맞춰져 있어 그대로 통과한다. 최소 변경(CLAUDE.md §2-3)을 따른다.

`be/src/common/config/env.schema.spec.ts` 에는 이 키를 단언하는 케이스가 **없다.** 확인했고
새로 추가하지 않는다 — 기본값은 e2e(검증 §2)가 실제 동작으로 덮는다.

`be/test/balance-ledger.integration-spec.ts` 는 `softMax` 를 **케이스마다 직접 주입**한다
(`10_000_000n` · `999n` · `500n`). 환경변수에 기대지 않으므로 **건드리지 않는다.**

---

## 5. 검증

| 단계 | 확인 방법 |
|---|---|
| 1. 기본값이 실제로 바뀌었다 | `env.schema` 유닛 스펙 — `SOFT_BALANCE_MAX_PER_USER` 미지정 시 `1_000_000` |
| 2. 100만 한 건이 통과한다 | `charge-soft-grant` e2e — `charge(SOFT_MAX)` → `201` + `PAID`, `softBalance === 1_000_000` |
| 3. 초과는 **기존 정책대로** 막힌다 | 같은 스펙 — 그 위에 `SMALL` 추가 → `FAILED` + `/^REFUND_REQUIRED: SOFT_LIMIT_EXCEEDED/`, `softBalance` 불변 |
| 4. 동시 요청이 함께 넘지 못한다 | 같은 스펙 — `half = SOFT_MAX/2 + 1` 둘 중 하나만 `PAID` |
| 5. 건당 경계가 100만이다 | `point-charge` e2e — `CHARGE_AMOUNT_MAX + 1` → `400` |
| 6. 잔액 응답의 `softLimit` 이 새 값이다 | `charge-soft-grant` e2e 열네 필드 케이스 |
| 7. 정상 흐름에 영향 없음 | `pnpm test` 전체 · `pnpm lint` · `pnpm typecheck` (**각 한 번**) |

> ⚠️ e2e 는 **실 DB(`db-test`, 5443)** 가 떠 있어야 한다. 없으면 돌리지 못했다는 사실을
> 결과 문서에 적는다 — 통과한 척하지 않는다.

---

## 6. 하지 않을 것

- `SOFT_PENDING_MAX_COUNT`(5) 를 바꾸지 않는다 (§3 부수 질문에서 달리 정해지지 않는 한)
- `DAILY_CHARGE_MAX_PER_USER` 를 건드리지 않는다 — 908 이 이미 무제한으로 풀었다
- `grantSoft` 의 **판정 로직을 바꾸지 않는다.** 값만 움직인다
- CMN-07(`SOFT_BALANCE_MAX_PER_USER` 에 `.max()` 가 없어 2^53 초과가 조용히 반올림됨)을
  **고치지 않는다.** 원래부터 있던 별개 결함이고 `1,000,000` 은 안전 범위 안이다. 보고만 한다
- FE `CHARGE_AMOUNT_MIN` 의 공유 상수와의 불일치를 고치지 않는다 (§4-3 주석)
- `fe` 의 충전 화면 레이아웃·문구를 손보지 않는다. 상수 하나만 바꾼다
- 마이그레이션·스키마 변경 없음. `pnpm migrate` 대상이 아니다

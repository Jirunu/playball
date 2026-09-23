# S15P21A503-914 — Soft 총액 상한을 100만으로 상향 (결과)

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-914](https://ssafy.atlassian.net/browse/S15P21A503-914) |
| 제목 | [블록체인] SOFT_LIMIT_EXCEED 기준을 100만으로 상향 |
| 브랜치 | `feature/S15P21A503-914-raise-soft-balance-limit` |
| 계획서 | [`docs/plan/backend/S15P21A503-914-raise-soft-balance-limit.md`](../../plan/backend/S15P21A503-914-raise-soft-balance-limit.md) |
| 결과 | **Soft 총액 상한과 1회 충전 상한을 `100,000` → `1,000,000` 으로 함께 올렸다.** 값 7곳만 바뀌었고 판정 로직은 그대로다 |

> 제목은 `[블록체인]` 이지만 컨트랙트 코드는 전혀 바뀌지 않았다. 이 상수는 `contracts/` 에
> 존재하지 않는다 — 전부 백엔드·공유 패키지·프론트 상수다. 그래서 문서가 `backend` 에 있다.

> 티켓이 적은 이름은 `SOFT_LIMIT_EXCEED` 지만 코드의 실제 식별자는 **`SOFT_LIMIT_EXCEEDED`** 다.

---

## §0 개념 정리 — 먼저 잡고 간다

이 문서를 읽으려면 용어 넷이 필요하다.

| 용어 | 뜻 |
|---|---|
| **Soft 잔액** | 결제 검증은 끝났지만 **체인 최종 확정 전**인 포인트. 베팅 접수·예약에만 쓸 수 있다 |
| **Hard 잔액** | 체인 확정을 확인한 포인트. `balanceOf` 의 DB 투영. 인출까지 가능하다 |
| **선지급(grant)** | 결제가 승인되면 민팅 확정을 기다리지 않고 Soft 를 먼저 꽂아 주는 것 |
| **`SOFT_LIMIT_EXCEEDED`** | 선지급하면 Soft 총액 상한을 넘게 되어 **지급을 거절**했다는 사유 문자열 |

거절의 대가가 크다는 점이 이 티켓의 배경이다. 결제는 **이미 승인된 뒤** API 가 호출되므로
한도에 걸려도 요청을 되돌릴 수 없다. 원장 줄이 `FAILED` +
`failReason = 'REFUND_REQUIRED: SOFT_LIMIT_EXCEEDED …'` 로 남고 **사람이 환불**해야 한다.

---

## §1 무엇을 왜 바꿨는가 — 한 문장

**Soft 총액 상한만 올리면 그 한도는 도달 불가능해진다.** 그래서 1회 충전 상한도 함께 올렸다.

---

## §2 구조 — 한도 네 개가 맞물려 있다

### 2-1. 판정이 일어나는 자리

```text
POST /api/v1/point-transactions/charges
        │
        ▼
  point-transactions.service.ts
        │  ① 건당 상한 검사  ── CHARGE_AMOUNT_MIN/MAX (공유 상수) ─→ 벗어나면 400, 원장 줄 없음
        │
        │  ② 원장 줄 INSERT (PAID)
        │
        │  ③ softGrantLimits() 가 env 에서 한도 세 개를 읽어 넘긴다
        ▼
  balance/ledger.ts · grantSoft()
        │  UPDATE ... WHERE 한도 세 개를 한 문장에서 본다
        └─→ 실패하면 201 + status: FAILED + REFUND_REQUIRED: <사유>
```

🔴 **①과 ③은 결과가 다르다.** ①은 `400` 이고 원장 줄이 아예 없다. ③은 `201` 인데 내용이
`FAILED` 이고 **환불 대상으로 남는다.** 그래서 ①이 먼저 걸리는 편이 언제나 낫다.

### 2-2. 네 한도의 관계 (이번 변경 후)

| 한도 | 이전 | **이후** | 출처 | 세는 대상 |
|---|---|---|---|---|
| Soft 총액 상한 | `100,000` | **`1,000,000`** | `SOFT_BALANCE_MAX_PER_USER` (env 기본값) | 지금 미확정인 Soft 총액. 확정되면 풀린다 |
| 1회 충전 상한 | `100,000` | **`1,000,000`** | `CHARGE_AMOUNT_MAX` (공유 상수) | 요청 한 건의 `amount` |
| 미확정 건수 상한 | `5` | `5` (유지) | `SOFT_PENDING_MAX_COUNT` (env 기본값) | `PAID` 상태 충전 **건수** |
| 일일 충전 한도 | `1조` | `1조` (유지) | `DAILY_CHARGE_MAX_PER_USER` (env 기본값) | 하루 누적. **사실상 무제한** (S15P21A503-908) |

### 2-3. 🔴 왜 두 개를 **같이** 올려야 했는가

한 사용자가 쌓을 수 있는 Soft 의 실질 최대치는 이렇게 결정된다.

```text
실질 최대 Soft = 1회 충전 상한 × 미확정 건수 상한
```

Soft 총액 상한만 100만으로 올렸다면:

```text
100,000 × 5 = 500,000  <  1,000,000
```

**100만에 닿기 전에 `SOFT_PENDING_LIMIT_EXCEEDED` 가 먼저 난다.** `SOFT_LIMIT_EXCEEDED` 는
영영 나오지 않고, 한도 하나가 조용히 죽는다. 그것을 검증하던 e2e 케이스 두 개도 표현할
방법이 사라진다.

둘을 같은 값으로 두면:

```text
1,000,000 × 5 = 5,000,000  >  1,000,000   → 단일 충전 한 건으로 총액 상한에 정확히 닿는다
```

**"두 상한은 같은 값으로 유지한다"** 가 이 변경이 남긴 불변식이다. 세 파일의 주석에
이 이유를 박아 두었다 (§3-1 · §3-3).

### 2-4. 바뀐 파일

```text
be/
├── .env.example                                  (수정) 주석 + 기본값 표기
├── .env.test                                     (수정) 테스트 환경 한도값
├── src/common/config/env.schema.ts               (수정) 🔴 기본값 100_000 → 1_000_000
├── src/modules/users/dto/my-balance.response.dto.ts  (수정) Swagger example
└── test/charge-soft-grant.e2e-spec.ts            (수정) SOFT_MAX 상수 · 주석

packages/shared/
└── src/charge-amount.ts                          (수정) 🔴 CHARGE_AMOUNT_MAX '100000' → '1000000'

fe/
└── src/features/point-charge/model/types.ts      (수정) FE 사본 CHARGE_AMOUNT_MAX
```

**로직 파일은 하나도 바뀌지 않았다.** `grantSoft` 의 판정 SQL, 서비스의 검사 순서,
`failReason` 조립 규칙은 그대로다. 값만 움직였다.

---

## §3 코드 — 파일별로

### 3-1. `be/src/common/config/env.schema.ts` — 기본값과 그 이유

```ts
SOFT_BALANCE_MAX_PER_USER: z.coerce
  .number()
  .int()
  .min(1)
  .default(1_000_000),
```

JSDoc 에 §2-3 의 불변식을 적었다. **숫자만 바꾸면 다음 사람이 같은 함정을 다시 밟는다** —
"이 값만 키우면 도달할 수 없다"는 사실이 코드 옆에 없으면 알 수가 없다.

> 줄바꿈이 다섯 줄로 늘어난 것은 prettier 때문이다. `1_000_000` 이 한 글자 길어지면서
> 체이닝이 80칸을 넘었다. 의미 변화는 없다.

### 3-2. `be/.env.test` · `be/.env.example`

`.env.test` 는 **스키마 기본값과 같은 값을 일부러 명시**하는 파일이다 (로컬 `be/.env` 를
다르게 둔 사람만 실패하는 일을 막으려고). 기본값이 움직였으니 여기도 같이 움직였다.

```diff
-SOFT_BALANCE_MAX_PER_USER=100000
+SOFT_BALANCE_MAX_PER_USER=1000000
```

`.env.example` 은 주석의 *"생략하면 100000"* 을 고치고, 불변식 경고를 세 줄 덧붙였다.

`DAILY_CHARGE_MAX_PER_USER=100000000` (테스트용 1억)은 **건드리지 않았다.** 새 한도의
10배라 여전히 여유가 있고, 이 값은 "스펙끼리 하루치를 뺏지 않게" 크게 잡아 둔 것이다.

### 3-3. `packages/shared/src/charge-amount.ts` — 진짜 짝꿍

```ts
export const CHARGE_AMOUNT_MAX = '1000000';
```

이 파일이 **화면과 서버가 같이 보는 한 벌**이라는 것이 핵심이다. 머리말이 이미
*"값이 두 벌이면 갈리고, 갈린 것을 아무도 모른다"* 는 과거 사고를 기록하고 있다.

`MAX` 의 JSDoc 에 `SOFT_BALANCE_MAX_PER_USER` 와 같은 값을 유지해야 하는 이유를 추가했다 —
기존에 있던 `DAILY_CHARGE_MAX_PER_USER` 경고와 나란히 둔다.

### 3-4. `fe/src/features/point-charge/model/types.ts` — FE 사본

FE 는 공유 패키지를 import 하지 않고 **자체 사본**을 둔다. 그 파일의 주석이 이미
*"상한은 서버의 1회 접수 상한과 같은 값이어야 한다"* 고 못박고 있어서, 함께 올렸다.

```diff
-export const CHARGE_AMOUNT_MAX = '100000'
+export const CHARGE_AMOUNT_MAX = '1000000'
```

**건드리지 않은 것 둘**:

- `CHARGE_AMOUNT_MIN = '10000'` — 서버 `'1000'` 보다 빡빡하지만 **의도된 화면 정책**이다
  (주석의 🔴 는 상한에만 붙어 있다)
- `CHARGE_AMOUNT_PRESETS = ['10000', '50000', '100000']` — 새 상한 안에 있다. 화면에 직접
  입력칸이 없고 버튼 누적으로 금액을 만들므로, 100,000 버튼을 열 번 눌러 100만에 닿는다

### 3-5. `be/src/modules/users/dto/my-balance.response.dto.ts`

`softLimit` 의 Swagger `example` 이 `'100000'` 으로 박혀 있었다. 이 필드는 **기본값을 그대로
내보내는 자리**라 예시가 낡으면 API 문서가 거짓말을 한다. `'1000000'` 으로 고쳤다.

### 3-6. `be/test/charge-soft-grant.e2e-spec.ts`

```diff
-const SOFT_MAX = 100_000n;
+const SOFT_MAX = 1_000_000n;
```

**스펙 구조는 손대지 않았다.** 두 상한이 같다는 전제가 유지되므로, 기존 주석의
*"건당 상한이 Soft 총액 상한과 같아서 `SOFT_MAX + 1` 은 400 으로 끊긴다 — 그래서 누적으로
넘긴다"* 가 **여전히 그대로 맞다.** 숫자 표기만 갱신했다.

동시 요청 케이스의 `half = SOFT_MAX / 2n + 1n` 은 `500,001` 이 된다. 새 건당 상한(100만)
안이라 400 으로 끊기지 않는다.

### 3-7. 🔴 바꾸지 **않은** 것 — 계획서에서 수정한 판단

계획서는 처음에 유닛 스펙 두 개의 목 config 도 고치겠다고 적었다가 **철회했다.**

| 파일 | 값 | 왜 안 고쳤나 |
|---|---|---|
| `be/src/modules/users/users.service.spec.ts` | `SOFT_BALANCE_MAX_PER_USER: 100_000` | 실제 기본값의 사본이 아니라 **스펙 안에서만 닫힌 픽스처**다 |
| `be/src/modules/point-transactions/point-transactions.service.spec.ts` | 같음 | 같음 |

근거는 **같은 객체 안의 `DAILY_CHARGE_MAX_PER_USER: 100_000` 이 실제 기본값(1조)과 이미
다르다**는 점이다. 이 객체는 처음부터 "그럴듯한 숫자"일 뿐 기본값을 추적하지 않는다.
단언도 픽스처 값에 맞춰져 있어 그대로 통과한다. 최소 변경(CLAUDE.md §2-3)을 따랐다.

`be/test/balance-ledger.integration-spec.ts` 도 그대로다 — `softMax` 를 케이스마다
직접 주입한다(`10_000_000n` · `999n` · `500n`). 환경변수에 기대지 않는다.

---

## §4 검증 결과

| 명령 | 결과 |
|---|---|
| `pnpm typecheck` | ✅ **통과** — `be` · `fe` · `packages/shared` · `contracts` 네 워크스페이스 전부 |
| `pnpm lint` | ✅ **통과** — `be` · `fe` · `packages/shared` |

### 4-1. ⚠️ typecheck 를 두 번 돌렸다 — 이유

첫 실행이 `be` 에서 **두 개의 에러**로 실패했다.

```text
src/modules/chatbot/chatbot.questions.ts(54,37): error TS2820:
  Type '"myRaffles"' is not assignable to type '"myBets" | "events" | ...'
src/modules/chatbot/chatbot.service.ts(348,30): error TS2322: ...
```

**이 변경과 무관하다.** `@app/shared` 는 `package.json` 의 `main`/`exports` 가 가리키는
**빌드 산출물(`dist/`)로 해석된다.** 직전 `git pull` 이 가져온 S15P21A503-913 이
`packages/shared/src/chatbot-links.ts` 에 `myRaffles` 를 추가했는데, 로컬 `dist` 가 낡아
있어서 난 에러다.

`pnpm --filter @app/shared build` 로 재빌드한 뒤 재실행해 통과했다. `dist/` 는
`.gitignore` 대상이라 커밋에 포함되지 않는다.

> 📌 **이 사실은 내 변경에도 그대로 적용된다.** `CHARGE_AMOUNT_MAX` 를 고쳤으면
> `packages/shared` 를 빌드해야 `be`·`fe` 가 새 값을 본다. 개발 서버를 이미 띄워 둔
> 사람은 재빌드 후 재기동이 필요하다.

### 4-2. lint 도 두 번 돌렸다

첫 실행에서 prettier 줄바꿈 에러 1건(`env.schema.ts:397`). `1_000_000` 이 한 글자 길어져
체이닝이 80칸을 넘은 것이다. 체이닝을 여러 줄로 펴서 해결했다(§3-1).

---

## §5 아직 안 끝난 것 · 남은 위험

### 5-1. 🔴 테스트를 실행하지 않았다

**`pnpm test` 를 돌리지 않았다.** 담당자가 *"테스트 생략하고 바로 커밋·푸시·MR"* 로
지시했기 때문이다. 따라서 아래 완료 기준은 **정적 분석(타입·린트)까지만 확인됐고 실행으로는
확인되지 않았다.**

| 완료 기준 | 상태 |
|---|---|
| 1,000,000까지 허용된다 | ⚠️ **미실행** — `charge-soft-grant` e2e 가 덮는 경로다 |
| 초과 값은 기존 정책대로 제한된다 | ⚠️ **미실행** — 같은 스펙 |
| 기존 정상 처리 흐름에 영향 없음 | ⚠️ **미실행** |

돌린다면 이렇게 확인한다. **실 DB(`db-test`, 5443)가 필요하다.**

```powershell
$env:DATABASE_URL="postgresql://test:test@localhost:5443/app_test"
pnpm --filter be exec prisma migrate deploy
pnpm test
```

| 봐야 할 것 | 어디서 |
|---|---|
| 100만 한 건이 `201` + `PAID`, `softBalance === 1_000_000` | `charge-soft-grant` e2e 총액 케이스 |
| 그 위 추가분이 `FAILED` + `/^REFUND_REQUIRED: SOFT_LIMIT_EXCEEDED/` | 같은 곳 |
| 동시 요청 둘 중 하나만 `PAID` | 같은 스펙 동시성 케이스 |
| `CHARGE_AMOUNT_MAX + 1` → `400` | `point-charge` e2e |
| 잔액 응답 `softLimit === '1000000'` | `charge-soft-grant` e2e 열네 필드 케이스 |

**CI 가 이 검증을 대신한다.** MR 파이프라인 결과를 머지 전에 반드시 확인해야 한다.

### 5-2. 장애 시 손실 노출이 10배가 됐다

상한의 본래 목적은 **체인 장애 시 회수해야 할 금액의 상한**이다. 사용자당 노출이
`100,000` → `1,000,000` 으로 늘었다. **의도된 상향이지만 공짜가 아니다.**

미확정 건수 상한(5)은 그대로라, 최악의 경우 사용자당 **최대 500만 Soft** 가 회수 대상이 된다
(이전 50만). 체인이 오래 죽으면 그만큼의 Soft 로 접수된 베팅이 함께 죽는다.

되돌리려면 **환경변수 하나만 내리면 된다** — 코드 변경 없이
`SOFT_BALANCE_MAX_PER_USER` 를 낮추면 된다. 단 그때는 `CHARGE_AMOUNT_MAX` 도 같이 봐야
한다(§2-3 불변식).

### 5-3. 🟡 보고만 하고 고치지 않은 것

| 항목 | 내용 |
|---|---|
| **CMN-07** | `SOFT_BALANCE_MAX_PER_USER` · `SOFT_PENDING_MAX_COUNT` 에 `.max()` 가 없다. 2^53 초과 값이 `Number` 단계에서 조용히 반올림된 뒤 bigint 가 되어 설정과 다른 한도로 돈다. **원래부터 있던 별개 결함**이고 `1,000,000` 은 안전 범위 한참 안쪽이다 |
| **FE 상수 중복** | `fe/src/features/point-charge/model/types.ts` 가 `packages/shared` 를 import 하지 않고 값을 **다시 적는다.** 공유 패키지 머리말이 경고하는 바로 그 구조인데, 이 티켓 때문에 생긴 것이 아니다. 별도 티켓 감이다 |
| **티켓 제목 오기** | 제목의 `[블록체인]` 과 `SOFT_LIMIT_EXCEED` 둘 다 실제와 다르다 (BE 영역 · 실제 식별자는 `SOFT_LIMIT_EXCEEDED`) |

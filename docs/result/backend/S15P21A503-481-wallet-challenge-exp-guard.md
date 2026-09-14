# S15P21A503-481 결과 — 조작된 지갑 챌린지 논스로 회원가입이 500 나는 문제 수정

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-481](https://ssafy.atlassian.net/browse/S15P21A503-481) |
| 브랜치 | `bugfix/S15P21A503-481-wallet-challenge-exp-guard` (base `develop` = `1a500db`) |
| 상위 에픽 | [S15P21A503-440](https://ssafy.atlassian.net/browse/S15P21A503-440) |
| 해소 | `AUTH-01` 🟠 |

**한 줄 결과**
> 논스의 `exp` 를 조작해 **인증 없이 누구나 서버 오류를 만들 수 있던** 구멍을 닫았다. 가드 두 줄이고, 둘 다 서로 다른 케이스를 막는다.

> ⚠️ 계획서 없이 진행했다 — 오늘 MVP 릴리즈 대상이고 원인·수정이 한 함수에 갇혀 있어, 재현 테스트를 먼저 쓰고 고치는 순서로 갔다. 티켓 설명이 사실상 계획서 역할을 했다.

---

## 1. 무엇이 문제였나 — `NaN` 이 두 관문을 연달아 뚫었다

`verifyWalletChallenge` 의 원래 코드다.

```ts
const exp = Number(rawExp);
if (rawExp.length === 0 || !Number.isInteger(exp)) return EXPIRED;   // ① 통과

const expiresAt = new Date(exp * 1000);
if (expiresAt.getTime() <= now.getTime()) return EXPIRED;            // ② 통과

const message = buildChallengeMessage(claimed, nonce, expiresAt);    // ③ 던진다
```

`exp = 1e20` 을 넣으면

| 단계 | 값 | 결과 |
|---|---|---|
| ① `Number.isInteger(1e20)` | **`true`** | 정수 검사를 통과한다 |
| ② `new Date(1e20 * 1000).getTime()` | **`NaN`** | `NaN <= now` 는 **`false`** → 만료 검사도 통과한다 |
| ③ `formatKstExpiry` 의 `toISOString()` | — | **`RangeError: Invalid time value`** → **500** |

Date 의 표현 범위는 ±8.64e15 ms 다. `Number.isInteger` 는 *"정수값인 부동소수"* 를 묻는 것이지 *"Date 로 표현 가능한가"* 를 묻지 않는다. **두 질문이 다르다는 것을 놓친 자리다.**

실행으로 확인했다.

```
isInteger true
getTime NaN
expired? false
THROWS: RangeError Invalid time value
```

### 왜 🟠 인가

`POST /auth/sign-up` 은 **비인증 엔드포인트**다. 토큰 없이 논스 문자열 하나로 서버 오류를 만들 수 있었다. **500 은 *"서버 잘못"* 이라는 뜻이고, 잘못된 입력은 400 이어야 한다.** 5xx 응답 본문에 내부 정보가 실릴 여지도 있다.

---

## 2. 무엇을 했나 — 가드 두 줄

```ts
const expiresAt = new Date(exp * 1000);

// ① 표현 가능한가
if (Number.isNaN(expiresAt.getTime())) return EXPIRED;

// ② 우리가 발급할 수 있는 값인가
if (expiresAt.getTime() > now.getTime() + TTL_SECONDS * 1000) return EXPIRED;

if (expiresAt.getTime() <= now.getTime()) return EXPIRED;
```

### 2-1. ②가 왜 필요했나 — 테스트가 잡았다

①만 넣고 돌렸더니 **한 케이스가 남았다.**

```
exp = 8_640_000_000_000  →  ×1000 = 8.64e15 ms = Date 상한에 정확히 걸침
                         →  getTime() 은 유효(NaN 아님) → ① 통과
                         →  formatKstExpiry 가 +9h 를 더하는 순간 범위 초과 → RangeError
```

표현 가능성으로만 끊으면 **이런 경계를 계속 쫓아다녀야 한다.** KST 시프트를 알아야 하고, 다음에 누가 `expiresAt` 을 다른 곳에 쓰면 또 새 경계가 생긴다.

그래서 **의미로 끊었다.** 발급은 언제나 `exp = 발급시각 + TTL` 이고 검증은 발급 이후에 일어나므로, 정상 논스는 **반드시 `exp ≤ now + TTL`** 이다. 그보다 먼 값은 **우리가 만든 적이 없다.**

> 부수 효과로 위조 표면도 좁아진다 — 공격자가 3000년 만료를 주장하는 논스를 들이밀 수 없다(MAC 검증까지 가기 전에 끊긴다).

### 2-2. `>` 로 뒤집는 것으로는 안 됐다

`expiresAt.getTime() <= now` 를 `!(> now)` 로 바꾸면 `NaN` 이 걸러진다. **그렇게 하지 않았다** — 만료 판정과 표현 가능성 판정을 한 비교에 겹쳐 놓으면, 다음에 누가 `expiresAt` 을 다른 곳에서 쓸 때 되살아난다. **끊는 이유가 다르면 줄도 다르다.**

---

## 3. 검증 결과

### 3-1. 결함을 먼저 재현했다

가드를 넣기 전에 테스트를 붙여 **5건이 `RangeError` 로 실패**하는 것을 확인했다.

```
● 형식이 깨진 논스(exp 가 Date 범위를 넘는다)는 NONCE_EXPIRED
    RangeError: Invalid time value
      at formatKstExpiry (modules/auth/wallet-challenge.ts:64:21)
      at buildChallengeMessage … at verifyWalletChallenge …
Tests: 5 failed, 28 passed
```

### 3-2. 테스트

| 대상 | 결과 |
|---|---|
| `packages/shared` | **58 passed** |
| `be` 단위 | **983 passed** — +5 |
| `be` e2e·통합 | **728 passed** · 29 skipped · 6 todo — +5 |

신규 10건:

| 어디 | 무엇 |
|---|---|
| 단위 — 기존 *"형식이 깨진 논스"* 표에 4행 추가 | Date 범위 초과 · 음수 초과 · 지수 표기 · 안전 정수 초과 |
| 단위 — 🔴 **어떤 `exp` 로도 던지지 않는다** | `1e309`·`-1e309`·16진수·**Date 상한 경계 3종** |
| e2e — 🔴 조작된 논스에 **500 이 아니라 400** (5행) | 비인증 `POST /auth/sign-up` 실제 왕복 |

**`어떤 exp 로도 던지지 않는다` 가 §2-1 의 경계를 잡은 테스트다.** 개별 케이스를 나열하는 대신 *"판정 함수는 무슨 입력에도 판정을 돌려준다"* 를 단정해서, 내가 예상하지 못한 경계를 대신 찾아 줬다.

### 3-3. 변이 실측 2건 — 가드 둘 다 필요하다

| 되돌린 것 | 결과 |
|---|---|
| ② TTL 상한 가드 제거 | 단위 **1 failed / 32** · e2e **1 failed / 19** — Date 상한 경계만 |
| ① `NaN` 가드 제거 | 단위 **5 failed / 28** · e2e **3 failed / 17** — 나머지 전부 |

**죽는 테스트가 겹치지 않는다.** 어느 쪽도 뺄 수 없다. 둘 다 원복 후 전체 통과 확인.

### 3-4. 정적 검사

| 명령 | 결과 |
|---|---|
| `pnpm lint` | 0 — prettier 1건이 났고 `eslint --fix` 로 정리했다 |
| `pnpm typecheck` | 0 (shared · contracts · be · fe) |
| `pnpm depcruise` | violations 0 (281 modules / 1,173 deps) |

**역방향 잠금은 없었다.** 기존 33건 중 깨진 것은 없다 — 정상 논스의 `exp` 는 항상 `now + 300` 이라 새 가드에 걸리지 않는다.

---

## 4. 아직 안 끝난 것 / 남은 위험

### 4-1. 🟡 `formatKstExpiry` 자체는 여전히 던질 수 있다

이 티켓은 **호출부에서** 끊었다. `formatKstExpiry` 에 이상한 `Date` 가 들어오면 여전히 `RangeError` 다.

지금은 호출자가 둘뿐이고(`issueWalletChallenge` 는 자기가 만든 값, `verifyWalletChallenge` 는 가드를 통과한 값) 둘 다 안전하다. **세 번째 호출자가 생기면 그때 그 함수 자체를 total 하게 만드는 것이 맞다** — 지금 하면 가드가 두 겹이 되어 어느 쪽이 진짜 방어인지 흐려진다.

### 4-2. 🟡 다른 비인증 엔드포인트는 안 봤다

이 티켓은 `AUTH-01` 한 건이다. *"인증 없이 5xx 를 만들 수 있는 다른 입력"* 을 전수 조사하지 않았다 — 공개 엔드포인트 전반의 입력 강건성은 **[469]** `무제한 조회와 미검증 입력에 상한 추가` 와 **[483]** `공개 엔드포인트 레이트리밋` 의 영역이다.

### 4-3. 🔵 `Number()` 가 받는 표기가 넓다

`Number('0x10')` 은 `16` 이고 `Number(' 5')` 는 `5` 다. 그래서 `aaa.0x10.bbb` 같은 논스도 정수 검사를 통과한다 — 다만 그 값들은 **전부 과거 시각**이라 만료로 걸리고, MAC 검증까지 가지도 않는다. **동작상 문제는 없다.**

엄격히 하려면 `/^\d+$/` 로 형식을 먼저 보는 것이 맞지만, 이 티켓의 결함(500)과는 다른 축이라 손대지 않았다.

---

## 5. 이 티켓이 남기는 것

```
481 ✅  조작된 exp 로 인증 없이 500 을 만들던 구멍을 닫았다  ← 여기
469     공개 엔드포인트 입력 강건성 전반
483     공개 엔드포인트 레이트리밋
```

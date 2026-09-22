# S15P21A503-878 결과 — 숫자 입력칸이 숫자와 상한 안의 값만 받는다

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-878](https://ssafy.atlassian.net/browse/S15P21A503-878) |
| 브랜치 | `feature/S15P21A503-878-numeric-input-guard` |
| 계획서 | [`docs/plan/frontend/S15P21A503-878-numeric-input-guard.md`](../../plan/frontend/S15P21A503-878-numeric-input-guard.md) |
| 결과 | 순수 함수 하나(`clampNumericInput`)를 만들고 **다섯 칸**에 걸었다. 문자는 버리고, 상한을 넘으면 **상한값 자체**로 세운다 |

---

## 0. 개념 정리 — 왜 `maxLength` 가 아닌가

세 방식이 있고 **결과가 다르다.** 상한이 `10000` 일 때 `10001` 을 치면:

| 방식 | 결과 | 문제 |
|---|---|---|
| `maxLength={5}` | `10001` → 여섯째 글자부터 막힘. **`100010` 을 치면 `10001`** | 🔴 앞에서 자라 **조용히 다른 수**가 된다 (`-808` 이 거부) |
| 초과 입력 무시 | `1000` 에서 멈춤 | 사용자가 친 것도 아닌 값 |
| **상한으로 클램프** (택함) | **`10000`** | 항상 **의미 있는 수(=최댓값)** 에 선다 |

`-808` 이 당첨 인원에서 `maxLength` 를 거부한 근거는 그대로 유효하고, 클램프는 그 함정을
피한다 — **자릿수가 아니라 값을 본다.**

## 1. 구조

**6파일.** 새 파일 1 + `export` 전환 1 + 적용 5.

```
fe/src/app/numericInput.ts            🆕 clampNumericInput(raw, max)
   ↑ 다섯 곳이 각자 자기 상한을 넘겨 부른다

features/raffle-events/lib/validateCreateForm.ts   ENTRY_PRICE_MAX → export
features/betting-events/components/AdminEventCreate.tsx   :673 :693
features/raffle-events/components/AdminRaffleCreate.tsx   :307 :345
features/raffle-events/components/RaffleEntryPage.tsx     :520
```

### 왜 컴포넌트도 훅도 아닌 **순수 함수**인가

다섯 칸의 상태 갱신 방식이 **셋 다 다르다.**

| 화면 | 갱신 | 부수 동작 |
|---|---|---|
| `AdminEventCreate` | `update(key, v)` | `clearError` ×2 |
| `AdminRaffleCreate` | `set(key)(v)` | 없음 |
| `RaffleEntryPage` | `setInput(v)` | `setIsDirty` · 제출 상태 초기화 |

컴포넌트나 훅으로 묶으면 이 부수 동작을 전부 흡수해야 한다. 순수 함수는 **값만 감싸고**
나머지를 건드리지 않는다.

```diff
- update('minBet', e.currentTarget.value)
+ update('minBet', clampNumericInput(e.currentTarget.value, BET_AMOUNT_MAX))
```

### 자리 — `fe/src/app/`

`fe/src` 에는 `app/` 과 `features/` 뿐이고 **`shared/` 가 없다**(티켓 본문의 `fe/src/shared`
는 내가 잘못 적은 것이다). 도메인을 모르는 유틸의 실제 자리는 `app/` 이고, `datetime.ts`
(17파일이 씀) · `uuid.ts`(4파일) 가 같은 성격으로 이미 거기 있다. **새 계층이 아니다.**

## 2. 코드

### 2-1. `clampNumericInput`

```ts
export function clampNumericInput(raw: string, max: number): string {
  const digits = raw.replace(/\D/g, '')
  if (digits === '') return ''
  return Number(digits) > max ? String(max) : digits
}
```

세 줄이지만 각 줄에 결정이 하나씩 있다.

- **숫자만 남긴다** — 음수 기호·소수점·쉼표·문자·공백·한글이 한 번에 걸러진다
- **빈 문자열은 빈 문자열로 둔다** — 빈 값은 **검증이 다룰 상태**이지 입력 오류가 아니다.
  여기서 `'0'` 을 채우면 사용자가 지우지도 못한다
- **`Number` 로 비교한다** — 숫자만 남았고 **비교뿐**이라(곱셈 없음) 안전 정수를 넘어도
  *"상한보다 크다"* 는 뒤집히지 않는다. `validateCreateForm.ts` 의 상한 검사가 같은 이유로
  같은 선택을 했다

### 2-2. 타이핑과 붙여넣기를 구분하지 않는다

`onChange` 는 둘을 **같은 사건**으로 준다. 나누려면 `onPaste` 를 따로 잡아야 하는데, 같은
칸이 입력 방식에 따라 다르게 굴면 사용자가 규칙을 못 읽는다. 붙여넣기를 클램프로 정한
결정(2026-09-22)에서 타이핑도 따라 나왔다.

### 2-3. 앞자리 0 은 건드리지 않는다

`00100` 은 숫자만 남기는 규칙을 통과하고 상한 이하라 **그대로 남는다.**
[S15P21A503-845](https://ssafy.atlassian.net/browse/S15P21A503-845) 의 범위이고, 여기서 함께
손대면 두 티켓이 같은 자리를 다툰다.

### 2-4. 🔴 `-843` 의 결정을 하루 만에 뒤집었다

`ENTRY_PRICE_MAX` 를 어제 **일부러 `export` 하지 않았다** — *"파일 밖에서 쓸 곳이 없다"* 가
이유였다. 이번에 **입력칸이 같은 상한을 알아야 해서 전제가 바뀌었다.** 숫자를 두 곳에 적는
것보다 낫다. 주석에 경위를 남겨 다음 사람이 다시 비공개로 되돌리지 않게 했다.

## 3. 검증 결과

- [x] 단위 테스트 — **해당 없음** (`fe/` 에 테스트 러너가 없다)
- [x] `pnpm typecheck` 1회 통과
- [x] `pnpm lint` 1회 통과
- [x] **브라우저 확인 — 담당자가 완료** (2026-09-22, 로컬 5173 · 전 어댑터 `mock`)

### 소스에서 함수를 뽑아 노드로 실행 — 19건, 불일치 0

| 입력 | 상한 | 결과 | 확인한 것 |
|---|---|---|---|
| `"10000"` | 10000 | `"10000"` | **경계는 그대로** |
| `"10001"` | 10000 | `"10000"` | 상한값 자체로 (자릿수를 안 자른다) |
| `"3000000000000000000000"` | 10000 | `"10000"` | **안전 정수 초과에도 비교가 안 뒤집힌다** |
| `"100000"` / `"100001"` | 100000 | `"100000"` / `"100000"` | 베팅 상한 경계 |
| `""` | | `""` | 빈 값 유지 |
| `"abc"` · `"ㅎㅎ"` | | `""` | 문자·한글 제거 |
| `"1a2b3"` · `"1ㅎ2"` | | `"123"` · `"12"` | **섞인 문자·IME 조합 문자 제거** |
| `"1,000"` · `"1.5"` · `"-5"` · `" 12 "` | | `"1000"` · `"15"` · `"5"` · `"12"` | 쉼표·소수점·음수기호·공백 |
| `"1e5"` | | `"15"` | 지수 표기 |
| `"00100"` | | `"00100"` | **앞자리 0 유지** (§2-3) |
| `"0"` | | `"0"` | 검증이 막을 값이라 통과시킨다 |

### 기준 3·4 회귀

- **기준 3** — `-842`·`-843` 의 검증 스크립트를 그대로 재실행해 기존 분기가 도는 것을 확인
  (베팅 범위·왕복 방지·`min ≤ max`·당첨 인원 상한 전부 그대로)
- **기준 4** — 다섯 호출처가 전부 **기존 상수**를 넘긴다. 숫자 리터럴 **0건**

```
AdminEventCreate:673  BET_AMOUNT_MAX      AdminRaffleCreate:307  ENTRY_PRICE_MAX
AdminEventCreate:693  BET_AMOUNT_MAX      AdminRaffleCreate:345  PRIZE_QUANTITY_MAX
RaffleEntryPage:520   MAX_ENTRY_QUANTITY
```

## 4. 아직 안 끝난 것 · 남은 위험

1. **브라우저 확인의 범위는 담당자가 본 것까지다.** 요청드린 항목은 한글 IME 조합 ·
   중간 편집(`100000` 앞자리 삭제) · 전체 선택 후 재입력 · 붙여넣기 · 문자 섞기였다.
   **자동 회귀 검사가 없으므로** 이 동작이 깨져도 다음에 잡히지 않는다
2. **런타임 상한 두 칸은 그대로다** — `PublicEventDetail:806`(이벤트별 `maxBet`) ·
   `WithdrawPage:272`(보유 잔액). 사용자 결정으로 범위 밖이고, **그 두 칸은 여전히 문자가
   들어간다**
3. **앞자리 0 은 남는다** (`-845` 범위). 관리자가 `00100` 을 치면 저장 단계에서 400 이다
4. **`clampNumericInput` 을 안 쓰는 새 칸이 생기면 같은 문제가 재발한다.** 강제하는 장치가
   없다 — `fe/` 에 테스트 러너도 lint 규칙도 없고, 문서에도 아직 안 적었다.
   **관례를 `fe/docs/conventions/` 에 남기는 것은 별도 작업이다**
5. **`ENTRY_PRICE_MAX` 가 `export` 로 바뀌었다** (§2-4). `PRIZE_QUANTITY_MAX` 는 여전히
   파일 밖 사용처가 0건인 `export` 다 — `-843` 에서 보고한 그대로 두었다

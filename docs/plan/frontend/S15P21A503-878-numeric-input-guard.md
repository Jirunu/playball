# S15P21A503-878 계획 — 숫자 입력칸이 숫자와 상한 안의 값만 받게 한다

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-878](https://ssafy.atlassian.net/browse/S15P21A503-878) |
| 브랜치 | `feature/S15P21A503-878-numeric-input-guard` |
| 담당 | 이현우 |
| 상위 에픽 | [S15P21A503-2](https://ssafy.atlassian.net/browse/S15P21A503-2) |

**완료 기준**

1. 다섯 칸에 숫자가 아닌 문자가 들어가지 않는다
2. 상한을 넘는 값이 입력되지 않는다. 붙여넣기는 상한으로 맞춰진다
3. 기존 검증(빈 값·형식·상한 문구)이 그대로 동작한다
4. 상한이 바뀌어도 한 곳만 고치면 되도록 기존 상수를 그대로 쓴다
5. 타이핑·붙여넣기·편집·한글 IME 에서 값이 깨지지 않는 것을 브라우저로 확인한다

---

## 1. 왜 필요한가

`inputMode="numeric"` 은 **모바일 키패드 힌트일 뿐** 데스크톱에서 문자 입력을 막지 않는다.
지금은 무엇이든 받아 두고 **검증이 나중에** 막는 구조라, 다 친 뒤에야 빨간 문구를 본다.

`-842`·`-843` 브라우저 확인에서 나온 요청이다.

## 2. 현재 상태

### 대상 다섯 칸 — 상태 갱신 방식이 **셋 다 다르다**

| 파일·줄 | 칸 | 상한 | 현재 `onChange` |
|---|---|---|---|
| `AdminEventCreate:671` | 최소 베팅액 | `BET_AMOUNT_MAX` 100,000 | `update('minBet', e.currentTarget.value)` + `clearError` ×2 |
| `AdminEventCreate:691` | 최대 베팅액 | `BET_AMOUNT_MAX` | `update('maxBet', …)` + `clearError` |
| `AdminRaffleCreate:304` | 1엔트리 가격 | `ENTRY_PRICE_MAX` 10,000 | `set('entryPrice')(e.target.value)` |
| `AdminRaffleCreate:342` | 당첨 인원 | `PRIZE_QUANTITY_MAX` 10,000 | `set('prizeQuantity')(e.target.value)` |
| `RaffleEntryPage:515` | 응모권 수 | `MAX_ENTRY_QUANTITY` 10,000 | `setInput(…)` + `setIsDirty` + 제출 상태 초기화 |

**갱신 함수 모양이 제각각**이라 공용 *컴포넌트*나 *훅*으로 묶으면 세 화면의 부수 동작
(`clearError`·`setIsDirty`·제출 상태)을 전부 흡수해야 한다. 과하다.

### ⚠️ 티켓 본문의 `fe/src/shared` 는 틀렸다

`fe/src` 에는 **`app/` 과 `features/` 뿐**이고 `shared/` 가 없다. 내가 티켓에 잘못 적었다.

도메인을 모르는 유틸의 실제 자리는 `fe/src/app/` 이다 — `datetime.ts`(17파일이 씀) ·
`uuid.ts`(4파일) 가 같은 성격으로 이미 거기 있다.

## 3. 무엇을 할 것인가

### 3-1. `fe/src/app/numericInput.ts` — 새 파일, 순수 함수 하나

```ts
export function clampNumericInput(raw: string, max: number): string
```

- 숫자가 아닌 문자를 **버린다** (음수 기호·소수점·쉼표·문자·공백)
- 빈 문자열은 빈 문자열로 둔다 — **빈 값은 검증이 다룰 상태**이지 입력 오류가 아니다
- 숫자로 읽어 `max` 를 넘으면 **`String(max)`** 를 돌려준다

`datetime.ts`·`uuid.ts` 와 같은 자리·같은 모양(평범한 export 함수)이라 새 계층이 아니다.

**컴포넌트도 훅도 만들지 않는다.** `fe/AGENTS.md:71` 이 *"모든 컴포넌트에 관성적으로
추가하지 않는다"* 고 경계하는 영역이고, §2 에서 본 대로 부수 동작이 화면마다 다르다.

### 3-2. 다섯 곳 적용 — 값만 감싼다

```diff
- update('minBet', e.currentTarget.value)
+ update('minBet', clampNumericInput(e.currentTarget.value, BET_AMOUNT_MAX))
```

부수 동작(`clearError`·`setIsDirty`)은 **손대지 않는다.**

⚠️ `BET_AMOUNT_MAX` · `ENTRY_PRICE_MAX` 는 지금 `export` 가 아니다(각 파일 안 상수).
`AdminEventCreate` 는 같은 파일이라 그대로 쓰고, `AdminRaffleCreate` 는
`validateCreateForm.ts` 의 `ENTRY_PRICE_MAX` 를 **`export` 로 바꿔야** 한다 — 완료 기준 4
("상한이 한 곳에서 나온다")를 지키려면 숫자를 두 곳에 적을 수 없다.

### 3-3. 🔴 타이핑도 붙여넣기와 같이 상한으로 맞춘다

붙여넣기를 클램프로 정하셨다(2026-09-22). 타이핑만 *"초과 입력 무시"* 로 두면 **같은 칸이
입력 방식에 따라 다르게 굴어** 사용자가 규칙을 못 읽는다. `onChange` 는 타이핑·붙여넣기·
드래그드롭을 구분하지 않으므로 **한 경로로 처리하는 것이 구현상으로도 단순하다.**

> ⚠️ `-808` 이 경계한 *"자릿수를 잘라내면 조용히 다른 수가 된다"* 와 다르다. `maxLength` 는
> **앞에서부터 잘라** `10000` 을 치다 `1000` 이 되지만, 클램프는 **상한값 자체**로 맞춰
> 항상 의미 있는 수(=최댓값)에 선다.

### 3-4. 앞자리 0 은 건드리지 않는다

`00100` 은 숫자만 남기는 규칙을 통과하고 상한 이하라 그대로 남는다.
[S15P21A503-845](https://ssafy.atlassian.net/browse/S15P21A503-845) 의 범위이고 **이 티켓에서
해결하지 않는다** — 여기서 정규화하면 두 티켓이 같은 자리를 다투게 된다.

## 4. 검증

| # | 단계 | 확인 방법 |
|---|---|---|
| 1 | 함수 단위 | 소스에서 `clampNumericInput` 을 추출해 노드로 표 실행 |
| 2 | 상한 출처 | 다섯 칸이 **기존 상수**를 쓰는지 (숫자 리터럴 0건) grep |
| 3 | 기준 3 회귀 | 기존 검증 분기가 그대로 도는지 — `-842`·`-843` 검증 스크립트 재실행 |
| 4 | 🔴 브라우저 | 5화면 × (타이핑 / 붙여넣기 / 중간 편집 / 한글 IME / 전체선택 후 재입력) |
| 5 | MR 직전 | `pnpm lint` · `pnpm typecheck` 각 1회 |

### 4번이 이 티켓에서 가장 크다

`fe/` 에 테스트 러너가 없고 **입력 UX 는 눈으로만 잡히는 버그가 많다.** 특히:

- **한글 IME 조합 중** — `ㅎ` 입력 시 조합 문자열이 `onChange` 로 오는 브라우저가 있다
- **중간 편집** — `100000` 의 앞자리를 지워 `00000` 이 되는 순간
- **전체 선택 후 타이핑** — 첫 글자가 클램프에 걸리는지

## 5. 하지 않을 것

- **런타임 상한 두 칸** — `PublicEventDetail:806`(이벤트별 `maxBet`) · `WithdrawPage:272`
  (보유 잔액). 사용자 결정으로 범위 밖
- **충전 화면** — `ChargePage` 는 프리셋 버튼만 쓴다
- **`maxLength` 추가** — `-808` 이 거부한 방식
- **`type="number"`** — 네 파일이 이미 주석으로 거부해 뒀다
- **앞자리 0 정규화** — `-845` 범위 (§3-4)
- **공용 입력 컴포넌트·훅·폼 라이브러리** (§3-1, `fe/AGENTS.md:71-72`)
- **기존 검증 로직 변경** — 입력 단계만 더한다. 검증은 그대로 둔다

## 6. 열린 질문

**없다.** §3-1 의 자리(`fe/src/app/`)는 `datetime.ts`·`uuid.ts` 선례가 정하고,
§3-3 의 클램프 방침은 붙여넣기 결정에서 따라 나온다. 다르게 원하시면 §3-3 을 바꾼다.

# S15P21A503-843 계획 — 1엔트리 마일리지를 10,000 M 이하로 제한

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-843](https://ssafy.atlassian.net/browse/S15P21A503-843) |
| 브랜치 | `feature/S15P21A503-843-entry-price-cap` |
| 담당 | 이현우 |
| 상위 에픽 | [S15P21A503-2](https://ssafy.atlassian.net/browse/S15P21A503-2) |

**완료 기준**

1. `entryPrice` 가 10,000 을 넘으면 저장되지 않고, 얼마까지인지 알려 주는 문구가 뜬다
2. 상한이 상수 하나에서 나오고, 화면 제한이지 서버 계약이 아니라는 것이 주석에 있다
3. 장수 상한(`MAX_ENTRY_QUANTITY`)과 헷갈리지 않게 두 값의 차이가 주석에 있다

---

## 1. 왜 필요한가

관리자가 정하는 `entryPrice`(1엔트리당 차감 마일리지)에 *"1 이상의 정수"* 검증밖에 없다
(`validateCreateForm.ts:227-231`). 한 장에 1억 마일리지짜리 응모가 만들어진다.

## 2. 현재 상태 — 미러링할 선례가 같은 파일에 있다

`PRIZE_QUANTITY_MAX` 가 **정확히 같은 모양**으로 이미 있다 (`-808` 이 넣었다).

```ts
// :83
export const PRIZE_QUANTITY_MAX = 10_000
// :240-251
if (빈 값)            errors.x = '…입력해 주세요.'
else if (!isPositiveInteger) errors.x = '1 이상의 정수만 입력해 주세요.'
else if (Number(...) > MAX)  errors.x = `… ${format(MAX)} … 이내여야 해요.`
```

이 벌을 그대로 쓴다. **이 파일은 이미 전부 요체**라 `-842` 와 달리 문체 문제가 없다.

### ✅ 앞자리 0 버그는 여기 없다

이 파일의 `isPositiveInteger` 는 `/^[1-9]\d*$/` 로 **BE 와 같다**(`:102`).
`AdminEventCreate` 쪽 `isPositiveIntegerString`(`/^\d+$/`)과 다르다 —
[S15P21A503-845](https://ssafy.atlassian.net/browse/S15P21A503-845) 의 "다른 금액 칸도
확인" 항목에 대한 답이다. **응모 폼은 이미 안전하다.**

## 3. 무엇을 할 것인가

**파일 하나.** `fe/src/features/raffle-events/lib/validateCreateForm.ts`

### 3-1. 상수 하나를 `PRIZE_QUANTITY_MAX` 옆에 둔다

```ts
const ENTRY_PRICE_MAX = 10_000
```

🔴 **`export` 하지 않는다.** 이웃 `PRIZE_NAME_MAX` 등은 컴포넌트가 `maxLength` 로 쓰지만
이 값은 쓸 곳이 없다. (`PRIZE_QUANTITY_MAX` 는 `export` 인데 파일 밖 사용처가 0건이다 —
`-808` 의 잔여물로 보이나 이 티켓에서 건드리지 않는다.)

주석에 적을 것:
- 🔴 **장수 상한과 다른 것을 막는다.** `entryAmount.ts` 의 `MAX_ENTRY_QUANTITY`(10,000)는
  **사용자가 한 번에 넣는 응모권 수**이고, 이것은 **관리자가 정하는 한 장 가격**이다.
  값이 우연히 같아 헷갈리기 쉽다
- 🔴 **총 소모 마일리지(`entryPrice × quantity`)에는 상한이 없다** (사용자 결정 2026-09-21)
- 🔴 **화면 제한이지 서버 계약이 아니다.** `create-raffle-event.request.dto.ts:122` 는
  `@Matches` 뿐이다

### 3-2. 입력칸에 `maxLength` 를 붙이지 않는다

`-808` 이 당첨 인원에 대해 내린 것과 같은 판단이다 — **자릿수를 잘라내면 `10000` 을 치다가
조용히 다른 수가 된다.** 검증으로만 막는다.

### 3-3. 비교는 `Number` 로

`PRIZE_QUANTITY_MAX` 와 같다. 앞 분기에서 숫자만 남았고 **비교뿐**이라(곱셈 없음) 안전 정수를
넘어도 *"1만보다 크다"* 는 뒤집히지 않는다.

## 4. 검증

| # | 단계 | 확인 방법 |
|---|---|---|
| 1 | 소스에서 분기를 뽑아 노드로 실행 | `9999 / 10000 / 10001 / 30억`, 빈 값·소수점·쉼표·`0`·앞자리 0 |
| 2 | 기준 3 회귀 | 당첨 인원 상한이 그대로 도는지 |
| 3 | MR 직전 | `pnpm lint` · `pnpm typecheck` 각 1회 |

## 5. 하지 않을 것

- **BE 검증 추가** (사용자 결정)
- **총 소모 마일리지 상한** — Q1 에서 B(1엔트리 가격)로 확정됐다
- **`MAX_ENTRY_QUANTITY` 변경** — 다른 값이고 다른 화면이다
- **`PRIZE_QUANTITY_MAX` 의 불필요한 `export` 정리** — 보고만 한다
- **입력칸 `maxLength`** (§3-2)

## 6. 열린 질문

**없다.** 미러링할 선례가 같은 파일에 있고 값·대상이 확정됐다.

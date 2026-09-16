# S15P21A503-643 결과 · 릴레이어 밖에 남은 `@app/shared` 리터럴 정리

| | |
|---|---|
| **티켓** | [S15P21A503-643](https://ssafy.atlassian.net/browse/S15P21A503-643) |
| **브랜치** | `chore/S15P21A503-643-shared-constant-literals` |
| **계획서** | [`docs/plan/backend/S15P21A503-643-shared-constant-literals.md`](../../plan/backend/S15P21A503-643-shared-constant-literals.md) |
| **한 줄 결과** | `be/src` 의 상태·방향 리터럴이 **0건**이 됐다. **계획서가 센 네 건이 아니라 여섯 건이었다** |

---

## §0 이 문서에 계속 나오는 것

**`@app/shared`** 는 FE·BE·컨트랙트가 함께 쓰는 패키지다. 상태값(`'QUEUED'` 같은 문자열)이
여기 `as const` 배열로 모여 있다. **왜 한곳에 모으는가** — ERD 가 이 값들을
`String @db.VarChar` 로 저장하고 Prisma enum 도 CHECK 제약도 걸지 않아서, `'CONFIRMD'`
같은 오타를 막는 곳이 이 파일밖에 없다.

---

## §1 구조 — 무엇을 어디서 고쳤나

```
be/src/
├── indexer/handlers/mileage.ts            1건  status: 'CONFIRMED'
├── modules/raffle-events/
│   └── raffle-events.service.ts           1건  status: 'DRAWN'          ← 계획서에 없던 것
└── reconcile/reconcile.report.ts          4건  direction ×2 · status ×2 ← 1건이 계획서에 없던 것
```

**동작은 한 줄도 바뀌지 않는다.** 여섯 자리 전부 *같은 문자열*을 다른 표기로 쓸 뿐이다.

---

## §2 🔴 계획서의 대상이 틀렸다 — 네 건이 아니라 여섯 건

계획서는 *"두 파일에 네 건"* 이라고 적었다. **완료 기준이 요구한 전수 검색을 착수 직전에
다시 돌리니 두 건이 더 나왔다.** 계획서를 먼저 고치고(§2 보강절) 구현했다.

### ① `raffle-events.service.ts:289` — 완료 기준이 강제한다

완료 기준은 `status: '<상태>'` 재-grep **0건**이다. 이걸 빼면 기준을 못 채운다.

그리고 이 파일은 **이미 32번 줄에 상수를 두고 있었다.**

```ts
const [OPEN, CLOSED, DRAWN] = RAFFLE_EVENT_STATUSES;   // :32 — 원래 있던 줄
…
      status: 'DRAWN',                                  // :289 — 여기만 리터럴이었다
```

같은 파일이 같은 값을 두 방식으로 쓰고 있었다. **import 도 상수 선언도 더하지 않고 한
단어만 바꿨다.**

### ② `reconcile.report.ts:129` — 완료 기준에는 안 걸리지만 넣었다

```ts
status: { in: ['REQUESTED', 'BURNED'] },
```

`status: '` 패턴이 아니라 재-grep 에 안 잡힌다. 그래도 넣은 이유가 둘이다.

1. **바로 위 128번 줄과 같은 `where` 객체 안이다.** `direction: WITHDRAW` 아래에 리터럴이
   남으면, 다음 사람은 한쪽만 상수인 이유를 찾느라 시간을 쓴다. **절반만 고치는 것이 안
   고치는 것보다 나쁘다.**
2. **이 모양의 집 관용구가 이미 있다** — `reorg/reorg.service.ts:263` 이
   `status: { in: [PAID, COMPLETED] }` 로 쓴다. 새 양식을 만든 것이 아니다.

⚠️ **이것은 계획서를 벗어난 범위 확대다.** 조용히 하지 않고 계획서와 이 문서에 적었다
(CLAUDE.md §2-3 · `claude-work-rule` 4단계).

---

## §3 코드 — 왜 인덱스가 아니라 구조 분해인가

계획서의 원안은 `const CHARGE = POINT_DIRECTIONS[0]` 이었다. **바꿨다.**

```ts
// reconcile.report.ts — 실제로 쓴 것
const [CHARGE, WITHDRAW] = POINT_DIRECTIONS;
const [REQUESTED, BURNED] = WITHDRAW_STATUSES;
const QUEUED = BET_STATUSES[0];
```

### 🔴 이 티켓에서 유일하게 "조용히" 틀릴 수 있는 지점

`reconcile.report.ts` 는 **불변식 I3·I4·I5 의 정의**다. 파일 주석이 그렇게 못 박고 있다.

```ts
// 🔴 네 질의의 `where` 가 곧 판정식의 정의다. 조건 하나가 바뀌면 불변식의 뜻이 바뀐다
```

`POINT_DIRECTIONS[0]` 과 `[1]` 을 맞바꿔 적으면 **대사 보고가 충전과 인출을 바꿔 센다.**
그런데 **테스트가 안 잡을 수 있다** — 두 질의가 대칭이라 값만 맞바뀌고, 결과는 조용히
*"불일치 없음"* 으로 나온다. 잔액이 실제로 틀어져도 보고서가 초록이면 아무도 모른다.

구조 분해는 그 위험을 **표기 자체로** 없앤다 — 순서가 위치로 강제되고 잘못 칠 숫자가 없다.
`raffle-events.service.ts:32` 가 이미 이 형태라 새 양식도 아니다.

**하나만 필요한 것은 인덱스로 남겼다.** `BET_STATUSES` 를 구조 분해하면 안 쓰는 이름 둘이
생겨 린트가 막는다. `reorg.service.ts:19-21` 이 그 형태의 근거다.

### 조건은 하나도 더하거나 빼지 않았다

`git diff` 에서 `where` 절의 **키 개수와 이름이 전부 그대로**다. 바뀐 것은 값의 표기뿐이다.

---

## §4 검증 결과

| # | 확인한 것 | 결과 |
|---|---|---|
| ① 🔴 인덱스 눈 대조 | `packages/shared/src/statuses.ts` 를 열어 대조 | ✅ 아래 표 |
| ② 재-grep `status: '` | `be/src` (생성물·스펙 제외) | ✅ **0건** |
| ③ 재-grep `direction: '` | 〃 | ✅ **0건** |
| ④ 재-grep `status: { in: [` | 남은 둘이 **모두 상수**인지 | ✅ `[REQUESTED, BURNED]` · `[PAID, COMPLETED]` |
| ⑤ 단위 | `pnpm --filter be test` | ✅ **65 suites / 1,316 passed** — 건수 불변 |
| ⑥ e2e | `pnpm --filter be test:e2e` | ✅ **45 suites / 857 passed** — 건수 불변 |
| ⑦ 대사 정합 | `reconcile.integration-spec.ts` (⑥에 포함) | ✅ 통과 |
| ⑧ 경계 | `pnpm depcruise` | ✅ 343 modules · 위반 0 |
| ⑨ 린트·타입체크 | MR 직전 1회 (배치 마지막에 일괄) | 아래 §6 |

### ① 인덱스 대조 — 실제 배열

| 상수 | 배열 | 쓴 것 |
|---|---|---|
| `BET_STATUSES` | `['QUEUED', 'CONFIRMED', 'REJECTED']` | `[0]`=QUEUED · `[1]`=CONFIRMED ✅ |
| `POINT_DIRECTIONS` | `['CHARGE', 'WITHDRAW']` | 구조 분해 — 순서 그대로 ✅ |
| `WITHDRAW_STATUSES` | `['REQUESTED', 'BURNED', 'COMPLETED', 'FAILED']` | 앞 둘만 구조 분해 ✅ |
| `RAFFLE_EVENT_STATUSES` | `['OPEN', 'CLOSED', 'DRAWN']` | 파일에 있던 `DRAWN` 재사용 ✅ |

⑤⑥의 **건수 불변**이 값이 안 바뀌었다는 증거다. 값이 하나라도 달라지면 대사·마일리지
스펙이 먼저 깨진다 — 이 파일들의 리터럴은 전부 질의 조건이라 틀리면 결과 집합이 비거나
달라진다.

---

## §5 변이 실험을 안 한 이유

470 이 이미 실측했다 — `@app/shared` 는 `dist` 로 해석되므로, 상수를 지우거나 인덱스를
줄이면 `pnpm --filter @app/shared build` 후 컴파일러가 `TS2493` 으로 막는다. **이 티켓은
값을 새로 추가하는 것이 아니라 기존 참조로 바꾸는 것**이라 같은 실험을 반복할 값이 없다.

다만 §3 의 위험(0/1 뒤집기)은 컴파일러가 **못 잡는다** — 그래서 실험 대신 **구조 분해로
표기 자체를 바꿔** 그 실수의 여지를 없앴다. 그것이 §3 의 요점이다.

---

## §6 아직 안 한 것 / 남은 위험

- **`pnpm lint` · `pnpm typecheck`** — 이 배치(624·643·644·642)의 **마지막에 각각 한 번**
  돌린다. CLAUDE.md §5 가 MR 직전 1회로 제한한다. 미실행 상태로 이 문서를 쓴다.
- **스펙 파일의 리터럴 182건은 그대로 뒀다.** 의도다 — 테스트가 기대값을 리터럴로 적지
  않고 상수로 적으면, **상수가 틀렸을 때 테스트도 함께 틀려 서로를 못 잡는다.**
- **이 티켓은 규칙을 강제하지 않는다.** 새 코드가 `status: 'QUEUED'` 를 쓰면 아무도 막지
  않는다. 감사가 22건을 세고 → 470 이 27건을 고치고 → 여기서 또 6건이 나온 흐름 자체가
  *"막는 것이 없으면 다시 는다"* 를 보여 준다. 린트 규칙으로 잠그는 것은 별도 결정이다.

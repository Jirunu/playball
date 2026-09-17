# S15P21A503-643 · 릴레이어 밖에 남은 `@app/shared` 리터럴 정리

| | |
|---|---|
| **티켓** | [S15P21A503-643](https://ssafy.atlassian.net/browse/S15P21A503-643) |
| **브랜치** | `chore/S15P21A503-643-shared-constant-literals` (base `develop`) |
| **담당** | 이예준 · SP 1 · Low · `BE` · 에픽 [440](https://ssafy.atlassian.net/browse/S15P21A503-440) |
| **완료 기준** | 네 곳이 `@app/shared` 상수를 참조하고, `be/src` 전체에서 `status: '<상태>'` 와 `direction: '<방향>'` 재-grep 이 0건이다(생성물·스펙 제외). 값이 바뀌지 않았음을 기존 테스트가 보장한다 |
| **출처** | 감사 CMN-11 · S15P21A503-470 결과 문서 §6 |

---

## 1. 왜 남았나

감사 CMN-11 은 프로덕션 상태 리터럴을 **22건**으로 세고 그중 20건이 `relayer.service.ts`
라고 적었다. S15P21A503-470 이 그 파일을 처리했으므로(실측 27건) **나머지 2건**이 남는다.

재-grep 하니 **같은 파일에 방향 리터럴 2건이 더** 있었다. 감사가 *"상태 리터럴"* 만 세서
빠졌을 뿐, `POINT_DIRECTIONS` 로 대체된다는 점에서 같은 종류다.

---

## 2. 대상 — 세 파일에 여섯 건 (착수 직전 전수 검색으로 정정)

```ts
// indexer/handlers/mileage.ts:41
where: { eventId, status: 'CONFIRMED' }

// reconcile/reconcile.report.ts:118 · 122 · 128 — 같은 Promise.all 블록 안이다
where: { userId, direction: 'CHARGE' }
where: { userId, status: 'QUEUED' }
where: { userId, direction: 'WITHDRAW', … }
```

**세 건이 한 블록에 있다.** 그중 하나만 고치고 나가면 다음 사람이 같은 파일을 다시 연다 —
그래서 티켓 범위를 넓혔다(설명에 근거를 적었다).

### 🔴 착수 직전 전수 검색이 두 건을 더 찾았다 (보강)

위 넷은 계획을 쓸 때 센 것이고, **완료 기준이 요구한 전수 검색을 착수 직전에 다시
돌리니 두 건이 더 나왔다.**

```ts
// modules/raffle-events/raffle-events.service.ts:289
status: 'DRAWN',

// reconcile/reconcile.report.ts:129 — 바로 위 128 과 같은 where 객체 안이다
status: { in: ['REQUESTED', 'BURNED'] },
```

**첫째는 완료 기준이 강제한다.** `status: '<상태>'` 재-grep 0건을 만들려면 빼놓을 수 없다.
게다가 **그 파일은 이미 32번 줄에 `const [OPEN, CLOSED, DRAWN] = RAFFLE_EVENT_STATUSES;`
를 두고 있다** — 상수가 이미 스코프에 있는데 289번 줄만 리터럴이다. import 도 상수 선언도
필요 없이 한 단어만 바꾸면 된다.

**둘째는 완료 기준의 문자열 패턴에는 안 걸린다** (`status: '` 가 아니라 `status: { in: [`).
그래도 넣는 이유는 둘이다.

1. **128번 줄과 같은 객체 안이다.** `direction: WITHDRAW` 바로 아래에
   `status: { in: ['REQUESTED', 'BURNED'] }` 가 남으면, 다음 사람은 한쪽만 상수인 이유를
   찾느라 시간을 쓴다. 절반만 고치는 것이 안 고치는 것보다 나쁘다.
2. **이 모양의 집 관용구가 이미 있다.** `reorg/reorg.service.ts:263` 이
   `status: { in: [PAID, COMPLETED] }` 로 쓴다 — 배열 안에 상수를 넣는 형태가 이미 정착해
   있으므로 새 양식을 만드는 것이 아니다.

⚠️ **이것은 계획서를 벗어난 범위 확대다.** 조용히 하지 않고 여기 적고 사용자에게 보고한다
(CLAUDE.md §2-3 · `claude-work-rule` 4단계).

---

## 3. 🔴 `reconcile.report.ts` 는 조심해서 만진다

그 블록 바로 위에 이런 주석이 있다.

```ts
// 🔴 네 질의의 `where` 가 곧 판정식의 정의다. 조건 하나가 바뀌면 불변식의 뜻이 바뀐다 —
// `be/test/fixtures/invariants.ts` 에 있던 것을 **그대로** 옮겼다.
```

이 파일은 **불변식 I3·I4·I5 의 정의**다. 리터럴을 상수로 바꾸는 것은 **값이 같음이
보장될 때만** 안전하다. `BET_STATUSES[0] === 'QUEUED'` 같은 등식을 눈으로 확인하고,
`@app/shared` 의 배열 순서가 근거다.

**조건을 하나도 더하거나 빼지 않는다.** 이 티켓은 표기만 바꾼다.

---

## 4. 무엇을 할 것인가

각 파일 상단에 470·`settle.ts` 와 같은 관용구로 상수를 두고 치환한다.

```ts
// mileage.ts
import { BET_STATUSES } from '@app/shared';
const CONFIRMED = BET_STATUSES[1]; // 'CONFIRMED'

// reconcile.report.ts
import { BET_STATUSES, POINT_DIRECTIONS, WITHDRAW_STATUSES } from '@app/shared';
const [CHARGE, WITHDRAW] = POINT_DIRECTIONS;
const [REQUESTED, BURNED] = WITHDRAW_STATUSES;
const QUEUED = BET_STATUSES[0]; // 'QUEUED'

// raffle-events.service.ts — 상수가 이미 32번 줄에 있다. 선언을 더하지 않는다
status: DRAWN,
```

### 🔴 인덱스 대신 구조 분해를 쓴다 (보강)

원래 `const CHARGE = POINT_DIRECTIONS[0]` 처럼 쓰려 했다. 바꾼다.

⚠️ **0/1 을 뒤집으면 대사 보고가 충전과 인출을 바꿔 세고, 그 결과는 *"불일치 없음"* 으로
조용히 나온다.** 스펙도 안 깨진다 — 두 질의가 대칭이라 값만 맞바뀌고 합계 검사는 통과할
수 있다. 이 티켓에서 **유일하게 조용히 틀릴 수 있는 지점**이다.

`const [CHARGE, WITHDRAW] = POINT_DIRECTIONS` 는 그 위험을 **표기 자체로** 없앤다 — 순서가
위치로 강제되고 잘못 칠 숫자가 없다. `raffle-events.service.ts:32` 가 이미 이 형태다.

앞에서부터 연속으로 필요한 것(`POINT_DIRECTIONS` 둘, `WITHDRAW_STATUSES` 앞 둘)은 구조
분해하고, 하나만 필요한 것(`BET_STATUSES[0]`·`[1]`)은 인덱스를 쓴다 — 구조 분해하면 안 쓰는
이름이 생겨 린트가 막는다. `reorg.service.ts:19-21` 이 후자의 근거다.

---

## 5. 검증

| 단계 | 확인 방법 |
|---|---|
| ① 값 불변 | `pnpm --filter be test` · `test:e2e` — **건수 불변**. 값이 하나라도 달라지면 대사·마일리지 스펙이 깨진다 |
| ② 남은 리터럴 0 | `status: '` 와 `direction: '` 재-grep **0건** |
| ③ 🔴 인덱스 검증 | `POINT_DIRECTIONS` · `BET_STATUSES` 의 실제 배열을 열어 0/1/2 가 의도한 값인지 **눈으로 대조**하고 결과 문서에 적는다 |
| ④ 대사 정합 | `reconcile.integration-spec.ts` 가 통과한다 — 이 파일이 판정식의 정의이므로 그 스펙이 그물이다 |
| ⑤ 린트·타입체크·경계 | MR 직전 1회 + `depcruise` |

**470 에서 배운 것 하나** — `@app/shared` 는 `dist` 로 해석되므로, 변이 실험을 한다면
`pnpm --filter @app/shared build` 를 거쳐야 한다. 이 티켓에는 변이 실험이 없다(추가하는
것이 아니라 참조로 바꾸는 것이고, 470 이 이미 *"컴파일러가 반응한다"* 를 실측했다).

---

## 6. 하지 않을 것

- **조건 추가·삭제** — §3
- **`reconcile.report.ts` 의 다른 부분** — 판정식 본체는 건드리지 않는다
- **스펙 파일의 리터럴** — 테스트가 기대값을 리터럴로 적는 것은 **의도다.** 상수로 바꾸면
  상수가 틀렸을 때 테스트도 함께 틀려 서로를 못 잡는다

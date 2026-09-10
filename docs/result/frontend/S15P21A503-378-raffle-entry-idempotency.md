# S15P21A503-378 — 응모 투입 멱등 제출 처리 구현 (결과)

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-378](https://ssafy.atlassian.net/browse/S15P21A503-378) |
| 유형 · 우선순위 · SP | 작업 · Medium · **2** |
| 상위 에픽 | [S15P21A503-101](https://ssafy.atlassian.net/browse/S15P21A503-101) `[DEV] 2.3 사용자가 이벤트에 마일리지 투입한다.` |
| 담당 · 상태 | 이현우 · `진행 중` (머지 후 `완료`) |
| 브랜치 | `feature/S15P21A503-378-raffle-entry-idempotency` (**`-377` 기준**) |
| 계획서 | [`docs/plan/frontend/S15P21A503-378-raffle-entry-idempotency.md`](../../plan/frontend/S15P21A503-378-raffle-entry-idempotency.md) |

**한 줄 결과** — 재시도가 **같은 멱등키**를 보내고, 연속 클릭이 요청을 하나만 만들며,
성공 후 재조회 없이 잔액이 갱신된다. `-377` 이 남긴 이중 차감 위험을 없앴다.

---

## 0. 개념 — 멱등키는 "시도" 가 아니라 "의도" 에 붙는다

```
사용자가 5개를 넣으려 한다  ← 이것이 하나의 "의도"
  ├─ 1차 시도 → 네트워크 끊김. 서버에 닿았는지 모른다
  └─ 2차 시도 → **같은 키**를 보낸다 → 서버가 앞선 결과를 그대로 돌려준다 (차감 1회)

사용자가 7개로 바꾼다      ← **다른 의도** → 새 키
```

키를 시도마다 새로 만들면 2차 시도가 **두 번째 차감**을 만든다. 그것이 `-377` 에 남아 있던
위험이고, 이 티켓이 없앤 것이다.

---

## 1. 🔴 티켓 규칙 하나가 전제부터 어긋났다 — 확인한 사실

티켓이 *"`features/auth` 가 들고 있는 마일리지 잔액이 낡은 값이 되니 투입 성공 시 함께
맞춰 넣으라"* 고 했고, 완료 기준에 *"헤더와 내 정보의 마일리지 잔액이 같이 줄어들어 있다"*
를 뒀다.

**`features/auth` 는 잔액을 들고 있지 않다.**

| 확인 대상 | 실제 |
|---|---|
| `AuthUser` (세션 상태) | `userId` · `nickname` · `walletAddress` · `role` — **잔액 없음** |
| `AuthState` (`useAuth()` 반환) | `status` · `user` · `logIn` · `logOut` — **잔액도 setter 도 없음** |
| `AppHeader.tsx` | 링크와 로그아웃뿐. **마일리지를 표시하지 않는다** |
| 잔액을 쓰는 화면 | **9곳 전부** `authAdapter.getMyProfile(userId)` 를 각자 mount 때 조회 |

즉 **동기화할 공유 상태가 없고, 낡을 값도 없다.** 내 정보 화면은 들어갈 때마다 새로 읽으므로
투입 후 이동하면 이미 줄어든 값이 보인다. 헤더는 잔액을 아예 그리지 않는다.

**아무것도 만들지 않았다.** 티켓이 *"새 잔액 상태를 만들지 말라"* 고 명시했고, 만들 대상도
없다. 이 규칙은 지킬 것이 없어 자연히 충족된다.

> ⚠️ **완료 기준 중 "헤더의 잔액" 항목은 확인할 수 없다** — 헤더에 그 표시가 없다. 헤더에
> 잔액을 넣을지는 별도 판단이 필요하다(§5-2).

---

## 2. 구조

```
fe/src/features/raffle-events/
├── lib/entryRequestId.ts            ★ 신규 — 멱등키 수명 (import 0개)
├── lib/entryAmount.ts               ← + EntryInvalidCode
└── components/RaffleEntryPage.tsx   ← 제출 핸들러 · 래치 · 재시도
```

---

## 3. 코드

### 3-1. `entryRequestId.ts` — 의도 키

```ts
entryIntentKey(eventId, quantity)  →  `${eventId}|${quantity}`

resolveEntryIntent(held, eventId, quantity)
  held 의 키가 같으면  → held 를 그대로 (같은 requestId)
  다르면               → { key, requestId: crypto.randomUUID() }
```

`crypto.randomUUID()` 를 쓴다 — `uuid` 같은 의존성을 추가하지 않는다. 브라우저 내장이다.

**함수가 상태를 갖지 않는다.** 쥐는 것은 컴포넌트(`useRef`)이고, 이 파일은 *"이번에 쓸 키가
무엇인가"* 만 답한다. 그래서 import 0개인 순수함수로 남는다.

### 3-2. 세 겹의 방어

| # | 무엇 | 왜 |
|---|---|---|
| ① | **의도 단위 멱등키** | 재시도가 이중 차감을 만들지 않는다 |
| ② | **`useRef` 연속 클릭 래치** | 같은 tick 의 두 번째 클릭은 state 로 못 막는다 |
| ③ | **핸들러 진입 재확인** | 버튼 `disabled` 만으로는 부족하다 — Enter 로도 submit 된다 |

②는 베팅 제출(`useBetSubmission`)이 실제로 세 번 나갔던 자리와 같은 방어다(코드 규칙 8).

성공하면 키를 놓고(`intentRef.current = null`), **실패하면 놓지 않는다** — 다시 누르면
같은 키가 나가야 한다.

### 3-3. 🔴 재시도를 잔액으로 막지 않는다

티켓의 규칙이다 — *"잔액이 0 이 된 뒤 재시도해도 성공한다. 서버가 멱등 선조회를 차감보다
먼저 하기 때문이다."*

앞선 시도가 서버에 닿아 이미 차감이 끝났을 수 있다. 그때 화면이 *"잔액 부족"* 으로 버튼을
잠그면 **이미 성공한 응모를 사용자가 확인할 길이 없어진다.**

구현:

```ts
const isRetry =
  submit.kind === 'failed' &&
  check.code === 'INSUFFICIENT' &&        // 잔액 때문에 막힌 것뿐이고
  submit.intentKey === entryIntentKey(event.id, quantity)   // 같은 의도다

const canSubmit = (check.kind === 'VALID' || isRetry) && !isBusy && submit.kind !== 'done'
```

**형식 오류는 그대로 막는다** — 그건 보낼 수 없는 값이다. 그래서 `checkEntryQuantity` 에
**사유 코드**(`EMPTY` · `FORMAT` · `TOO_SMALL` · `TOO_LARGE` · `INSUFFICIENT`)를 추가해
`INSUFFICIENT` 만 골라냈다. 문구 문자열로 가르면 문구를 다듬는 순간 조용히 깨진다.

재시도일 때 사용자에게도 알린다 — *"앞선 요청이 서버에 닿았을 수 있어 같은 요청으로 다시
보냅니다. 마일리지가 두 번 빠지지 않습니다."*

### 3-4. 응답으로 갱신하고 재조회하지 않는다

성공 응답의 `myMileageBalance` · `myEntries` 를 그대로 그린다. 투입은 즉시 확정이라 응답
시점에 값이 정해져 있다 — `GET /users/:userId` 를 다시 부를 이유가 없다.

성공 화면에 **남은 마일리지**를 추가했다. 나간 쪽이 어느 내역에도 남지 않으므로(ADR-0008),
이 숫자가 사용자가 확인할 수 있는 유일한 자리다.

---

## 4. 검증 결과

### 4-1. 멱등키 수명 10종 — 전부 통과

구현 파일을 그대로 `import` 해서 실행했다.

| 확인 | 결과 |
|---|---|
| 첫 제출에 키가 생긴다 · UUID 모양 | ✅ |
| **같은 수량 재시도 → 같은 `requestId`** | ✅ |
| **수량을 바꾸면 새 `requestId`** | ✅ |
| 다른 이벤트면 새 `requestId` | ✅ |
| 바꿨다 되돌리면 새 `requestId` | ✅ |
| 성공 후(키를 놓은 뒤) 같은 수량도 새 의도 | ✅ |
| 키 형식 `12\|5` · 수량·이벤트를 가른다 | ✅ |

### 4-2. 검증 함수 15종 재실행 — 전부 통과

사유 코드를 추가한 뒤에도 판정과 문구가 그대로다.

### 4-3. 실행한 명령

| 확인 | 결과 |
|---|---|
| `pnpm --filter fe lint` | ✅ 통과 — **한 번 잡혔다가 고쳤다**(§5-1) |
| `pnpm --filter fe exec tsc -b` | ✅ 통과 |
| `pnpm fe:build` | ✅ 통과 |

### 4-4. 🔴 실행하지 못한 것

| 항목 | 상태 |
|---|---|
| **연속 클릭이 요청을 하나만 만드는가** | **미확인** — 네트워크 탭이 필요하다 |
| **실패 후 재시도가 같은 `requestId` 를 보내는가** | 순수함수 수준은 확인(§4-1). **실제 전송은 미확인** |
| 재시도 안내 문구가 보이는가 | 코드 분기만 확인 |
| 성공 후 잔액 표시 | 코드 분기만 확인 |

---

## 5. 완료 기준 점검 · 남은 것

### 5-1. 완료 기준

| 기준 | 상태 |
|---|---|
| 실패 후 재시도가 같은 `requestId` 를 보낸다 | ✅ §4-1 (실제 전송은 육안 미확인) |
| 수량을 바꾸면 새 `requestId` | ✅ §4-1 |
| 연속 클릭이 요청을 하나만 만든다 | ⚠️ `useRef` 래치 + 핸들러 재확인. **육안 미확인** |
| 성공 시 재조회 없이 잔액이 갱신된다 | ✅ 응답값을 그린다 |
| 투입 성공 후 **헤더**의 마일리지가 줄어 있다 | ❌ **확인 불가 — 헤더에 잔액 표시가 없다**(§1) |
| 투입 성공 후 **내 정보**의 마일리지가 줄어 있다 | ✅ 그 화면이 mount 때 새로 읽는다 |

### 5-2. 남은 것

**헤더에 마일리지 잔액이 없다.** 티켓의 완료 기준이 그것을 전제했지만 현재 헤더는 표시하지
않는다. 넣을지는 별도 판단이 필요하다 — 이 티켓에서 임의로 추가하지 않았다(요청받지 않은
기능이고, 넣으면 전역 잔액 상태가 필요해져 티켓이 금지한 방향이 된다).

**린트가 한 번 잡았다** — 재시도 판정에서 `useRef` 를 렌더 중에 읽었다(`react(refs)`).
`failed` 상태가 `intentKey` 를 함께 들고 있게 바꿨다. 결과적으로 **읽는 시점이 갈렸다** —
ref 는 `requestId` 를(핸들러 전용), state 는 `intentKey` 를(렌더 전용) 맡는다.

**409 원인별 문구 분기는 `-379` 다.** 지금은 서버 문구를 그대로 낸다.

---

## 6. 바뀐 파일

```
fe/src/features/raffle-events/lib/entryRequestId.ts       | 신규
fe/src/features/raffle-events/lib/entryAmount.ts          | + EntryInvalidCode
fe/src/features/raffle-events/components/RaffleEntryPage.tsx | 제출 핸들러·래치·재시도
```

**`.env`·생성물·임시 파일·새 의존성 없음.** `crypto.randomUUID()` 는 브라우저 내장이다.

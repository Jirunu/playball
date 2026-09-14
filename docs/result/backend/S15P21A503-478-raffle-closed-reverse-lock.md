# S15P21A503-478 결과 — 마감된 응모를 OPEN 으로 고정한 역방향 잠금 정정

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-478](https://ssafy.atlassian.net/browse/S15P21A503-478) |
| 제목 | [BE] 마감된 응모를 OPEN 으로 고정한 역방향 잠금 정정 |
| 브랜치 | `bugfix/S15P21A503-478-raffle-closed-reverse-lock` (base `develop` = `53bd3e4`) |
| 계획서 | [S15P21A503-478-raffle-closed-reverse-lock.md](../../plan/backend/S15P21A503-478-raffle-closed-reverse-lock.md) |
| 해소 | `TST-03` (역방향 잠금, 감사 §3-3) |

**한 줄 결과** — 마감이 지난 응모가 내 응모 목록에서 영원히 `OPEN` 으로 보이던 것을 고쳤다. 같은 도메인의 목록 API 는 이미 올바르게 파생하고 있었다.

---

## 0. 개념

| 말 | 뜻 |
|---|---|
| **역방향 잠금** | 결함이 있는 동작을 테스트가 *"정답"* 으로 고정해 둔 것. 고치면 테스트가 깨진다 |
| **파생 상태** | DB 에 저장하지 않고 조회 시점에 계산해서 내보내는 상태 |

---

## 1. 무엇이 문제였나

### 1-1. 응모는 `CLOSED` 를 저장하지 않는다

마감 잡이 없어 `status` 는 `OPEN` 에서 곧장 `DRAWN` 으로 간다. `raffle-draw.service.ts:254-256` 이 그 사실을 적어 두었다.

> 명단 고정 판정은 `status` 가 아니라 `closesAt` 이다 — **마감 잡을 두지 않아 `CLOSED` 는 저장되지 않는 파생값이다.**

그래서 노출할 때 파생해야 한다.

### 1-2. 두 API 가 서로 다른 답을 주고 있었다

| API | 하는 일 |
|---|---|
| 응모 **목록** (`raffle-events.service.ts`) | `deriveStatus` 로 파생 ✅ |
| **내 응모** (`raffle-entries.service.ts`) | DB `status` 를 그대로 내보냄 ❌ |

마감이 지난 응모가 내 응모 목록에서 **영원히 `OPEN`** 이었다.

### 1-3. 문서는 이미 `CLOSED` 를 약속하고 있었다

`my-entries.response.dto.ts` 의 `isWinner` 설명이 *"`null` — 아직 추첨 전이다 (`OPEN` · `CLOSED`)"* 이고 컨트롤러 문서도 같다. **문서가 코드보다 앞서 있었다** — 서비스는 그 값을 낼 수 없었다.

### 1-4. 그리고 테스트가 그것을 정답으로 고정했다

`my-page-history.e2e-spec.ts` 가 `closesAt` 이 과거인 응모를 심고 `expect(openRow?.raffleStatus).toBe('OPEN')` 을 단정했다. **고치면 깨지는 상태** — 감사가 `TST-03` 으로 분류한 이유다.

---

## 2. 구조

```
be/src/modules/raffle-events/
├── raffle-events.service.ts    ← deriveStatus 를 export
└── raffle-entries.service.ts   ← 파생 적용 + closesAt select + now 단일 캡처

be/test/my-page-history.e2e-spec.ts   ← 단정 뒤집기 + "마감 전" 케이스 추가
```

로직을 복제하지 않았다 — **복제하면 두 벌이 되어 다시 갈라진다**(이 티켓이 고치는 문제가 정확히 그것이다).

---

## 3. 코드

### 3-1. `deriveStatus` 공유

```ts
export function deriveStatus(stored: string, closesAt: Date, now: Date): string {
  if (stored === OPEN && closesAt.getTime() <= now.getTime()) return CLOSED;
  return stored;
}
```

함수 본문은 **한 글자도 바뀌지 않았다.** `export` 만 붙이고, 왜 공유하는지를 주석에 남겼다.

### 3-2. 내 응모 서비스

```ts
const now = new Date();   // 🔴 한 번만 잡는다
…
raffleStatus: deriveStatus(
  row.raffleEvent.status,
  row.raffleEvent.closesAt,
  now,
) as MyRaffleEntryItemDto['raffleStatus'],
```

`select` 에 `closesAt` 을 더했다.

**`now` 를 한 번만 잡는 이유**: 행마다 `new Date()` 를 부르면 한 페이지 안에서 마감 경계가 흔들려 같은 응답에 모순된 상태가 섞일 수 있다.

### 3-3. 테스트 — 두 방향을 함께 잠갔다

| 케이스 | `closesAt` | 기대 |
|---|---|---|
| 마감됐지만 추첨 전 | 과거 (기존 픽스처) | **`CLOSED`** ← 뒤집은 단정 |
| 아직 마감 전 | 미래 (새로 심음) | `OPEN` |

한쪽만 두면 판정이 *"항상 CLOSED"* 로 퇴화해도 통과한다. 둘 다 `isWinner` 는 `null` 이어야 한다 — DTO 문서가 그렇게 적고 있다.

새 픽스처만 **상대 시각**(`Date.now() + 365일`)을 쓴다. 나머지는 고정 날짜(`at()`)라 시간이 흐르면 전부 과거가 되는데, 이 줄은 *"미래"* 라는 성질 자체가 단정 대상이다.

---

## 4. 검증 결과

### 4-1. 재현

단정을 `CLOSED` 로 먼저 뒤집었다.

```
● 🔴 마감 시각이 지났으면 CLOSED 이고 isWinner 는 null 이다
    Expected: "CLOSED"
    Received: "OPEN"
```

### 4-2. 픽스처 추가가 다른 단정 셋을 흔들었다 — 값을 맞췄다

응모 한 장이 늘어 건수·합계가 달라졌다. **단정을 약화시키지 않고 값만 갱신했다.**

| 테스트 | 전 | 후 |
|---|---|---|
| 내 응모만 최신순으로 | `totalElements` 2, 배열 2개 | 3, 배열 3개 (최신순: 미래 → 마감 → 추첨완료) |
| 페이지 경계 (응모) | `totalPages` 2 | 3 |
| 적립 합 − 나간 합 | `spent` 400 · 차 −50 | 500 · −150 |

마지막 것은 관계식 자체가 관심사라 값이 맞는지 계산해 확인했다 — 적립 350(=100+250), 나간 것 5장 × 100 = 500.

### 4-3. 변이 실측

| 변이 | 결과 |
|---|---|
| `deriveStatus(...)` 를 `row.raffleEvent.status` 로 되돌림 | **1 failed** — 뒤집은 단정이 잡는다 |

`DRAWN` 회귀도 함께 확인했다 — `deriveStatus` 는 `OPEN` 만 건드리므로 추첨 완료 응모는 그대로다(같은 스펙의 기존 단정이 통과).

### 4-4. 전체 스위트

```
shared            58 passed / 58
be 단위         1220 passed / 1220
e2e · 통합       798 passed · 29 skipped · 6 todo / 833   (+1)
```

### 4-5. 정적 검사

```
pnpm lint       0
pnpm typecheck  0
pnpm depcruise  0   (333 modules, 1385 dependencies)
```

---

## 5. 🔴 FE 전달 사항 — 응답 값이 바뀐다

**`GET /users/{userId}/entries` 의 `raffleStatus` 에 `CLOSED` 가 새로 나타난다.**

| 상태 | 뜻 | `isWinner` |
|---|---|---|
| `OPEN` | 아직 응모할 수 있다 | `null` |
| **`CLOSED`** | **마감됐고 추첨 대기 중** | `null` |
| `DRAWN` | 추첨이 끝났다 | `true` / `false` |

전에는 `OPEN` 과 `DRAWN` 만 나왔다. FE 가 그 둘만 분기하고 있다면 **마감된 응모가 어느 쪽에도 걸리지 않는다.**

- 응모 **목록** API 는 원래부터 `CLOSED` 를 냈으므로 그쪽 화면은 이미 다루고 있을 수 있다.
- Swagger 의 `raffleStatus` enum 은 `RAFFLE_EVENT_STATUSES` 라 원래부터 셋을 다 담고 있었다 — **스키마는 안 바뀌고 실제로 나오는 값만 늘어난다.**

---

## 6. 아직 안 끝난 것 · 남은 위험

### 🟡 SP 1 보다 큰 작업이었다

티켓 제목이 *"역방향 잠금 정정"* 이라 테스트만 고치는 일로 보였지만, 실제로는 **서비스 동작과 API 응답이 바뀌었다.** 픽스처만 고치는 선택지(안 B)도 있었으나 그러면 결함이 남고 감사의 분류가 무의미해져 고르지 않았다.

### 🟡 마감 잡은 여전히 없다

`CLOSED` 는 계속 저장되지 않는 파생값이다. 조회하는 곳이 늘 때마다 `deriveStatus` 를 부르는 것을 기억해야 하고, **그것을 강제하는 장치는 없다.** 지금 호출자는 둘이다.

세 번째 호출자가 생기면 `deriveStatus` 를 별도 파일로 옮기는 편이 낫다 — 지금은 `CLAUDE.md` 2-2 를 따라 있던 자리에 두었다.

### 🔵 다른 응모 응답 DTO 는 확인하지 않았다

`raffleStatus` 를 내는 곳이 더 있는지 전수 조사하지 않았다. 검색으로 찾은 것은 목록·내 응모 둘뿐이었다.

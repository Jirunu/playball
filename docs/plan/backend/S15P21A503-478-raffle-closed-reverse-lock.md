# S15P21A503-478 계획 — 마감된 응모를 OPEN 으로 고정한 역방향 잠금 정정

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-478](https://ssafy.atlassian.net/browse/S15P21A503-478) |
| 제목 | [BE] 마감된 응모를 OPEN 으로 고정한 역방향 잠금 정정 |
| 브랜치 | `bugfix/S15P21A503-478-raffle-closed-reverse-lock` (base `develop` = `53bd3e4`) |
| 담당 | 이예준 |
| 상위 에픽 | [S15P21A503-440](https://ssafy.atlassian.net/browse/S15P21A503-440) |
| SP · 우선순위 | 1 · Medium |
| 해소 | `TST-03` (역방향 잠금 해소, 감사 §3-3) |

**완료 기준 (티켓 원문)**
> 픽스처의 `closesAt` 과 기대 상태가 실제 마감 판정과 일치한다. 단정을 뒤집는 것이 완료 조건이고, 뒤집은 뒤 응모 상태 판정이 맞는지 함께 확인한다.

---

## 1. 무엇이 문제인가

### 1-1. 같은 도메인의 두 API 가 서로 다른 답을 준다

응모 이벤트는 DB 에 **`CLOSED` 상태를 직접 저장하지 않는다.** 주기적으로 상태를 바꿔주는 마감 배치 잡을 두지 않았기 때문에, DB `status` 컬럼은 `OPEN` 에서 시작해 추첨 시점에 곧장 `DRAWN` 으로 전이된다.
`raffle-draw.service.ts:254-256` 주석에서도 이를 명시하고 있다:

> 명단 고정 판정은 `status` 가 아니라 `closesAt` 이다 — **마감 잡을 두지 않아 `CLOSED` 는 저장되지 않는 파생값이다.** `status === 'CLOSED'` 로 판정하면 영원히 거짓이 되므로

그래서 클라이언트에 응답할 때 마감 시각(`closesAt`)을 보고 동적으로 파생해야 하며, **응모 목록 조회 API 는 실제로 그렇게 구현되어 있다.**

```ts
// be/src/modules/raffle-events/raffle-events.service.ts:406-409
function deriveStatus(stored: string, closesAt: Date, now: Date): string {
  if (stored === OPEN && closesAt.getTime() <= now.getTime()) return CLOSED;
  return stored;
}
```

**그러나 마이페이지의 "내 응모 내역 API" 는 이 파생을 하지 않는다.**

```ts
// be/src/modules/raffle-events/raffle-entries.service.ts:121-122
raffleStatus: row.raffleEvent.status as MyRaffleEntryItemDto['raffleStatus'],
```

DB 컬럼 값을 날것 그대로 내보내고 있다. 그 결과 마감 시각이 이미 지난 응모 이벤트가 **사용자 화면에서는 영원히 `OPEN` 으로 노출**된다.

### 1-2. API 문서와 DTO 는 `CLOSED` 가 나온다고 명시되어 있다

`my-entries.response.dto.ts` 의 `isWinner` 설명:

> `null` — 아직 추첨 전이다 (**`OPEN` · `CLOSED`**)

컨트롤러 문서도 마찬가지다 — *"추첨 전(`OPEN`·`CLOSED`)에는 `false` 가 아니라 `null` 이다"*.
**문서와 스웨거는 `CLOSED` 를 약속하고 있는데, 실제 서비스 코드는 절대 `CLOSED` 를 반환하지 못하고 있었다.**

### 1-3. 그 결함을 테스트가 정답으로 고정하고 있다 (역방향 잠금)

`my-page-history.e2e-spec.ts` 가 `closesAt: at(59)`(= `2026-09-08 01:59`, **과거**)인 응모를 `status: 'OPEN'` 으로 생성해 두고 이렇게 단정한다.

```ts
// be/test/my-page-history.e2e-spec.ts:432
expect(openRow?.raffleStatus).toBe('OPEN');
```

실제로는 `closesAt < now` 이므로 마감 판정상 `CLOSED` 여야 정상이다.
하지만 서비스 코드가 버그로 `OPEN` 을 뱉고 있었고, 테스트가 그 버그를 '정답'으로 단정(역방향 잠금)하고 있었다.
마감 판정을 정상화하면 이 테스트가 깨지게 된다.

---

## 2. 조사한 것 — 함정과 대응

### 2-1. 🔴 단순 테스트 수정이 아니다 — API 응답이 바뀐다

티켓 제목이 *"역방향 잠금 정정"* 이라 픽스처만 손보는 일로 오해하기 쉽지만, **서비스 코드를 고치면 API 응답의 `raffleStatus` 에 실제로 `CLOSED` 가 나타난다.**
프론트엔드가 `raffleStatus` 를 `OPEN` 과 `DRAWN` 2가지만 상정하고 분기했다면 마감 상태 분기가 누락될 수 있다.
→ 따라서 결과 문서에 FE 전달 사항으로 명확히 기록한다 (5장 Q1 확정).

### 2-2. `deriveStatus` 의 가시성 (export 필요)

`raffle-events.service.ts` 의 `deriveStatus` 가 모듈 내부 private 함수로 되어 있다.
로직을 `raffle-entries.service.ts` 에 복제하면 두 벌이 되어 정책이 다시 갈라진다.
`deriveStatus` 를 `export` 하여 내 응모 서비스에서 그대로 재사용한다. 두 서비스는 동일한 `raffle-events` 모듈 소속이므로 아키텍처 규칙(`depcruise`)에 전혀 위배되지 않는다.

### 2-3. 판정 기준 시각 (`now`) 의 단일화

행마다 `new Date()` 를 부르면 페이지네이션 목록 안에서 미세한 경계 시간 차이가 발생할 수 있다.
메서드 시작 시점에 `const now = new Date();` 를 단 한 번 생성하여 `deriveStatus` 에 전달한다.

### 2-4. 픽스처의 명확화

`my-page-history.e2e-spec.ts` 의 기존 픽스처는 `closesAt: at(59)`(과거)이므로 **"마감되었으나 추첨 전인 응모 (`CLOSED`)"** 케이스로 명확히 이름을 바꾸고,
**"아직 마감되지 않은 진짜 진행 중인 응모 (`OPEN`, `closesAt: 미래`)"** 케이스를 추가하여 두 상태를 모두 엄격하게 검증한다.

---

## 3. 무엇을 할 것인가

### 3-1. `deriveStatus` export 및 `raffle-entries.service.ts` 적용

#### A. `be/src/modules/raffle-events/raffle-events.service.ts:406`

```ts
// [Before]
function deriveStatus(stored: string, closesAt: Date, now: Date): string { ... }

// [After]
export function deriveStatus(stored: string, closesAt: Date, now: Date): string { ... }
```

#### B. `be/src/modules/raffle-events/raffle-entries.service.ts:90-133` (Before / After)

```ts
// [Before]
const [rows, totalElements] = await Promise.all([
  this.prisma.raffleEntry.findMany({
    where,
    include: {
      raffleEvent: {
        select: {
          title: true,
          status: true,
          entryPrice: true,
          winners: { where: { userId }, select: { rank: true } },
          prizes: { select: { rank: true, name: true } },
        },
      },
    },
    // ...
  }),
  this.prisma.raffleEntry.count({ where }),
]);

return {
  items: rows.map((row) => {
    // ...
    return {
      // ...
      raffleStatus: row.raffleEvent.status as MyRaffleEntryItemDto['raffleStatus'], // ❌ DB 값 직출
      // ...
    };
  }),
};

// [After]
const now = new Date(); // ✅ 판정 기준 시각 단일 캡처
const [rows, totalElements] = await Promise.all([
  this.prisma.raffleEntry.findMany({
    where,
    include: {
      raffleEvent: {
        select: {
          title: true,
          status: true,
          closesAt: true, // ✅ 마감 시각 조회 추가
          entryPrice: true,
          winners: { where: { userId }, select: { rank: true } },
          prizes: { select: { rank: true, name: true } },
        },
      },
    },
    // ...
  }),
  this.prisma.raffleEntry.count({ where }),
]);

return {
  items: rows.map((row) => {
    // ...
    return {
      // ...
      raffleStatus: deriveStatus(
        row.raffleEvent.status,
        row.raffleEvent.closesAt,
        now,
      ) as MyRaffleEntryItemDto['raffleStatus'], // ✅ 파생 상태 적용
      // ...
    };
  }),
};
```

### 3-2. E2E 테스트 역방향 잠금 정정 및 케이스 보강

`be/test/my-page-history.e2e-spec.ts`

```ts
// 1. seedRaffles() 에 미래 마감(OPEN 유지) 이벤트 추가
const futureOpen = await prisma.raffleEvent.create({
  data: {
    title: '11월 미래 응모',
    opensAt: at(0),
    closesAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000), // 미래
    entryPrice: ENTRY_PRICE,
    status: 'OPEN',
    createdBy: memberId,
    prizes: { create: [{ rank: 1, name: '미래 상품', quantity: 1 }] },
  },
  select: { id: true },
});
futureOpenEventId = futureOpen.id;

await prisma.raffleEntry.create({
  data: {
    requestId: 'e2e-history-entry-future',
    raffleEventId: futureOpenEventId,
    userId: memberId,
    quantity: 1,
    createdAt: at(10),
  },
});

// 2. 단정 수정: 과거 closesAt 인 응모는 CLOSED 여야 함 (역방향 잠금 정정)
it('추첨 전이고 마감 시각이 지난 응모는 CLOSED 이며 isWinner 는 null 이다', async () => {
  const page = asData<Page<Entry>>(await get(ENTRIES_PATH).expect(200));
  const closedRow = page.items.find(
    (item) => item.raffleEventId === openEventId.toString(),
  );

  // [Before] expect(closedRow?.raffleStatus).toBe('OPEN');  ❌ 역방향 잠금
  // [After]
  expect(closedRow?.raffleStatus).toBe('CLOSED'); // ✅ 마감 판정 정답
  expect(closedRow?.isWinner).toBeNull();
  expect(closedRow?.prizeName).toBeNull();
});

// 3. 단정 추가: 마감 시각이 미래인 응모는 OPEN 이어야 함
it('추첨 전이고 마감 시각이 아직 지나지 않은 응모는 OPEN 이며 isWinner 는 null 이다', async () => {
  const page = asData<Page<Entry>>(await get(ENTRIES_PATH).expect(200));
  const openRow = page.items.find(
    (item) => item.raffleEventId === futureOpenEventId.toString(),
  );

  expect(openRow?.raffleStatus).toBe('OPEN');
  expect(openRow?.isWinner).toBeNull();
  expect(openRow?.prizeName).toBeNull();
});
```

---

## 4. 검증

| # | 단계 | 확인 방법 |
|---|---|---|
| 1 | **재현 (Red)** | `my-page-history.e2e-spec.ts` 단정을 `CLOSED` 로 **먼저** 뒤집는다 → 테스트 실패 확인 (`OPEN` 반환 관측) |
| 2 | **적용 (Green)** | 3-1 수정 적용 후 E2E 테스트 실행 → 정상 통과 확인 |
| 3 | **미래 경계 검증** | 마감 시각이 미래인 이벤트는 여전히 `OPEN` 을 반환하는지 확인 |
| 4 | **DRAWN 무회귀** | 추첨 완료(`DRAWN`) 이벤트는 `deriveStatus` 에 의해 `CLOSED` 로 덮어써지지 않고 `DRAWN` 유지 확인 |
| 5 | **변이 검증** | `deriveStatus` 호출을 다시 `row.raffleEvent.status` 로 되돌린다 → 1번 테스트가 즉시 실패하는지 확인 |
| 6 | 전체 스위트 | `pnpm test` (응모 및 마이페이지 전체 스위트 통과 확인) |
| 7 | 정적 검사 | MR 직전 `pnpm lint` · `pnpm typecheck` · `pnpm depcruise` **각 1회** 실행 |

---

## 5. 하지 않을 것

- **DB 스키마나 마감 스케줄러 잡을 만들지 않는다.** `CLOSED` 는 조회 시점의 파생 상태로 유지하는 기존 아키텍처 결정을 그대로 따른다.
- **`buildStatusFilter` 를 건드리지 않는다.** 목록 검색 필터는 이미 정상 동작 중이다.
- **FE 코드를 직접 수정하지 않는다.** 결과 문서에 API 응답 변경 사항(FE 가 `CLOSED` 상태를 수신할 수 있음)을 명시하여 인계한다.

---

## 6. 열린 질문 및 확정 사항

### Q1. 서비스를 고칠까, 픽스처만 고칠까
- **결정: 안 A (서비스를 고친다) 확정.**
- **근거**:
  1. DTO 주석 및 스웨거 문서가 이미 `OPEN · CLOSED` 를 약속하고 있음.
  2. 픽스처만 미래로 바꾸면 결함(마감된 응모가 영원히 OPEN으로 표기됨)이 프로덕션에 영구 잔존함.
  3. 역방향 잠금 티켓의 본래 취지는 버그를 고치고 그에 맞춰 테스트를 바로잡는 것임.

### Q2. `deriveStatus` 의 위치
- **결정: 안 A (`raffle-events.service.ts` 에서 export) 확정.**
- **근거**: 같은 모듈(`src/modules/raffle-events/`) 내부이므로 새 파일을 만들어 추상화를 늘리지 않고 한 곳에서 관리하는 것이 가장 단순함.

---

## 7. 변경 대상 파일

| 구분 | 파일 경로 | 역할 |
|---|---|---|
| `MODIFY` | [`be/src/modules/raffle-events/raffle-events.service.ts`](file:///c:/Users/SSAFY/ssafy/S15P21A503/be/src/modules/raffle-events/raffle-events.service.ts) | `deriveStatus` 함수 `export` 추가 |
| `MODIFY` | [`be/src/modules/raffle-events/raffle-entries.service.ts`](file:///c:/Users/SSAFY/ssafy/S15P21A503/be/src/modules/raffle-events/raffle-entries.service.ts) | `closesAt` select 추가, `deriveStatus` 로 파생 상태 반환 |
| `MODIFY` | [`be/test/my-page-history.e2e-spec.ts`](file:///c:/Users/SSAFY/ssafy/S15P21A503/be/test/my-page-history.e2e-spec.ts) | 역방향 잠금 정정 (`CLOSED` 단정) 및 미래 `OPEN` 케이스 보강 |
| `NEW` | [`docs/result/backend/S15P21A503-478-raffle-closed-reverse-lock.md`](file:///c:/Users/SSAFY/ssafy/S15P21A503/docs/result/backend/S15P21A503-478-raffle-closed-reverse-lock.md) | 결과 문서 (구현 완료 후 작성) |

---

## 8. 커밋 계획

`codex-work-rule` 에 따라 구현 완료 및 검증 통과 후 사용자 허락을 받고 아래와 같이 커밋한다.

- **커밋 메시지**: `feat: [S15P21A503-478] 내 응모 내역 마감 파생 상태 적용 및 역방향 잠금 정정`
- **스테이징 파일 목록**:
  ```bash
  git add be/src/modules/raffle-events/raffle-events.service.ts
  git add be/src/modules/raffle-events/raffle-entries.service.ts
  git add be/test/my-page-history.e2e-spec.ts
  git add docs/plan/backend/S15P21A503-478-raffle-closed-reverse-lock.md
  git add docs/result/backend/S15P21A503-478-raffle-closed-reverse-lock.md
  ```


# [S15P21A503-263] bets 가 있으면 replay 가 FK 에 걸리는 문제 — 계획서

| | |
|---|---|
| **티켓** | [S15P21A503-263](https://ssafy.atlassian.net/browse/S15P21A503-263) — `[BE] bets 가 있으면 replay 가 FK 에 걸리는 문제 해결` |
| **상위 에픽** | [S15P21A503-2](https://ssafy.atlassian.net/browse/S15P21A503-2) `[DEV] 개발 관련 기본 세팅 준비` |
| **브랜치** | `fix/S15P21A503-263-replay-bets-fk` |
| **담당** | 이예준 · SP 3 · 우선순위 High · 라벨 BE |
| **연결** | `relates to` [`-189`](https://ssafy.atlassian.net/browse/S15P21A503-189) · [`-185`](https://ssafy.atlassian.net/browse/S15P21A503-185) |

**완료 기준 (티켓 원문)**

1. `bets` 행이 있는 상태에서 replay 가 예외 없이 완료된다
2. 재구축 후 `bets` 의 접수 원본이 그대로다 (`signature`·`nonce`·`deadline`·`amount`·`optionIndex`)
3. 재구축 후 확정·거절 상태와 잔액이 두 번 반영되지 않는다
4. `-189` 가 우회로 둔 멱등 테스트를 replay 기반으로 되돌린다
5. 고른 갈래의 근거를 ADR 또는 `handlers/index.ts` 주석에 남긴다

---

## §1 왜 이 작업이 필요한가

`resetProjections()` 는 열 줄짜리 함수다.

```ts
export async function resetProjections(tx: Prisma.TransactionClient) {
  await tx.bettingOption.deleteMany({});
  await tx.bettingEvent.deleteMany({});   // ← 여기
}
```

`-189` 착수 중에 이 줄이 던지는 것을 실측했다.

```
PrismaClientKnownRequestError:
Invalid `tx.bettingEvent.deleteMany()` invocation
Foreign key constraint violated on the constraint: `bets_eventId_fkey`
```

지금은 `bets` 를 만드는 코드가 없어 드러나지 않는다. **접수 API(`-185`, 조은진 님)가
머지되는 순간 replay 가 동작하지 않게 된다.**

### 1-1. 이미 생긴 피해

`-189` 의 멱등 테스트를 `replay.run()` 으로 쓰려 했으나 쓸 수 없어서, `prisma.$transaction`
으로 핸들러를 직접 두 번 부르는 방식으로 우회했다. 즉 **"replay 를 돌려도 잔액이 두 번
복구되지 않는다" 를 replay 로 증명한 곳이 지금 없다.** 완료 기준 4번이 그것을 되돌린다.

### 1-2. 🔴 착수하면서 **두 번째 결함**을 찾았다 — 이쪽이 더 조용하다

`betting_events` 를 참조하는 FK 가 셋인데 **동작이 서로 다르다.**

```
ai_contents.eventId      ON DELETE SET NULL   ← 던지지 않는다. 조용히 끊는다
betting_options.eventId  ON DELETE RESTRICT   (먼저 지우므로 문제 없음)
bets.eventId             ON DELETE RESTRICT   ← 던진다
```

`ai_contents` 는 **DB 원본**이다(`schema.prisma` 소유권 분류 — `users` · `ai_contents` ·
`pending_event_metadata` 와 한 묶음). 그런데 지금 코드는 replay 때마다 그 행들의
`eventId` 를 **NULL 로 만든다.** AI 요약이 어느 경기의 것인지가 사라지고, **예외도 안 난다.**

게다가 그 모델에는 파생 컬럼이 있다.

```prisma
// eventId ?? 0 / userId ?? 0 — UNIQUE 성립용 파생값.
// INSERT 시 애플리케이션이 채운다.
eventKey BigInt @default(0)
```

`SET NULL` 은 `eventId` 만 건드리고 `eventKey` 는 그대로 둔다. **두 값이 어긋난 행이
남고**, `@@unique([type, eventKey, ownerKey])` 때문에 나중에 같은 경기의 AI 콘텐츠를
다시 넣을 때 충돌한다.

> `bets` 쪽은 **던져서** 알려 준다. `ai_contents` 쪽은 **아무 말 없이 데이터를 지운다.**
> 후자가 더 위험하다.

---

## §2 현재 상태 — 무엇이 replay 를 막고 있나

| 표 | 소유 | replay 가 지워도 되나 |
|---|---|---|
| `betting_options` | 프로젝션 | ✅ 참조하는 표가 없다 |
| `betting_events` | 프로젝션 + DB혼합 | ⚠️ **참조가 셋** |
| `bets` | 혼합형 | ❌ 접수 원본을 재구축할 수 없다 |
| `ai_contents` | DB 원본 | ❌ 재구축 불가 |
| `pending_event_metadata` | DB 원본 | ❌ (이미 제외됨) |

기존 테스트 중 이 함수의 존재 이유를 직접 보는 것은 하나다 —
`event-created.integration-spec.ts` 의 **"원장에 짝이 없는 프로젝션 행은 replay 후
사라진다"**. 그 테스트가 심는 낡은 행에는 `bets` 도 `ai_contents` 도 붙어 있지 않다.

---

## §3 무엇을 할 것인가

### 3-1. 갈래 — **A-1 을 권장한다**

**A-1 (권장) — 지울 수 있는 것만 지우고, 나머지는 upsert 로 맞춘다**

```ts
await tx.bettingOption.deleteMany({});
await tx.bettingEvent.deleteMany({
  where: { bets: { none: {} }, aiContents: { none: {} } },
});
```

- 참여도 AI 콘텐츠도 없는 행은 **여전히 걷힌다** → 기존 stale 테스트가 그대로 통과한다
- 참여가 붙은 행은 남고, `EventCreated` 핸들러의 `upsert` 가 값을 맞춘다
- `betting_events.id` 가 바뀌지 않으므로 `bets.eventId` 가 계속 유효하다
- **`ai_contents` 의 조용한 SET NULL 도 같은 한 줄로 막힌다**

대가: **"완전 재구축" 이 아니다.** 참여가 붙은 행 중 원장에 짝이 없는 것은 남는다.
그것이 §3-3 의 보고다.

**B — 마이그레이션으로 `bets.eventId` 를 nullable 로 만들고 매핑을 재연결한다**

지웠다 다시 만들면 `betting_events.id` 가 **autoincrement 라 새 값이 된다.** 그래서
`chainEventId` 로 재연결해야 하고, 그 사이 `bets.eventId` 를 비워 둘 자리가 필요하다.
스키마를 바꾸고 중간 상태를 만든다. **`ai_contents` 는 이 방법으로도 못 지킨다** (SET NULL
이 먼저 일어난다). 범위가 SP 3 을 넘는다.

**C — A-1 에 더해 "원장에 짝이 없는데 못 지운 행" 을 탐지한다**

가장 정확하지만, 원장의 `EventCreated` 를 JSON `args` 로 조회해야 해서 코드가 늘어난다.
A-1 의 §3-3 보고로 대신할 수 있다고 본다.

### 3-2. 파일 단위

```text
be/src/indexer/handlers/index.ts       수정  resetProjections + 주석 갱신
be/src/indexer/replay/replay.service.ts 수정  kept 를 결과에 담고 warn 한 줄
be/test/replay.integration-spec.ts     수정  bets·ai_contents 보존 테스트 추가
be/test/bet-confirm-reject.integration-spec.ts  수정  멱등 테스트를 replay 로 되돌린다
docs/adr/0002-indexer-single-writer.md 수정  "재구축" 의 범위를 좁히는 블록 (아래 Q3)
```

### 3-3. 남은 행을 보고한다

지우지 못한 행이 있으면 조용히 넘기지 않는다.

```ts
export interface ReplayResult {
  total: number;
  applied: number;
  skipped: number;
  kept: number;   // ← 추가
}
```

`kept > 0` 이면 `warn` 한 줄에 개수와 `chainEventId` 목록을 남긴다. **결과에 담는 이유는
테스트가 로그를 긁지 않아도 되게 하려는 것**이다.

### 3-4. `-189` 의 우회를 되돌린다 (완료 기준 4)

```ts
// 지금 (우회)
await prisma.$transaction((tx) => handleBetRejected(tx, asChainEvent(rejected())));

// 되돌린 뒤
await replay.run();
```

되돌리면 **게이트만 보는 것이 아니라 replay 경로 전체**를 보게 된다. 우회 경로 테스트도
남길지는 아래 Q2 에서 묻는다.

---

## §4 검증

| # | 단계 | 확인 방법 |
|---|---|---|
| 1 | `bets` 가 있어도 replay 가 완료된다 | 통합 — `resolves` 로 바뀐다 (지금은 `rejects`) |
| 2 | 접수 원본이 그대로다 | 통합 — 5개 컬럼 값 대조 |
| 3 | 잔액이 두 번 복구되지 않는다 | 통합 — `replay.run()` 후 정확한 값 |
| 4 | 확정 좌표가 그대로다 | 통합 — replay 전후 `txHash`·`logIndex` |
| 5 | **`ai_contents.eventId` 가 NULL 이 되지 않는다** | 통합 — 새 테스트 |
| 6 | 참여 없는 낡은 행은 **여전히** 걷힌다 | 기존 stale 테스트가 통과해야 한다 |
| 7 | `kept` 개수가 맞다 | 통합 — 참여 붙은 행 1개 심고 `kept === 1` |
| 8 | `-189` 의 replay 기반 멱등 테스트가 통과한다 | 통합 |
| 9 | **심은 위반이 잡힌다** | `where` 절을 지워 보고(= 원래 코드로 되돌리고) 테스트가 깨지는지 · 치환 전후를 출력해 변형 적용을 확인 |

MR 직전에 `pnpm lint`·`pnpm typecheck` 를 각각 한 번, `pnpm test` 로 전체를 돌린다.

---

## §5 하지 않을 것

- **스키마를 바꾸지 않는다.** 마이그레이션 없음 (갈래 B 를 택하지 않는 이유).
- **`ai_contents` 의 FK 동작(`SET NULL`)을 바꾸지 않는다.** 그것을 `RESTRICT` 로 바꾸는 것도
  방법이지만 마이그레이션이고, AI 파트 영역이다. **이 티켓은 지우지 않는 쪽으로 피한다.**
- **`bets` 를 재구축 대상에 넣지 않는다.** 접수 원본이 사라진다 (갈래 2 는 애초에 불가).
- **`-185` 의 논스·유니크 문제를 건드리지 않는다.** 그 티켓에 이미 코멘트로 넘겼다.
- **원장에 짝이 없는데 못 지운 행을 탐지하지 않는다** (갈래 C). 개수 보고까지만 한다.

---

## §6 열린 질문

### 6-1. 갈래 확인

**A-1** 로 갈지 확인이 필요하다. §3-1 에 세 갈래의 대가를 적었다.

### 6-2. `-189` 의 우회 테스트를 남길지 지울지

완료 기준 4는 "replay 기반으로 되돌린다" 다. 우회로 둔 직접 호출 테스트(3건)를

- **B-1 (권장)** replay 기반으로 바꾸고 **직접 호출 1건만 남긴다.** replay 는 경로 전체를
  보고, 직접 호출은 게이트만 좁게 본다 — 둘이 잡는 것이 다르다
- **B-2** 전부 replay 로 바꾼다. 테스트가 줄지만 게이트 단독 검증이 사라진다

### 6-3. 🔴 ADR-0002 의 "프로젝션 재구축" 을 어떻게 처리할지

이 변경은 **ADR-0002 의 결론 하나를 좁힌다.** 참여가 붙은 행은 삭제·재생성이 아니라
`upsert` 정합만 보장된다.

- **C-1 (권장)** ADR-0002 머리말에 **제약** 블록을 넣는다 (`-165` 에서 ADR-0002 에
  **범위 주의** 블록을 넣은 것과 같은 방식). 한 문단이고 새 번호를 만들지 않는다
- **C-2** 새 ADR 을 쓴다. 결정이 뒤집힌 것이 아니라 좁아진 것이라 과하다고 본다
- **C-3** `handlers/index.ts` 주석만 남긴다. 완료 기준 5는 충족하지만 **ADR 만 읽은 사람이
  "완전 재구축된다" 고 믿게 된다**

### 6-4. `ai_contents` 발견을 이 티켓에 포함할지

§1-2 는 **티켓에 없던 발견**이다. A-1 의 `where` 절 한 조각(`aiContents: { none: {} }`)이
그것을 막는다.

- **D-1 (권장)** 포함한다. 같은 한 줄의 같은 결함이고, 빼면 이 티켓이 "replay 안전해졌다"
  고 말하면서 AI 콘텐츠는 계속 조용히 끊는다
- **D-2** 별도 티켓으로 뺀다. 범위는 깨끗해지지만 그 사이 데이터가 조용히 상한다

> **⛔ 여기서 멈춘다.** 6-1 ~ 6-4 의 결정을 받고 코드를 시작한다.

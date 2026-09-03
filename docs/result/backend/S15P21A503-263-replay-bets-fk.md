# [S15P21A503-263] bets 가 있으면 replay 가 FK 에 걸리는 문제 — 결과

| | |
|---|---|
| **티켓** | [S15P21A503-263](https://ssafy.atlassian.net/browse/S15P21A503-263) — `[BE] bets 가 있으면 replay 가 FK 에 걸리는 문제 해결` |
| **상위 에픽** | [S15P21A503-2](https://ssafy.atlassian.net/browse/S15P21A503-2) `[DEV] 개발 관련 기본 세팅 준비` |
| **브랜치** | `fix/S15P21A503-263-replay-bets-fk` |
| **계획서** | [`docs/plan/backend/S15P21A503-263-replay-bets-fk.md`](../../plan/backend/S15P21A503-263-replay-bets-fk.md) |
| **담당** | 이예준 · SP 3 |

**한 줄 결과** — `resetProjections()` 가 **지울 수 있는 것만 지우도록** 바꿨다. `bets` 가
있어도 replay 가 완료되고, 착수 중 찾은 **두 번째 결함(`ai_contents` 의 조용한 SET NULL)도
같은 한 줄로 막혔다.** `-189` 가 우회로 둔 멱등 테스트를 replay 기반으로 되돌렸다.

---

## §0 개념 정리 — FK 셋이 서로 다르게 동작한다

이 문서의 전부가 이 표에서 나온다.

```
betting_events 를 참조하는 FK 셋
├── betting_options.eventId   ON DELETE RESTRICT   먼저 지우므로 문제 없다
├── bets.eventId              ON DELETE RESTRICT   던진다        ← 티켓의 문제
└── ai_contents.eventId       ON DELETE SET NULL   조용히 끊는다  ← 착수 중 발견
```

`ON DELETE RESTRICT` 는 **참조하는 행이 있으면 삭제를 거부**한다. `ON DELETE SET NULL` 은
**삭제를 허용하고 참조 컬럼을 NULL 로 만든다.** 하나는 시끄럽고 하나는 조용하다.

---

## §1 구조 — 무엇이 바뀌었나

```text
be/src/indexer/handlers/index.ts                수정  resetProjections 가 ResetSummary 를 돌려준다
be/src/indexer/replay/replay.service.ts         수정  ReplayResult.kept + warn 한 줄
docs/adr/0002-indexer-single-writer.md          수정  머리말에 **제약** 블록
be/test/bet-confirm-reject.integration-spec.ts  수정  단언 뒤집기 + AI 콘텐츠 블록 (25 → 32건)
be/test/event-created.integration-spec.ts       수정  정상 경로는 kept === 0 단언
be/test/replay.integration-spec.ts              수정  보류된 단언에 kept 반영 (주석 안)
```

### 1-1. 핵심 변경은 여섯 줄이다

```ts
// 전
await tx.bettingEvent.deleteMany({});

// 후
await tx.bettingEvent.deleteMany({
  where: { bets: { none: {} }, aiContents: { none: {} } },
});
const kept = await tx.bettingEvent.findMany({
  select: { chainEventId: true },
  orderBy: { chainEventId: 'asc' },
});
return { keptEventIds: kept.map((row) => row.chainEventId) };
```

삭제를 통과해 **남은 것이 정확히 "지우지 못한 행"** 이라 따로 계산할 것이 없다.

---

## §2 코드 — 왜 이렇게 썼나

### 2-1. `betting_events.id` 를 살려 두는 것이 핵심이다

지웠다 다시 만들면 `id` 가 **autoincrement 라 새 값이 된다.** 그러면 `bets.eventId` 가
가리키는 행이 사라진다. 그래서 갈래 B(`bets.eventId` 를 nullable 로 만들고 `chainEventId`
로 재연결)는 마이그레이션 + 중간 상태를 요구한다.

**행을 남기면 `id` 가 안 바뀌고 `bets.eventId` 가 계속 유효하다.** 값은 `EventCreated`
핸들러의 `upsert` 가 맞춘다. 이 성질을 테스트로 못 박았다 — *"참여가 붙은 이벤트 행이
남는다 — id 가 바뀌면 bets 가 끊긴다"*.

### 2-2. 🔴 `ai_contents` 는 갈래 B 로도 못 지켰다

계획서 §1-2 의 발견이다. `ON DELETE SET NULL` 이므로 **삭제를 시도하는 순간 이미 끊긴다** —
`bets` 를 nullable 로 만들어 재연결하는 방식으로도 `ai_contents` 는 구할 수 없다.
"지우지 않는" 쪽만이 둘을 함께 지킨다.

그 표가 **DB 원본**이라는 것이 근거다 (`schema.prisma` 소유권 분류 — `users` ·
`pending_event_metadata` 와 한 묶음). 재구축할 수 없는 데이터를 replay 가 지우면 안 된다.

파생 컬럼 문제도 있다.

```prisma
// eventId ?? 0 / userId ?? 0 — UNIQUE 성립용 파생값.
eventKey BigInt @default(0)
```

`SET NULL` 은 `eventId` 만 건드리고 `eventKey` 는 그대로 둔다. **두 값이 어긋난 행이
남고**, `@@unique([type, eventKey, ownerKey])` 때문에 같은 경기의 AI 콘텐츠를 다시 넣을 때
충돌한다. 테스트 *"eventId 와 파생 eventKey 가 어긋나지 않는다"* 가 이 지점을 본다.

### 2-3. 남은 행을 **숫자로** 돌려준다

```ts
export interface ReplayResult {
  total: number; applied: number; skipped: number;
  kept: number;   // ← 추가
}
```

`kept > 0` 이면 그 replay 는 **완전 재구축이 아니다** — 참여가 붙은 행은 `upsert` 정합만
보장된다. 로그로만 흘리지 않고 결과에 담은 이유는 **테스트가 로그를 긁지 않아도 되게**
하려는 것이다. `warn` 에는 개수와 `chainEventId` 목록을 함께 남긴다.

### 2-4. `betting_options` 는 여전히 통째로 비운다

참조하는 표가 없어서 안전하고, **선택지는 원장에서만 온다**는 성질을 유지하려면 비워야
한다. 대가가 하나 있는데 테스트로 드러내 두었다 — 원장에 `EventCreated` 가 없는 이벤트가
`kept` 로 남으면 **그 이벤트의 선택지는 복구되지 않는다** (*"선택지는 다시 만들어진다 —
그쪽은 참조가 없어 통째로 비운다"*). 예전 코드에서는 이 상황이 그냥 예외였다.

### 2-5. ADR-0002 의 결론을 좁혔다 (계획서 결정 C-1)

이 변경은 ADR-0002 의 *"프로젝션이 망가져도 원장만으로 재구축한다"* 를 좁힌다. 새 ADR 을
쓰지 않고 **제약** 블록을 머리말에 넣었다 — `-165` 가 같은 문서에 **범위 주의** 블록을
넣은 것과 같은 방식이다. 결정이 뒤집힌 것이 아니라 조건이 붙은 것이라 새 번호가 과하다.

> 주석만 남기는 안(C-3)을 택하지 않은 이유는 **ADR 만 읽은 사람이 "완전 재구축된다" 고
> 믿게 되기** 때문이다.

---

## §3 검증 결과

### 3-1. 완료 기준 5개 — 전부 충족

| 완료 기준 | 확인한 테스트 |
|---|---|
| 1. `bets` 가 있어도 replay 가 완료된다 | *bets 행이 있어도 replay 가 완료된다* (`kept: 1`) |
| 2. 접수 원본이 그대로다 | *접수 원본 다섯 컬럼이 그대로다* |
| 3. 상태·잔액이 두 번 반영되지 않는다 | *replay 를 돌려도 잔액이 그대로다* · *두 번 돌려도* |
| 4. `-189` 의 우회를 되돌린다 | 직접 호출 3건 → **replay 3건 + 게이트 단독 1건** |
| 5. 근거를 ADR 또는 주석에 남긴다 | ADR-0002 **제약** 블록 + `resetProjections` 주석 |

### 3-2. 명령 결과

```
pnpm lint       Done (be · @app/shared)
pnpm typecheck  Done (be · fe · contracts · @app/shared)
pnpm depcruise  ✔ no dependency violations (127 modules, 383 dependencies)
pnpm test       shared 50 · be 유닛 339 · be e2e 181 passed (+6 todo)  — 전부 통과
```

**이 티켓의 테스트 증가는 e2e +7건**이다 (`bet-confirm-reject` 25 → 32). 유닛은 늘지 않았다.

> ⚠️ 위 총계는 `-263` 만의 변화가 아니다. 착수 전에 `develop` 을 당겼고 그 사이 다른
> 파트의 작업(`-172` · `-237` · `-261`)이 머지되어 **기준선 자체가 움직였다.** 그래서
> 파일별 증감으로 적는다.

### 3-3. 🔴 심은 위반 6개 — 전부 잡혔다

이 티켓은 **고치는** 작업이라 변형이 "예전 코드로 되돌리기" 다.

| 심은 위반 | 실패 건수 |
|---|---|
| 예전 코드로 되돌리기 — `betting_events` 를 통째로 지운다 | **12 실패** / 47 |
| `bets` 보호만 제거 (`ai_contents` 보호는 남긴다) | **9 실패** / 32 |
| 🔴 `ai_contents` 보호만 제거 (조용한 SET NULL 이 돌아온다) | **3 실패** / 32 |
| `kept` 보고 제거 (남은 행을 0 으로 위장) | **2 실패** / 47 |
| 선택지 비우기 제거 | **5 실패** / 47 |
| `kept` 를 결과에 담지 않는다 (`warn` 만 남김) | **2 실패** / 47 |

복원 후 기준선(47 passed)으로 돌아온 것도 확인했다.

**측정 스크립트의 흠 하나를 적어 둔다.** "선택지 비우기 제거" 는 치환 문자열이 빈 문자열
이어서 적용 확인 출력이 `치환3917` 로 나왔다 — `str.count("")` 가 문자 수 + 1 을 세기
때문이다. **원본 0회**는 정확하므로 변형이 적용된 것은 확실하지만, 치환 쪽 숫자는
의미가 없다. `-257` 에서 측정 자체가 틀렸던 일이 있어 숫자를 그대로 믿지 않고 적는다.

### 3-4. 기존 테스트가 지켜졌는지 확인했다

가장 중요한 것은 `event-created.integration-spec.ts` 의 **"원장에 짝이 없는 프로젝션 행은
replay 후 사라진다"** 다. 그 테스트가 심는 낡은 행에는 `bets` 도 `ai_contents` 도 붙어
있지 않아 **여전히 걷힌다.** 같은 파일에 `kept === 0` 단언을 더해 *정상 경로는 완전
재구축이다* 를 못 박았다.

---

## §4 아직 안 끝난 것 · 남은 위험

### 4-1. "완전 재구축" 이 조건부가 됐다

이것이 이 변경의 **의도된 대가**다.

```
참여·AI 콘텐츠 없음  →  삭제 후 재생성   (완전 재구축)
참여·AI 콘텐츠 있음  →  upsert 정합만    (kept 로 보고)
```

`kept > 0` 인데 그 행이 원장에 짝이 없으면 **replay 후에도 남는다.** 지우면 사용자 베팅이
사라지므로 지울 수 없고, 이 함수가 줄 수 있는 최선이 개수 보고까지다.

**계획서 갈래 C(원장에 짝 없는 kept 행을 탐지)를 하지 않았다.** 원장의 `EventCreated` 를
JSON `args` 로 조회해야 해서 코드가 늘고, `kept` 보고로 사람이 알 수 있다고 봤다.
그 자리를 메우려면 §4-3 의 검사기가 맞다.

### 4-2. 남은 위험

| 위험 | 내용 |
|---|---|
| **`kept` 행의 선택지는 복구되지 않는다** | §2-4. 원장에 `EventCreated` 가 없는 `kept` 이벤트는 선택지 0개로 남는다. 예전 코드에서는 예외였고 지금은 조용한 상태다 — **드러내는 테스트는 있지만 막는 장치는 없다** |
| **`ai_contents` 의 FK 를 고치지 않았다** | `ON DELETE SET NULL` 그대로다. 이 티켓은 *지우지 않는 쪽으로 피했을* 뿐이라, 다른 코드가 `betting_events` 를 지우면 같은 일이 다시 난다. 마이그레이션이고 AI 파트 영역이라 손대지 않았다 |
| **`replay.integration-spec.ts` 의 todo 6건이 그대로다** | `-152` 가 DemoItem 프로젝션을 없애면서 보류된 파일이다. 이제 핸들러가 4개 있어 되살릴 수 있는데 **이 티켓의 범위가 아니다.** 보류된 단언의 `ReplayResult` 모양만 `kept` 를 포함하도록 고쳐 뒀다 (주석 안이라 실행되지 않는다) |
| **잔액 거울의 어긋남을 감지하지 못한다** | `-165` · `-189` 에서 이미 보고한 기존 한계다 |

### 4-3. 보고 — DB 이상 데이터 점검은 **검사기**로, 지금이 아니라 `-186` 이후에

사용자 질문에 답한 내용을 남긴다. **일괄 청소 로직은 만들지 않는 것을 권한다.**

1. **프로젝션에는 이미 청소기가 있다 — replay 다.** 두 번째 메커니즘을 두면 둘이 다른
   판단을 하는 날이 온다. 이 티켓이 그 첫 사례다.
2. **어느 쪽이 원본인지 알아야 지울 수 있다.** 그 표가 ADR-0006 의 소유권 분류이고,
   추측하는 청소기는 `bets.signature` 나 `ai_contents` 처럼 재구축 불가한 데이터를 지운다.
3. **가장 중요한 이상은 청소로 못 고친다.** `pointBalance` 와 체인 `balanceOf` 가
   어긋났을 때 청소기가 할 수 있는 것은 포인트를 없애거나 만들어내는 것뿐이다.

대신 **읽기 전용 불변식 검사** 한 벌을 권한다. 후보는 전부 실제로 확인된 구멍들이다.

| 검사 | 무엇을 잡나 |
|---|---|
| `pointBalance` vs 체인 `balanceOf` | `-165` 가 "감지 장치 없다" 고 보고한 구멍 |
| `deadline` 지났는데 `QUEUED` · `batchId` NULL 인 `bets` | `-189` 의 논스 어긋남이 만드는 상태 |
| `(walletAddress, nonce)` 중복 | 없는 유니크 제약 |
| `ai_contents.eventId IS NULL AND eventKey != 0` | 이 티켓이 찾은 어긋남 |
| 오래된 `PAID` + 체인 좌표 없는 `point_transactions` | 민팅이 끝내 확정되지 않은 건 |
| 선택지 0개인 `betting_events` | §4-2 의 `kept` 잔여 |

**형태**는 스케줄 잡이 아니라 명령 하나(`pnpm doctor` 류)로 두고 **시연 전에 한 번**
돌리는 것이 이 프로젝트 규모에 맞다. 출력은 "몇 건, 어느 행" 까지만 — **고치는 것은
사람 손으로.** **시점**은 `-186` 이후다. 위 검사 중 절반이 `bets` · `tx_batches` 를 보는데
`-185` · `-186` 이 아직 없어서, 지금 만들면 검사할 데이터가 없어 초록불만 하나 는다.
**티켓은 만들지 않았다** — 지금 만들면 백로그에서 잠들 시점이라, `-186` 착수 때 판단하는
편이 낫다고 봤다.

### 4-4. 하지 않은 것

- **스키마를 바꾸지 않았다.** 마이그레이션 없음.
- **`bets` 를 재구축 대상에 넣지 않았다.** 접수 원본이 사라진다.
- **`-185` 의 논스·유니크 문제를 건드리지 않았다.** 그 티켓에 코멘트로 넘겼다.
- **`replay.integration-spec.ts` 의 todo 6건을 되살리지 않았다.** §4-2.

# S15P21A503-461 결과 — 불변식 검사를 잔액 만지는 통합 스펙에 연결

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-461](https://ssafy.atlassian.net/browse/S15P21A503-461) |
| 제목 | [BE] 불변식 검사 헬퍼를 픽스처로 옮겨 전 스펙에 연결 |
| 브랜치 | `chore/S15P21A503-461-invariants-fixture` (base `develop` = `2317e53`) |
| 계획서 | [S15P21A503-461-invariants-fixture.md](../../plan/backend/S15P21A503-461-invariants-fixture.md) |
| 해소 | `TST-09` |

**한 줄 결과** — 잔액을 만지는 통합 스펙 5개에 회계 불변식 검사를 걸었다. 걸기 전에는 **관련 없는 사용자 전원의 잔액을 망가뜨려도 129건이 전부 통과**했고, 건 뒤에는 그 변경이 잡힌다.

---

## 0. 개념 — 이 문서에 계속 나오는 말

| 말 | 뜻 |
|---|---|
| **불변식 I1\~I9** | 사용자 한 명의 잔액 네 칸이 언제나 지켜야 하는 회계 규칙. 정본은 [354 정책 문서](./S15P21A503-354-soft-hard-balance-policy.md) §2-1 |
| **Soft / Hard** | Soft = 결제는 됐지만 체인 확정 전인 포인트. Hard = 체인에 실제로 있는 포인트 |
| **예약(reserved)** | 총액 **안에** 잡아 둔 잠금. 베팅·인출이 걸어 둔다. 총액에서 빠지는 것이 아니라 **쓸 수 없게** 될 뿐이다 |
| **재배정(rebalance)** | 가용 Hard 가 늘었을 때 Soft 에 걸린 예약을 Hard 로 옮기는 일. 이게 안 돌면 베팅이 살 수 있는데도 만료된다 |
| **그물** | 이 작업이 만든 것. 테스트가 끝날 때마다 불변식을 전수 검사해 조용한 붕괴를 소리 나게 만든다 |

특히 **I9** — *"Soft 예약이 있으면 가용 Hard 는 0"* — 이 이 티켓의 핵심이다. 잔액 계산식이 아니라 **재배정을 부를 자리를 빠뜨렸는지 알려 주는 신호**다.

---

## 1. 티켓 설명의 절반은 이미 끝나 있었다

티켓은 *"`expectInvariants` 가 balance-ledger 스펙 파일 하나 안에만 있다"* 고 적고 있었다. **사실이 아니었다.**

```
$ git log --oneline -- be/test/fixtures/invariants.ts
1732903 test: [S15P21A503-363] 선반영 충전 정합성 통합 검증
```

363 이 이미 `test/fixtures/` 로 옮겼고, `charge-consistency.integration-spec.ts` 가 10 곳에서 부르고 있었다. **남은 일은 "옮기기" 가 아니라 "연결" 뿐**이었다. (444 에 이어 두 번째 낡은 설명이다. 티켓 설명은 이 작업 뒤 실제 상태로 고쳤다.)

---

## 2. 구조 — 무엇이 어디에 생겼나

```
be/test/
├── fixtures/
│   └── invariants.ts                        ← expectInvariantsForAllUsers 신설
├── mint-confirm.integration-spec.ts         ← 그물 연결
├── bet-confirm-reject.integration-spec.ts   ← 그물 연결 ×2 + 픽스처 보정
├── relayer.integration-spec.ts              ← 그물 연결 + 픽스처 보정
├── settle.integration-spec.ts               ← 그물 연결
└── reorg.integration-spec.ts                ← 그물 연결 + 예외 1건
```

**프로덕션 코드(`be/src/`)는 한 줄도 바뀌지 않았다.** (`git diff --stat src/` 가 비어 있다.)

### 2-1. 어디에 걸고 어디에 안 걸었나

| 스펙 | 그물 | 근거 |
|---|---|---|
| `mint-confirm` | ✅ | Soft→Hard 전환 — I9 가 가장 잘 깨지는 자리 |
| `bet-confirm-reject` | ✅ (바깥 + 안쪽 describe) | 거절 해제 뒤 재배정 |
| `relayer` | ✅ | 전송 경로 |
| `settle` | ✅ | 사용자 셋이 정산을 나눠 받는데 잔액 단정이 거의 없다 |
| `reorg` | ✅ (1건 예외) | 되감기. 예외 사유는 §3-4 |
| `charge-recovery` | ❌ | **깨진 장부에서 출발하는 것이 이 스펙의 주제**다 (`softGranted: 2×AMOUNT` 를 일부러 심는다) |
| `rpc-chain` | ❌ | 실 체인이 필요해 건너뛰는 구간이 있다 |
| `balance-ledger` · `charge-consistency` | ❌ | **이미 시나리오 단위로 부른다.** 더하면 같은 검사를 두 번 돌 뿐이다 |

---

## 3. 코드 — 무엇을 왜 그렇게 썼나

### 3-1. `expectInvariantsForAllUsers` — 계정 **목록**을 받는다

```ts
export async function expectInvariantsForAllUsers(
  prisma: PrismaService,
  loginIds: readonly string[],
): Promise<void> {
  const users = await prisma.user.findMany({
    where: { loginId: { in: [...loginIds] } },
    select: { id: true },
  });

  expect(users.length).toBeGreaterThan(0);

  for (const { id } of users) {
    await expectInvariants(prisma, id);
  }
}
```

기존 `expectInvariants(prisma, userId)` 는 **그대로 뒀다** — 한 명만 볼 때는 그게 맞고, 이미 26 곳이 쓰고 있다.

**왜 id 가 아니라 `loginId` 목록인가.** 스펙은 사용자를 한 명만 만들지 않는다 — `settle` 은 셋, `relayer` 는 시나리오 중간에 `user2` 를, `bet-confirm-reject` 는 안쪽 describe 에서 `otherUserId` 를 만든다. id 를 넘기게 하면 그 **중간에 생긴 사용자**를 스펙마다 추적해 넘겨야 한다. `loginId` 는 전부 상수로 이미 파일 안에 있다.

> 🔴 이 선택이 이 작업의 전부다. §4-3 의 변이 C 가 그것을 숫자로 보여 준다 — **첫 계정만 보게 바꾸면 검출이 4건에서 0건이 된다.**

### 3-2. 🔴 계획서 설계를 한 번 크게 되돌렸다 — "DB 의 전 사용자" 는 틀렸다

계획서(3-1)는 `findMany()` 로 **DB 에 있는 사용자 전부**를 훑는 설계였다. 그대로 구현했고 5개 스펙이 전부 통과했다. 그런데 변이 실험 뒤 **코드를 원상 복구했는데도 계속 빨갰다.**

```
expect(received).toBeGreaterThanOrEqual(expected)
Expected: >= 0n
Received:    -300n
  at expectInvariants (fixtures/invariants.ts:70:29)
```

DB 를 직접 열어 보니:

```
 16356 | e2e-bet-confirm-user   | 0 | 700 | 0 |    0
 16357 | e2e-bet-confirm-user-b | 0 | 400 | 0 | -300   ← 앞선 변이 실행이 남긴 행
```

**크래시로 끝난 남의 실행 하나가 남긴 행이, 무관한 스펙들을 영구히 세운다.** 테스트 DB 는 파일마다 자기 계정만 지우므로 이런 찌꺼기는 반드시 생긴다.

→ **소유한 계정만 본다.** 잃는 것은 없다 — 스펙이 만드는 사용자는 전부 `loginId` 가 알려져 있다.

> 이것을 **읽어서가 아니라 실패해서** 알았다. 계획서의 2-5(`maxWorkers: 1` 이라 섞이지 않는다)는 *동시 실행* 은 맞게 봤지만 *과거 실행이 남긴 것* 을 못 봤다.

### 3-3. 🔴 두 번째 수정 — 검사는 정리 코드와 **다른 훅**이어야 한다

위 `-300` 행이 왜 남았는지가 두 번째 결함이었다. 처음에는 안쪽 describe 의 정리 훅 **맨 앞**에 검사를 넣었다.

```ts
afterEach(async () => {
  await expectInvariantsForAllUsers(prisma, [...]);   // ← 여기서 던지면
  await prisma.bet.deleteMany(...);                   // ← 이 뒤가 실행되지 않는다
  await prisma.user.deleteMany(...);
});
```

검사가 던지는 순간 **삭제문이 통째로 건너뛰어져 망가진 행이 DB 에 남는다.** 훅을 나누면 그런 일이 없다 — jest 는 훅 하나가 실패해도 다음 훅을 돌린다 (`_callCircusHook` 이 훅별로 오류를 담고 루프를 계속한다).

**고친 뒤 실측**: 변이 A 를 넣고 5개 스펙을 돌린 직후 `SELECT count(*) FROM users` 가 **0** 이었다. 찌꺼기가 남지 않는다.

### 3-4. 훅을 **정리보다 위**에 둔다 — 위치가 곧 실행 순서다

```ts
afterEach(async () => {
  await expectInvariantsForAllUsers(prisma, [LOGIN_ID]);
});

afterEach(async () => {        // ← 기존 정리. 손대지 않았다
  await cleanUp();
  await prisma.$disconnect();
});
```

jest-circus 30.4.2 의 `getEachHooksForTest` 를 직접 읽었다 — `afterEach` 는 `push` 로 모아 **정의 순서**대로, `beforeEach` 만 `unshift` 로 뒤집는다. 아래 두면 사용자가 이미 지워져 **아무것도 검사하지 않는다.** §4-3 의 마지막 줄이 이것을 실측으로 확인한다.

### 3-5. `reorg` — 불변식을 **깨고 끝나는 것이 정답**인 시나리오 하나

```ts
it('되돌림 뒤 예약이 잔액을 넘어도 베팅을 죽이지 않는다', async () => {
  skipInvariants = true;
  ...
  expect(user.hardBalance).toBe(0n);
  expect(user.hardReserved).toBe(AMOUNT);   // ← hardReserved > hardBalance = I2 위반
```

되돌림으로 Hard 가 0 이 되어도 그 Hard 에 걸린 예약은 **자동으로 풀지 않는다** — 그 베팅·인출을 죽일지는 운영 판단이라는 것이 제품 결정이고, `ReorgService.warnIfOverReserved` 가 경고만 남긴다. 결과는 I2 위반 상태다.

**파일을 통째로 빼지 않고 그 한 건만 비켜 가게 했다.** 빼면 되감기가 잔액을 잘못 건드리는 변경을 아무도 못 잡는다. (계획서에는 없던 사실이다 — 베이스라인 실행의 로그 `🔴 재조직 후 예약 초과` 를 보고 찾았다.)

### 3-6. 픽스처 보정 — Soft 잔액에 짝이 되는 충전 줄을 심었다

`relayer` 와 `bet-confirm-reject` 는 `softBalance` 를 손으로 올리는데 **`pointTransaction` 행이 하나도 없었다.** I3 은 `softBalance = Σ (CHARGE 줄).softGranted` 이므로 그대로는 즉시 위반이다.

값을 약하게 만드는 대신 **픽스처를 사실에 가깝게** 고쳤다 — 실제 시스템에서 Soft 는 충전 선지급으로만 생기므로, 충전 줄 없는 Soft 잔액은 **일어날 수 없는 상태**다. 짝이 되는 CHARGE 줄을 심고, 정리에서 함께 지우도록 했다.

---

## 4. 검증 결과

### 4-1. 재현 — 그물이 없다는 것

`consumeReservation` 의 `$executeRaw` 에서 조인 조건 하나를 지웠다. **대상 아닌 사용자 전원의 Hard 잔액이 깎인다.**

```sql
 WHERE b."id" = ${id} AND u."id" = b."userId"   -- 원본
 WHERE b."id" = ${id}                            -- 변이 A
```

```
Tests:       129 passed, 129 total
```

**한 건도 실패하지 않았다.** 대상 사용자의 값은 여전히 맞으므로 기존 단정이 전부 통과한다.

### 4-2. 먼저 시도했다가 버린 변이 넷 — 기존 단정이 이미 촘촘했다

감사(TST-09)가 시사한 것보다 이 5개 스펙의 잔액 단정은 훨씬 강했다. 아래 넷은 **전부 기존 단정에 걸려** 재현으로 쓸 수 없었다.

| 지운 것 | 결과 |
|---|---|
| `releaseReservation` 의 재배정 | 3건 실패 |
| `consumeReservation` 의 `hardReserved` 정산 | 4건 실패 |
| `confirmToHard` 의 재배정 | 2건 실패 |
| (위 셋은 모두 *"hardBalance 와 hardReserved 가 같은 값만큼 함께 준다"* 같은 **이름 붙은 단정**에 걸렸다) | |

→ 그물의 값어치는 *"오늘 아무도 못 잡는 것을 잡는다"* 가 아니라 **"단정을 쓰지 않은 자리, 특히 구경꾼 사용자를 덮는다"** 다. 그 자리가 §4-1 이다.

### 4-3. 변이 실측 — 그물 전후

| # | 변이 | 그물 없음 | **그물 있음** |
|---|---|---:|---:|
| **A** | `consumeReservation` 조인 조건 누락 | **0 / 129** | **4** |
| **B** | 재배정이 집계를 한 칸 덜 줄임 | 5 | **6** |
| **C** | (그물을) 첫 계정만 보게 함 + 변이 A | — | **0 / 129** |
| **순서** | 검사 훅을 정리 훅 **아래**로 + 변이 A | — | **0 / 36** |

읽는 법:

- **A** — 이 티켓의 존재 이유. 0건 → 4건.
- **B** — 기존 단정이 5건 잡던 것을 6건으로. 늘어난 1건이 그물 몫이다. 작지만 정직한 숫자다.
- **C** — 🔴 **다중 사용자 설계가 전부다.** 티켓 문구대로 `expectInvariants(prisma, userId)` 를 afterEach 에 박았다면 **아무것도 잡지 못했을 것이다.**
- **순서** — 🔴 정리 아래에 두면 그물이 **완전히 무력**해진다. 36건 전부 통과한다.

> **B 를 빼고 A 만 봤다면 "그물이 128건을 잡는다" 고 쓸 뻔했다.** 버린 설계(DB 전 사용자)에서는 오염이 뒤 테스트로 번져 실제로 128건이 빨갰다. 그 숫자는 검출력이 아니라 **전파**였다. 고친 설계의 4건이 참값이다.

### 4-4. 전체 스위트

```
shared            58 passed / 58
be 단위         1188 passed / 1188
e2e · 통합       780 passed · 29 skipped · 6 todo / 815
```

`it()` 블록은 **0개** 추가했으므로(`git diff` 확인) 건수는 `develop` 과 같다. 늘어난 것은 `afterEach` 훅 6개뿐이다.

### 4-5. 정적 검사

```
pnpm lint       0
pnpm typecheck  0
pnpm depcruise  0   (329 modules, 1364 dependencies)
```

---

## 5. 아직 안 끝난 것 · 남은 위험

### 🔴 `claim.ts` · `transfer.ts` 경로는 여전히 그물 밖이다

픽스처 주석이 I9 의 트리거로 지목한 네 곳 중 `claim.ts` 가 **실제로 도는 곳은 e2e**(`claim.e2e-spec.ts` · `rpc-claim.integration-spec.ts`)인데, 이번 범위는 통합 스펙이다. 계획서 Q1 의 결정대로 **별도 티켓으로 끊는다.**

> 조사 중 확인한 사실: `rebalanceReservations` 를 직접 부르는 곳은 `ledger.ts` 안 둘(`confirmToHard` · `releaseReservation`)과 `claim.ts` 뿐이다. 픽스처 주석이 적은 `transfer.ts` · `relayer.service.ts` · `bet.ts` 는 직접 부르지 않고 저 함수들을 경유한다 — **주석이 낡았다.** 이번에 고치지 않았다(그 주석의 소유자는 363 이다).

### 🟡 `users.length > 0` 가드는 부분적이다

순서 실수를 잡으라고 넣은 단정인데, §4-3 의 순서 변이에서 **울리지 않았다.** 안쪽 훅이 `OTHER_LOGIN_ID` 만 지우고 `LOGIN_ID` 는 남겨 두어 0명이 아니었기 때문이다. 계정이 **하나도** 안 남는 경우만 잡는다.

### 🟡 `charge-recovery` 는 여전히 그물 밖이다

계획서 Q2 대로 뺐다. *"복구가 끝난 뒤"* 시점에만 검사를 넣는 방법이 있지만 13곳을 개별 판단해야 해 SP 3 을 넘긴다.

### 🟡 `reorg` 의 `skipInvariants` 가 선례가 될 수 있다

*"이 테스트는 불변식을 안 지켜도 된다"* 를 세 줄로 쓸 수 있게 됐다. 지금은 제품 결정이 문서화된 한 건에만 쓰이고 주석이 그 근거를 적고 있지만, 늘어나면 그물이 걷힌다. **추가할 때는 제품 결정 문서를 함께 가리키게 한다.**

### 🔵 보고만 — `consumeReservation('BET')` 이 `softReserved` 를 정산하지 않는다

감사의 `BAL-01` 이 **아직 코드에 그대로 있다.** `bets.reservedSoft` 는 0 으로 덮으면서 `users.softReserved` 는 안 뺀다.

```ts
UPDATE "users" u
   SET "hardBalance"  = u."hardBalance"  - b."reservedHard",
       "hardReserved" = u."hardReserved" - b."reservedHard"    -- softReserved 가 없다
 FROM "bets" b ...
await tx.bet.update({ where: { id }, data: { reservedSoft: 0n, reservedHard: 0n } });
```

`reservedSoft > 0` 인 베팅이 소비되는 경로가 실제로 있는지(= 도달 가능한지)는 **이번 범위 밖**이라 확인하지 않았다. 444 처럼 도달 불가일 수도 있다. **445 가 볼 자리**로 남긴다 — 지우거나 고치지 않았다.

### 🔵 테스트 DB 에 찌꺼기가 쌓인다

`relayer` 는 `beforeEach` 에서만 청소해서 **마지막 테스트의 사용자가 DB 에 남는다.** 이번 설계(소유 계정만 검사)에서는 무해하지만, DB 를 훑는 다른 검사를 누가 만들면 같은 함정에 빠진다.

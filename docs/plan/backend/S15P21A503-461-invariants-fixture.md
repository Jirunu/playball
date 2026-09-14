# S15P21A503-461 계획 — 불변식 검사를 잔액 만지는 통합 스펙에 연결

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-461](https://ssafy.atlassian.net/browse/S15P21A503-461) |
| 제목 | [BE] 불변식 검사 헬퍼를 픽스처로 옮겨 전 스펙에 연결 |
| 브랜치 | `chore/S15P21A503-461-invariants-fixture` (base `develop` = `2317e53`) |
| 담당 | 이예준 |
| 상위 에픽 | [S15P21A503-440](https://ssafy.atlassian.net/browse/S15P21A503-440) |
| SP · 우선순위 | 3 · Medium |
| 해소 | `TST-09` |

**완료 기준 (티켓 원문)**
> expectInvariants 가 `test/fixtures/` 로 옮겨지고 잔액을 만지는 통합 스펙들의 afterEach 에 연결된다. 불변식을 깨는 변경을 넣으면 그 스펙들이 실패한다(변이로 확인).

---

## 0. 먼저 — 티켓 설명이 낡았다

티켓은 이렇게 적혀 있다.

> `expectInvariants` 가 balance-ledger 통합 스펙 **파일 하나 안에만 있고 그 파일 밖에서 아무도 부르지 않는다**

**둘 중 첫째는 이미 해결돼 있다.** 파일은 진작 옮겨졌다.

```
$ git log --oneline -- be/test/fixtures/invariants.ts
1732903 test: [S15P21A503-363] 선반영 충전 정합성 통합 검증
```

[`be/test/fixtures/invariants.ts`](../../../be/test/fixtures/invariants.ts) 가 지금 존재하고, 그 파일 스스로 이유를 적어 두었다 — *"사슬을 가로지르는 스펙이 같은 그물을 써야 재배정 호출 지점의 누락(I9)을 잡을 수 있기 때문"*.

그리고 **밖에서 부르는 파일도 이미 하나 있다.** 363 이 만든 `charge-consistency.integration-spec.ts` 가 10 곳에서 부른다.

| 파일 | `expectInvariants` 호출 |
|---|---|
| `test/fixtures/invariants.ts` | 정의 (`export`) |
| `test/balance-ledger.integration-spec.ts` | 16 곳 — 지역 별칭으로 감싸서 |
| `test/charge-consistency.integration-spec.ts` | 10 곳 |
| **그 외 전부** | **0** |

**남은 진짜 일은 "연결"이다.** 아래 3장이 그 대상을 센다.

> ⚠️ 444 에 이어 두 번째로 겪는 낡은 설명이다. 이 티켓은 감사 시점(TST-09 작성 시점)의 저장소를 기술하고 있고, 그 뒤 363 이 절반을 가져갔다. **작업 끝에 티켓 설명을 실제 상태로 고쳐 두겠다** — 남겨 두면 다음 사람이 같은 조사를 반복한다.

---

## 1. 왜 이 작업이 필요한가

### 1-1. 그물이 한 칸에만 쳐져 있다

불변식 I1\~I9 는 **사용자 단위 회계 규칙**이다 ([354 정책 문서](../../result/backend/S15P21A503-354-soft-hard-balance-policy.md) §2-1). 그중 **I9 가 이 티켓의 핵심**이다.

> I9 — `softReserved > 0` 이면 가용 Hard 는 0 이다.

I9 는 잔액 계산식이 아니다. **재배정(`rebalanceReservations`)을 불러야 하는 지점을 지키는 그물**이다. 깨졌다는 것은 §3-2 트리거 표에서 **호출을 빠뜨린 코드 경로가 있다**는 뜻이다.

그런데 재배정을 부르는 곳은 원장 밖에 흩어져 있다 — `claim.ts` · `transfer.ts` · `relayer.service.ts` · `bet.ts`. **그물이 원장 스펙과 충전 스펙에만 있으면, 정작 빠지기 쉬운 곳을 아무도 보지 않는다.**

### 1-2. 지금 안전망 밖에 있는 것들

잔액 네 칸(`softBalance` · `hardBalance` · `softReserved` · `hardReserved`)이나 행 단위 예약(`reservedSoft` · `reservedHard`)을 건드리는 통합 스펙을 세면:

| 스펙 | 해당 컬럼 등장 | 불변식 검사 | 무엇을 검증하는가 |
|---|---:|---|---|
| `charge-consistency` | 61 | ✅ 10곳 | 충전 정합성 |
| `relayer` | 59 | ❌ | **전송·재배정** |
| `balance-ledger` | 41 | ✅ 16곳 | 원장 함수 |
| `charge-recovery` | 34 | ❌ | **확정 실패 복구** |
| `mint-confirm` | 31 | ❌ | **Soft→Hard 전환** |
| `bet-confirm-reject` | 26 | ❌ | **거절 해제 후 재배정** |
| `reorg` | 25 | ❌ | **되감기** |
| `rpc-chain` | 4 | ❌ | 실 컨트랙트 왕복 |
| `settle` | 3 | ❌ | 정산 (사용자 3명) |

**전환·거절 해제·복구·되감기** — I9 가 깨질 수 있는 곳이 정확히 이 목록이다. 하나도 보고 있지 않다.

### 1-3. 이게 445 · 444 보다 먼저여야 하는 이유

445(원장 밖 잔액 변경 경로 정리)와 444(원장에 없는 경로 3종 추가)는 **잔액 변경 코드를 건드리는 티켓**이다. 그물을 먼저 치지 않고 그 둘을 하면, 고치다 깬 것을 잡아 줄 것이 없다. 순서가 `461 → 445 → 444` 인 것은 그래서다.

---

## 2. 현재 상태 — 코드로 확인한 것

### 2-1. 픽스처는 이미 쓸 만하다

`expectInvariants(prisma, userId)` 는 **사용자 한 명**을 받아 I1·I2·I3·I4·I5·I8·I9 를 검사한다. I6(전환이 총액을 바꾸지 않는다)·I7(체인 대사)은 두 시점을 비교해야 해서 빠져 있고, 그 이유가 파일에 적혀 있다.

### 2-2. 스펙들은 사용자를 한 명만 쓰지 않는다

| 스펙 | 사용자 변수 |
|---|---|
| `settle` | `user1Id` · `user2Id` · `user3Id` |
| `bet-confirm-reject` | `userId` + 안쪽 describe 의 `otherUserId` |
| `relayer` | `testUserId` + 시나리오 중간에 만드는 `user2` |
| `rpc-chain` | `userId` + `userAId` · `userBId` |

**`expectInvariants(prisma, userId)` 를 그대로 afterEach 에 박으면 나머지 사용자는 그냥 빠진다.** 그리고 빠지는 쪽이 하필 *"둘이 같은 자원을 나눠 쓰는"* 시나리오라 가장 깨지기 쉬운 자리다.

### 2-3. afterEach 실행 순서는 확인했다 — 정의 순서다

대부분의 스펙이 `afterEach` 에서 **행을 지운다**. 불변식 검사가 그 뒤에 돌면 사용자 행이 없어 **아무것도 검사하지 않고 통과**한다 — 가장 조용한 실패 방식이다.

jest-circus 30.4.2 의 구현을 직접 읽었다 (`jest-circus/build/index.js` `getEachHooksForTest`):

```js
for (const hook of block.hooks) {
  switch (hook.type) {
    case 'beforeEach': beforeEachForCurrentBlock.push(hook); break;
    case 'afterEach':  result.afterEach.push(hook); break;   // ← 정의 순서 그대로
  }
}
// 'beforeEach' hooks are executed from top to bottom, the opposite of the
// way we traversed it.
result.beforeEach.unshift(...beforeEachForCurrentBlock);
```

- `afterEach` 는 **안쪽 describe → 바깥쪽** 순, 같은 블록 안에서는 **정의 순서**대로 실행된다 (`push`, 역순 아님)
- `beforeEach` 만 `unshift` 로 뒤집는다

→ **정리 `afterEach` 보다 위에 등록하면 먼저 돈다.** 파일 안의 위치가 곧 실행 순서다.

### 2-4. 🔴 가장 큰 함정 — 스펙들이 출발 상태를 손으로 만든다

여러 스펙이 잔액 칸을 **직접 써서** 시나리오 출발점을 만든다. 그 출발 상태가 불변식을 이미 깨고 있으면, 연결하는 순간 **내 변경과 무관하게** 빨개진다.

**(a) 지키고 있는 쪽** — `mint-confirm.integration-spec.ts:264-272`

```ts
await prisma.user.update({ where: { id: userId }, data: { softBalance: AMOUNT } });
await prisma.pointTransaction.update({
  where: { id: charge.id },
  data: { softGranted: AMOUNT },      // ← I3 을 맞춰 준다
});
```

`I3` 은 `softBalance === Σ charges.softGranted` 다. 이 스펙은 짝을 맞춰 두었다.

**(b) 깨는 쪽** — `bet-confirm-reject.integration-spec.ts:426-429`

```ts
await prisma.user.update({
  where: { id: userId },
  data: { softBalance: AMOUNT, softReserved: AMOUNT },
});
```

이 파일에는 **`pointTransaction` 행이 하나도 없다.** `softBalance = AMOUNT` 인데 충전 합은 `0` → **I3 즉시 실패.** (I4 는 같은 블록이 `reservedSoft: AMOUNT` 인 QUEUED 베팅을 심어 두어 성립한다.)

**(c) 의도적으로 깨진 상태를 만드는 쪽** — `charge-recovery.integration-spec.ts:205-219`

```ts
/** 잔액 네 칸을 직접 세팅한다. 이 스펙의 출발 상태를 만든다. */
async function setBalance(v: { soft?; hard?; softReserved?; hardReserved? }) { … }
```

호출 13곳 중 대부분은 `putCharge(…, { softGranted: AMOUNT })` 와 짝을 이뤄 I3 이 성립한다. 그러나 `:374` 는 **`softGranted: 2n * AMOUNT`** 를 일부러 심는다 — *"장부가 실제보다 많이 적혀 있다"* 가 그 시나리오의 **주제**다. 복구 스펙은 **원래 깨진 상태에서 출발하는 것이 일이다.**

> 이 셋을 구분하지 않고 일괄로 붙이면, (b)는 픽스처를 고쳐야 하는 것이고 (c)는 붙이면 안 되는 것인데 둘 다 똑같이 빨간 줄로만 보인다. **연결은 파일별 판단이 필요한 작업이지 일괄 치환이 아니다.**

### 2-5. 다행인 것 — 통합 스펙은 직렬 실행이다

`test/jest-e2e.json` 에 `"maxWorkers": 1` 이 있다. 파일들이 같은 DB(5443)를 **동시에** 쓰지 않는다. 덕분에 *"지금 DB 에 있는 사용자 전부"* 를 훑는 검사가 성립한다 — 다른 스펙의 행이 끼어들지 않는다.

---

## 3. 무엇을 할 것인가

### 3-1. `test/fixtures/invariants.ts` — 전 사용자 검사를 추가한다

> ⚠️ **이 절의 설계는 구현 중에 되돌렸다.** *"DB 에 있는 사용자 전부"* 를 훑는 방식은 실제로
> 깨졌다 — 크래시로 끝난 앞선 실행이 남긴 행 하나가 무관한 스펙들을 영구히 세운다. 최종
> 구현은 **스펙이 소유한 `loginId` 목록**을 받는다. 근거와 실측은
> [결과 문서 §3-2 · §3-3](../../result/backend/S15P21A503-461-invariants-fixture.md) 에 있다.

`expectInvariants(prisma, userId)` 는 **그대로 둔다** (기존 26 곳이 쓰고 있고, 한 명만 볼 때는 그게 맞다). 그 위에 얇게 하나 더 얹는다.

```ts
/**
 * 지금 DB 에 있는 **모든 사용자**에 대해 I1~I9 를 검사한다 (S15P21A503-461).
 *
 * 스펙이 사용자를 몇 명 만들었는지 알 필요가 없다 — afterEach 에 한 줄만 두면
 * 시나리오 중간에 생긴 사용자까지 자동으로 들어온다.
 *
 * 🔴 `users.length > 0` 단정을 포함한다:
 * 만약 정리 afterEach 가 먼저 돌아 유저가 이미 다 지워진 상태라면,
 * 0회 반복으로 조용히 통과(false positive)하는 참사를 막기 위함이다.
 */
export async function expectInvariantsForAllUsers(
  prisma: PrismaService,
): Promise<void> {
  const users = await prisma.user.findMany({ select: { id: true } });
  expect(users.length).toBeGreaterThan(0);
  for (const { id } of users) {
    await expectInvariants(prisma, id);
  }
}
```

- 2-2 의 다중 사용자 문제(`user2` · `otherUserId` · `userAId`)를 **스펙 수정 없이** 덮는다
- `maxWorkers: 1` 이므로 다른 파일의 행이 섞이지 않는다 (2-5)
- 정리 훅이 먼저 돌아 테이블이 비었을 때 조용히 통과하는 문제를 `expect(users.length).toBeGreaterThan(0)` 으로 원천 차단한다

### 3-2. 연결할 스펙 — 5개 및 안쪽 describe 함정 해결

각 파일의 **정리 `afterEach` 바로 위**에 한 블록을 넣는다 (2-3 근거).

```ts
afterEach(async () => {
  await expectInvariantsForAllUsers(prisma);
});

afterEach(async () => {      // ← 기존 정리. 손대지 않는다
  await cleanUp();
  await prisma.$disconnect();
});
```

| # | 스펙 | 붙이는 이유 | 예상 위험 및 주의점 |
|---|---|---|---|
| 1 | `mint-confirm` | Soft→Hard 전환의 본진. I9 가 가장 잘 깨질 자리 | 2-4(a) 로 보아 낮다 |
| 2 | `bet-confirm-reject` | 거절 해제 후 **재배정**을 직접 돌린다 | 🔴 2-4(b) 픽스처 보정 + **안쪽 describe afterEach** 처리 필요 |
| 3 | `relayer` | 전송 경로. 재배정 호출자 중 하나 | `afterEach` 가 없어 새로 신설 |
| 4 | `settle` | 사용자 3명이 정산을 나눠 받는다 | 낮다 (`hardBalance` 만 심는다) |
| 5 | `reorg` | 되감기 — 잔액을 되돌린다 | 중간 |

#### ⚠️ 2번(`bet-confirm-reject`)의 핵심 주의사항 둘:
1. **CHARGE 행 픽스처 보정**: `softBalance` 직접 세팅(426행)에 짝이 되는 `pointTransaction` CHARGE 행을 심는다. 실제 시스템에서 Soft 잔액은 충전 없이 생기지 않는다.
2. **🔴 안쪽 describe `afterEach` 선행 실행 함정 (646행)**:
   - `bet-confirm-reject:646` 에 안쪽 describe 전용 `afterEach` 가 존재하여 `OTHER_LOGIN_ID` 와 베팅들을 직접 `deleteMany` 한다.
   - Jest 는 `afterEach` 를 **안쪽 describe → 바깥쪽 describe** 순으로 실행하므로, 바깥쪽에만 `expectInvariantsForAllUsers` 를 두면 안쪽 describe 가 먼저 데이터를 지워버려 유저가 사라지거나 예약 집계 불일치(I4/I5)로 터질 수 있다.
   - 따라서 **안쪽 describe(646행)의 삭제 쿼리 바로 앞에도 `await expectInvariantsForAllUsers(prisma);` 를 명시**하여 데이터가 지워지기 전에 불변식을 확인하도록 조치한다.

### 3-3. 연결하지 않을 스펙 — 근거와 함께 문서에 남긴다

| 스펙 | 왜 안 붙이나 |
|---|---|
| `charge-recovery` | 2-4(c). **깨진 장부에서 출발하는 것이 이 스펙의 주제**다. 붙이면 시나리오 자체가 거짓이 된다 |
| `rpc-chain` | 실 체인이 필요해 CI 에서 건너뛰는 구간이 있다. 별건으로 본다 |
| `balance-ledger` · `charge-consistency` | **이미 시나리오 단위로 부르고 있다.** afterEach 를 더하면 같은 검사를 두 번 돌 뿐이다 |

---

## 4. 검증

| # | 단계 | 확인 방법 |
|---|---|---|
| 1 | **재현** — 그물이 없다는 것 | 연결 전, `rebalanceReservations` 호출 한 곳을 지우고 5개 스펙을 돌린다 → **전부 통과**하면 재현 성립 |
| 2 | 연결 | 5개 스펙이 그대로 통과 (출발 상태가 이미 성립한다는 뜻) |
| 3 | **변이 A** — I9 | 1번에서 지웠던 재배정 호출을 다시 지운다 → 이번엔 **실패해야** 한다. 어느 스펙이 몇 건 잡는지 센다 |
| 4 | **변이 B** — I4 | `reserveForBet` 의 사용자 집계 증가분을 한 칸 줄인다 → 실패 건수를 센다 |
| 5 | **변이 C** — 전 사용자 순회가 실제로 쓰이는가 | `expectInvariantsForAllUsers` 를 첫 사용자만 보도록 바꾸고 `settle` 을 돌린다 → 2·3번 사용자 붕괴를 놓치는지 확인 |
| 6 | **순서 확인** | 검사 `afterEach` 를 정리 `afterEach` **아래**로 옮긴다 → 변이 A 가 **아무것도 못 잡으면** 2-3 의 근거가 실증된다 |
| 7 | 전체 스위트 | `pnpm test` (Node v22 환경에서 전체 단위·통합·e2e 테스트 정상 수행 확인) |
| 8 | 정적 검사 | MR 직전 `pnpm lint` · `pnpm typecheck` · `pnpm depcruise` 각 1회 |

> 6번은 이번 계획의 핵심 근거(2-3)를 **읽은 것이 아니라 돌려서** 확인하는 단계다. 483 에서 변이 B 가 아무것도 죽이지 않았던 일을 반복하지 않으려는 것이다.

---

## 5. 하지 않을 것

- **I6 · I7 을 픽스처에 추가하지 않는다.** 두 시점 비교와 체인 조회가 필요해 성격이 다르다. 필요하면 별건.
- **불변식 정의를 바꾸지 않는다.** 354 정책 문서가 정본이고, 이 티켓은 *"어디서 검사하는가"* 만 다룬다.
- **e2e 스펙(`withdrawal` · `point-charge` · `bet-placement` · `claim` · `charge-soft-grant`)에는 붙이지 않는다.** → 6장 열린 질문.
- **스펙의 기존 단정을 지우지 않는다.** 불변식 검사는 더하는 그물이지 대체재가 아니다.
- `charge-recovery` 를 억지로 맞추려고 시나리오를 바꾸지 않는다.

---

## 6. 열린 질문

### Q1. e2e 스펙까지 붙일까?

잔액을 만지는 **e2e** 스펙이 5개 더 있다 (`charge-soft-grant` 26 · `withdrawal` 21 · `point-charge` 18 · `bet-placement` 15 · `claim` 1).

- **붙이는 쪽 근거**: I9 트리거 표의 `claim.ts` · `transfer.ts` 가 실제로 도는 곳은 **e2e 다.** 통합 스펙만 덮으면 그 둘은 여전히 안 본다.
- **안 붙이는 쪽 근거**: 티켓 문구가 *"통합 스펙들"* 이고, e2e 는 HTTP 를 타서 사용자 행이 더 많다 — 붙였을 때 나올 출발 상태 불일치를 이 SP(3) 안에 다 처리하기 어렵다.

**내 권고: 이번엔 통합 5개만. e2e 는 별도 티켓으로 끊는다.** 범위가 두 배가 되고, 위 2-4 분류를 e2e 5개에 대해 다시 해야 한다. 다만 *"claim 경로가 여전히 안전망 밖"* 이라는 사실은 결과 문서에 명시하겠다.

### Q2. `charge-recovery` 를 정말 빼도 되나?

2-4(c) 근거로 뺄 생각이지만, 다르게 볼 수도 있다 — *"복구가 끝난 뒤"* 는 불변식이 성립해야 하므로, `afterEach` 가 아니라 **복구 성공 시나리오의 마지막 줄**에만 검사를 넣는 방법이 있다. 손이 더 가지만 복구 경로에도 그물이 생긴다.

**내 권고: 이번엔 뺀다.** 복구 스펙은 시나리오마다 출발 상태가 달라서, 어디가 *"복구 완료 시점"* 인지 13곳을 개별 판단해야 한다. SP 3 을 넘긴다.

### Q3. 티켓 설명을 고칠까?

0장대로 낡았다. **작업 완료 시점에 실제 상태로 고쳐 두는 것을 권고한다** (444 에서 했던 것과 같은 처리).

---

## 7. 변경 대상 파일 목록

| 구분 | 파일 경로 | 역할 |
|---|---|---|
| `MODIFY` | `be/test/fixtures/invariants.ts` | `expectInvariantsForAllUsers` 함수 신설 및 0명 방어 단정 추가 |
| `MODIFY` | `be/test/mint-confirm.integration-spec.ts` | `afterEach` 불변식 검사 훅 등록 |
| `MODIFY` | `be/test/bet-confirm-reject.integration-spec.ts` | 바깥/안쪽 `afterEach` 불변식 검사 훅 등록 및 CHARGE 행 픽스처 보정 |
| `MODIFY` | `be/test/relayer.integration-spec.ts` | `afterEach` 불변식 검사 훅 신설 |
| `MODIFY` | `be/test/settle.integration-spec.ts` | `afterEach` 불변식 검사 훅 등록 |
| `MODIFY` | `be/test/reorg.integration-spec.ts` | `afterEach` 불변식 검사 훅 등록 |
| `NEW` | `docs/result/backend/S15P21A503-461-invariants-fixture.md` | 결과 문서 |

> 프로덕션 코드(`be/src/`)는 **전혀 건드리지 않는다.**

---

## 8. 커밋 계획

```bash
git add \
  be/test/fixtures/invariants.ts \
  be/test/mint-confirm.integration-spec.ts \
  be/test/bet-confirm-reject.integration-spec.ts \
  be/test/relayer.integration-spec.ts \
  be/test/settle.integration-spec.ts \
  be/test/reorg.integration-spec.ts \
  docs/plan/backend/S15P21A503-461-invariants-fixture.md \
  docs/result/backend/S15P21A503-461-invariants-fixture.md

git commit -m "test: [S15P21A503-461] 불변식 검사 헬퍼를 픽스처로 옮겨 전 스펙에 연결"
```


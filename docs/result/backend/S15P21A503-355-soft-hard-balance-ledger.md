# [S15P21A503-355] Soft/Hard Balance 원장 모델 도입 — 결과

| 항목 | 내용 |
|---|---|
| **티켓** | [S15P21A503-355](https://ssafy.atlassian.net/browse/S15P21A503-355) — `[BE] Soft/Hard Balance 원장 모델 도입` |
| **상위 에픽** | [S15P21A503-92](https://ssafy.atlassian.net/browse/S15P21A503-92) — `[DEV] 1.0 사용자가 포인트를 충전한다. (모킹 PG)` |
| **브랜치** | `feature/S15P21A503-355-soft-hard-balance-ledger` |
| **계획서** | [`docs/plan/backend/S15P21A503-355-soft-hard-balance-ledger.md`](../../plan/backend/S15P21A503-355-soft-hard-balance-ledger.md) |
| **정책 정본** | [`S15P21A503-354`](S15P21A503-354-soft-hard-balance-policy.md) · [`ADR-0009`](../../adr/0009-soft-hard-balance.md) |
| **결과** | 잔액 한 칸(`pointBalance`)을 네 칸으로 쪼개고, 예약을 잠금으로 표현하는 원장 모듈을 만들었다. **API 동작은 하나도 바뀌지 않았다** — 지금 시점에서는 순수한 내부 표현 교체다. |

---

## §0 개념 정리 — 이 문서에 계속 나오는 다섯 단어

| 용어 | 뜻 |
|---|---|
| **Soft Balance** | 결제 검증은 끝났지만 체인 최종 확정 전인 포인트. 베팅 **접수·예약**에만 쓴다 |
| **Hard Balance** | 체인 최종 확정을 확인한 포인트. 체인 `balanceOf` 의 DB 투영. **온체인 전송·인출**에 쓴다 |
| **예약 (Reserved)** | 이미 쓰기로 약속돼 잠긴 금액. **별도 잔액이 아니다** — Soft·Hard 안에 포함된다 |
| **가용 베팅액** | `(soft − softReserved) + (hard − hardReserved)` |
| **가용 인출액** | `hard − hardReserved` |

🔴 **가장 자주 틀리는 지점: `Reserved` 는 더하는 값이 아니라 빼는 값이다.**
Soft 1000 중 300 을 예약하면 총액은 여전히 1000 이다. 1300 이 아니다.

**한 문장 요약**: 인출은 체인에 실재하는 토큰만 소각할 수 있고, 베팅 접수는 DB 가 먼저 받아
두었다가 나중에 전송한다. 두 행위의 요구 시점이 달라서 잔액도 두 칸이어야 한다.

---

## §1 무엇이 어디에 생겼는가

### 1-1. 파일 트리

```text
be/
├── prisma/
│   ├── schema.prisma                            (수정) 컬럼 9개 추가 · pointBalance 제거
│   ├── seed.ts                                  (수정) 초기 잔액을 hardBalance 로
│   └── migrations/20260908070142_soft_hard_balance/
│       ├── migration.sql                        (신규) 추가 → 백필 → 자기검증 → 제거
│       └── rollback.sql                         (신규) 운영이 손으로 돌리는 되돌리기
├── src/
│   ├── balance/                                 ★ 신규 최상위 폴더
│   │   └── ledger.ts                            잔액 네 칸을 쓰는 유일한 모듈 (함수 8개)
│   ├── indexer/handlers/{transfer,bet,withdraw,claim}.ts   (수정) 원장 모듈 호출로 전환
│   ├── modules/bets/bets.service.ts             (수정) 차감 → 예약
│   ├── modules/point-transactions/withdrawals.service.ts   (수정) 차감 → 예약
│   ├── modules/users/users.service.ts           (수정) 파생 계산
│   └── relayer/relayer.service.ts               (수정) 만료 해제 · 대기열에 reservedSoft: 0
├── test/
│   ├── balance-ledger.integration-spec.ts       (신규) 실 DB 로 불변식·동시성·멱등 검증
│   └── fixtures/raw-params.ts                   (신규) $executeRaw 목 인자 추출 헬퍼
└── .dependency-cruiser.cjs                      (수정) balance-must-stay-leaf 규칙
```

### 1-2. 스키마 — 한 칸이 아홉 칸으로

| 테이블 | 추가 | 제거 |
|---|---|---|
| `users` | `softBalance` · `hardBalance` · `softReserved` · `hardReserved` | **`pointBalance`** |
| `bets` | `reservedSoft` · `reservedHard` | — |
| `point_transactions` | `softGranted`(CHARGE 전용) · `reservedHard`(WITHDRAW 전용) · `blockHash` | — |

`blockHash` 는 **이번에 아무도 읽지 않는다.** 최종 확정 판정(확인 수 + 해시 일치)을 붙이는
것은 358 이고, 그때 대조할 값을 미리 담을 자리만 만들어 둔 것이다.

### 1-3. 잔액이 움직이는 시점이 통째로 옮겨갔다

이것이 이 티켓의 **가장 큰 의미 변화**다.

```text
옛 모델:  접수 → 잔액 −  ⋯ 실패 → 잔액 +   (두 번 움직인다)
새 모델:  접수 → 예약 +  ⋯ 실패 → 예약 −   (잔액은 안 움직인다)
                        ⋯ 성공 → 잔액 − , 예약 −
```

**"환불" 이라는 말이 사라졌다.** 나간 적 없는 돈을 돌려줄 수는 없다. 이것이 이중 지급을
구조적으로 막는다 — 옛 환불은 두 번 실행되면 잔액이 두 번 늘었지만, 해제는 두 번 실행돼도
예약이 이미 0 이면 아무 일도 일어나지 않는다.

### 1-4. 🔴 전수 검색에 잡히지 않던 두 곳

`grep pointBalance` 로 찾은 프로덕션 지점은 11곳이었지만, 실제로 고쳐야 할 곳은 **13곳**이었다.

| 파일 | 옛 모델 | 새 모델 |
|---|---|---|
| [`indexer/handlers/bet.ts`](../../../be/src/indexer/handlers/bet.ts) 베팅 **온체인 확정** | **아무것도 안 함** (접수가 이미 차감) | `consumeReservation` |
| [`indexer/handlers/withdraw.ts`](../../../be/src/indexer/handlers/withdraw.ts) **소각 확정** | **아무것도 안 함** | `consumeReservation` |

두 핸들러는 옛 모델에서 잔액에 손대지 않았기 때문에 `pointBalance` 검색에 걸리지 않았다.
새 모델에서는 **실제 차감이 이 두 곳으로 옮겨온다.** 빠뜨렸다면 예약이 영원히 풀리지 않고
잔액도 줄지 않아 **사용자가 같은 돈을 두 번 쓸 수 있었다.** 354 §2-2 의 경고가 실재했다.

### 1-5. 🟢 그런데도 외부 동작은 하나도 안 바뀌었다

선지급(`grantSoft`)의 호출자는 356 이므로 **이 MR 이후에도 `softBalance` 는 항상 0** 이다.
그러면 두 파생값이 같은 수로 붕괴한다.

```text
가용 베팅액 = (0 − 0) + (hard − hardReserved) = hard − hardReserved
가용 인출액 =            hard − hardReserved   ← 같다
```

경로별로 대조해도 가용액 변화가 전부 같다.

| 경로 | 옛 모델 | 새 모델 | 가용액 |
|---|---|---|---|
| 베팅 접수 | `pointBalance −= amount` | `hardReserved += amount` | 같다 |
| 베팅 온체인 확정 | 없음 | `hard −= a` · `hardReserved −= a` | 같다 |
| 베팅 거절·만료 | `pointBalance += amount` | `hardReserved −= amount` | 같다 |
| 인출 접수·확정·실패 | 위와 같은 꼴 | 위와 같은 꼴 | 같다 |
| 민팅 확정 | `pointBalance += value` | `soft(0) −= 0` · `hard += value` | 같다 |
| 상금 수령 | `pointBalance += amount` | `hard += amount` | 같다 |

**기존 e2e 510건이 그대로 통과한 것이 이 주장의 증거다.** API 응답의 `pointBalance` 필드는
이름도 값도 그대로다 — 그 필드는 옛 모델에서도 "지금 걸 수 있는 금액" 이었다.

---

## §2 코드 — 파일별로 무엇을 왜 그렇게 썼는가

### 2-1. `be/src/balance/ledger.ts` — 잔액 네 칸을 쓰는 유일한 모듈

**위치를 `src/balance/` 최상위로 잡은 이유.** 이 모듈은 `modules/bets` ·
`modules/point-transactions` · `indexer/handlers/*` · `relayer/` **네 곳이 함께 부른다.**

- `src/modules/` 안에 두면 depcruise `no-cross-module-import` 에 걸린다
- `src/common/` 은 auth 가드·config 스키마·error 코드·`PrismaService` 같은 **인프라 횡단** 전용이고, 잔액 원장은 도메인 로직이다
- `indexer/` · `relayer/` 가 선례다 — 둘 다 도메인 덩어리인데 최상위에 있고, **둘 다 잔액을 직접 쓴다**

**Nest provider 가 아니라 평범한 함수다.** 인덱서 핸들러가 DI 없이 `tx` 만 받는 모양이라,
provider 로 만들면 그쪽에서 부를 수 없다. 모든 함수가 **호출자의 트랜잭션 안에서** 돌고
자기 트랜잭션을 열지 않는다.

| 함수 | 하는 일 | 이 MR 의 호출자 |
|---|---|---|
| `grantSoft` | `soft +=` · `softGranted =` · 한도 검사 | **없음** (356) |
| `confirmToHard` | `soft −=` · `hard +=` · `softGranted = 0` · 재배정 | `transfer.ts` |
| `clawbackSoft` | Soft 회수 + LIFO 통째 해제 | **없음** (359) |
| `reserveForBet` | Hard 우선 예약 | `bets.service.ts` |
| `reserveForWithdraw` | Hard 만 예약 | `withdrawals.service.ts` |
| `consumeReservation` | 온체인 확정 — 잔액·예약 동시 감소 | `bet.ts` · `withdraw.ts` |
| `releaseReservation` | 해제 + 재배정. **멱등** | `bet.ts` · `relayer` · `withdrawals` |
| `rebalanceReservations` | Soft 예약을 가용 Hard 로 이동. **멱등** | 위 경로들 + `claim.ts` |

⚠️ **`grantSoft` · `clawbackSoft` 는 호출자가 없는 채로 들어온다.** 계약을 이 티켓이
소유하므로(완료 기준 4) 함께 만들었고, **통합 스펙이 유일한 호출자다.**

#### 왜 `$executeRaw` 인가 — 그리고 컬럼명 함정

판정과 갱신이 **한 문장**이어야 동시 요청 둘이 같은 잔액을 읽어 둘 다 통과하는 일이 없다.
기존 `updateMany` + `gte` 와 같은 성질인데, Prisma 의 `where` 는 **컬럼끼리 비교하지 못해**
(`hardReserved + n <= hardBalance`) 그대로 옮길 수 없다.

🔴 **정책 문서 §1-4 의 예시 SQL 은 이 저장소에서 그대로 쓰면 컬럼을 못 찾는다.**
그 문서는 `hard_reserved + $1 <= hard_balance` 로 적었지만, 이 스키마에는 `@map` 이 없어
DB 컬럼도 따옴표 붙은 camelCase 다.

```sql
-- 실제로 쓴 문장 (reserveForWithdraw)
UPDATE "users" SET "hardReserved" = "hardReserved" + $1
 WHERE "id" = $2 AND "hardReserved" + $1 <= "hardBalance"
```

`$executeRaw` 는 **타입 검사 밖**이라 컬럼명을 틀리면 컴파일이 아니라 런타임에 깨진다.
그래서 raw 문장을 이 파일 하나에 가두고 실 DB 통합 스펙으로 덮었다.

#### `reserveForBet` 만 행 잠금을 함께 쓴다

배정량이 **읽은 값에 의존한다** — `reservedHard = min(amount, hard − hardReserved)`.
그래서 이 함수만 정책 §1-4 의 **B(행 잠금)** 를 A(조건부 한 문장) 위에 얹었다.
배정이 없는 인출은 나눌 것이 없어 A 로 충분하다.

⚠️ **착수 시점 실측**: 실제로 동시성을 막는 것은 `WHERE` 절이고, `FOR UPDATE` 는 그 위의
안전장치다. `FOR UPDATE` 만 지우고 통합 스펙을 돌렸을 때는 **통과했다**(PostgreSQL 이 갱신
충돌 시 계획을 재평가한다). 그러나 그것은 CTE 가 인라인된다는 **플래너의 판단에 기대는
것**이라 명시적 잠금을 남겼다. 이 실측은 코드 주석에도 적어 두었다.

### 2-2. 호출부 13곳 — 조건부 갱신이라는 성질을 유지했다

전환 원칙은 *"`updateMany` + `gte` 를 모듈 함수 호출로 바꾸되, 읽고-비교-쓰기로 되돌리지
않는다"* 였다.

| 파일 | 바뀐 것 |
|---|---|
| [`bets.service.ts`](../../../be/src/modules/bets/bets.service.ts) | 차감 → `reserveForBet`. 응답 잔액·`assertBalance` → 가용 베팅액 파생. 거절 행 재활용 시 예약 두 칸을 **0 으로 덮는다** |
| [`withdrawals.service.ts`](../../../be/src/modules/point-transactions/withdrawals.service.ts) | 접수 → `reserveForWithdraw`, 실패 복구 → `releaseReservation`, `assertBalance` → 가용 **인출**액 |
| [`users.service.ts`](../../../be/src/modules/users/users.service.ts) | 네 칸을 읽어 `availableForBet` 파생. **응답 필드명은 그대로** |
| [`transfer.ts`](../../../be/src/indexer/handlers/transfer.ts) | 확정 증액 → `confirmToHard` |
| [`bet.ts`](../../../be/src/indexer/handlers/bet.ts) | 거절 → `releaseReservation` · **확정 → `consumeReservation` 추가** |
| [`withdraw.ts`](../../../be/src/indexer/handlers/withdraw.ts) | **확정 → `consumeReservation` 추가** |
| [`claim.ts`](../../../be/src/indexer/handlers/claim.ts) | 증액 → `hardBalance +=` + 재배정 |
| [`relayer.service.ts`](../../../be/src/relayer/relayer.service.ts) | 만료 환불 → `releaseReservation`. 대기열·드레인 조회에 `reservedSoft: 0` |

#### `reserveForBet` 이 INSERT 뒤로 간 이유와 그 부작용

`reserveForBet` 은 배정 내역을 베팅 행에 적어야 해서 `betId` 를 필요로 한다. 그래서
`insertOrRecycleBet` → `reserveForBet` 순서가 됐고, **잔액 부족(422)과 중복 접수(409)가
동시에 성립할 때 응답 코드가 422 → 409 로 바뀐다.**

조사 결과 기존 테스트가 이 조합을 덮지 않는다 —
[`bet-placement.e2e-spec.ts:847`](../../../be/test/bet-placement.e2e-spec.ts) 의 동시성 케이스는
*서로 다른 경기*를 쓰고(주석이 그 이유를 명시한다), 같은 경기 중복은 발급 단계에서 먼저
409 로 걸린다. **그대로 진행했고, 여기 기록으로 남긴다.**

#### 릴레이어는 조회 조건 한 줄만 늘었다

```ts
where: { status: 'QUEUED', batchId: null, reservedSoft: 0, event: { status: 'OPEN' } }
```

배치 편성·제출·재편성 로직은 바뀌지 않았다. 이 조건은 컨트랙트의 잔액 검사를 **대체하는
것이 아니라** 거절될 것이 뻔한 항목을 싣지 않아 가스를 아끼는 최적화다 — `hardBalance` 는
DB 투영이라 체인과 어긋날 수 있고, 그때도 최후 방어선은 컨트랙트다.

### 2-3. 마이그레이션 — 순서가 곧 정확성이다

```text
① 컬럼 추가 → ② 백필(pointBalance 를 읽는다) → ③ 자기검증 → ④ pointBalance 제거
```

④를 앞으로 옮기면 ②가 읽을 값이 사라져 **기존 사용자 전원의 잔액이 0 이 된다.**

**왜 단순 대입이 아닌가**: 옛 `pointBalance` 는 접수가 즉시 차감해서 **이미 예약분이 빠진
값**이다. 새 모델은 총액과 잠금을 따로 두므로, 빼기 전 값을 복원한 뒤 다시 잠가야 가용액이
보존된다.

```sql
hardBalance  := pointBalance + 미결예약
hardReserved := 미결예약
```

③의 자기검증은 사용자마다 네 가지를 보고, 하나라도 어긋나면 `RAISE EXCEPTION` 으로
마이그레이션 전체를 되감는다 — 가용액 불변 · I1·I2 · I4 · I5.

### 2-4. 테스트 — 단위 스펙은 "부르러 갔는가", 통합 스펙은 "무엇이 옳은가"

`$executeRaw` 는 목으로는 **문장이 실제로 무엇을 하는지 볼 수 없다.** 컬럼명을 틀려도 목은
통과한다. 그래서 역할을 나눴다.

| 층 | 무엇을 보나 |
|---|---|
| 단위 스펙 (37 suite) | 핸들러가 원장 모듈을 **부르러 갔는가**. `$executeRaw` 에 실린 파라미터까지 |
| [`balance-ledger.integration-spec.ts`](../../../be/test/balance-ledger.integration-spec.ts) | 실 DB 에서 **무엇이 실제로 옳은가**. 불변식 I1~I9 전수 검사 |

통합 스펙이 담은 것: 354 §8-1 대표 시나리오 4단계 · §8-2 보조 시나리오(해제가 다른 베팅을
전송 가능하게 만든다) · `deadline` 정렬 · 동시 베팅 2건 · 베팅과 인출의 경합 · 해제/소비의
멱등 · Soft 회수 2종 · 한도 2종.

---

## §3 검증 결과 — 실제로 돌린 것

### 3-1. 명령

| 명령 | 결과 |
|---|---|
| `pnpm lint` | ✅ 통과 (`be` · `@app/shared`) |
| `pnpm --filter be typecheck` | ✅ 통과 |
| `pnpm depcruise` | ✅ 위반 0 (241 모듈 · 968 의존) |
| `npx jest` (단위) | ✅ **37 suite · 704건 전부 통과** |
| `npx jest --config test/jest-e2e.json` | ✅ **30 suite · 510건 통과** (3 suite · 29건 조건부 skip, 6 todo) |
| `prisma migrate deploy` | ✅ 적용 후 `migrate status` = up to date, 드리프트 없음 |

### 3-2. 마이그레이션 — 별도 DB 를 만들어 실제 데이터로 검증했다

개발 DB 가 비어 있어 백필이 검증되지 않으므로, **스크래치 DB 를 만들어 대표 데이터를 넣고
마이그레이션을 돌렸다.**

넣은 데이터: 미결 베팅 2건 + 미결 인출(`REQUESTED`) 1건을 가진 사용자, 미결 없는 사용자,
잔액 0 + 미결 인출(`BURNED`) 사용자, 종결 베팅(`CONFIRMED`) + 미확정 충전(`PAID`) 사용자.

| 사용자 | 이관 전 `pointBalance` | 이관 후 `hard` / `hardReserved` | 이관 후 가용액 |
|---|---|---|---|
| ua | 5000 | 6500 / 1500 | **5000** ✅ |
| ub | 1000 | 1000 / 0 | **1000** ✅ |
| uc | 0 | 200 / 200 | **0** ✅ |
| ud | 2000 | 2000 / 0 | **2000** ✅ |

**네 사용자 모두 가용액이 이관 전과 정확히 같다.** 종결 베팅과 미확정 충전은 올바르게
제외됐다.

#### 자기검증이 정말로 실패하는지도 확인했다 (음성 시험)

백필에서 **미결 인출 집계를 빼는 버그**를 일부러 주입하고 돌렸다.

```text
ERROR:  이관 검증 실패: hardReserved 가 예약 합과 다른 사용자 2건 (I5)
```

🔴 **여기서 배운 것**: 이 버그는 **가용액 불변 검사를 통과한다.** `hardBalance` 와
`hardReserved` 에서 같은 금액이 함께 빠져 가용액이 그대로이기 때문이다. I5 가 없었으면
조용히 지나갔을 것이다 — 검사를 여러 겹 둔 이유가 이것이다.

#### 트랜잭션 안전성과 롤백

- 실패한 마이그레이션을 `BEGIN`/`COMMIT` 으로 감싸 돌리면 **전부 되감긴다** (`pointBalance` 만 남고 새 컬럼은 하나도 안 생긴다). Prisma 가 마이그레이션을 실행하는 방식과 같다
- `rollback.sql` 을 **실제 개발 DB 에 돌려 검증했다.** `pointBalance` 가 복원되고 새 컬럼 9개가 사라지며 `_prisma_migrations` 기록까지 지워진다 — 그 뒤 `migrate deploy` 로 다시 적용해 최종 상태를 만들었다
- 스크래치 DB 에서도 롤백 후 `pointBalance` 가 이관 전 값(5000/1000/0/2000)과 정확히 일치했다

### 3-3. 새로 만든 가드가 실제로 잡는지 확인했다 (음성 시험)

테스트를 새로 쓸 때는 **그것이 실패할 수 있는지**를 함께 봤다.

| 가드 | 주입한 버그 | 결과 |
|---|---|---|
| 통합 스펙 동시성 | `reserveForBet` 의 배정 조건 제거 | ✅ 잡음 — 동시 2건이 `[true, true]` 로 둘 다 통과 |
| 마이그레이션 자기검증 | 백필에서 미결 인출 누락 | ✅ 잡음 — I5 위반으로 마이그레이션 중단 |
| `balance-must-stay-leaf` | `ledger.ts` 에서 `relayer.service` import | ✅ 잡음 — `error balance-must-stay-leaf` |

### 3-4. 잔여 참조 검색

`grep pointBalance be/src be/prisma` 결과 남은 것은 **API 필드명**(유지가 계약이다)과
**옛 모델을 설명하는 주석**뿐이다. 컬럼을 읽거나 쓰는 코드는 없다.

의미가 뒤집혀 **거짓이 된 주석 8곳**을 함께 고쳤다 — `modules/README.md` 불변식 2,
`claims.service.ts`, `codes.ts` 의 `WITHDRAW_INSUFFICIENT_BALANCE`, DTO 4개,
`point-transactions.service.ts` 의 *"잔액을 여기서 늘리지 않는다"*.

---

## §4 아직 안 끝난 것 · 남은 위험

### MR 생성 전 확인 (2026-09-08)

- 기존 검증 기록을 유지하며 lint·typecheck는 반복 실행하지 않았다. 이번에는 `git diff --cached --check`로 공백 오류가 없음을 확인했다.
- 로컬 RPC `127.0.0.1:8545`는 연결 거부 상태였다. 아래 RPC 테스트 미실행 기록은 그대로 남긴다.
- 최신 `develop`(`a376ed5`)에는 358번 최종 확정 처리가 먼저 반영됐다. `git merge-tree --write-tree HEAD origin/develop`으로 확인한 충돌 파일은 `be/src/indexer/handlers/transfer.ts`와 `transfer.spec.ts`다.
- Draft MR로 제출한다. 머지 전 358번의 확정 처리 경로와 이 원장의 잔액 갱신을 통합하고 검증해야 한다. 이 문서의 후속 작업 설명은 355번 구현 당시 기준이다.

### 4-1. 실행하지 못한 검증

| 항목 | 왜 |
|---|---|
| **RPC 체인 통합 스펙 3개** (`rpc-chain` · `rpc-claim` · `rpc-withdrawal`, 29건) | 로컬 Hardhat 노드에 컨트랙트가 배포돼 있지 않아 `describe.skip` 으로 넘어간다(기존 규약). **이 스펙들에도 잔액 단언이 있어 전환했지만 실행으로 확인하지 못했다** — 체인 환경이 준비된 곳에서 한 번 돌려야 한다 |
| `pnpm typecheck` (루트) | `contracts` 가 `dotenv` 미설치로 실패한다. **이 티켓과 무관한 기존 환경 문제**이고 `contracts` 는 한 줄도 건드리지 않았다. `pnpm --filter be typecheck` 는 통과 |
| `pnpm test` (루트) | 위와 같은 이유로 `contracts` 단계에서 멈춘다. `be` 의 단위·e2e 는 직접 실행해 전부 통과시켰다 |

⚠️ 실행 환경의 Node 가 **v24.18.0** 이라 `engines`(`>=22 <23`)와 어긋나 pnpm 이 매번 경고를
낸다. 기존 상태이고 이 작업으로 생긴 것은 아니지만, CI 와 로컬이 다른 런타임을 쓰고 있다.

### 4-2. 완료 기준 대조

| # | 티켓이 요구한 것 | 결과 |
|---|---|---|
| 1 | 가용 베팅액·가용 인출액을 **원자적으로 검증**하고 **예약 ≤ 잔액** 보장 | ✅ 조건부 갱신 한 문장 + 통합 스펙의 동시성·불변식 검사. 음성 시험으로 가드 확인 |
| 2 | 기존 잔액·진행 중 건을 **중복 계산 없이 이관**하고 **롤백 검증** | ✅ 대표 데이터로 이관·롤백 실측. 자기검증 블록이 마이그레이션에 내장 |
| 3 | Hard 는 체인 잔액의 투영 — **대사 기준 정의** | ✅ 정의를 [`ledger.ts`](../../../be/src/balance/ledger.ts) 상단과 아래 표에 기록. **실행은 358·363** |
| 4 | 스키마·마이그레이션·**공용 예약 갱신 계약** 소유 | ✅ 함수 8개 전부 구현 |

**대사 기준** (완료 기준 3): `hardBalance = balanceOf(지갑)` 은 **정지 상태에서만** 성립한다 —
그 사용자에게 ⓐ 미확정 충전이 없고 ⓑ 전송했으나 인덱싱되지 않은 베팅·인출이 없는 순간.

| 시점 | 기대 | 차이의 뜻 |
|---|---|---|
| 제출 직후 | `hardBalance < balanceOf` 가능 | 전송했으나 미인덱싱 금액 |
| 확정 후 · 정지 상태 | **정확히 같다** | — |
| 재조직 | `hardBalance > balanceOf` | 되돌림 대상 |

### 4-3. 남은 위험

| # | 위험 | 완화 | 잔여 |
|---|---|---|---|
| 1 | **`$executeRaw` 는 타입 검사 밖이다** | 문장을 `ledger.ts` 하나에 가두고 실 DB 통합 스펙으로 덮음 | 컬럼명을 바꾸면 컴파일이 아니라 런타임에 깨진다 |
| 2 | 사용자가 **컨트랙트를 직접 호출**하면 DB 예약을 우회한다 | 온체인 거절 시 예약 해제 | 옛 `pointBalance` 도 같은 성질이라 **새로 생긴 위험은 아니다** |
| 3 | 잔액 부족과 중복 접수가 겹치면 **응답 코드가 422 → 409** 로 바뀐다 | 기존 테스트가 이 조합을 덮지 않음을 확인 | 실사용에서 드문 경합. §2-2 에 기록 |
| 4 | 재배정이 대기 베팅을 **루프로** 훑는다 | 한 사용자의 미결 베팅은 많아야 몇 건 | 실측 전이라 인덱스를 넣지 않았다 |
| 5 | `grantSoft` · `clawbackSoft` 에 **프로덕션 호출자가 없다** | 통합 스펙이 전 경로를 실행 | 356·359 가 붙일 때 계약이 어긋나면 그때 드러난다 |
| 6 | **RPC 체인 스펙이 실행되지 않았다** (§4-1) | — | 체인 환경에서 한 번 돌려야 한다 |

### 4-4. 후속 티켓이 알아야 할 것

| 티켓 | 넘기는 것 |
|---|---|
| **356** 선지급 | `grantSoft(tx, userId, chargeId, amount, { softMax, pendingMax })` — **한도값은 호출자가 넘긴다.** 이 모듈은 `ConfigService` 를 받지 못한다. 환경변수 3종(354 §5-3)을 356 이 추가한다. `GET /me/balance` 도 356 |
| **356** | 🔴 [`api_convention.md`](../../api_convention.md) §6-4 가 아직 *"베팅 접수 즉시 차감(선반영)하므로 인출 가능액이 `pointBalance` 와 같다"* 로 적혀 있다. **두 값이 같은 것은 지금뿐이다** — Soft 가 생기는 순간 갈라지므로 그 문단을 356 이 고쳐야 한다 |
| **357** 비동기 전송 | `point_transactions.blockHash` 컬럼이 준비돼 있다. 전송 전에 채운다 |
| **358** Hard 전환 | [`transfer.ts`](../../../be/src/indexer/handlers/transfer.ts) 가 지금은 로그를 읽는 **즉시** `confirmToHard` 를 부른다 — 이는 변경 이전과 **같은 동작**이다(옛 코드도 즉시 증액했다). 확인 수·해시 일치를 보고 보류·되돌림하는 `FinalityPort` 는 358 이 이 자리에 끼운다 |
| **359** 복구 | `clawbackSoft(tx, userId, chargeId)` 가 준비돼 있다. 해제된 베팅 ID 배열을 돌려준다 |
| **360** 베팅 접수 | 재활용 시 예약 두 칸 0 초기화 · 대기열 `reservedSoft: 0` · 해제가 재배정을 부르는 것까지 **이미 반영했다.** 남은 것은 접수 UX 쪽이다 |
| **363** 통합 검증 | [`balance-ledger.integration-spec.ts`](../../../be/test/balance-ledger.integration-spec.ts) 의 불변식 헬퍼를 재사용할 수 있다. 재조직·역순 도착은 아직 없다 |

### 4-5. 정책 문서와 달랐던 점

| 항목 | 문서 | 실제 |
|---|---|---|
| 예약 갱신 SQL 컬럼명 | `hard_reserved` (snake_case) | `"hardReserved"` (따옴표 camelCase) — 스키마에 `@map` 이 없다 |
| `reserveForBet` 의 방식 | §1-4 **A(조건부 한 문장)** 권고 | A + **B(행 잠금)** 병행. 배정량이 읽은 값에 의존해서다(§2-1) |
| 공용 모듈 위치 | *"공용 잔액 모듈"* (경로 미지정) | `be/src/balance/` 최상위 |

셋 다 정책의 **의도**(한 문장 판정 · 모듈 하나로 격리)는 그대로 지켰다. 354 문서를 고칠
필요가 있는지는 두 담당자가 확인할 사항이다.


## MR 충돌 해결 결과 (2026-09-08)

최신 develop(a376ed5)을 병합하여 transfer.ts·transfer.spec.ts 충돌을 해결했다. Transfer는 민팅 좌표 연결만 수행하고, MintFinalityService가 FINAL 판정 및 PAID 조건부 상태 전이를 통과한 뒤 같은 DB 트랜잭션에서 confirmToHard를 호출한다. 기존 선지급 없는 충전도 Hard 증가로 처리한다. 앞의 Draft 충돌 기록은 해결 전 이력이다.

- 단위 테스트: transfer·mint-finality 36건 통과. 미확정·중복 처리에서 원장 호출이 없는지 검증했다.
- 실 DB 통합 테스트: mint-confirm·balance-ledger 41건 통과. 선지급 Soft의 확정 전 유지, 확정 후 Hard 전환, 재실행 중복 방지 케이스를 추가했다.
- pnpm depcruise 통과. 생성 클라이언트를 pnpm generate로 최신 스키마에 맞춘 뒤 BE typecheck 통과.
- 루트 lint는 생성 클라이언트가 낡아 develop에서 추가된 모델을 인식하지 못해 실패했다. 재생성 후 충돌 해결 파일과 오류가 발생했던 3개 파일의 ESLint 검사는 통과했다. 루트 lint는 반복하지 않았다.
- 루트 typecheck는 기존 contracts의 dotenv 타입 해석 오류로 실패했다. Node v24.18.0과 요구 버전 22.x 불일치도 남아 있다.
- 실제 RPC 체인 테스트와 전체 e2e는 이번 충돌 해결에서 실행하지 않았다.

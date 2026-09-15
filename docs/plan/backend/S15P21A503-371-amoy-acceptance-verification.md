# S15P21A503-371 계획 — Amoy Soft/Hard 전체 흐름 인수 검증

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-371](https://ssafy.atlassian.net/browse/S15P21A503-371) |
| 제목 | [BE] Amoy Soft/Hard 전체 흐름 인수 검증 |
| 브랜치 | `feature/S15P21A503-371-amoy-acceptance-verification` (base `develop` = `ada01fc`) |
| 담당 | 이예준 |
| 상위 에픽 | [S15P21A503-92](https://ssafy.atlassian.net/browse/S15P21A503-92) [DEV] 1.0 사용자가 포인트를 충전한다 |
| SP · 우선순위 | 5 · Medium |
| 링크 | implements [269](https://ssafy.atlassian.net/browse/S15P21A503-269) · relates [367](https://ssafy.atlassian.net/browse/S15P21A503-367) · [370](https://ssafy.atlassian.net/browse/S15P21A503-370) |

**완료 기준 (티켓 원문)**
> 선지급→Hard 우선 예약→확정 전환→베팅·인출, 미전송 만료·결과 불명 예약 유지·중복 요청·재로그인 표시를 확인하고 **DB 원장과 체인 결과를 대사**한다. 재조직 등 실환경 재현 불가 항목은 로컬 증거와 제한을 명시한다.

---

## 1. 착수 전 조사 — 빈 곳은 하나다

### 1-1. 여덟 시나리오는 이미 **로컬로** 전부 덮여 있다

S15P21A503-363 이 18개 경계 케이스 대조표를 만들고 완료 기준을 전부 채웠다. 그 문서 §7 을 이 티켓의 항목에 맞춰 옮기면 이렇다.

| 371 의 항목 | 363 이 덮은 곳 |
|---|---|
| 선지급 → Hard 우선 예약 → 확정 전환 | ✅ (a) 사슬 종단 — 실제 스택으로 |
| 베팅 · 인출 | ✅ [360](https://ssafy.atlassian.net/browse/S15P21A503-360) · [361](https://ssafy.atlassian.net/browse/S15P21A503-361) 예약 전이 |
| 미전송 만료 | ✅ 신규 (c) #11 — 늦게 성공한 충전 보존 |
| 결과 불명 예약 유지 | ✅ 기존 `charge-recovery` #7 |
| 중복 요청 | ✅ 기존 #1 · #2 · #3 |
| 재조직 | ✅ 기존 `reorg` #10 |
| I1~I9 전수 | ✅ 공용 `expectInvariants` |

**이 티켓이 로컬에서 다시 할 일은 없다.**

### 1-2. 363 이 스스로 남긴 구멍이 이 티켓의 몫이다

363 §8-2 남은 위험 표에 그대로 적혀 있다.

> **I7(체인 대사) 미검증** — 공용 검사는 I1~I5 · I8 · I9 만 본다. **I7 은 실제 체인 `balanceOf` 가 필요해 로컬 범위 밖**이다
>
> **목 체인의 즉시 확정** — 로컬 판정 어댑터가 언제나 `FINAL` 을 준다. *"확정이 늦게 오는"* 상황의 시간축은 재현되지 않는다

그리고 371 의 완료 기준이 정확히 **"DB 원장과 체인 결과를 대사한다"** 다. **I7 이 이 티켓의 고유 항목이다.**

확인해 보니 `be/test/fixtures/invariants.ts` 에 **I7 은 한 글자도 없다** — I1·I2·I3·I4·I5·I8·I9 만 있다.

### 1-3. 🔴 그런데 대사 **루틴 자체는 이미 구현돼 있다**

S15P21A503-359 가 `charge-recovery.service.ts` §③ `reconcileBalances` 로 만들어 뒀다. 설계가 이미 정교하다.

| 장치 | 내용 |
|---|---|
| **정지 상태 게이트** | `isQuiescent` — 예약 두 칸 0 · 미확정 충전 없음 · 수령 대기 없음. *"오경보는 무경보만큼 나쁘다"* |
| **후보 좁히기** | `reconciledAt < updatedAt` — 잔액이 안 변하면 다시 묻지 않아 정상 운영 중 RPC 부하가 0 에 수렴 |
| **조회 실패 격리** | 건별 try/catch. 실패를 0 으로 읽으면 그것이 곧 거짓 경보 |
| **자동 교정 안 함** | 표식과 `🔴 원장·체인 대사 불일치` 경고만 남긴다 |

**그래서 이 티켓은 "대사를 만드는 일" 이 아니라 "만들어 둔 대사가 실 체인에서 도는지 보는 일" 이다.** 지금까지 목 어댑터(`MockChainAdapter.balanceOf`)로만 돌았다.

### 1-4. 그 검증은 **개인키 없이 된다**

`balanceOf` 는 **view 호출**이다. 그리고 어댑터 생성자가 키를 받지 않는다.

```ts
// rpc-chain.adapter.ts:96
constructor(rpcUrl: string, chainId: number, connection = DEFAULT_READ_RPC_OPTIONS)
```

실제로 지금 Amoy 에서 키 없이 읽었다 (2026-09-15).

```text
PointToken  0x06413d17171006eE42cA2948a62983c111f4bc5B
totalSupply 358,000
balanceOf(0xcA275A44…1606) = 0     ← 관리자
balanceOf(0x3f75668c…D915) = 0     ← 릴레이어
```

`totalSupply` 가 358,000 이므로 **실제로 사용자 지갑들이 토큰을 들고 있다.** 대사 검증에 쓸 실 데이터가 체인에 있다.

---

## 2. 🔴 키 경계 — 무엇을 내가 하고 무엇을 부탁드리는가

⛔ **나는 Amoy 개인키를 받지 않는다.** 그 키는 배포된 컨트랙트의 관리자·민터·릴레이어 권한 그 자체다.

| 완료 기준 항목 | 온체인 쓰기 | 누가 |
|---|---|---|
| **DB 원장과 체인 대사 (I7)** | ❌ view 호출뿐 | **내가 한다** — §3-1 |
| 재조직 등 재현 불가 항목의 로컬 증거·제한 명시 | ❌ | **내가 한다** — §3-3 |
| 선지급 → Hard 우선 예약 → 확정 전환 | ✅ 민팅 | 사용자 (플레이북) |
| 베팅 · 인출 | ✅ 배치 전송 · 소각 | 사용자 (플레이북) |
| 미전송 만료 · 결과 불명 · 중복 요청 · 재로그인 표시 | ✅ 위에 딸림 | 사용자 (플레이북) |

**내 몫은 ①과 ②를 실제로 검증하고, ③~⑥을 사용자가 한 번에 완주할 수 있는 플레이북과 대사 도구로 만드는 것이다.**

368 이 같은 구조로 §5 담당자 실행 플레이북을 남겼고, 그 형식을 따른다.

---

## 3. 무엇을 만들 것인가

| 구분 | 파일 | 내용 |
|---|---|---|
| `NEW` | `be/test/amoy-reconcile.integration-spec.ts` | 실 Amoy `balanceOf` 로 I7 대사 4건. **개인키 불필요** |
| `MODIFY` | `be/test/fixtures/invariants.ts` | I7 검사 함수 추가 — 체인 포트를 받는 **선택적** 검사 |
| `NEW` | `docs/result/backend/S15P21A503-371-amoy-acceptance-verification.md` | 결과 문서 + **담당자 실행 플레이북** |
| `NEW` | `docs/plan/backend/S15P21A503-371-amoy-acceptance-verification.md` | 이 문서 |

### 3-1. 대사 검증 스펙 — 네 갈래

369 에서 만든 게이트 패턴(`CHAIN_E2E_RPC_URL` 있을 때만, 없으면 사유 출력)을 그대로 쓴다.

| # | 상황 | 기대 |
|---|---|---|
| A | 정지 상태 · DB `hardBalance` 가 실 `balanceOf` 와 **같다** | `reconciled+1`, **`alerts=0`** |
| B | 정지 상태 · DB 가 실 값과 **다르다** | `reconciled+1`, **`alerts=1`** + 🔴 경고 로그 |
| C | **정지 상태가 아니다** (`hardReserved > 0`) | **후보에서 빠진다** — `reconciled=0`, RPC 호출 0 |
| D | 미확정 충전(`PAID`)이 있다 | 같음 — `isQuiescent` 가 막는다 |

**A 를 어떻게 만드나**: 실 Amoy 에서 잔액 0 인 주소를 쓰고 DB `hardBalance` 를 0 으로 둔다. 잔액이 0 인 주소는 체인에 무수히 많고 그중 하나를 **읽어서 고른다** — 하드코딩하지 않는다.

**B**: 🔴 **`walletAddress` 는 DB `@unique` 이고 소문자 CHECK 제약이 걸려 있다** (`users_walletAddress_lowercase`, DB-11). 따라서 A 와 같은 주소를 쓰면 DB 충돌로 깨진다. **잔액이 0 인 또 다른 독립된 고유 소문자 주소**를 배정하고, DB `hardBalance` 만 1,000 으로 둔다. `diff = −1000` 이 경고에 찍힌다.

🔴 **A 와 B 는 둘 다 체인 잔액이 0 인 주소에 DB 값만 0 과 1000 으로 달리 둔 쌍이다.** 그래야 *"대사가 실제로 체인을 읽고 비교하는가"* 를 본다 — 둘 중 하나만 있으면 항상 통과하거나 항상 경고하는 구현도 지나간다.

### 3-2. `invariants.ts` 에 I7 을 더한다

지금 공용 그물이 I7 을 **안 보는 것이 아니라 볼 수 없는 상태**다. 체인 포트가 없으면 넘어가고, 주면 검사하는 **선택 인자**로 만든다.

```ts
export async function expectInvariants(
  prisma: PrismaService,
  userId: bigint,
  chain?: { port: ChainPort; tokenAddress: string },   // 주면 I7 까지
): Promise<void>
```

**보강 구현 세부 사항**:
1. `prisma.user.findUniqueOrThrow` 의 `select` 에 **`walletAddress: true` 를 추가**해야 온체인 `balanceOf` 조회가 가능하다 (현재는 4칸만 조회 중).
2. **`expectInvariantsForAllUsers` 에도 `chain` 매개변수를 전파**한다 — 모든 통합 테스트가 다중 사용자 누수를 잡기 위해 이 함수를 쓰고 있으므로, 전파되지 않으면 실체인 스펙에서 다중 사용자 I7 을 호출할 수 없다.
3. **정지 상태(`isQuiescent`)일 때만 I7 을 단정**한다:
   ```ts
   if (chain && (await isQuiescent(prisma, userId))) {
     const onChain = await chain.port.balanceOf(chain.tokenAddress, user.walletAddress);
     expect(user.hardBalance).toBe(onChain);
   }
   ```
4. **기존 호출부를 고치지 않는다** — 인자를 안 주면 지금과 똑같이 돈다.

### 3-3. 재현 불가 항목의 증거와 제한을 결과 문서에 적는다

티켓이 *"재조직 등 실환경 재현 불가 항목은 로컬 증거와 제한을 명시한다"* 라고 요구한다. 표 하나로 정리한다.

| 항목 | 로컬 증거 | Amoy 에서 왜 못 하나 |
|---|---|---|
| 재조직 | `be/test/reorg.integration-spec.ts` | 재조직을 일으킬 수 없다 |
| 확정 지연의 시간축 | 목은 항상 `FINAL` | 369 가 실 `finalized` 로 `PENDING`→`FINAL` 을 봤다 — **그 항목은 이제 증거가 있다** |
| 노드 장애 | 369 의 닿지 않는 URL 검증 | 실 노드를 죽일 수 없다 |
| 동시 전송 경합 | `balance-ledger:415` | 릴레이어 배치가 직렬이라 Amoy 에서 만들기 어렵다 |

---

## 4. 함정과 대응

| # | 함정 | 근거 | 대응 |
|---|---|---|---|
| 1 | **`reconcileBalances` 는 `private` 이고 전체 복구 틱 안에 있다** | `charge-recovery.service.ts:417` | 스펙은 **공개 진입점**(복구 틱 `runOnce`)을 부르고 `ChargeRecoveryResult` 의 `reconciled`·`alerts` 로 판정한다. private 을 뚫지 않는다 |
| 2 | **그 틱이 대사 말고 다른 일도 한다** (재민팅 등) | 같은 서비스의 ①·② 단계 | 시드를 **대사 후보만** 만들어 다른 단계가 할 일이 없게 둔다. 그래도 섞이면 집계 대신 **경고 로그 스파이**로 판정한다 |
| 3 | **후보 조건이 `reconciledAt < updatedAt`** | 같은 파일 | 시드 직후엔 `reconciledAt` 이 NULL 이라 통과한다. 🔴 **같은 스펙에서 두 번 돌리면 두 번째는 후보가 아니다** — 케이스마다 사용자를 새로 만든다 |
| 4 | **`markReconciled` 가 원시 SQL 로 `updatedAt` 을 피한다** | `ledger.ts:453` | 그 의도를 깨지 않도록 스펙이 `user.update` 로 상태를 만지지 않는다. 필요하면 `$executeRaw` 를 쓴다 |
| 5 | **`be/.env` 오염** | 368 §3-7 | 424 의 `testConfigModule({ overrides })` 가 이미 막는다. `CHAIN_ID` 만 덮는다 |
| 6 | **레이트리밋** | 578 §2-2 | 대사는 후보 한 명당 RPC 1회다. 케이스 넷이면 **최대 4회**. 문제 없다 |
| 7 | **I7 을 공용 그물에 넣으면 기존 스펙이 전부 느려진다** | — | 선택 인자라 **아무도 안 주면 아무 일도 안 일어난다**. 기본 동작이 바뀌지 않는 것을 회귀로 확인한다 |
| 8 | **플레이북이 검증 없이 문서로만 남는다** | 368 §5 도 같은 성격 | 명령마다 **기대 출력**을 함께 적는다. 다를 때 무엇을 의심할지도 적는다 |
| 9 | **`User.walletAddress` 유니크 및 소문자 CHECK 제약** | `schema.prisma:80`, DB-11 | 케이스마다 서로 다른 고유한 소문자 42자리 주소를 배정하여 DB 제약 위반을 방지한다 |
| 10 | **`invariants.ts` 미수정 시 I7 조회 불가** | `invariants.ts:40, 137` | `select` 에 `walletAddress` 를 추가하고, 상위 `expectInvariantsForAllUsers` 에도 매개변수를 전파한다 |

---

## 5. 검증

| # | 단계 | 확인 방법 |
|---|---|---|
| 1 | 게이트 | `CHAIN_E2E_*` 없이 → skip + **사유 출력** |
| 2 | 실 Amoy 4건 | `CHAIN_E2E_RPC_URL` · `CHAIN_E2E_CHAIN_ID=80002` · `CHAIN_E2E_POINT_TOKEN_ADDRESS` 로 실행 |
| 3 | **변이 1** | `reconcileBalances` 의 `if (onChain === user.hardBalance) continue;` 를 `!==` 로 뒤집어 **A 와 B 가 서로 반대로** 실패하는지 본다 |
| 4 | **변이 2** | `if (!(await isQuiescent(...))) continue;` 를 지워 **C·D 가 깨지는지** 본다. 안 깨지면 그 둘은 게이트를 보고 있지 않다 |
| 5 | 기존 그물이 안 바뀐다 | I7 인자를 안 주는 기존 스펙 전부 통과 (`pnpm --filter be test:e2e`) |
| 6 | 전체 회귀 | 단위 + 통합·e2e |
| 7 | 정적 검사 | `pnpm lint` · `pnpm typecheck` · `pnpm depcruise` **각각 1회** |

**3·4 를 넣는 이유**: 369 에서 계획이 겨냥한 변이가 **닿지 않는 곳에 있었다**(순차 두 번째 틱은 `complete()` 에 도달하지 않았다). 변이를 적을 때 *"그 코드가 이 테스트로 실행되는가"* 를 먼저 확인한다.

---

## 6. 하지 않을 것

- **온체인 쓰기를 하지 않는다.** 민팅 · 베팅 · 인출 · 이벤트 생성 전부 — §2 의 플레이북으로 넘긴다.
- **개인키를 받지 않는다.**
- **`reconcileBalances` 의 동작을 바꾸지 않는다.** 359 의 설계(자동 교정 안 함, 정지 상태에서만)를 그대로 둔다.
- **`be/.env` 를 Amoy 로 바꾸지 않는다.**
- **로컬에서 이미 덮인 여덟 시나리오를 다시 쓰지 않는다** (§1-1).
- **prod 에 접속하지 않는다.**

---

## 7. 열린 질문 및 결정 사항

### Q1. 온체인 인수 실행(§2 의 ③~⑥)의 진행 방식 → **결정: 2단계 분리 진행**

에이전트는 개인키를 받지 않으므로 아래와 같이 역할을 엄격히 분리한다:
1. **1단계 (에이전트 구현 범위)**:
   - 실 Amoy `balanceOf` 기반 I7 대사 자동화 스펙 4종(`amoy-reconcile.integration-spec.ts`)
   - 공용 불변식 그물 I7 확장(`invariants.ts`)
   - 재현 불가 항목(재조직, 노드 장애 등) 로컬 증거 정리
   - 사용자가 실환경에서 한 번에 따라 할 수 있는 **상세 실행 플레이북** 작성
2. **2단계 (사용자 온체인 실행 및 대사 확인)**:
   - 사용자가 플레이북에 따라 온체인 트랜잭션(충전·베팅·인출 등)을 수행하고 로그/체인 상태를 전달하면, 결과 문서에 실측 결과를 대사 반영하여 티켓을 최종 완료한다.

### Q2. I7 을 공용 불변식 그물에 넣을까 → **결정: 채택하여 반영한다**

- **근거**: 실 RPC 가 주어지면 I7 을 검증할 수 있음이 확인되었으므로, 공용 헬퍼에 선택 인자로 추가한다.
- 기존 스펙은 인자를 넘기지 않아 실행 시간에 아무런 영향이 없으며, 향후 실체인 통합 테스트 작성 시 I7 을 쉽게 재사용할 수 있다.

### Q3. 플레이북을 결과 문서에 넣을까, 별도 파일로 뺄까 → **결정: 결과 문서 안에 포함한다**

- 368 (§5)과 동일한 컨벤션을 유지한다. 플레이북이 결과 문서와 한곳에 있어야 검증 근거와 실행 절차의 맥락이 보존된다.

---

## 8. 커밋 계획

`codex-work-rule` 에 따라 결과 문서 작성 후 개별 지정하여 커밋 허락을 받는다.

- **브랜치**: `feature/S15P21A503-371-amoy-acceptance-verification`
- **커밋 메시지**: `test: [S15P21A503-371] Amoy 실 체인으로 원장·잔액 대사(I7) 검증`
- **스테이징 명령어**:
  ```bash
  git add docs/plan/backend/S15P21A503-371-amoy-acceptance-verification.md
  git add be/test/amoy-reconcile.integration-spec.ts
  git add be/test/fixtures/invariants.ts
  git add docs/result/backend/S15P21A503-371-amoy-acceptance-verification.md
  git commit -m "test: [S15P21A503-371] Amoy 실 체인으로 원장·잔액 대사(I7) 검증"
  ```


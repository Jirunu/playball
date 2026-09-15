# S15P21A503-371 결과 — Amoy Soft/Hard 전체 흐름 인수 검증

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-371](https://ssafy.atlassian.net/browse/S15P21A503-371) |
| 제목 | [BE] Amoy Soft/Hard 전체 흐름 인수 검증 |
| 브랜치 | `feature/S15P21A503-371-amoy-acceptance-verification` (base `develop` = `ada01fc`) |
| 계획서 | [`docs/plan/backend/S15P21A503-371-amoy-acceptance-verification.md`](../../plan/backend/S15P21A503-371-amoy-acceptance-verification.md) |
| 담당 | 이예준 |
| 상위 에픽 | [S15P21A503-92](https://ssafy.atlassian.net/browse/S15P21A503-92) |
| SP · 우선순위 | 5 · Medium |

**한 줄 결과** — **불변식 I7(원장·체인 대사)을 실 Amoy 에서 처음으로 검증했다.** 개인키 없이 가능했다. 온체인 쓰기가 필요한 나머지 인수 항목은 §5 플레이북으로 남기고, **미완료임을 §7 에 명시한다.**

---

## 0. 개념 정리 — 이 문서에 계속 나오는 셋

| 말 | 뜻 |
|---|---|
| **I7** | `hardBalance = balanceOf(지갑)`. **Hard 는 체인 잔액의 투영이다** — 아홉 불변식 중 유일하게 체인을 읽어야 확인된다 |
| **정지 상태** | 그 사용자에게 진행 중인 흐름이 하나도 없는 순간. 예약 두 칸 0 · 미확정 충전 없음 · 수령 대기 없음. **I7 은 여기서만 성립한다** |
| **대사(reconcile)** | 정지 상태인 사용자의 `hardBalance` 를 온체인 `balanceOf` 와 맞춰 보는 일. 다르면 **경고만 남기고 고치지 않는다** |

---

## 1. 조사 — 빈 곳은 하나였다

### 1-1. 여덟 시나리오는 이미 로컬로 덮여 있었다

S15P21A503-363 이 18개 경계 케이스 대조표로 끝내고 *"못 채운 완료 기준은 없다"* 라고 적었다.

| 371 의 항목 | 덮은 곳 |
|---|---|
| 선지급 → Hard 우선 예약 → 확정 전환 | 363 (a) 사슬 종단 |
| 베팅 · 인출 | 360 · 361 예약 전이 |
| 미전송 만료 | 363 (c) #11 |
| 결과 불명 예약 유지 | `charge-recovery` #7 |
| 중복 요청 | #1 · #2 · #3 |
| 재조직 | `reorg` #10 |

**로컬에서 다시 쓸 것이 없었다.**

### 1-2. 363 이 스스로 남긴 구멍이 이 티켓이었다

같은 문서 §8-2.

> **I7(체인 대사) 미검증** — 공용 검사는 I1~I5 · I8 · I9 만 본다. **I7 은 실제 체인 `balanceOf` 가 필요해 로컬 범위 밖**이다

확인해 보니 `be/test/fixtures/invariants.ts` 에 **I7 이 한 글자도 없었다.** 그리고 371 의 완료 기준이 정확히 *"DB 원장과 체인 결과를 대사한다"* 다.

### 1-3. 🔴 그런데 대사 루틴은 이미 있었다

S15P21A503-359 가 `charge-recovery.service.ts` §③ `reconcileBalances` 로 만들어 뒀다 — 정지 상태 게이트, 후보 좁히기(`reconciledAt < updatedAt`), 조회 실패 격리, **자동 교정 금지**까지.

**그래서 이 티켓은 대사를 만드는 일이 아니라, 만들어 둔 대사가 실 체인에서 도는지 보는 일이었다.** 지금까지 `MockChainAdapter.balanceOf` 로만 돌았고, 그 목은 우리가 넣어 둔 값을 돌려주므로 **아무것도 말해 주지 않는다.**

### 1-4. 그 검증은 개인키 없이 됐다

`balanceOf` 는 **view 호출**이고 어댑터 생성자가 키를 받지 않는다.

```ts
// rpc-chain.adapter.ts
constructor(rpcUrl: string, chainId: number, connection = DEFAULT_READ_RPC_OPTIONS)
```

---

## 2. 구조 — 무엇이 어디에 생겼나

```text
be/test/amoy-reconcile.integration-spec.ts   신규 — 실 Amoy 대사 검증 5건
be/test/fixtures/invariants.ts               I7 을 선택 인자로 추가 (+40줄)
docs/plan|result/backend/…-371-….md          계획서 · 이 문서(플레이북 포함)
```

**`be/src/` 는 한 줄도 바뀌지 않았다.** 대사 루틴을 그대로 두고 밖에서 검증만 했다.

---

## 3. 코드 — 왜 그렇게 썼나

### 3-1. I7 을 공용 그물에 **선택 인자**로 넣었다

```ts
export async function expectInvariants(
  prisma: PrismaService,
  userId: bigint,
  chain?: ChainReconcileTarget,   // 주면 I7 까지
): Promise<void>
```

**기존 호출부를 하나도 고치지 않았다.** 인자를 안 주면 지금과 똑같이 돈다 — 목 체인 위의 스펙에서 I7 을 비교해 봐야 아무 의미가 없기 때문이다.

`expectInvariantsForAllUsers` 에도 전파했다. 그러지 않으면 **실 체인 스펙이 다중 사용자 I7 을 볼 방법이 없다** — 461 이 지목한 "구경꾼이 뚫린다" 와 같은 구멍이 I7 에만 남는다.

### 3-2. 정지 상태일 때만 단정한다

```ts
if (chain !== undefined && (await isQuiescent(prisma, userId))) {
  const onChain = await chain.port.balanceOf(chain.tokenAddress, user.walletAddress);
  expect(user.hardBalance).toBe(onChain);
}
```

진행 중인 흐름이 있으면 두 값이 다른 것이 **정상**이다. 여기서 정지 상태를 *요구*하면 진행 중 시나리오를 보는 스펙이 전부 깨진다. 359 가 운영 코드에서 내린 판단과 같다 — *"오경보는 무경보만큼 나쁘다."*

⚠️ **건너뛴 것이 통과로 보이는 약점은 그대로 남는다.** 이 절충을 없애려면 호출자가 *"지금은 정지 상태여야 한다"* 를 따로 단정해야 한다.

### 3-3. 대사 검증은 **공개 진입점**으로 한다

`reconcileBalances` 는 `private` 이라 스펙은 `runOnce()` 를 부르고 `ChargeRecoveryResult` 의 `reconciled`·`alerts` 와 **경고 로그 스파이**로 판정한다. private 을 뚫지 않았다.

`ADMIN_TX_PORT` 는 **부르면 터지는 Proxy** 로 넣었다. 이 스펙은 대사만 보므로 관리자 전송 경로가 닿으면 시드가 잘못된 것이고, 목으로 조용히 넘기면 그것을 못 본다.

### 3-4. 🔴 그 Proxy 가 처음에 모듈 생성을 통째로 깨뜨렸다

```text
● E. 공용 불변식 그물이 실 체인 I7 까지 본다
  대사 검증이 관리자 전송(then)을 불렀다 — 시드가 잘못됐다
● Test suite failed to run
  TypeError: Cannot read properties of undefined (reading '$disconnect')
```

**Nest 가 provider 값을 `await` 한다.** 모든 속성에 함수를 돌려주는 Proxy 는 `then` 도 함수로 주므로 **thenable 로 보고 호출한다.** 그래서 `then` 과 심볼은 `undefined` 를 돌려주게 고쳤다.

그리고 그 실패가 `afterEach`·`afterAll` 의 `undefined` 접근 TypeError 를 다섯 개 더 만들어 **진짜 원인이 리포트 맨 아래로 밀렸다.** 두 훅에 가드를 넣어 셋업 실패가 원인만 보이게 했다.

### 3-5. 지갑 주소는 케이스마다 다르게, 전부 소문자로

`users.walletAddress` 는 `@unique` 이고 DB 에 `users_walletAddress_lowercase` CHECK 가 걸려 있다(`..._balance_integrity_constraints`). 같은 주소를 재사용하면 **판정이 아니라 제약 위반으로** 깨지고, 대문자를 섞으면 INSERT 자체가 거부된다.

네 주소 모두 체인 잔액이 0 인데, **0 이라고 가정하지 않고 `beforeAll` 이 읽어서 확인한다.** 누군가 그 주소로 토큰을 보내면 기준선이 무너지는데 그때 조용히 실패하면 원인을 찾는 데 오래 걸린다.

---

## 4. 검증 결과

### 4-1. 실 Amoy 5건

```text
[amoy-reconcile] rpc=https://polygon-amoy-bor-rpc.publicnode.com chainId=80002
                 token=0x06413d17171006eE42cA2948a62983c111f4bc5B
  match          balanceOf = 0
  mismatch       balanceOf = 0
  reserved       balanceOf = 0
  pendingCharge  balanceOf = 0

Tests: 5 passed, 5 total
```

| # | 검증 | 결과 |
|---|---|---|
| A | 정지 상태 · DB = 체인 → 대사하고 **경고 없음** · `reconciledAt` 기록 | ✅ |
| B | 정지 상태 · DB ≠ 체인 → **경고 1건** (`hardBalance=1000 balanceOf=0 diff=-1000`) · **잔액을 고치지 않음** | ✅ |
| C | 예약이 남아 있으면 **후보에서 빠진다** (`reconciled=0`, 표식 없음) | ✅ |
| D | 미확정 충전이 있으면 **후보에서 빠진다** | ✅ |
| E | 공용 그물이 실 체인 I7 까지 본다 | ✅ |

### 4-2. 변이 실측 네 번 — 그중 하나가 설계를 드러냈다

| # | 변이 | 잡힌 테스트 |
|---|---|---|
| 1 | `if (onChain === user.hardBalance) continue` → `!==` | **A · B 가 서로 반대로** — A 는 헛경보, B 는 무경보 |
| 2 | `isQuiescent` 게이트 제거 | **D 만** |
| 3 | 후보 SQL 의 `softReserved = 0 AND hardReserved = 0` 제거 | 🔴 **0건** |
| 4 | 위 **둘 다** 제거 | **C · D** |

변이 1 의 출력이 A·B 가 짝이라는 증거다.

```text
● A … Received array: ["🔴 원장·체인 대사 불일치 — … hardBalance=0 balanceOf=0 diff=0 …"]
● B … Expected: 1 / Received: 0
```

🔴 **변이 3 이 0건을 잡은 것이 결함이 아니라 발견이다.** 정지 상태 보호가 **이중**이다 — SQL 후보 질의와 `isQuiescent` 가 각각 독립으로 막는다. 하나만 없애면 나머지가 받아낸다. 변이 4 로 둘 다 없애자 C·D 가 깨졌으니 **C 는 공허한 테스트가 아니다.**

이것을 확인하지 않았다면 *"C 는 변이에 안 걸리니 의미 없는 테스트"* 로 오해할 수 있었다.

### 4-3. 회귀와 정적 검사

| 명령 | 결과 |
|---|---|
| `pnpm --filter be exec jest` (단위) | ✅ **61 suites · 1,265 tests passed** |
| `pnpm --filter be test:e2e` (통합·e2e) | ✅ **44 suites passed** / 49 (5 skipped) · 839 passed · 44 skipped · 3 todo |
| `pnpm lint` | ✅ (1회 재실행 — 아래) |
| `pnpm typecheck` | ✅ |
| `pnpm depcruise` | ✅ `no dependency violations found (334 modules, 1404 dependencies cruised)` |

**I7 인자를 주지 않는 기존 스펙 839건이 전부 그대로 통과한다** — 선택 인자 설계가 의도대로 동작한다는 뜻이다.

`pnpm lint` 첫 실행에서 5건이 걸렸다. 넷은 prettier 줄바꿈이고 **하나는 실제 타입 문제**였다 — `errorSpy.mock.calls` 가 `any[][]` 라 `c[0]` 접근이 `no-unsafe-member-access` 에 걸렸다. `unknown[][]` 로 좁혀 고쳤다.

### 4-4. 게이트

```text
[amoy-reconcile] CHAIN_E2E_RPC_URL · CHAIN_E2E_POINT_TOKEN_ADDRESS 가 없어
  실 체인 대사 검증을 건너뜁니다 (파일 머리말의 실행 방법 참고). 개인키는 필요 없습니다.
```

CI 에는 이 값이 없으므로 **항상 스킵된다.** 의도한 설계다(369 와 같은 이유 — 공개 노드를 매 빌드 두드리지 않는다).

---

## 5. 담당자 실행 플레이북 — 온체인 인수 구간

> ⛔ **여기부터 개인키와 POL 이 필요하다. 내가 실행할 수 없는 구간이다.**

[368 §5](./S15P21A503-368-amoy-backend-integration.md) 의 [1]~[5] 를 **그대로** 따른다. 아래는 **그 위에 더해지는 것**과 **지금은 달라진 값**만 적는다.

### 5-0. 🔴 368 플레이북의 한 값이 지금은 못 쓴다

368 은 `INDEXER_START_BLOCK=47108374`(배포 블록)을 적었다. 그때는 배포가 3시간 전이라 맞았지만, **지금은 그 값이 51분짜리 대기다.**

| | 값 |
|---|---|
| Amoy 현재 (2026-09-15 11:18 KST) | 47,616,549 |
| 배포 블록 | 47,108,374 |
| 격차 | **508,175 블록** |
| `INDEXER_BATCH_BLOCKS=500` 기준 | 1,016 틱 · **약 51분** |
| `INDEXER_BATCH_BLOCKS=10` 기준 (Alchemy) | 50,818 틱 · **약 60시간** |

✅ **`INDEXER_START_BLOCK` 에 "값을 넣는 시점의 Amoy 현재 블록"을 넣는다.** 578 이 `.env.example` 에 이미 그렇게 고쳐 뒀다 — 새 DB 는 비어 있고 과거 `EventCreated` 는 대응하는 대기 줄이 없어 핸들러가 어차피 건너뛰므로 **잃는 것이 없다.**

```powershell
# 지금 블록 번호를 얻어 그 값을 쓴다
curl -s -X POST https://polygon-amoy-bor-rpc.publicnode.com `
  -H 'Content-Type: application/json' `
  -d '{"jsonrpc":"2.0","id":1,"method":"eth_blockNumber","params":[]}'
```

### 5-1. 각 단계에서 **대사를 함께 본다**

이 티켓이 더하는 것은 이것이다. 각 단계 끝에서 아래를 돌려 **DB 와 체인이 맞는지** 본다.

```sql
-- DB 가 말하는 것
SELECT "loginId", "walletAddress", "softBalance", "hardBalance",
       "softReserved", "hardReserved", "reconciledAt"
  FROM users WHERE "loginId" = '<가입아이디>';
```

```powershell
# 체인이 말하는 것 (키 불필요)
$w = "<walletAddress>"
curl -s -X POST $env:CHAIN_RPC_URL -H 'Content-Type: application/json' `
  -d "{""jsonrpc"":""2.0"",""id"":1,""method"":""eth_call"",""params"":[{""to"":""0x06413d17171006eE42cA2948a62983c111f4bc5B"",""data"":""0x70a08231000000000000000000000000$($w.Substring(2))""},""latest""]}"
```

응답의 `result` 를 10진수로 바꾼 값이 `balanceOf` 다.

### 5-2. 단계별 기대값 — **이 표가 인수 판정이다**

| # | 단계 | `softBalance` | `hardBalance` | 예약 | 체인 `balanceOf` | 비고 |
|---|---|---|---|---|---|---|
| 1 | 충전 접수 직후 | **+10,000** | 0 | 0 | 0 | 선지급. 체인엔 아직 없다 |
| 2 | 민팅 채굴 · 확정 전 | 10,000 | 0 | 0 | **10,000** | 🔴 **여기서 둘이 다른 것이 정상** — 정지 상태가 아니다 |
| 3 | 확정 전환 후 | **0** | **10,000** | 0 | 10,000 | **I7 성립.** 대사 통과 지점 |
| 4 | 베팅 3,000 접수 | 0 | 10,000 | `hardReserved` **3,000** | 10,000 | **차감이 아니라 예약** |
| 5 | 베팅 온체인 확정 | 0 | **7,000** | 0 | **7,000** | 여기서 차감된다 |
| 6 | 인출 2,000 접수 | 0 | 7,000 | `hardReserved` **2,000** | 7,000 | 인출도 예약이다 |
| 7 | 소각 확정 | 0 | **5,000** | 0 | **5,000** | **I7 성립** |

🔴 **2번 행이 가장 오해하기 쉽다.** `hardBalance` 와 `balanceOf` 가 다르지만 **정상**이다 — 대사는 그 구간을 건너뛴다(§4-1 의 C·D 가 그 동작이다).

### 5-3. 나머지 네 항목

| 항목 | 만드는 법 | 기대 |
|---|---|---|
| **미전송 만료** | 베팅 접수 후 릴레이어를 멈추고 `RELAYER_EXPIRY_MARGIN_SECONDS` 경과 | 예약 해제 · 잔액 원복 · `bets.status = REJECTED` |
| **결과 불명 예약 유지** | 전송 중 백엔드 강제 종료 후 재기동 | 🔴 **예약이 유지된다.** 해제되면 안 된다 — 전송이 성공했을 수 있다 |
| **중복 요청** | 같은 `paymentId` 로 충전 2회 | 두 번째가 거부 · 잔액 1회만 증가 |
| **재로그인 표시** | 로그아웃 → 재로그인 → `GET /api/v1/users/:id` | `pointBalance` 가 **가용 베팅액**과 같다 |

### 5-4. 전달할 것

각 단계의 **DB 질의 결과 · `balanceOf` 값 · 트랜잭션 해시**, 그리고 백엔드 로그에서 아래 두 줄의 유무를 주세요.

```text
🔴 원장·체인 대사 불일치        ← 있으면 안 된다
민팅 최종 확정 — pointTransactionId=…   ← 3번 단계에서 나와야 한다
```

받으면 §5-2 표와 대조해 결과 문서를 채우고 완료 판정하겠습니다.

### 5-5. 되돌릴 때

368 §5 [9] 와 같다. 🔴 **`INDEXER_START_BLOCK` 을 지우거나 1 로 원복**하는 것을 빠뜨리지 않는다.

---

## 6. 재현 불가 항목 — 로컬 증거와 제한

티켓이 *"재조직 등 실환경 재현 불가 항목은 로컬 증거와 제한을 명시한다"* 라고 요구한다.

| 항목 | 로컬 증거 | Amoy 에서 왜 못 하나 | 제한 |
|---|---|---|---|
| **재조직** | `be/test/reorg.integration-spec.ts` · 431 | 재조직을 일으킬 수 없다 | 목 체인이 만든 갈래라 **실제 재조직의 깊이·빈도는 모른다** |
| **확정 지연의 시간축** | ~~목은 항상 `FINAL`~~ → **369 가 실 `finalized` 로 `PENDING`→`FINAL` 을 봤다** | — | ✅ **이 항목은 이제 증거가 있다** |
| **노드 장애** | 369 의 닿지 않는 URL 검증 (`UNKNOWN`) | 실 노드를 죽일 수 없다 | 타임아웃·부분 응답 같은 **중간 상태**는 못 본다 |
| **동시 전송 경합** | `balance-ledger.integration-spec.ts:415` | 릴레이어 배치가 직렬이라 Amoy 에서 만들기 어렵다 | 락 경합에서만 드러나는 결함은 열려 있다 (363 §8-2 와 같은 판단) |
| **확정 경계 정체** | — | 만들 수 없다 | 369 가 **관측**은 했다(10시간 정체). 정체 중 인덱서 거동은 코드로부터의 추론이다 |

---

## 7. 완료 기준 대조

| 완료 기준 | 결과 |
|---|---|
| **DB 원장과 체인 결과를 대사** | ✅ **실 Amoy 에서 검증** — §4. I7 이 공용 그물에 들어왔다 |
| 재조직 등 재현 불가 항목의 로컬 증거·제한 명시 | ✅ §6 |
| 선지급 → Hard 우선 예약 → 확정 전환 | 🔶 **로컬 증거 있음**(363 (a)) · **Amoy 미실행** — §5 |
| 베팅 · 인출 | 🔶 같음 (360 · 361) |
| 미전송 만료 · 결과 불명 예약 유지 · 중복 요청 · 재로그인 표시 | 🔶 같음 (363 #11 · #7 · #1~#3) |

🔴 **온체인 인수 실행은 아직 하지 않았다.** 개인키와 POL 이 필요한 구간이고, §5 플레이북으로 넘겼다. **이 티켓은 그 실행 결과를 받기 전까지 완료가 아니다.**

368 의 2026-09-09 왕복으로 갈음하지 않는 이유: 그 왕복은 430(09-10)·509(09-11) **이전**이라 지금의 확정 경로가 아니고(369 §1-4 에서 확인), 인출·만료·중복 요청은 애초에 수행하지 않았다.

---

## 8. 하지 않은 것 · 남은 위험

### 8-1. 하지 않은 것

- **온체인 쓰기 0건.** 민팅 · 베팅 · 인출 · 이벤트 생성 전부.
- **개인키를 받지 않았다.**
- **`reconcileBalances` 의 동작을 바꾸지 않았다.** 359 의 설계(자동 교정 금지, 정지 상태에서만)를 그대로 뒀다.
- **`be/.env` 를 건드리지 않았다.**
- **로컬에서 이미 덮인 여덟 시나리오를 다시 쓰지 않았다** (§1-1).

### 8-2. 남은 위험

| # | 내용 |
|---|---|
| 1 | 🔴 **온체인 인수 실행 미완료** — §7. 플레이북은 있지만 **실행되지 않은 절차는 검증이 아니다** |
| 2 | **I7 을 건너뛴 것과 통과한 것이 구분되지 않는다** (§3-2). 정지 상태가 아니면 조용히 넘어간다 |
| 3 | **대사 검증에 쓴 주소는 잔액 0 이다.** 0 이 아닌 실제 보유 지갑으로는 확인하지 못했다 — `totalSupply` 는 358,000 이라 그런 지갑이 존재하지만, 그 지갑에 대응하는 DB 행이 우리 로컬에 없다 |
| 4 | **이 스펙도 CI 가 돌리지 않는다** (369 와 같다). 회귀를 자동으로 막지 못한다 |
| 5 | **정지 상태 보호가 이중이라 단일 변이로는 C 가 안 깨진다** (§4-2). 다음에 이 코드를 고치는 사람이 한쪽만 지우면 **테스트가 통과한 채로 보호가 절반이 된다** |

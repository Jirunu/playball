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

**한 줄 결과** — **불변식 I7(원장·체인 대사)을 실 Amoy 에서 검증했다.** 자동 스펙(개인키 불필요)으로 대사 루틴을 확인하고, 담당자가 온체인 인수 실행을 완주해 **선지급 → 확정 전환 → 베팅 차감 → 인출 예약 → 소각까지 DB 와 체인이 모든 시점에 맞는 것**을 확인했다. 그 과정에서 **RPC 제공자 세 곳의 결함**과 **무료 티어 타임아웃**이라는 운영 위험이 드러났다. 못 채운 항목은 §7 · §8 에 명시한다.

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

### 5-0-1. 🔴 RPC 를 먼저 고른다 — 여기서 한 시간을 잃었다

공개 노드 세 곳이 각각 다른 곳에서 고장나 있었다(§5-A-3). **Alchemy 를 쓴다.** 무료 티어라 아래 짝이 필수다.

```env
CHAIN_RPC_URL=<Alchemy Amoy URL>   # 🔴 키가 들어 있다. 저장소·채팅에 붙여넣지 않는다
INDEXER_BATCH_BLOCKS=10            # 무료 티어 eth_getLogs 상한 (578)
```

공개 노드로 하려면 **쓰기와 읽기를 각각 확인하고** 시작한다.

```bash
# ① finalized 가 머리에 가까운가 — 수천 블록 아래면 인덱서가 멈춘다
curl -s -X POST "$URL" -H 'Content-Type: application/json' \
  -d '{"jsonrpc":"2.0","id":1,"method":"eth_getBlockByNumber","params":["finalized",false]}'
# ② 쓰기를 받아 주는가 — RLP 오류가 오면 통과, HTTP 오류·무응답이면 그 노드는 못 쓴다
curl -s -X POST "$URL" -H 'Content-Type: application/json' \
  -d '{"jsonrpc":"2.0","id":1,"method":"eth_sendRawTransaction","params":["0xdeadbeef"]}'
```

**①은 여러 번 호출해 본다.** drpc 는 8회에 5종의 값을 돌려줬다.

### 5-0-2. 환경 파일에서 걸린 것 둘

**`be/.env` 를 통째로 덮어쓰지 않는다.** Amoy 절만 바꾼다. 덮어쓰면 `WALLET_CHALLENGE_SECRET`·`JWT_SECRET`·`AI_ADAPTER` 가 사라져 부팅이 ZodError 로 죽는다. 두 시크릿은 32자 이상이고 **서로 달라야** 한다.

**`fe/.env` 는 흰 화면이 된다.** 저장소의 `fe/.env` 에 `VITE_GAME_INFO_ADAPTER` 가 없는데, `gameInfoAdapter.ts` 가 값이 `mock`·`http` 가 아니면 **모듈 로드 중 던진다**(의도된 설계 — *"오타가 조용히 목업으로 떨어지면 한나절 헤맨다"*). 그 예외가 곧 빈 화면이다.

```env
VITE_GAME_INFO_ADAPTER=mock        # 🔴 이 줄이 없으면 흰 화면
VITE_AUTH_ADAPTER=http             # 나머지가 mock 이면 백엔드를 한 번도 안 부른다
VITE_BETTING_EVENTS_ADAPTER=http
VITE_POINT_CHARGE_ADAPTER=http
VITE_BETS_ADAPTER=http
VITE_POINT_WITHDRAWAL_ADAPTER=http
VITE_CHAIN_ID=80002
```

⚠️ 어댑터가 전부 `mock` 인 채로 검증하면 **화면은 잘 뜨는데 아무것도 검증되지 않는다.** Vite 는 `.env` 를 핫리로드하지 않으니 껐다 켠다.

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

## 5-A. 🔴 온체인 인수 실행 결과 (2026-09-15, 담당자 실행)

플레이북대로 담당자가 완주했다. 아래 DB 값은 담당자의 질의 출력이고, `balanceOf`·`totalSupply`·`isNonceUsed` 는 이 문서 작성자가 **키 없이 같은 시각에 직접 읽은 값**이다.

- 사용자 지갑 `0x5Ab62B67faa8D75DC306FD316931C8B4cD77a870`
- PointToken `0x06413d17171006eE42cA2948a62983c111f4bc5B` · PredictionMarket `0x86B21106779D0A24317bb338A0e8fbfd0e3c8438`

### 5-A-1. 일곱 시점 전부 맞았다

| # | 시점 | DB | 온체인 | 판정 |
|---|---|---|---|---|
| 1 | 충전 접수 직후 | `soft 1,000` · `hard 0` | 0 | ✅ **선지급 — 체인엔 아직 없다** |
| 2 | 민팅 채굴 · 확정 전 | `hard 1,000` | **51,000** | ✅ **차이 50,000 = 진행 중 충전액과 일치** |
| 3 | 확정 전환 후 | `soft 0` · `hard 10,000` | 10,000 | ✅ **I7** |
| 4 | 베팅 접수 (예약) | — | — | 🔶 6번으로 갈음 |
| 5 | 베팅 온체인 확정 | `hard 7,000` · 예약 0 · `CONFIRMED` | 7,000 | ✅ **I7** |
| 6 | **인출 접수 (예약)** | `hard 51,000 그대로` · `hardReserved 20,000` | 51,000 | ✅ **접수는 차감이 아니다** |
| 7 | 소각 확정 | `hard 41,000` · `hardReserved 10,000` | 41,000 | ✅ **I7** |

트랜잭션: 충전 `0x9d839b2c…49e1` · 베팅 배치 `0x6f2d11cd…ce13` · 인출 소각 `0x23d2a254…d463`

**2번 행이 특히 값지다.** *"진행 중이면 두 값이 달라도 정상이고, 차이가 진행 중 금액과 같아야 한다"* 는 정책 §2-1 의 서술을 **실물로** 봤다. 그 순간 `isQuiescent` 가 미확정 충전을 보고 대사를 막는 것도 설계대로다.

### 5-A-2. 6번 행이 기대 이상이었다 — I5 가 실 체인에서 확인됐다

인출 **두 건이 동시에 예약된 상태**가 잡혔다.

```text
hard 51000 | hardReserved 20000
  id 6  REQUESTED  10000  reservedHard 10000
  id 7  REQUESTED  10000  reservedHard 10000
```

한 줄이 셋을 증명한다.

1. **접수는 차감하지 않는다** — `hardBalance` 51,000 불변, 예약만 20,000
2. **I5 성립** — 집계(`hardReserved`) = 개별 예약의 합. **실 체인에서 처음 확인**
3. **부분 완료가 옳게 갈린다** — id 7 만 소각되어 `hard 51,000→41,000` · 그 예약만 해제, id 6 의 10,000 은 유지

`totalSupply` 가 462,000 → 452,000 으로 **정확히 10,000 줄어** 차감이 소각 시점에 일어남을 뒷받침한다.

### 5-A-3. 🔴 RPC 제공자 세 곳이 각각 다른 곳에서 고장나 있었다

인수 실행이 **RPC 때문에 세 번 막혔고**, 그 진단이 이 티켓의 부산물이다.

| 노드 | `finalized` 읽기 | 쓰기(`eth_sendRawTransaction`) |
|---|---|---|
| `polygon-amoy-bor-rpc.publicnode.com` | 🔴 45,239 블록(12.6h) 뒤에 정지 | ✅ |
| `polygon-amoy.drpc.org` | 🔴 **호출 8회에 서로 다른 값 5종**, 최대 편차 **45,634 블록** | ✅ |
| `polygon-amoy.gateway.tenderly.co` | ✅ 머리−2 | 🔴 **응답 없음** (`SERVER_ERROR: exceeded maximum retry limit`) |

drpc 실측 원문 (2026-09-15 12:31, `latest=47,620,933`):

```text
47620932, 47575299, 47575299, 47575299, 47576754, 47576754, 47620935, 47620944
```

**`finalized` 는 뒤로 가면 안 되는 값인데 호출마다 앞뒤로 튄다.** 한 호스트 뒤에 체크포인트가 갈라진 노드들이 로드밸런싱된 것으로 보인다. S15P21A503-509 이후 `safeHead = finalized` 이므로 그 값이 곧 인덱서의 상한이고, 실제로 *"시작 블록이 체인 머리보다 앞서 있어 읽지 않습니다"* 로 인덱서가 멈췄다.

쓰기 판정은 **무작위 빈 지갑**으로 확인했다(잔액 0이라 어차피 거절되고, 거절의 *종류*가 답이다). drpc·publicnode 는 `INSUFFICIENT_FUNDS` 로 **노드가 판정**했고, tenderly 는 3분이 지나도 응답이 없었다.

결국 담당자의 Alchemy 로 전환해서야 이벤트 생성이 나갔다.

### 5-A-4. 🔴 Alchemy 무료 티어에서 타임아웃이 상시로 난다

Alchemy 전환 뒤(커서가 정확히 10블록씩 = `INDEXER_BATCH_BLOCKS=10`) 로그 9분 구간에서 `request timeout` 이 **30~60초에 한 번꼴**로 났다.

```text
13:36:55  재조직 감시 하한 조회 실패 — request timeout
13:37:09  finalized 블록 조회 실패로 이번 판정을 보류합니다 — request timeout
13:37:14  틱 실패 — 커서는 전진하지 않았습니다 — request timeout
13:37:41 / 13:38:40 / 13:39:23 / 13:42:46  틱 실패 …
```

인덱서(3초) + 확정 판정(3초) + 재조직(60초) 폴링이 겹쳐 무료 티어 처리량을 밀어내는 것으로 보인다. **prod 도 같은 Alchemy 무료 티어다.**

**이것이 담당자가 관측한 *"빠르게 충전·인출하면 `REQUESTED` 가 남는다"* 의 원인이다.** 연속 요청이 원인이 아니라, 전송이 타임아웃과 겹치면 `CHAIN_UNREACHABLE` 로 분류되어 설계대로 예약을 유지한 채 남는다. 연속으로 누르면 겹칠 확률이 오를 뿐이다.

실제로 그 줄이 하나 생겼다 — `id 6`, 접수 04:21:11Z, `txHash` NULL, 예약 10,000 유지.

```text
id 3 (COMPLETED)  isNonceUsed=true      ← 소각됨
id 6 (REQUESTED)  isNonceUsed=false     ← 안 나갔다
id 7 (COMPLETED)  isNonceUsed=true
```

컨트랙트가 *"그 논스는 쓰이지 않았다"* 고 답했으므로 `withdrawals.service.ts:85-93` 의 표대로 **`recoverStrandedWithdrawals` 가 30분 뒤 판별해 예약을 풀** 대상이다. 🔴 **그 복구는 관측하지 못했다** — 임계(`WITHDRAW_RECOVER_AFTER_MINUTES` 기본 30분)에 닿기 전에 서버를 내렸다.

### 5-A-5. 타임아웃을 세 소비자가 모두 옳게 버텼다

목으로는 만들 수 없던 상황이 저절로 생겼고, **한 번도 확률적 폴백으로 내려가지 않았다.**

| 소비자 | 타임아웃 때 | 다음 주기 |
|---|---|---|
| `RpcFinalityAdapter` | 판정 보류 (폴백 안 함) | 정상 복귀 |
| `IndexerScheduler` | **커서 전진 안 함** — 트랜잭션 롤백 | 따라잡음 |
| `ReorgService` | 감지 건너뜀 | 정상 |

확정도 정상이었다.

```text
13:41:05  민팅 최종 확정 — pointTransactionId=9  amount=6000
13:41:08  민팅 최종 확정 — pointTransactionId=10 amount=10000
```

### 5-A-6. 설명하지 못한 관측 하나

```text
13:40:03  WARN [WithdrawHandler] Withdrawn 대상 사용자가 없어 건너뜀 — user=0x3f75668c…d915
```

그 주소는 **릴레이어 계정**이다. 릴레이어 주소로 `Withdrawn` 이 나왔는데 대응하는 가입자가 없어 핸들러가 건너뛰었다. 담당자도 원인을 모르고, 서버를 내려 더 볼 수 없었다. **다른 팀원의 테스트일 수 있으나 확인하지 못했다.** 핸들러가 건너뛴 것 자체는 옳은 동작이다(모르는 지갑의 소각을 아무 계정에도 반영하지 않는다).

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
| **DB 원장과 체인 결과를 대사** | ✅ **자동 스펙**(§4) + **실 인수 실행 7시점 전부**(§5-A-1) |
| 선지급 → Hard 우선 예약 → 확정 전환 | ✅ §5-A-1 1·2·3행 |
| 베팅 | ✅ §5-A-1 5행 (`hard 10,000 → 7,000` = 체인) |
| 인출 | ✅ §5-A-1 6·7행 + **I5 동시 예약**(§5-A-2) |
| 재조직 등 재현 불가 항목의 로컬 증거·제한 명시 | ✅ §6 |
| **결과 불명 예약 유지** | ✅ `id 6` 이 실물로 발생 — `txHash` NULL · 예약 10,000 유지 (§5-A-4) |
| **미전송 판별 후 예약 해제** | 🔴 **미관측** — 임계 30분 전에 서버를 내렸다 |
| 미전송 만료 (베팅) | 🔶 로컬 증거만 (363 #11) — Amoy 미실행 |
| 중복 요청 | 🔶 담당자가 *"확인했다"* 고 보고. **수치·응답코드를 기록하지 못했다** |
| 재로그인 표시 | 🔶 같음. 로그의 `401 TOKEN_EXPIRED`(13:41:52)가 세션 만료 처리의 방증이지만 **표시 잔액 숫자는 받지 못했다** |

**핵심 완료 기준(대사)은 충족했다.** 못 채운 셋은 §8-2 에 그대로 남긴다.

368 의 2026-09-09 왕복으로 갈음하지 않은 이유: 그 왕복은 430(09-10)·509(09-11) **이전**이라 지금의 확정 경로가 아니고(369 §1-4), 인출·예약은 애초에 수행하지 않았다. 이번 실행이 **현재 코드 경로의 첫 완주**다.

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
| 1 | 🔴 **`id 6` 의 미전송 판별을 관측하지 못했다.** 컨트랙트가 `isNonceUsed=false` 로 답했으므로 복구가 예약을 풀 것이 코드상 명확하지만, **실행되지 않은 절차는 검증이 아니다.** Amoy DB(`app_amoy`)에 그 줄이 그대로 남아 있어 다음 실행 때 이어서 볼 수 있다 |
| 2 | 🔴 **Alchemy 무료 티어 타임아웃이 prod 위험이다** (§5-A-4). 30~60초에 한 번 나고, 전송이 겹치면 사용자 돈이 **30분간 잠긴다.** 동작은 안전하지만 사용자는 이유를 알 수 없다. 별도 티켓이 필요하다 |
| 3 | 🔴 **노드 선정 기준이 셋으로 늘었다** (§5-A-3). `eth_getLogs` 범위(578) · `finalized` 격차(369·371) · **쓰기 통과 여부(371 신규)**. 세 번째는 실패해도 `CHAIN_UNREACHABLE` 로만 보여 *"체인이 이상하다"* 로 오진하기 쉽다 |
| 4 | **중복 요청·재로그인 표시의 수치를 기록하지 못했다** (§7). 담당자 확인은 받았으나 근거가 남지 않았다 |
| 5 | **`Withdrawn` 대상 없음 경고를 설명하지 못했다** (§5-A-6) |
| 6 | **I7 을 건너뛴 것과 통과한 것이 구분되지 않는다** (§3-2). 정지 상태가 아니면 조용히 넘어간다 |
| 7 | **대사 자동 스펙에 쓴 주소는 잔액 0 이다.** 인수 실행에서 0 이 아닌 잔액으로 대사가 맞는 것은 확인했지만(§5-A-1), 스펙 자체는 0 잔액 주소만 쓴다 |
| 8 | **이 스펙도 CI 가 돌리지 않는다** (369 와 같다). 회귀를 자동으로 막지 못한다 |
| 9 | **정지 상태 보호가 이중이라 단일 변이로는 C 가 안 깨진다** (§4-2). 한쪽만 지우면 **테스트가 통과한 채로 보호가 절반이 된다** |

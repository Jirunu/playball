# S15P21A503-315 — 거절된 베팅의 같은 이벤트 재참여 허용 (결과)

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-315](https://ssafy.atlassian.net/browse/S15P21A503-315) · [BE] 거절된 베팅의 같은 이벤트 재참여 허용 |
| 상위 에픽 | [S15P21A503-11](https://ssafy.atlassian.net/browse/S15P21A503-11) — [DEV] 1.4 사용자가 포인트를 걸고 배팅을 한다. (Slice 1.4.3) |
| 브랜치 | `feature/S15P21A503-315-rejected-bet-retry` (`develop` @ `42a486e` 기준) |
| 계획서 | [`docs/plan/backend/S15P21A503-315-rejected-bet-retry.md`](../../plan/backend/S15P21A503-315-rejected-bet-retry.md) |
| 결과 | **거절된 베팅 행을 접수 경로에서 제자리 재활용하도록 바꿨다. 스키마 구조·인덱서·릴레이어·FE 는 건드리지 않았고, 완료 기준 3개를 e2e 7개로 고정했다.** |

---

## 0. 이 문서를 읽기 전에 — 용어 다섯 개

처음 보는 사람을 위해 계속 나오는 말부터 잡는다.

| 말 | 뜻 |
|---|---|
| **베팅 행(`bets`)** | 사용자가 "이 경기의 이 선택지에 얼마" 를 걸었다는 접수 기록. 포인트는 **접수 즉시 차감**되고, 실제 체결은 나중에 체인에서 일어난다 |
| **`QUEUED` / `CONFIRMED` / `REJECTED`** | 베팅 행의 세 상태. 접수하면 `QUEUED`, 체인이 받아들이면 `CONFIRMED`, 거절하면 `REJECTED` + 포인트 환불 |
| **논스(nonce)** | 서명 재사용을 막는 임의의 uint64. **체인 로그에는 우리 DB 의 행 번호가 없어서**, 인덱서는 `(지갑주소, 논스)` 로만 접수 건을 되짚는다. 이 쌍이 유일하지 않으면 확정도 거절도 되지 않는다 |
| **배치(`batchId`)** | 베팅을 모아 한 트랜잭션으로 체인에 보내는 운송 단위. `batchId` 가 비어 있으면 "아직 안 실림" 이다 |
| **재활용(recycle)** | 이 티켓에서 도입한 것. 거절된 베팅 행을 **지우거나 새로 만들지 않고**, 그 행에 새 베팅 내용을 덮어써서 다시 쓰는 것 |

---

## 1. 무엇이 문제였나

`bets` 테이블에 "한 사람이 한 경기에 한 번" 을 강제하는 제약이 있다.

```prisma
@@unique([eventId, walletAddress])
```

**이 제약은 상태를 보지 않는다.** 그래서 거절되고 포인트까지 환불받은 행도 자리를 계속
차지했고, 그 사용자는 같은 경기에 **다시 걸 수 없었다.**

컨트랙트는 *성사된* 베팅만 참가로 친다 — 거절된 시도는 체인 입장에서 참가가 아니다.
**DB 만 온체인보다 엄격한 상태**였다.

실제로 물리는 경로는 하나다. 마감·금액·서명·잔액 위반은 접수 검증이 **행을 만들기 전에**
막으므로, 행이 생긴 뒤 거절되는 경우는 **체인·릴레이어가 흔들렸을 때**뿐이다. 즉
*우리 인프라 장애로 환불받은 사용자가 그 경기에서 영구 배제되는* 모양이었다.

---

## 2. 구조 — 무엇이 어디에 생겼나

### 2-1. 바뀐 파일

| 파일 | 변경 | 성격 |
|---|---|---|
| [`be/src/modules/bets/bets.service.ts`](../../../be/src/modules/bets/bets.service.ts) | +169/−27 | 본체. 메서드 1개 추가, 2개 수정 |
| [`be/prisma/schema.prisma`](../../../be/prisma/schema.prisma) | +12 | **주석만.** 제약·컬럼 그대로 → **마이그레이션 없음** |
| [`be/test/bet-placement.e2e-spec.ts`](../../../be/test/bet-placement.e2e-spec.ts) | +266 | e2e 7개 추가 |
| [`docs/result/backend/S15P21A503-185-bet-placement.md`](./S15P21A503-185-bet-placement.md) | ±4 | 이 티켓으로 닫힌 위험 · 낡은 참조 두 줄 |

인덱서·릴레이어·FE·컨트랙트는 **한 줄도 건드리지 않았다.**

### 2-2. 접수 경로가 어떻게 바뀌었나

```
POST /bets/intents (서명 재료 발급)
  └ assertNotPlaced ─── 행이 있으면 409
                        ↓ 바뀜
                        행이 있고 REJECTED 가 아니면 409   ← 재참여는 여기서 열린다

POST /bets (접수)
  └ 트랜잭션 {
      ① 조건부 차감 (updateMany · pointBalance >= amount)
      ② insertOrRecycleBet          ← 새로 생긴 자리
          ├ 거절된 행이 있다  → 그 행에 덮어쓴다 (조건부 UPDATE)
          └ 없다              → INSERT (지금까지와 같음)
      ③ 차감 직후 잔액 재조회
    }
  └ P2002 면 toInsertError 가 응답을 가른다
      ├ 행이 있고 REJECTED 가 아니다 → 409 BET_ALREADY_PLACED
      └ 그 밖                        → 409 BET_NONCE_DUPLICATED
```

### 2-3. 재활용이 행에 하는 일

| 열 | 재활용할 때 | 왜 |
|---|---|---|
| `optionIndex` · `amount` · `signature` · `nonce` · `deadline` | 새 값으로 덮음 | 새 베팅이다 |
| `status` | → `QUEUED` | 대기열로 돌아간다 |
| `failReason` | → `null` | 거절 흔적을 지운다 |
| `batchId` | → `null` | 🔴 **안 비우면 릴레이어가 집어가지 못한다** (§3-2) |
| `createdAt` | → 지금 | 마이페이지 이력([-205](https://ssafy.atlassian.net/browse/S15P21A503-205))이 최신순 고정 정렬이라, 안 덮으면 **거절됐던 옛 시각** 자리에 표시된다 |
| `chainId` · `txHash` · `logIndex` · `blockNumber` · `payoutAmount` · `claimedAt` | 손대지 않음 | 거절 행에서는 항상 NULL 이다. 일어날 수 없는 상황에 방어를 넣지 않는다 |
| `id` · `userId` · `eventId` · `walletAddress` | 그대로 | 같은 자리·같은 사람이다 (`users.walletAddress` 가 UNIQUE 라 사람이 바뀔 수 없다) |

---

## 3. 코드 — 무엇을 왜 그렇게 썼나

### 3-1. `assertNotPlaced` — 상태를 보게 했다

```ts
const placed = await this.prisma.bet.findUnique({
  where: { eventId_walletAddress: { eventId, walletAddress } },
  select: { status: true },      // id → status
});

if (placed !== null && placed.status !== REJECTED) {
  throw alreadyPlaced();
}
```

쿼리는 늘지 않는다. **여기가 재참여를 실제로 여는 지점이다** — 이 검사는
`createIntent`(서명 재료 발급)에서만 도는데, 그 앞에서 409 를 받으면 사용자는 지갑 서명
창까지 가 보지도 못하고 §3-2 의 재활용 코드는 영영 실행되지 않는다.

### 3-2. `insertOrRecycleBet` — 새로 생긴 메서드

차감과 **같은 트랜잭션** 안에서 돈다. 되감기면 잔액도 행도 남지 않는다.

```ts
const existing = await tx.bet.findUnique({
  where: { eventId_walletAddress: { eventId, walletAddress } },
  select: { id: true, status: true, nonce: true },
});

if (existing?.status !== REJECTED) {
  return tx.bet.create({ /* 지금까지와 같음 */ });
}

const [recycled] = await tx.bet.updateManyAndReturn({
  where: { id: existing.id, status: REJECTED },   // ← 조건이 곧 동시성 방어다
  data: { …새 값, failReason: null, batchId: null, createdAt: new Date() },
});

if (recycled === undefined) throw alreadyPlaced();
```

**① 선조회는 분기를 고르는 데만 쓴다.** `SELECT` 는 락을 잡지 않아, 동시 요청 둘이 같은
거절 행을 보고 둘 다 덮으면 **차감은 두 번, 남는 행은 하나**가 된다. 그래서 실제 쓰기에
`status: REJECTED` 조건을 달아 DB 가 직렬화하게 했다. 진 쪽은 0건을 받고 409 가 되며
잔액은 트랜잭션 되감기로 복구된다. 바로 위 줄의 잔액 차감
(`updateMany` + `pointBalance: { gte }`)이 쓰는 것과 **같은 관용구**다.

**② 순서를 뒤집을 수 없다.** "INSERT 를 먼저 하고 P2002 가 나면 재활용" 은 불가능하다 —
PostgreSQL 은 트랜잭션 안에서 에러가 나면 트랜잭션 전체를 abort 시켜 이후 쿼리를 받지
않는다. 이미 깎아 둔 잔액을 되살릴 방법이 없다.

**③ `batchId: null` 이 조용한 함정을 막는다.** 온체인 거절(`handleBetRejected`)은 상태와
`failReason` 만 쓰고 `batchId` 를 비우지 않는다. 대기열 조회는 전부
`status=QUEUED AND batchId IS NULL` 이라, 안 비우면 **접수는 성공하는데 배치에 영영 실리지
않고 만료 처리도 되지 않는다.** 잔액만 묶인 채 아무 일도 일어나지 않고, 예외도 없다.

**④ 재활용에 성공하면 옛 논스를 로그로 남긴다.**

```
거절 건 재활용 — betId=123 eventId=45 wallet=0xabc… 옛 논스=N1 → 새 논스=N2
```

`warn` 이 아니라 `log`(info)다. 재참여는 이제 정상 경로이고, 정상 경로에 warn 을 찍으면
정작 봐야 할 경고가 묻힌다. 이 줄이 필요한 이유는 **옛 논스가 여기서 사라지기 때문**이다 —
§5 위험 1 참조.

### 3-3. `toInsertError` — 거절 상태를 중복 참가로 읽지 않는다

```ts
return placed !== null && placed.status !== REJECTED
  ? alreadyPlaced()
  : nonceDuplicated();
```

재활용 경로에서 **새 논스가 `(walletAddress, nonce)` UNIQUE 에 걸리면** 거절 행이 그대로
남아 있다. 상태를 안 보면 그때 "이미 참여한 경기" 를 돌려주는데, **사용자가 할 수 있는
행동이 정반대다** — 중복 참가는 다시 시도해도 소용없지만 논스 중복은 서명 재료를 다시
받으면 된다.

### 3-4. `schema.prisma` — 주석만

두 UNIQUE 의 뜻이 달라졌으므로 주석을 갱신했다. `[eventId, walletAddress]` 에는 "거절 건은
제자리 재활용된다" 를, `[walletAddress, nonce]` 에는 "재활용이 옛 논스를 풀어 준다" 를
적었다. **제약도 컬럼도 그대로여서 마이그레이션이 없다.**

---

## 4. 검증 결과

실제로 돌린 명령과 결과다. 앞에 `fnm env --use-on-cd` 를 붙여 Node 22.23.2 로 돌렸다.

| 명령 | 결과 |
|---|---|
| `pnpm --filter be test:e2e -- bet-placement` | **53 passed** (기존 46 + 신규 7) |
| `pnpm --filter be test:e2e` (전체) | **28 suites · 486 passed · 27 skipped · 6 todo · 0 failed** |
| `pnpm --filter be test` (유닛) | **35 suites · 669 passed** |
| `pnpm lint` | 통과 |
| `pnpm typecheck` | 통과 (`be` · `fe` · `contracts` · `@app/shared`) |

e2e 는 실 DB(`db-test`, 5443 · `infra-db-test-1`)에서 돌렸다. 재활용의 본체가 **UNIQUE 와
조건부 UPDATE** 라 목(mock)으로는 아무것도 증명되지 않는다.

### 4-1. 새로 추가한 e2e 7개

| 테스트 | 무엇을 고정하나 | 완료 기준 |
|---|---|---|
| 거절된 뒤 같은 경기에 다시 걸 수 있다 | **같은 행 id 가 재사용**되고 `QUEUED` · 새 논스 · `failReason` null. 환불 뒤 정확히 한 번만 재차감 | ① |
| 서명 재료 발급도 통과한다 | 발급 단계에서 막히면 재활용에 도달하지 못한다 | ① |
| `createdAt` 이 갱신된다 | 마이페이지 이력 최신순 정렬 | ① |
| `batchId` 가 남은 행도 대기열로 돌아간다 | 온체인 거절 건(배치에 실린 채 거절)을 재현 | ① |
| 확정된 건은 여전히 막힌다 | 발급 409 + 접수 409 `BET_ALREADY_PLACED`, 두 번째는 차감 없음 | ② |
| 🔴 옛 논스의 확정 로그가 재활용된 행을 건드리지 않는다 | 확정됐다면 **다른 베팅의 결과를 이 베팅에 덮어쓴 것** | ③ |
| 새 논스의 확정 로그는 재활용된 행을 `CONFIRMED` 로 만든다 | 인덱서와의 계약이 재활용 뒤에도 성립 | ③ |

기존 테스트도 그대로 통과한다 — 1인 1이벤트, 동시 요청 직렬화, 논스 재사용 차단,
확정 핸들러 결합.

---

## 5. 남은 위험

### 위험 1 — 멤풀 유실 오판 시 **수동 복구 경로가 닫힌다**

`recoverStaleSubmittedBatches` 는 180초 넘게 영수증이 없는 배치를 "드롭" 으로 판정하는데,
`receipt === null` 은 **"드롭" 과 "아직 안 채굴" 을 구분하지 못한다.** 살아 있는 트랜잭션을
죽었다고 보면 `batchId` 가 비워지고, 그 건이 만료 거절될 수 있다.

뒤늦게 그 트랜잭션이 채굴될 때 두 갈래다.

| | 채굴 시점 | 온체인 | 실질 피해 |
|---|---|---|---|
| A | `deadline` 이후 | 컨트랙트가 만료로 거절 · **논스 미소비** | **없음** — DB 도 환불, 체인도 거절. 결과가 일치한다 |
| B | `deadline` 이전 | `BetPlaced` 성사 | 온체인엔 성사 · DB 엔 환불 |

**갈래 B 의 창은 `RELAYER_EXPIRY_MARGIN_SECONDS`(현재 기본값 10초)만큼이다.** 우리는
`deadline ≤ now + 10` 이면 거절하고 컨트랙트는 `block.timestamp ≤ deadline` 까지 받으므로
겹치는 구간이 최대 10초다(틱 3초라 실제 7~10초). 3분 넘게 멈춰 있던 트랜잭션이 하필 그
구간에 채굴돼야 하고, **로컬 체인은 즉시 채굴이라 이 판정 자체가 돌지 않아 구조적으로
발생하지 않는다.**

**이 티켓이 그 확률을 바꾸지는 않는다.** 재활용이 없어도 그 행은 `REJECTED` 라 확정 로그가
스킵되고 불일치는 똑같이 남는다. 바뀌는 것은 하나다 — 옛 논스로 행을 되짚을 수 없게 된다
(`findBet` 이 `'none'`). §3-2 ④의 로그가 그 단서를 대신한다.

### 위험 2 — 재활용된 행의 옛 논스가 DB 에서 풀린다

`@@unique([walletAddress, nonce])` 는 지금까지 "이 지갑이 이 논스를 쓴 적이 있다" 는 영구
기록이기도 했다. 재활용은 그 쌍을 덮어써서 기록을 없앤다.

**제약 자체는 약해지지 않는다.** 어느 순간에도 그 쌍을 가진 행은 최대 하나라, 인덱서가
2건을 만나 **둘 다 건너뛰는** ([-189](https://ssafy.atlassian.net/browse/S15P21A503-189) 가
경계한) 상황은 여전히 불가능하다.

그리고 **풀린 논스가 체인에서 이미 소비된 경우는 거의 없다.** 컨트랙트는 논스 검사(③)
**앞에서** 서명 무효·만료를 거절하므로, 이 티켓의 주 시나리오인 만료 거절은 논스를 아예
소비하지 않는다. 소비되는 것은 온체인 `④` 거절뿐인데, 그중 `EVENT_NOT_OPEN` ·
`ALREADY_PARTICIPATED` 는 재참여 자체가 막히고, 남는 `AMOUNT_OUT_OF_RANGE` ·
`INSUFFICIENT_BALANCE` 는 온체인 레이스에서만 생긴다.

거기에 더해 **클라이언트가 그 옛 논스를 골라 다시 보내야** 피해가 난다. 논스는
`/intents` 가 매번 새 난수를 발급하고 클라이언트는 그대로 돌려줄 뿐이다. 그렇게 해도
결말은 온체인 `NONCE_ALREADY_USED` 거절과 환불이고, 비용은 배치 슬롯 하나와 수십 초의
잔액 묶임이다.

**대응하지 않기로 했다.** 접수 경로에서 컨트랙트 `isNonceUsed` 를 조회하면 확실히 막히지만,
**접수가 RPC 가용성에 묶인다** — 지금은 체인이 죽어도 접수는 되고 릴레이어만 밀린다.
막으려던 것보다 큰 고장을 새로 만든다. 근거는 계획서 §7 ②에 적었다.

---

## 6. 하지 않은 것

- **스키마 구조 변경 · 마이그레이션** — 주석만 고쳤다
- **`indexer/handlers/bet.ts` · `relayer/*`** — 다른 담당 영역. 재활용은 그쪽 계약
  (`(walletAddress, nonce)` 단건 조회, `batchId IS NULL` 대기열)을 **지키는 쪽**으로 만들었다
- **`fe/` 전체** — 응답 스키마도 에러 코드도 그대로다. FE 변경 0줄
- **새 에러 코드** — `BET_ALREADY_PLACED` · `BET_NONCE_DUPLICATED` 를 재사용했다
- **접수 경로의 온체인 `isNonceUsed` 조회** — §5 위험 2
- **재참여 횟수 제한 · 거절 이력 보존 테이블** — 요청받지 않았다

## 7. 실행하지 못한 검증

- **실체인(Sepolia) 확인** — §5 위험 1 의 갈래 B 는 즉시 채굴되는 로컬 체인에서 재현할 수
  없다. 그 환경 확인은 [-268](https://ssafy.atlassian.net/browse/S15P21A503-268) 범위다
- **재활용된 건이 실제 배치를 타고 체인까지 가는 전 구간** — e2e 는 `CHAIN_ADAPTER=mock`
  이라 `batchId` 가 비워졌다는 것까지만 확인했다. 릴레이어가 그 행을 집어 전송하는 것은
  기존 `relayer.integration-spec.ts` 가 같은 조건(`QUEUED` + `batchId IS NULL`)으로 덮는다

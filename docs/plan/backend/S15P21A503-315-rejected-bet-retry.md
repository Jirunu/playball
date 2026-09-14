# S15P21A503-315 — 거절된 베팅의 같은 이벤트 재참여 허용

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-315](https://ssafy.atlassian.net/browse/S15P21A503-315) |
| 제목 | [BE] 거절된 베팅의 같은 이벤트 재참여 허용 |
| 상위 에픽 | [S15P21A503-11](https://ssafy.atlassian.net/browse/S15P21A503-11) — [DEV] 1.4 사용자가 포인트를 걸고 배팅을 한다. (스토리 [S15P21A503-15](https://ssafy.atlassian.net/browse/S15P21A503-15) Slice 1.4.3) |
| 브랜치 | `feature/S15P21A503-315-rejected-bet-retry` (`develop` @ `42a486e` 기준) |
| 담당 | 조은진 (BE) · Medium · SP 3 |
| 완료 기준 | **① 거절된 건이 있어도 같은 이벤트에 다시 접수된다 ② 확정된 건은 여전히 막힌다 ③ 재활용된 행이 옛 논스의 로그에 오염되지 않는다** |
| 선행 | [S15P21A503-185](https://ssafy.atlassian.net/browse/S15P21A503-185) 베팅 접수 API (완료) — 이 티켓이 그 결과 문서가 남긴 "🔴 남은 위험"을 닫는다 |

---

## 1. 왜 이 작업이 필요한가

[`be/prisma/schema.prisma`](../../../be/prisma/schema.prisma)의 `bets`에 걸린

```prisma
@@unique([eventId, walletAddress])
```

가 **상태를 보지 않는다.** 그래서 만료 거절(`REJECTED`)로 포인트를 이미 환불받은 사용자도
그 경기에 다시 걸 수 없다. 행이 자리를 계속 차지하기 때문이다.

**이것은 DB가 온체인보다 엄격한 상태다.** 컨트랙트는 *성사된* 베팅만 참가로 친다 —
거절된 시도는 체인 입장에서 참가가 아니다. 우리 API만 그 사용자를 계속 막는다.

### 1-1. 실제로 물리는 경로는 하나뿐이다

거절 사유는 여럿이지만 대부분은 접수 검증([`bets.service.ts`](../../../be/src/modules/bets/bets.service.ts))이
행을 만들기 **전에** 막는다 — 마감·금액 범위·선택지·서명·잔액. 행이 생긴 뒤에 거절되는 경우는

- 릴레이어의 만료 처리 ([`relayer.service.ts`](../../../be/src/relayer/relayer.service.ts)의 `expireStaleBets`)
- 온체인 `BetRejected` ([`indexer/handlers/bet.ts`](../../../be/src/indexer/handlers/bet.ts)의 `handleBetRejected`)

둘이고, 둘 다 **체인·릴레이어가 흔들렸을 때** 일어난다. 즉 지금 모양은
*우리 인프라 장애로 환불받은 사용자가 그 경기에서 영구 배제되는* 것이다.

### 1-2. -185가 이 판단을 남겨 두었다

[`docs/result/backend/S15P21A503-185-bet-placement.md`](../../result/backend/S15P21A503-185-bet-placement.md)가
이 항목을 "🔴 남은 위험"으로 적고 *"후속 티켓 필요 여부를 MR에서 논의한다"*로 미뤘다.
코드에도 같은 표시가 있다 — `assertNotPlaced`의 ⚠️ 주석이
*"이번 티켓의 의도적 선택이며 결과 문서의 남은 위험에 적는다"*라고 자리를 남겨 두었다.

---

## 2. 현재 상태

### 2-1. 있는 것

| 위치 | 하는 일 |
|---|---|
| `bets.service.ts` `assertNotPlaced` | 발급 단계 선조회. 행이 **있기만 하면** 409 `BET_ALREADY_PLACED` — 상태를 보지 않는다 |
| `bets.service.ts` `placeBet`의 `tx.bet.create` | 접수는 항상 INSERT. 재활용 개념이 없다 |
| `bets.service.ts` `toInsertError` | P2002를 갈라, `(eventId, walletAddress)` 행이 있으면 중복 참가 · 없으면 논스 중복으로 답한다 |
| `prisma/schema.prisma` | `@@unique([eventId, walletAddress])` — "1인 1이벤트 1회" · `@@unique([walletAddress, nonce])` — 인덱서 조회 열쇠 보호 |
| `indexer/handlers/bet.ts` `findBet` | 확정·거절 핸들러의 **유일한 조회 열쇠는 `(walletAddress, nonce)`**. 2건이면 둘 다 건너뛴다 |
| `relayer.service.ts` `expireStaleBets` | `status=QUEUED AND batchId IS NULL AND deadline<=임계` → `REJECTED` + 환불 |

### 2-2. 없는 것

거절된 행을 다시 쓰는 경로. 그것뿐이다.

### 2-3. 설계에 영향을 준 확인 사실

코드를 읽어 확인한 것들이다. 이 네 가지가 §4의 형태를 결정했다.

1. **`REJECTED` 행은 `batchId`가 남아 있을 수 있다.** `handleBetRejected`는 `status`와
   `failReason`만 쓰고 `batchId`를 비우지 않는다. 대기열 조회는 전부
   `status=QUEUED AND batchId IS NULL`이므로, **재활용 때 `batchId`를 null로 되돌리지
   않으면** 접수는 성공하는데 배치에 영원히 실리지 않고 만료 처리(`expireStaleBets`, 역시
   `batchId: null` 조건)에도 걸리지 않는다 — 잔액만 묶인 채 아무 일도 일어나지 않는다.
2. **`REJECTED` 행의 체인 4종은 항상 NULL이다.** 거절 핸들러는 좌표를 쓰지 않는다.
3. **`users.walletAddress`가 UNIQUE**다 → 재활용해도 `userId`가 달라질 수 없다.
4. **`MileageGrant`는 `CONFIRMED` 건에만 붙는다** → 재활용 대상 행에는 없다.

---

## 3. 방식 — A안(제자리 재활용) 확정

거절된 행을 지우거나 새로 만들지 않고, **논스·서명·만료·금액·선택지를 새 값으로 덮고
`QUEUED`로 되돌린다.**

| 대안 | 안 쓰는 이유 |
|---|---|
| 유니크 제거 | 1인 1이벤트가 무너진다. 컨트랙트 체크와의 이중 방어가 사라진다 |
| 조건부 유니크 (`WHERE status <> 'REJECTED'`) | Prisma가 표현하지 못한다. raw 마이그레이션으로 넣으면 스키마 파일과 실제 DB가 갈라진다 |
| 파생 컬럼으로 상태 인식형 유니크 (B안) | 거절 처리 코드 **두 곳**(`indexer/handlers/bet.ts`, `relayer.service.ts`)을 건드려 다른 담당자 영역이 열린다 |

**A안은 `modules/bets` 안에서 끝난다.** 안전성은 [S15P21A503-189](https://ssafy.atlassian.net/browse/S15P21A503-189)
담당자가 확인해 주었다 — *만료 처리는 `batchId`가 비어 있는 건만 대상이고, 체인에 나가는
것은 `batchId`가 있는 건뿐*이라 "환불했는데 체인에는 올라간" 상태가 정상 경로에서는
생기지 않는다.

---

## 4. 무엇을 할 것인가

### 4-1. `be/src/modules/bets/bets.service.ts`

**① `assertNotPlaced` — 상태를 보게 한다**

```ts
select: { status: true }
// placed !== null && placed.status !== REJECTED  → 409 BET_ALREADY_PLACED
```

쿼리는 늘지 않는다. `select`에 한 필드, 조건에 한 절이 붙는다.

**여기가 재참여를 실제로 여는 지점이다.** `assertNotPlaced`는 `createIntent`(서명 재료 발급,
`POST /api/v1/bets/intents`)에서만 불린다 — 접수(`createBet`)는 부르지 않고 DB UNIQUE가
최종 판정을 한다. 그래서 이걸 안 고치면 사용자의 동선이 **1단계에서 끝나고** ②의 재활용
코드는 영영 실행되지 않는다.

```
1. 화면에서 "다시 걸기"       → POST /bets/intents
2. assertNotPlaced 가 409      ← ① 을 안 고치면 여기서 끝
3. 지갑 서명                   ← 도달 못 함
4. POST /bets → placeBet       ← ② 의 재활용도 도달 못 함
```

발급과 접수는 **같은 판정을 공유해야 한다**(기존 주석의 원칙). 갈라지면 발급은 통과하는데
접수가 막히는 조합이 생긴다. ⚠️ 주석은 "거절된 건은 재활용된다"로 갱신한다.

**② `placeBet` — 차감 트랜잭션 안에서 재활용을 먼저 시도한다**

차감 → 재활용 시도 → 없으면 INSERT를 **한 트랜잭션**에 둔다(-185 완료 기준 ②의 원칙 유지).

```ts
const recycled = await tx.bet.updateMany({
  where: { eventId, walletAddress, status: REJECTED },   // 상태 조건이 곧 동시성 방어다
  data: {
    optionIndex: request.optionIndex,
    amount,
    status: QUEUED,
    signature: request.signature,
    nonce: BigInt(request.nonce).toString(),
    deadline: new Date(request.deadline * 1000),
    failReason: null,     // 거절 흔적을 지운다
    batchId: null,        // §2-3 ① — 안 비우면 릴레이어가 집어가지 못한다
    createdAt: new Date(),// §7 결정 ①
  },
});

const bet = recycled.count === 1
  ? await tx.bet.findUniqueOrThrow({
      where: { eventId_walletAddress: { eventId, walletAddress } },
      select,
    })
  : await tx.bet.create({ data: { /* 지금과 같음 */ }, select });
```

재활용에 성공하면 **옛 논스를 로그로 남긴다**(§8 위험 1 대응).

```ts
this.logger.log(
  `거절 건 재활용 — betId=${bet.id} eventId=${eventId} wallet=${walletAddress} ` +
    `옛 논스=${이전값} → 새 논스=${새값}`,
);
```

`warn`이 아니라 `log`(info)다. 재참여는 이제 **정상 경로**이고, 정상 경로에 warn을 찍으면
정작 봐야 할 경고가 묻힌다.

#### 왜 재활용이 `create` 앞에 서는가

재활용은 예외 경로인데 주 경로 앞에 선다. 그럼에도 이 순서인 이유는 **대안이 전부 더
나쁘기 때문**이다.

| 대안 | 안 되는 이유 |
|---|---|
| `create` 먼저 → P2002 나면 재활용 | **PostgreSQL은 트랜잭션 안에서 에러가 나면 트랜잭션 전체가 abort** 되어 이후 쿼리를 못 받는다. 이미 차감을 해 둔 상태라 되살릴 수 없다. 기존 `toInsertError` 주석의 *"되감긴 트랜잭션 **밖**이어야 다시 물어볼 수 있다"*가 같은 제약이다 |
| 트랜잭션 안에서 `findUnique`로 보고 분기 | `SELECT`는 락을 잡지 않아 **동시 요청 둘이 같은 거절 행을 보고 둘 다 `update`로 간다.** 둘 다 성공하고 마지막 것이 이기면 차감은 두 번, 남는 행은 하나 — 한 건이 흔적 없이 사라진다 |

**조건부 `updateMany`가 락을 잡는 것이 이 순서의 값이다.** 뒤엣놈은 앞엣놈의 커밋을
기다렸다가 `status=REJECTED`를 **재평가**해 0건이 되고, `create`로 떨어져
`(eventId, walletAddress)` P2002 → 409가 된다. 잔액은 트랜잭션 되감기로 복구된다.

새 관용구가 아니라 **바로 위 줄에서 이미 쓰는 패턴**이다 — 잔액 차감의
`updateMany({ where: { pointBalance: { gte: amount } } })`가 같은 함정(읽고 비교한 뒤 쓰면
둘 다 통과한다)을 같은 방법으로 막고 있다.

비용은 정상 접수(거절 행 없음)에서 unique 인덱스를 한 번 타고 0행으로 끝나는 쿼리 하나다.

#### 그 밖에

- **체인 4종·`payoutAmount`·`claimedAt`·`claimTxHash`는 건드리지 않는다.** 거절 행에서는
  항상 NULL이고, 일어날 수 없는 상황에 방어를 넣지 않는다 (CLAUDE.md §2-2).
- `update` + 확장 `where` + P2025 catch로 한 쿼리로 줄일 수도 있지만 **예외로 분기를 만드는**
  모양이라 쓰지 않는다.

**③ `toInsertError` — 재활용이 논스에서 걸린 경우를 가른다**

지금 규칙은 "행이 있으면 중복 참가"다. 재활용 경로에서 **새 논스가
`(walletAddress, nonce)`에 걸리면** 거절 행이 그대로 남아 있어 잘못된 409를 준다.
사용자 행동이 다르므로(중복 참가는 재시도해도 소용없고, 논스 중복은 서명 재료를 다시 받으면
된다) 판정을 바꾼다.

```
행 없음                        → BET_NONCE_DUPLICATED
행 있음 & status !== REJECTED  → BET_ALREADY_PLACED
행 있음 & status === REJECTED  → BET_NONCE_DUPLICATED   (재활용 시도가 논스에서 걸린 것)
```

### 4-2. `be/prisma/schema.prisma` — 주석만

`@@unique([eventId, walletAddress])` 위의 "1인 1이벤트 1회" 주석에 **거절 건은 제자리
재활용된다**는 한 줄을 붙인다. 제약도 컬럼도 그대로이므로 **마이그레이션이 없다.**

### 4-3. `be/test/bet-placement.e2e-spec.ts` — 테스트 추가

새 파일 대신 이 파일에 `describe('거절된 뒤 재참여 (S15P21A503-315)')`를 붙인다.
`createEvent`·`intent`·`sign`·`post`·`balanceOf` 헬퍼와 `betRejected` 픽스처가 이미 여기 있고,
새 파일로 복제하면 두 벌이 갈라진다.

| # | 테스트 | 완료 기준 |
|---|---|---|
| 1 | 접수 → `handleBetRejected` → 같은 경기 재접수 201, **같은 행 id가 재사용**되고 `QUEUED` · `failReason` null · 새 논스 | ① |
| 2 | 잔액: 환불된 뒤 정확히 한 번만 다시 차감된다 (이중 차감 없음) | ① |
| 3 | 서명 재료 발급(`/intents`)도 거절 뒤에는 통과한다 | ① |
| 4 | `CONFIRMED` 건이 있으면 여전히 409 `BET_ALREADY_PLACED` | ② |
| 5 | 🔴 재활용 후 **옛 논스**의 `BetPlaced`가 아무 행도 건드리지 않는다 (행은 `QUEUED` 유지, 잔액 불변) | ③ |
| 6 | 새 논스의 `BetPlaced`는 재활용된 행을 `CONFIRMED`로 만든다 | ③ |
| 7 | 재활용 경로에서 다른 경기의 논스를 쓰면 409 `BET_NONCE_DUPLICATED` (중복 참가가 아니다) | §4-1 ③ |
| 8 | 온체인 거절로 `batchId`가 남은 행도 재활용 후 `batchId`가 null이다 | §2-3 ① |
| 9 | 재활용된 행의 `createdAt`이 갱신된다 — 마이페이지 이력 정렬 | §7 ① |

### 4-4. `docs/result/backend/S15P21A503-185-bet-placement.md` — 낡은 두 줄

같은 커밋에서 고친다. 문서 두 줄 때문에 브랜치를 따로 파지 않기로 한 판단이다.

- L213 *"후속 티켓 필요 여부를 MR에서 논의한다"* → **이 티켓(-315)으로 결론남**
- L225 *"내 베팅 목록 조회 — 별도 티켓"* → 실제로 [S15P21A503-205](https://ssafy.atlassian.net/browse/S15P21A503-205)(마이페이지 잔액·이력 조회)에 포함돼 있다

---

## 5. 검증

| 단계 | 확인 방법 |
|---|---|
| 재참여가 열린다 | e2e 1 · 2 · 3 통과 |
| 확정 건은 막힌다 | e2e 4 + 기존 `1인 1이벤트` describe 통과 |
| 옛 논스 로그가 오염시키지 않는다 | e2e 5 · 6 통과 |
| 릴레이어가 재활용 행을 집어간다 | e2e 8 (`batchId` null 단언) |
| 오류 분기가 갈린다 | e2e 7 통과 |
| 기존 계약이 안 깨졌다 | `bet-placement.e2e-spec.ts` 전체 · `bet-confirm-reject.integration-spec.ts` · `relayer.integration-spec.ts` |
| 정적 검사 | MR 직전 `pnpm lint` · `pnpm typecheck` **각 1회** |

> ⚠️ e2e는 **실 DB(`db-test`, 5443)**가 있어야 돈다. UNIQUE · 트랜잭션 · 동시성이 이 티켓의
> 본체라 목(mock)으로는 아무것도 증명하지 못한다.
>
> ```powershell
> $env:DATABASE_URL="postgresql://test:test@localhost:5443/app_test"
> pnpm --filter be exec prisma migrate deploy
> ```

---

## 6. 하지 않을 것

- **스키마 구조 변경 · 마이그레이션** — 주석 한 줄만 바꾼다
- **`indexer/handlers/bet.ts` · `relayer/*`** — 다른 담당 영역이다. 재활용은 그쪽 계약
  (`(walletAddress, nonce)` 단건 조회, `batchId IS NULL` 대기열)을 **지키는 쪽**으로 만든다
- **`fe/` 전체** — 응답 스키마도 에러 코드도 그대로다. FE 변경 0줄
- **새 에러 코드** — `BET_ALREADY_PLACED` · `BET_NONCE_DUPLICATED`를 재사용한다
- **접수 경로의 온체인 `isNonceUsed` 조회** — §7 ②에서 넣지 않기로 정했다
- **재참여 횟수 제한 · 거절 이력 보존 테이블** — 요청받지 않았다

---

## 7. 결정된 사항 — 착수 전 논의에서 확정

### ① `createdAt`을 지금 시각으로 덮는다

그 행은 사용자 입장에서 "새로 건 베팅"이다. 안 덮으면
[S15P21A503-205](https://ssafy.atlassian.net/browse/S15P21A503-205) 마이페이지 이력이
`createdAt` **최신순 고정 정렬**(-205 계획서에서 확정, `sort` 파라미터 없음)이라, 방금 건
베팅이 **거절됐던 옛 시각** 자리에 끼어 표시된다.

DB가 관리하는 컬럼(`@default(now())`)을 손으로 쓰는 것은 맞지만, 그 대가로 사용자가 보는
시각이 틀리는 편이 더 나쁘다.

### ② 접수 경로에 온체인 `isNonceUsed` 조회를 넣지 않는다

컨트랙트에 `isNonceUsed(address, uint256) view` 가 이미 있어서, 접수 때 한 번 부르면
§8 위험 2를 체인에 나가기 전에 확실히 막을 수 있다. **넣지 않기로 했다.**

- **접수가 RPC 가용성에 묶인다.** 지금은 체인이 죽어도 접수는 되고 릴레이어만 밀린다.
  조회를 넣으면 RPC가 흔들릴 때 **베팅 자체가 안 된다** — 막으려던 것(배치 슬롯 하나)보다
  훨씬 큰 고장을 새로 만든다
- 모든 접수에 RPC 왕복이 붙는다. 실제로 걸리는 경우는 §8 위험 2의 극소수뿐이다
- ADR-0002 의 *"인덱서는 조회하지 않고 로그만 본다"* 방향과 어긋난다. 백엔드가 체인 상태를
  조회하는 첫 사례를 이 티켓에서 만드는 것은 범위를 넘는다
- `issueNonce` 주석이 이미 같은 판단을 적어 두었다 — *"최종 방어선은 컨트랙트의 사용 여부
  검증이지 이 난수의 크기가 아니다"*

---

## 8. 남은 위험 — 결과 문서로 그대로 옮길 것

### 전제 — 컨트랙트에서 논스가 소비되는 지점

[`PredictionMarket.sol`](../../../contracts/contracts/PredictionMarket.sol)의 `placeBetBatch`는
검사를 순서대로 하고, **③에서 논스를 소비한다.** 주석이 *"여기부터 이 서명은 소비됐습니다"*라고
적어 두었다.

```
① 서명 무효 → BetRejected · 논스 소비 안 됨
② 만료      → BetRejected · 논스 소비 안 됨
③ 논스      ← 여기서 소비. 아래 어느 분기로 가든 다시 쓸 수 없다
④ _checkBet → BetRejected · 논스는 이미 소비됨
⑤ 통과      → BetPlaced
```

아래 두 위험의 크기가 이 순서에서 나온다.

### 위험 1 — 멤풀 유실 오판으로 생기는 온체인·DB 불일치

`recoverStaleSubmittedBatches`는 180초 넘게 영수증이 없는 배치를 `TX_DROPPED_FROM_MEMPOOL`로
판정하는데, **`receipt === null`은 "드롭"과 "아직 안 채굴"을 구분하지 못한다.** 살아 있는
트랜잭션을 죽었다고 볼 수 있고, 그러면 `batchId`가 비워져 그 건이 `expireStaleBets`의
사정권에 들어간다.

뒤늦게 그 트랜잭션이 채굴될 때 두 갈래로 갈린다.

| | 채굴 시점 | 온체인 결과 | 실질 피해 |
|---|---|---|---|
| **A** | `deadline` 이후 | ②에서 `DEADLINE_EXPIRED` · 논스 미소비 | **없음** — DB도 환불, 체인도 거절. 결과가 일치한다 |
| **B** | `deadline` 이전 | ⑤ `BetPlaced` 성사 | **온체인엔 성사 · DB엔 환불** |

**갈래 B의 창은 `RELAYER_EXPIRY_MARGIN_SECONDS`(현재 기본값 10초)만큼이다.** 우리는
`deadline ≤ now + 10`이면 거절하고 컨트랙트는 `block.timestamp ≤ deadline`까지 받아 주므로,
겹치는 구간이 최대 10초다(틱이 3초라 실제로는 7~10초). 3분 넘게 멈춰 있던 트랜잭션이 하필
그 구간에 채굴돼야 한다 — Sepolia 블록 12초 기준 **특정 블록 하나**다. 게다가 로컬 체인은
즉시 채굴이라 멤풀 유실 판정 자체가 돌지 않아 **로컬에서는 구조적으로 발생하지 않는다.**

**315는 이 확률을 바꾸지 않는다.** 재활용이 없어도 그 행은 `REJECTED`라 확정 로그가 스킵되고
불일치는 똑같이 남는다. 315가 바꾸는 것은 **하나뿐이다 — 수동 복구 경로가 닫힌다.**

| | 운영자가 손으로 고치려 할 때 |
|---|---|
| 315 이전 | 경고에 `nonce=N1`이 찍히고 그 논스로 행을 찾을 수 있다. 그 행은 그 베팅 하나만 담고 있어 `CONFIRMED`로 되돌릴 자리가 있다 |
| 315 이후 | `N1`으로는 DB 어디에도 안 걸린다(`'none'`). `(eventId, wallet)`으로 찾으면 행은 나오지만 **이미 다른 베팅이 그 자리를 쓰고 있다** |

→ **대응: §4-1 ②의 재활용 info 로그.** 나중에 `nonce=N1 을 찾을 수 없어 건너뜀` 경고가 뜨면
두 로그를 이어 붙여 어느 사용자·어느 행이었는지 복원할 수 있다. 확률에 비해 그 이상
(재시도 차단·이력 테이블)은 과하다.

### 위험 2 — 재활용된 행의 옛 논스가 DB에서 풀린다

`@@unique([walletAddress, nonce])`는 지금까지 "이 지갑이 이 논스를 쓴 적이 있다"는 **영구
기록**이기도 했다(행을 지우는 코드가 없었다). 재활용은 그 쌍을 덮어써서 기록을 없앤다.

**제약 자체는 약해지지 않는다.** 어느 순간에도 `(wallet, nonce)` 쌍을 가진 행은 최대 하나라,
인덱서의 `findBet`이 2건을 만나 **둘 다 건너뛰는** -189의 그 상황은 여전히 구조적으로
불가능하다. 그것이 이 제약을 넣은 목적이었고 그대로 지켜진다.

그리고 **풀린 논스가 체인에서 이미 소비된 경우는 거의 없다.**

| 거절 사유 | 논스 소비 | 재활용 대상이 되나 |
|---|---|---|
| 릴레이어 `expireStaleBets`(`DEADLINE_EXPIRED`) | ✗ — 체인에 **가지도 않았다**(`batchId=null`인 건만 대상) | ✔ **주 시나리오** |
| ① `SIGNATURE_INVALID` · ② `DEADLINE_EXPIRED` | ✗ ③ 앞에서 걸림 | ✔ |
| ④ `EVENT_NOT_OPEN` | ✔ | ✗ — 그 경기는 마감이라 `assertOpen`이 재참여를 막는다 |
| ④ `ALREADY_PARTICIPATED` | ✔ | ✗ — 온체인에 참가가 있어 다시 걸어도 또 거절된다 |
| ④ `AMOUNT_OUT_OF_RANGE` · `INSUFFICIENT_BALANCE` | ✔ | ✔ (온체인 레이스로만 발생) |

**이 티켓이 겨냥한 주 시나리오(만료 거절)는 논스를 아예 소비하지 않는다.** 남는 것은 표
맨 아랫줄뿐이고, 그것도 우리 API가 접수 때 이미 검사하는 항목이라 레이스에서만 생긴다.

피해가 나려면 거기에 더해 **클라이언트가 그 옛 논스를 골라 다시 보내야** 한다. 논스는
`/intents`가 매번 새 난수(임의 uint64)를 발급하고 클라이언트는 그대로 돌려줄 뿐이라, 정상
클라이언트에는 옛 논스를 보관하는 코드가 없다. 그렇게 해도 결말은 온체인
`NONCE_ALREADY_USED` 거절과 환불이고, 비용은 배치 슬롯 하나와 수십 초의 잔액 묶임이다.

→ **대응하지 않는다.** 근거는 §7 ②.

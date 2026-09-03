# [S15P21A503-189] 베팅 확정·거절 인덱서 핸들러 — 계획서

| | |
|---|---|
| **티켓** | [S15P21A503-189](https://ssafy.atlassian.net/browse/S15P21A503-189) — `[BE] 베팅 확정·거절 인덱서 핸들러 구현` |
| **상위 에픽** | [S15P21A503-11](https://ssafy.atlassian.net/browse/S15P21A503-11) `[DEV] 1.4 사용자가 포인트를 걸고 배팅을 한다` |
| **브랜치** | `feature/S15P21A503-189-bet-confirm-reject-handler` |
| **담당** | 이예준 · SP 3 · 우선순위 High · 라벨 BE |

**완료 기준 (티켓 원문)** — Slice 1.4.4 · 1.4.5.

1. 확정 시 **체인 식별 정보를 채운다**
2. 거절 시 **사유를 기록하고 차감한 잔액을 복구한다**
3. **확정 판단은 릴레이어가 아니라 로그가 근거다**

---

## §1 왜 이 작업이 필요한가

베팅 접수(`-185`)는 사용자 잔액을 **먼저 깎고** 요청을 대기열에 넣는다. 스키마가 그렇게
못 박아 두었다.

```prisma
// 접수 즉시 pointBalance 차감 (단일 트랜잭션)
amount        BigInt
// QUEUED → CONFIRMED / REJECTED. 운송 중간 상태는 batchId JOIN 파생.
status        String @db.VarChar(20)
```

**깎은 다음 아무도 되돌려 주지 않으면 포인트가 사라진다.** 배치가 온체인에서 거절되면
(잔액 부족 · 이미 참여 · 마감 등 9종) 그 건은 체결되지 않았는데 잔액은 이미 줄어 있다.
`BetRejected` 로그를 받아 복구하는 것이 이 티켓이고, **지금은 그 경로가 존재하지 않는다.**

반대쪽도 비어 있다. `bets` 의 프로젝션 4종(`chainId` · `txHash` · `logIndex` ·
`blockNumber`)에 *"CONFIRMED 시 인덱서가 채운다"* 고 적혀 있지만 채우는 코드가 없다.

### 1-1. "확정 판단은 릴레이어가 아니라 로그가 근거다" 가 핵심 제약이다

릴레이어는 배치를 **보낼** 뿐이고, 보낸 것이 성공했는지 모른다.

```
릴레이어  placeBetBatch 제출  →  트랜잭션이 성공해도
                                 배치 안의 개별 건은 실패할 수 있다
```

합의 가이드 §4-5 가 그 이유다 — **배치는 한 건이 실패해도 되돌리지 않는다.** 실패한
항목은 `BetRejected` 로그를 남기고 다음 항목으로 넘어간다. 그래서 트랜잭션 성공 =
전건 성공이 아니고, **개별 로그만이 근거**다. 이것이 ADR-0002 단일 기록자 규칙의 실제
사례이기도 하다.

### 1-2. 픽스처가 이 성질을 이미 표현해 두었다

`-158` 이 만든 `rejectedScenario()` 가 `BetPlaced` 와 `BetRejected` 를 **같은 txHash,
다른 logIndex** 로 낸다. 배치 부분 실패를 시험할 재료가 이미 있다.

---

## §2 현재 상태 — 있는 것과 없는 것

| 요소 | 상태 |
|---|---|
| `watched-events.ts` 의 두 이벤트 시그니처 | ✅ 있음 |
| 픽스처 `betPlaced()` · `betRejected()` · `rejectedScenario()` | ✅ 있음 (`-158`) |
| `@app/shared` 의 `REJECT_REASONS` · `rejectReasonFromNumber()` | ✅ 있음 (`-151`) |
| `bets` 테이블과 컬럼 | ✅ 있음 (`-152`) |
| **`parseBetPlaced` · `parseBetRejected`** | ❌ `args.ts` 주석이 이 티켓을 지목 |
| **핸들러 파일** | ❌ 없음 |
| **`HANDLERS` 등록** | ❌ 두 슬롯 비어 있음 |
| 베팅 접수 API(`bets` 행을 만드는 쪽) | ❌ `-185`(조은진, SP 5, 미착수) |

### 2-1. ABI 확정본

```solidity
event BetPlaced(uint256 indexed eventId, address indexed bettor,
                uint8 optionIndex, uint256 amount, uint256 nonce)
event BetRejected(address indexed bettor, uint256 nonce, uint8 reason)
```

**`BetRejected` 에는 `eventId` 가 없다.** 거절은 이벤트 단위가 아니라 요청 단위이기
때문이다. 따라서 두 로그가 접수 건을 되짚는 **공통 열쇠는 `(bettor, nonce)` 하나**다.

---

## §3 무엇을 할 것인가 — 파일 단위

```text
be/src/indexer/handlers/args.ts                  수정  파서 2개 추가
be/src/indexer/handlers/bet.ts                   신규  핸들러 2개
be/src/indexer/handlers/index.ts                 수정  HANDLERS 2줄 + replay 주석
be/src/indexer/handlers/bet.spec.ts              신규  유닛 (건너뛰는 경로)
be/test/bet-confirm-reject.integration-spec.ts   신규  통합 (실 DB)
```

한 파일에 두 핸들러를 두는 이유: 둘이 **같은 조회 키와 같은 대조 규칙**을 쓴다. 나누면
`findBetByNonce` 를 어느 쪽에 둘지 애매해지고 세 번째 파일이 생긴다.

### 3-1. `args.ts` — 파서 2개

기존 원시 함수(`decimal` · `smallInt` · `address`)를 재사용한다.

```ts
export interface BetPlacedArgs {
  eventId: string;      // opaqueId — 로그의 온체인 이벤트 id
  bettor: string;       // 소문자
  optionIndex: number;  // smallInt(255)
  amount: bigint;
  nonce: string;        // ← 10진 문자열
}

export interface BetRejectedArgs {
  bettor: string;
  nonce: string;
  reason: number;       // smallInt(255) — 코드 변환은 핸들러가 한다
}
```

**🔴 `nonce` 를 `bigint` 가 아니라 10진 문자열로 돌려준다.** `bets.nonce` 가
`String @db.VarChar(78)` 이고, **78 = `2^256 − 1` 의 10진 자릿수**다. 즉 스키마가 이미
"10진 문자열" 을 뜻하고 있다. `decimal()` 로 검증(10진수만 통과)한 뒤 `.toString()` 으로
정규형을 만든다 — 앞자리 0 도 `0x` 도 남지 않는다.

### 3-2. `bet.ts` — 확정

```
BetPlaced(eventId, bettor, optionIndex, amount, nonce)
  → (walletAddress = bettor, nonce) 로 bets 한 줄을 찾는다
  → 로그와 DB 를 대조한다 (아래 3-4)
  → status = CONFIRMED · chainId · txHash · logIndex · blockNumber 를 채운다
```

잔액을 건드리지 않는다 — 접수 때 이미 깎였고 체결은 그것을 확정할 뿐이다.

### 3-3. `bet.ts` — 거절

```
BetRejected(bettor, nonce, reason)
  → 같은 키로 bets 한 줄을 찾는다
  → status 가 QUEUED 가 아니면 건너뛴다   ← 멱등 자물쇠
  → status = REJECTED · failReason = 코드 문자열
  → users.pointBalance += bet.amount     ← 복구
```

**멱등성을 `status === 'QUEUED'` 로 잡는다.** 잔액 복구는 `increment` 라 본질적으로
멱등하지 않고, `-175` 가 쓴 `@@unique([chainId, txHash, logIndex])` 자물쇠를 여기서는
쓸 수 없다 — `bets` 의 그 유니크는 **확정 건**의 좌표를 담는 자리다. 거절 건에 좌표를
채우면 "CONFIRMED 시 인덱서가 채운다" 는 스키마 규약과 어긋난다.

`QUEUED` 게이트는 `-175` 의 `status: PAID` 게이트와 같은 모양이고, 같은 부수 효과가
있다 — 두 번째 적용이 조용히 막히고, 이상한 상태(이미 CONFIRMED 인 건에 거절 로그)는
`warn` 으로 드러난다.

### 3-4. 🔴 로그와 DB 가 어긋날 때 — 대조하고 건너뛴다

`(bettor, nonce)` 로 찾은 줄의 `eventId` · `optionIndex` · `amount` 가 로그와 다르면
**릴레이어가 DB 에 적힌 것과 다른 것을 체인에 보냈다**는 뜻이다.

이때 **DB 값을 로그 값으로 덮지 않는다.** 그 세 컬럼은 접수가 쓰는 DB 원본이고
(ADR-0006 의 소유권 분류), 인덱서가 덮으면 소유하지 않은 컬럼을 쓰는 것이 된다. 게다가
`amount` 를 덮으면 이미 깎인 잔액과 어긋난다.

`warn` + 건너뛴다. 그 줄은 `QUEUED` 로 남아 사람 눈에 드러난다.

### 3-5. 던지지 않는다

기존 두 핸들러와 같다. 이상 상황은 `warn` + 그 로그만 건너뛴다. 원장(`chain_events`)에는
이미 들어가 있으므로 원인을 고친 뒤 replay 로 되살릴 수 있다.

### 3-6. `resetProjections` 에 `bets` 를 넣지 않는다 — 주석만 더한다

`bets` 는 혼합형이다. 접수가 쓰는 원본(`signature` · `nonce` · `deadline` · `amount`)은
**체인 로그로 재구축할 수 없다.** 지우면 사용자 요청이 사라진다. `point_transactions` ·
`users` 를 넣지 않은 것과 같은 이유라, 기존 ⚠️ 블록에 한 줄을 더한다.

---

## §4 검증

| # | 단계 | 확인 방법 |
|---|---|---|
| 1 | 파서가 `nonce` 를 정규형 10진 문자열로 낸다 | 유닛 — `"007"` · `"0x1f"` · 78자리 최대값 |
| 2 | 확정이 프로젝션 4종을 채운다 | 통합 — 실제 행의 네 컬럼 값 |
| 3 | 거절이 사유 코드를 적고 잔액을 복구한다 | 통합 — `failReason` 문자열 + `pointBalance` 정확한 값 |
| 4 | **거절을 두 번 처리해도 잔액이 한 번만 는다** | 통합 — 같은 로그로 두 번 `tick()` |
| 5 | 배치 부분 실패가 한 트랜잭션에서 갈린다 | 통합 — `rejectedScenario()` 그대로 |
| 6 | 어긋난 로그에 쓰지 않는다 | 유닛 — `update` 목이 호출되지 않는다 |
| 7 | 모르는 사유 번호에 던지지 않는다 | 유닛 |
| 8 | 이상 상황에서 던지지 않는다 | 유닛 — 전 경로 |
| 9 | **심은 위반이 잡힌다** | 각 장치를 하나씩 지워 보고 테스트가 깨지는 것을 확인 · 치환 전후를 출력해 변형이 실제로 적용됐는지 본다 |

9번은 `-257` 에서 배운 것을 반영한 것이다. 그때 삭제 스크립트가 주석만 지워서 측정 3~4건이
무효였다. **깨뜨려 보기 자체도 검증이 필요하다.**

MR 직전에 `pnpm lint` · `pnpm typecheck` 를 각각 한 번 돌린다.

---

## §5 하지 않을 것

- **베팅 접수 API를 만들지 않는다.** `-185`(조은진) 소관이다. 테스트는 `bets` 행을 직접 넣는다.
- **`EventSettled` · `Claimed` 를 건드리지 않는다.** `-194` · `-196` 소관이다.
- **릴레이어의 만료 처리를 만들지 않는다.** `-186` 소관이다. 이 티켓은 로그 근거 경로만 만든다.
- **`bets` 스키마를 바꾸지 않는다.** 아래 6-1 의 유니크 제약 논의를 포함해서.
- **`payoutAmount` · `claimedAt` · `claimTxHash` 를 채우지 않는다.** 수령 계열이다.

---

## §6 열린 질문 — **결정됨 (2026-09-02)**

세 건 모두 권장안으로 결정했다. **A-1 · B-1 · C-1.**

| # | 결정 | 즉시 한 일 |
|---|---|---|
| 6-1 | **A-1** — `findFirst`, 2건 이상이면 `warn` + 건너뜀. 스키마 안 건드림 | — |
| 6-2 | **B-1** — `-185`(조은진 님)에 지금 알린다 | ✅ [코멘트 남김](https://ssafy.atlassian.net/browse/S15P21A503-185?focusedCommentId=219098) |
| 6-3 | **C-1** — 실측으로 확인만 하고 별도 티켓 | 통합 테스트에서 측정 → 결과 문서 · 후속 티켓 |

아래는 결정에 이르기까지 검토한 선택지다. **판단 근거를 남기려고 지우지 않는다.**

### 6-1. `(walletAddress, nonce)` 에 유니크 제약이 없다

`bets` 의 유니크는 `[eventId, walletAddress]` 와 `[chainId, txHash, logIndex]` 둘뿐이다.
논스는 온체인에서 계정당 고유하지만(`isNonceUsed`) **DB 는 그것을 강제하지 않는다.**

- **A-1 (권장)** `findFirst` 로 찾고, 2건 이상이면 `warn` + 건너뛴다. 스키마를 건드리지
  않고, 중복이 생기면 드러난다. 다만 중복을 *막지는* 못한다.
- **A-2** 마이그레이션으로 `@@unique([walletAddress, nonce])` 를 추가한다. 근본적이지만
  **`-185` 의 영역인 스키마를 이 티켓이 바꾸게 된다.**

### 6-2. `nonce` 형식 규약을 `-185`(조은진 님)에게 지금 알릴지

이 핸들러는 `bets.nonce` 가 **앞자리 0 없는 10진 문자열**이라고 가정한다. `-185` 가
`0x` 표기나 앞자리 0 을 넣으면 **조회가 0건이 되는데 에러는 안 난다** — 확정도 거절도
조용히 일어나지 않고, 사용자 포인트는 깎인 채 남는다.

- **B-1 (권장)** 지금 `-185` 에 Jira 코멘트로 알린다. 아직 미착수라 지금이 가장 싸다.
- **B-2** MR 본문에만 적는다. `-184` 때 택한 방식이지만, 그건 이정태 님이 이미 진행
  중인 컨트랙트 얘기였고 이쪽은 미착수 티켓이라 사정이 다르다.

### 6-3. 🔴 replay 가 `bets` 때문에 깨질 것으로 보인다 — 이 티켓에서 다룰지

마이그레이션 실물을 확인했다.

```sql
ALTER TABLE "bets" ADD CONSTRAINT "bets_eventId_fkey"
  FOREIGN KEY ("eventId") REFERENCES "betting_events"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;
```

`resetProjections()` 는 `betting_events` 를 통째로 지운다. **`bets` 행이 하나라도 있으면
`RESTRICT` 에 걸려 replay 트랜잭션이 통째로 롤백된다.**

지금은 `bets` 를 만드는 코드가 없어서 드러나지 않는다. `-185` 가 머지되는 순간
**replay 가 동작하지 않게 된다.**

- **C-1 (권장)** 이 티켓에서 **실측으로 확인만 하고**(통합 테스트에서 bet 행을 넣고
  `replay.run()` 을 불러 본다) 결과 문서에 적고, 별도 티켓을 만든다. 고치는 방법이
  세 갈래(참조 무효화 / `bets` 도 재구축 대상에 포함 / `betting_events` 를 지우지 않고
  upsert 만) 이고, 어느 쪽이든 ADR-0002·0006 의 소유권 논의를 다시 열어야 한다.
- **C-2** 이 티켓에서 함께 고친다. 범위가 SP 3 을 넘고 계획서 §5 를 어긴다.
- **C-3** 지금은 건드리지 않고 보고만 한다. 가장 작지만 실측 없이 추정으로 남는다.

> **✅ 결정 완료.** 위 표대로 A-1 · B-1 · C-1 로 진행한다.

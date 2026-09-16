# S15P21A503-512 결과 · 재활용된 베팅이 낡은 좌표로 리오그 표식을 받는 문제 해소

| | |
|---|---|
| **티켓** | [S15P21A503-512](https://ssafy.atlassian.net/browse/S15P21A503-512) |
| **브랜치** | `bugfix/S15P21A503-512-recycled-bet-reorg-coords` (base `develop` = `9421b5d`) |
| **계획서** | [`docs/plan/backend/S15P21A503-512-recycled-bet-reorg-coords.md`](../../plan/backend/S15P21A503-512-recycled-bet-reorg-coords.md) |
| **한 줄 결과** | 🔴 **고칠 것이 없었다. 티켓이 서술한 상태는 만들어질 수 없다.** 대신 같은 자리에서 **진짜 결함 하나**를 찾았다 — 재조직된 `BetRejected` 는 영원히 표식을 남기지 못한다 |

---

## §0 요약 — 코드를 한 줄도 바꾸지 않았다

계획서는 `bets.service.ts` 의 재활용 UPDATE 에 좌표 4칸을 비우는 코드를 넣기로 했다.
**넣지 않았다.** 그 코드가 막으려는 상태가 **발생할 수 없기 때문**이다.

이 문서는 그 판단의 근거와, 조사 중에 드러난 별개의 결함을 남긴다.

---

## §1 티켓이 서술한 상태

> 재활용이 거절 흔적 중 `failReason` 은 비우지만 온체인 좌표 4종은 비우지 않는다. 그래서
> **온체인 거절로 좌표가 찍힌 행**이 재활용되면 옛 좌표를 그대로 든 `QUEUED` 행이 된다.

전제는 *"온체인 거절이 좌표를 찍는다"* 이다. **그렇지 않다.**

---

## §2 검증 — 세 단계로 확인했다

### 2-1. 거절 핸들러는 좌표를 쓰지 않는다

```ts
// be/src/indexer/handlers/bet.ts:255-261 — handleBetRejected
await tx.bet.update({
  where: { id: bet.id },
  data: {
    status: REJECTED,
    failReason: code ?? unknownReason(args.reason),
  },
});
```

좌표를 쓰는 곳은 **`handleBetPlaced` 하나뿐**이고, 거기서는 `CONFIRMED` 와 함께 쓴다.

```ts
// be/src/indexer/handlers/bet.ts:184-190 — handleBetPlaced
data: { status: CONFIRMED, ...coordinates, blockNumber: event.blockNumber },
```

### 2-2. 이력 전체에서 그런 적이 없다

`git log -S "status: REJECTED," -- be/src/indexer/handlers/bet.ts` 로 전 이력을 훑었다.
최초 구현(`ae07630`, S15P21A503-189)부터 지금까지 **거절 핸들러가 좌표를 쓴 적이 없다.**

*"예전에는 썼는데 어느 티켓이 지웠다"* 가 아니다. 처음부터 안 썼다.

### 2-3. `REJECTED` 를 쓰는 세 경로가 전부 `QUEUED` 행만 건드린다

| 쓰는 곳 | 대상 조건 | 좌표를 쓰나 |
|---|---|---|
| `indexer/handlers/bet.ts:259` | `status !== QUEUED` 면 경고 후 반환 | ✗ |
| `balance/ledger.ts:317` (`clawbackSoft`) | `where: { status: QUEUED, reservedSoft: { gt: 0 } }` | ✗ |
| `relayer.service.ts:827` (만료 거절) | `where: { status: 'QUEUED', batchId: null }` | ✗ |

**`QUEUED` 행에는 좌표가 없다** — 접수가 비워 두기 때문이다(`bets.service.ts` 의 신규
INSERT 주석: *"체인 컬럼 4종과 failReason 은 비워 둔다 — 인덱서가 소유한다"*).

### 2-4. 그래서 사슬이 끊긴다

```
접수 → QUEUED (좌표 없음)
  ├─ 온체인 확정  → CONFIRMED + 좌표     ← 재활용 대상이 아니다
  └─ 거절(3경로) → REJECTED  (좌표 없음) ← 재활용 대상이다
                      ↓
                   재활용 → QUEUED (좌표 여전히 없음)
```

재활용은 `where: { id, status: REJECTED }` 조건부 UPDATE 다. **대상은 항상 좌표가 없는
행이고**, `CONFIRMED` 행은 재활용되지 않는다. 티켓이 말한 *"옛 좌표를 그대로 든 `QUEUED`
행"* 은 **어느 경로로도 만들어지지 않는다.**

---

## §3 그래서 코드를 넣지 않았다

계획서 §3-1 의 4칸 비우기는 **일어날 수 없는 상태에 대한 방어**다.

CLAUDE.md §2-2 — *"일어날 수 없는 상황에 예외 처리를 넣지 않는다."*

넣으면 다음 사람이 그 코드를 보고 **"거절이 좌표를 찍는구나"** 라고 잘못 배운다. 없는
위험에 대한 방어 코드는 **없는 위험을 있는 것처럼 문서화한다.**

### 계획서의 §7 변경 대상 표는 실현되지 않았다

계획서는 `bets.service.ts` 수정과 `reorg-recycled-bet.e2e-spec.ts` 신설을 예정했다.
**둘 다 만들지 않았다.** 계획은 조사 전 판단이었고, 조사가 그것을 뒤집었다.

---

## §4 🔴 대신 찾은 것 — 재조직된 `BetRejected` 는 표식을 남기지 못한다

같은 코드를 읽다 **실재하는 결함**이 드러났다.

```ts
// reorg.service.ts:58-61
const FLAG_TARGET = { BetPlaced: 'BET_COORD', BetRejected: 'BET_COORD', … };

// reorg.service.ts:598-603 — findAffectedIds
if (target === 'BET_COORD') {
  const bet = await this.prisma.bet.findUnique({
    where: { chainId_txHash_logIndex: coord },   // ← 재조직된 이벤트의 좌표
  });
  return bet === null ? [] : [bet.id];
}
```

**어떤 베팅 행도 `BetRejected` 의 좌표를 갖고 있지 않다**(§2). 그래서 `BetRejected` 블록이
재조직되면 조회가 **항상 `null`** 이고, `flagRows` 가 0 을 돌려주며 이 경로로 빠진다.

```ts
// reorg.service.ts:548-552
if (ids.length === 0) {
  // 뒤집힌 이벤트를 반영한 줄이 없다. … 되돌릴 것도 없으므로 경보 없이 넘어간다.
  return 0;
}
```

### 왜 이것이 위험한가

거절이 뒤집혔다는 것은 **그 베팅이 실제로는 거절되지 않았을 수 있다**는 뜻이다. 그런데
DB 는 이미 `REJECTED` 로 바꾸고 예약을 풀었고, 사용자는 그 자리에 **다른 베팅을
재활용해 넣었을 수도** 있다. 사람이 봐야 하는 상황인데 **경보도 표식도 없다.**

`flagRows` 의 주석은 0건을 *"인덱서가 아직 안 읽었거나 핸들러가 건너뛴 경우"* 로
설명한다. **`BetRejected` 에서는 그 설명이 틀렸다** — 언제나 0건이다.

### 아무 테스트도 이것을 보지 않는다

- `be/test/reorg.integration-spec.ts` 의 베팅 시나리오는 **전부 `BetPlaced` + `CONFIRMED`**
- `be/src/reorg/reorg.service.spec.ts` 에 `BetRejected` 가 **한 번도 나오지 않는다**

`FLAG_TARGET.BetRejected` 는 **선언만 있고 효과가 없는 상태로 잠겨 있지도 않다.**

### 이 티켓에서 고치지 않은 이유

- 범위가 다르다 — 512 는 접수 도메인(`bets.service.ts`)을, 이것은 `reorg/` 를 고친다
- 처방이 자명하지 않다. 좌표로 못 찾으면 무엇으로 찾을 것인가는 설계 판단이다
  (`bets` 에 거절 좌표를 적을 것인가, `args` 의 `(bettor, nonce)` 로 찾을 것인가)

**별도 티켓으로 등록한다.**

---

## §5 검증 결과

| # | 확인한 것 | 결과 |
|---|---|---|
| ① | 거절 핸들러가 좌표를 쓰는가 | ✅ **쓰지 않는다** — 파일 직접 확인 |
| ② | 과거에 쓴 적이 있는가 | ✅ **없다** — `git log -S` 로 전 이력 확인 |
| ③ | `REJECTED` 를 쓰는 다른 경로가 좌표를 쓰는가 | ✅ **셋 다 쓰지 않는다** (§2-3 표) |
| ④ | 재활용 대상에 `CONFIRMED` 가 포함될 수 있는가 | ✅ **없다** — `where: { status: REJECTED }` |
| ⑤ | 회귀 | 코드 변경이 없으므로 대상 아님. 문서만 추가했다 |
| ⑥ | 린트·타입체크 | **실행 대상이 아니다** — `.md` 두 개만 바뀌었다 |

**이 티켓의 산출물은 코드가 아니라 §2 의 반증과 §4 의 발견이다.**

---

## §6 남은 위험

- 🔴 **§4 의 결함은 그대로 남아 있다.** 별도 티켓으로 올렸다. 그 전까지 재조직된
  `BetRejected` 는 조용히 지나간다.
- ⚠️ **근거는 전수 grep 이다.** §2 는 *"좌표를 쓰는 곳"* 과 *"`REJECTED` 를 쓰는 곳"* 을
  훑어 **두 집합이 안 겹친다**는 것을 보였다. 원시 SQL 경로도 확인했다 — `$executeRaw`·
  `$queryRaw`·`$executeRawUnsafe` 전체에서 `bets` 를 **쓰는** 문장은
  `balance/ledger.ts:520` 하나뿐이고 `reservedHard`·`reservedSoft` 두 칸만 건드린다.
  그래도 이것은 **정적 조사**다 — 좌표를 쓰는 경로가 새로 생기면 결론이 바뀐다.
- **재활용이 좌표를 비우지 않는다는 사실 자체는 문서화하지 않았다.** 지금은 그것이 문제를
  일으키지 않지만, 훗날 거절 경로가 좌표를 쓰게 되면 512 의 시나리오가 **그때 실재하게
  된다.** 그 변경을 하는 사람이 이 문서를 볼 보장은 없다.

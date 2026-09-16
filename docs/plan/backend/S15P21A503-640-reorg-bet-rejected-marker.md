# S15P21A503-640 · 재조직된 `BetRejected` 가 표식을 남기지 못하는 문제 해소

| | |
|---|---|
| **티켓** | [S15P21A503-640](https://ssafy.atlassian.net/browse/S15P21A503-640) |
| **제목** | [BE] 재조직된 `BetRejected` 가 표식을 남기지 못하는 문제 해소 |
| **브랜치** | `bugfix/S15P21A503-640-reorg-bet-rejected-marker` (base `develop`) |
| **담당** | 이예준 · SP 3 · Medium · `BE` · 에픽 [440](https://ssafy.atlassian.net/browse/S15P21A503-440) |
| **링크** | `relates to` [512](https://ssafy.atlassian.net/browse/S15P21A503-512) |
| **완료 기준** | ① 재조직된 `BetRejected` 가 해당 베팅에 `REORG_MANUAL_REVIEW:` 를 남긴다 ② 그 시나리오를 심은 테스트가 있고 수정을 되돌리면 실패한다 ③ reorg 스펙에 `BetRejected` 시나리오가 없다는 점도 해소한다 |

---

## 1. 무엇이 고장나 있나 — 착수 전 재확인

`reorg.service.ts` 는 `BetRejected` 를 `BET_COORD` 로 매핑하고, 좌표로 `bets` 를 찾는다.

```ts
// reorg.service.ts:58-61
const FLAG_TARGET = { BetPlaced: 'BET_COORD', BetRejected: 'BET_COORD', … };

// reorg.service.ts:598-603
const bet = await this.prisma.bet.findUnique({
  where: { chainId_txHash_logIndex: coord },
});
return bet === null ? [] : [bet.id];
```

**어떤 베팅 행도 `BetRejected` 의 좌표를 갖고 있지 않다.** 조회가 항상 `null` 이고
`flagRows` 가 0 을 돌려준 뒤 *"되돌릴 것도 없다"* 경로로 조용히 빠진다.

### 🔴 스키마가 심판이다 — 주석 둘이 서로 모순된다

```prisma
// schema.prisma — model Bet
// 프로젝션 공통 4종 — CONFIRMED 시 인덱서가 채운다
chainId  Int?   txHash String?  logIndex Int?  blockNumber BigInt?
```

```ts
// reorg.service.ts:59
// `bets` 가 확정·거절 시 좌표 3칸을 채운다 → 유니크 조인이 된다.
```

**스키마가 맞고 `reorg.service.ts:59` 가 틀렸다.** 512 가 `git log -S` 로 전 이력을 훑어
*"처음부터 안 썼다"* 를 확인했다. 어느 티켓이 지운 것이 아니다.

### 세 경로 중 실제로 문제되는 것은 하나뿐이다 (티켓 서술 정정)

티켓은 *"`REJECTED` 를 쓰는 세 경로 모두 좌표를 안 남긴다"* 고 적었다. 맞지만 **재조직과
관계있는 것은 하나뿐**이다.

| 경로 | 체인 로그가 있나 | 재조직될 수 있나 |
|---|---|---|
| `indexer/handlers/bet.ts` 온체인 거절 | ✅ `BetRejected` | ✅ **여기만** |
| `balance/ledger.ts` `clawbackSoft` | ❌ 서버 판단 | ❌ |
| `relayer.service.ts` 만료 거절 | ❌ 서버 판단 | ❌ |

**체인 로그가 없으면 재조직될 수도 없다.** 그래서 처방은 온체인 거절 경로만 보면 된다.

### 테스트가 한 건도 없다

`reorg.service.spec.ts` · `reorg.integration-spec.ts` 에서 `BetRejected` grep **0건**
(실측). 완료 기준 ③이 이것이다.

---

## 2. 🔴 처방 — 두 선택지, 그리고 둘 다에 공통으로 빠진 것

### 선택지 A — 거절 시에도 좌표를 쓴다

`handleBetRejected` 가 `...coordinates, blockNumber` 를 함께 쓰면 기존 `BET_COORD` 경로가
그대로 동작한다.

🔴 **그런데 이것은 512 가 닫은 버그를 되살린다.**

512 의 전제는 *"재활용된 베팅이 낡은 좌표로 리오그 표식을 받는다"* 였고, **성립하지 않은
이유가 정확히 "거절 행에 좌표가 없어서"** 였다. 좌표를 쓰기 시작하면 그 전제가 성립한다.

```ts
// bets.service.ts:626 — 거절 행 재활용
await tx.bet.updateManyAndReturn({
  where: { id: existing.id, status: REJECTED },
  data: { optionIndex, amount, status: QUEUED, signature, nonce, deadline,
          failReason: null, reservedSoft: 0, reservedHard: 0, batchId: null,
          createdAt: new Date() },
  //     ↑ 좌표 4칸이 없다. 지금은 애초에 비어 있어서 문제가 안 될 뿐이다
});
```

A 로 가려면 **재활용도 좌표 4칸을 비워야 한다** — `modules/bets` 를 함께 고친다는 뜻이고,
빠뜨리면 **엉뚱한(새) 베팅에 표식이 붙는다.**

그리고 스키마의 *"CONFIRMED 시 채운다"* 계약이 바뀌므로 좌표를 읽는 곳을 전수 확인해야
한다 — `claims.service.ts:86` 처럼 **사용자에게 나가는 응답**이 섞여 있다.

### 선택지 B — `chain_events.args` 의 `(bettor, nonce)` 로 찾는다 (권고)

```prisma
model ChainEvent { … eventName String   args Json   … }
```

**args 가 이미 저장돼 있다.** 그리고 파서도 이미 있다.

```ts
// indexer/handlers/args.ts:213
export function parseBetRejected(args: Record<string, unknown>):
  ParseResult<{ bettor: string; nonce: string; reason: number }>
```

`reorg.service.ts:505` 가 지금 `eventName, txHash, logIndex` 만 select 하므로 `args` 를
더하고, `BetRejected` 전용 갈래에서 `(walletAddress, nonce)` 로 찾는다.

| | A | **B (권고)** |
|---|---|---|
| 512 버그 부활 | 🔴 **되살린다** (재활용도 함께 고쳐야) | ✅ 없다 — 좌표를 안 쓴다 |
| 건드리는 모듈 | `indexer/` + `modules/bets/` | `reorg/` 하나 |
| 스키마 계약 | 🔴 *"CONFIRMED 시 채운다"* 가 깨진다 | ✅ 그대로 |
| 과거 거절 행 | ❌ 앞으로 생기는 것만 | ✅ 이미 있는 행도 찾는다 |
| 깨는 것 | 스키마 주석 | `reorg.service.ts:585` 의 *"셋 다 args 를 파싱하지 않는다"* |

**B 를 권고한다.** 되돌리기 어려운 쪽(원장에 잘못된 표식)을 만들지 않고, 변경이 한 모듈에
갇힌다. B 가 깨는 것은 **주석 한 줄의 설명**이지 데이터 계약이 아니다.

⚠️ B 는 `reorg/` 가 `indexer/handlers/args.ts` 를 import 한다. `depcruise` 규칙 넷 중
`modules-cannot-touch-indexer` 는 `^src/modules/` 에서만 걸리므로 `reorg/ → indexer/` 는
**통과한다**(`modules/point-transactions/charge-fail-reason.ts` 가 이미 `reorg/` 를
import 하는 것과 같은 성질). 파서를 복제하는 것보다 낫다 — 복제하면 ABI 가 바뀔 때 한쪽만
고쳐진다.

### 🔴 2-3. 두 선택지 **모두**에 빠진 것 — 재활용된 경우엔 찍을 자리가 없다

완료 기준 ①은 *"해당 베팅에 표식을 남긴다"* 다. **그런데 티켓이 말한 위험 시나리오에는
표식을 찍을 행이 없다.**

```
거절 → REJECTED → 사용자가 그 자리를 재활용 → 다른 베팅(QUEUED)
                                                ↑ 여기에 표식을 찍으면 틀렸다 (= 512)
```

- **A**: 재활용 행에 낡은 좌표가 남아 **엉뚱한 베팅에 표식** (= 512 의 버그)
- **A + 좌표 지우기**: 조회 0건 → 지금과 같은 **조용한 통과**
- **B**: 재활용은 `nonce` 를 바꾸므로 조회 0건 → **조용한 통과**

즉 **셋 다 위험한 경우를 놓친다.** 표식은 *"이 베팅을 보라"* 인데, 그 베팅은 이미 없다.

그래서 **찾지 못했을 때 경보를 남기는 것**을 함께 넣는다. `flagRows` 의 0건 침묵은
*"인덱서가 아직 안 읽었다"* 를 전제로 한 것이고, `BetRejected` 에서는 그 전제가 다르다 —
**args 로 찾았는데 없다면 행이 사라졌거나 재활용됐다는 뜻**이고 그것이 정확히 사람을
불러야 하는 상황이다.

⚠️ **완료 기준을 넓히는 것이므로 여기 적고 보고한다.** 기준 ①만 충족하면 *"가장 위험한
경우에는 여전히 아무 일도 안 일어나는"* 상태로 티켓이 닫힌다.

---

## 2-4. 🔴 착수 직전 재분석에서 보강한 넷

계획서를 다시 읽고 가정을 하나씩 코드로 확인했다. **넷이 보강됐다.**

### ① `flagRows` 의 반환을 바꿔야 한다 — 안 그러면 경보 수가 틀린다

`result.alerts` 는 장식이 아니다. **스케줄러가 찍는다.**

```ts
// reorg.scheduler.ts:94
`수동확인표시=${r.flagged} 경보=${r.alerts}`
```

그런데 지금 구조는 **표식을 남겼을 때만** 경보로 센다.

```ts
// flagOtherDomains
const flagged = await this.flagRows(block, event, target);
result.flagged += flagged;
if (flagged > 0) result.alerts += 1;   // ← 0건이면 경보로 안 센다
```

§2-3 의 경보는 **정확히 0건일 때** 난다. `number` 를 그대로 두면 **로그는 나가는데 집계에는
안 잡혀** 스케줄러가 `경보=0` 을 찍는다. 반환을 `{ flagged, alerted }` 로 바꾼다.

### ② `ReorgedEvent` 에 `args` 를 **필수**로 더한다

스키마가 `args Json` 이라 **널 불가**다. 선택 필드로 두면 없을 때 분기를 만들게 되는데 그
분기는 도달하지 않는다 — *"일어날 수 없는 상황에 예외 처리를 넣지 않는다"*(CLAUDE.md §2-2).
`select` 에 항상 넣고 타입도 필수로 한다.

### ③ 🔴 `reorg/ → indexer/` 는 **이 저장소의 첫 간선**이다

계획서는 *"`modules/ → reorg/` 와 같은 성질"* 이라고만 적었다. 실측하니 **`reorg/` 가
`indexer/` 를 import 하는 곳이 지금 한 곳도 없다.** 규칙에 안 걸리는 것과 전례가 있는 것은
다르므로, `depcruise` 를 **구현 직후 바로** 돌려 확인한다(검증 ⑦을 앞으로 당긴다).

무게는 문제없다 — `indexer/handlers/args.ts` 의 import 는 `ethers` 의 `getAddress` 하나뿐이다.

### ④ 주소 대소문자가 맞는 근거를 확보했다

`(walletAddress, nonce)` 조회는 **표기가 한 칸만 달라도 조용히 0건**이 된다. 근거는 이것이다.

```ts
// indexer/handlers/args.ts:52-62 — address()
return getAddress(value).toLowerCase();
```

`handleBetRejected` 가 **이미 그 값으로** `findBet(tx, args.bettor, args.nonce)` 를 돌려
행을 찾는다. 즉 같은 파서를 쓰면 표기가 어긋날 수 없다. **파서를 복제하지 않고 재사용하는
이유가 DRY 가 아니라 이것이다.**

---

## 3. 무엇을 할 것인가 (B 기준)

| 파일 | 변경 |
|---|---|
| `be/src/reorg/reorg.service.ts` | `FLAG_TARGET.BetRejected` → 새 갈래 `BET_ARGS`. `flagOtherDomains` 의 select 에 `args` 추가(§2-4 ②). `findAffectedIds` 에 `(walletAddress, nonce)` 조회. **`flagRows` 반환을 `{ flagged, alerted }` 로**(§2-4 ①). 0건일 때 `BET_ARGS` 만 경보 |
| `be/src/reorg/reorg.service.ts` (주석) | :59 의 *"확정·거절 시 채운다"* 를 사실대로. :585 의 *"셋 다 args 를 파싱하지 않는다"* 갱신 |
| `be/src/reorg/reorg.service.spec.ts` | `BetRejected` 단위 시나리오 — 표식 · 재활용(0건) 경보 · 모호(2행) |
| `be/test/reorg.integration-spec.ts` | `BetRejected` 통합 시나리오 1건 |

### 모호한 경우를 어떻게 다루나

`(walletAddress, nonce)` 는 **유니크가 아니다** — `findBet` 이 `take: 2` 로 읽고
`'ambiguous'` 를 돌려주는 것이 근거다. 같은 판단을 따른다: **2건 이상이면 표식을 찍지 않고
경보만 남긴다.** 어느 쪽인지 모르는 채 찍으면 틀린 행을 건드린다.

---

## 4. 검증

| 단계 | 확인 방법 |
|---|---|
| ① 🔴 **표식이 실제로 붙는가** | `BetRejected` 를 재조직시켜 그 베팅의 `failReason` 이 `REORG_MANUAL_REVIEW:` 로 시작하는지 (통합) |
| ② 🔴 **변이** | 고친 부분을 되돌리면 ①이 **실패**해야 한다. 완료 기준 ②가 이것을 명시한다 |
| ③ 🔴 **재활용 경보** | 거절 → 재활용 → 그 거절을 재조직 → **표식 없음 + 경보 있음.** 새 베팅이 안 더러워지는 것을 함께 단정 |
| ④ 모호 | 같은 `(지갑, 논스)` 2행 → 표식 없음 + 경보 |
| ⑤ 다른 도메인 회귀 | `BetPlaced`·`Claimed`·`Withdrawn` 경로가 그대로 — 기존 reorg 스펙 건수 불변 |
| ⑥ 불변식 | 통합 스펙의 `expectInvariantsForAllUsers` 가 계속 통과 (표식은 잔액을 안 건드린다) |
| ⑦ 경계 | `depcruise` — `reorg/ → indexer/` 가 통과하는지 실측 |
| ⑧ 린트·타입체크 | MR 직전 1회 |

**③이 가장 중요하다.** ①은 *"되던 것을 되게 했다"* 이고, ③만이 **512 를 되살리지
않았다**를 말한다.

---

## 5. 하지 않을 것

- **A 를 병행하지 않는다.** 좌표의 뜻을 바꾸는 것은 별도 결정이고, 하려면 재활용·응답
  노출까지 함께 봐야 한다
- **`clawbackSoft`·만료 거절 경로에 좌표를 넣기** — 체인 로그가 없어 재조직 대상이 아니다
- **`flagRows` 의 0건 침묵을 전면 변경** — `BetRejected` 갈래에서만 경보로 바꾼다. 다른
  도메인은 *"인덱서가 아직 안 읽었다"* 가 실제로 흔하다
- **자동 되돌림** — 431 이 *"자동 되돌림을 만들지 않는다"* 를 결정했고 그 근거가 유효하다.
  이 티켓은 **표식과 경보**까지다

---

## 6. 🔴 열린 질문 — 착수 전에 답이 필요하다

### Q1. A 와 B 중 무엇으로 가는가

**권고는 B** 다(§2). A 를 고르면 `modules/bets` 재활용도 함께 고쳐야 하고, 빠뜨리면 512 의
버그가 실재하게 된다.

### Q2. §2-3 의 경보를 이 티켓에 포함하는가

**권고는 포함**이다. 완료 기준 ①만 채우면 **가장 위험한 경우(재활용)에는 여전히 아무 일도
일어나지 않는다.** 다만 이것은 기준을 넓히는 것이라 확인을 받고 싶다.

포함하지 않으면 별도 티켓이 필요하고, 그 사이 동안은 *"고쳤다고 적혀 있는데 위험한 경우는
그대로"* 인 상태가 된다.

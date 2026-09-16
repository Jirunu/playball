# S15P21A503-640 결과 · 재조직된 `BetRejected` 가 표식을 남기지 못하는 문제 해소

| | |
|---|---|
| **티켓** | [S15P21A503-640](https://ssafy.atlassian.net/browse/S15P21A503-640) |
| **브랜치** | `bugfix/S15P21A503-640-reorg-bet-rejected-marker` |
| **계획서** | [`docs/plan/backend/S15P21A503-640-reorg-bet-rejected-marker.md`](../../plan/backend/S15P21A503-640-reorg-bet-rejected-marker.md) |
| **한 줄 결과** | 좌표 대신 **인수**로 찾는다. 그리고 **가장 위험한 경우엔 찍을 자리가 없다**는 것을 알아내 경보를 함께 넣었다 |

---

## §0 이 문서에 계속 나오는 것

- **재조직(reorg)** — 체인이 이미 확정한 것처럼 보이던 블록을 버리고 다른 블록으로
  갈아타는 일. 그 블록의 로그를 보고 DB 에 쓴 것이 **근거를 잃는다.**
- **표식(marker)** — `failReason` 앞에 붙이는 `REORG_MANUAL_REVIEW:`. 상태·잔액은 한 칸도
  안 건드리고 *"사람이 봐야 한다"* 만 남긴다 (S15P21A503-431 의 규칙).
- **좌표** — `(chainId, txHash, logIndex)`. 어느 체인 로그가 이 행을 만들었는지.
- **`BetRejected`** — 컨트랙트가 베팅을 거절할 때 내는 로그. 인덱서가 그것을 보고
  `bets.status` 를 `REJECTED` 로 바꾼다.

---

## §1 구조

```
be/src/reorg/reorg.service.ts
├── FLAG_TARGET.BetRejected      'BET_COORD' → 'BET_ARGS'      ★ 고장의 핵심
├── ReorgedEvent                 + args (Prisma.JsonValue)
├── FlagOutcome                  ★ 새 타입 { flagged, alerted }
├── asArgsRecord()               ★ Json → 파서가 받는 모양
├── findRejectedBetIds()         ★ (bettor, nonce) 로 찾는다
├── flagRows()                   반환 number → FlagOutcome · 0건 경보 갈래
└── flagOtherDomains()           select 에 args · alerted 로 경보 집계

be/src/reorg/reorg.service.spec.ts      + BetRejected 6건
be/test/reorg.integration-spec.ts       + BetRejected 2건 · putEvent 에 args
```

**`indexer/`·`modules/` 는 한 줄도 안 바꿨다.** 변경이 `reorg/` 안에 갇힌 것이 선택지 B 를
고른 이유다.

---

## §2 무엇이 고장나 있었나 — 주석 둘이 서로 모순됐다

```ts
// reorg.service.ts:59 (고치기 전)
// `bets` 가 확정·거절 시 좌표 3칸을 채운다 → 유니크 조인이 된다.
BetRejected: 'BET_COORD',
```

```prisma
// schema.prisma — model Bet
// 프로젝션 공통 4종 — CONFIRMED 시 인덱서가 채운다
chainId  Int?   txHash String?  logIndex Int?  blockNumber BigInt?
```

**스키마가 맞다.** `handleBetRejected` 는 `status` 와 `failReason` 만 쓴다. 512 가
`git log -S` 로 전 이력을 훑어 *"처음부터 안 썼다"* 를 확인했다 — 어느 티켓이 지운 것이
아니다.

그래서 조회가 **언제나 `null`** 이고, `flagRows` 가 0 을 돌려준 뒤 *"되돌릴 것도 없다"* 로
빠졌다. **선언만 있고 효과가 없었고, 테스트가 없어 아무도 몰랐다.**

### 티켓 서술을 한 군데 정정한다

티켓은 *"`REJECTED` 를 쓰는 세 경로 모두 좌표를 안 남긴다"* 고 적었다. 맞지만 **재조직과
관계있는 것은 하나뿐**이다.

| 경로 | 체인 로그 | 재조직될 수 있나 |
|---|---|---|
| `indexer/handlers/bet.ts` 온체인 거절 | ✅ `BetRejected` | ✅ **여기만** |
| `balance/ledger.ts` `clawbackSoft` | ❌ | ❌ |
| `relayer.service.ts` 만료 거절 | ❌ | ❌ |

체인 로그가 없으면 재조직될 수도 없다. 처방은 한 경로만 보면 된다.

---

## §3 왜 좌표가 아니라 인수인가 — 512 를 되살리지 않으려고

좌절 핸들러가 좌표를 쓰게 고치는 길(계획서의 선택지 A)도 있었다. **택하지 않았다.**

```ts
// bets.service.ts:626 — 거절 행 재활용
data: { optionIndex, amount, status: QUEUED, signature, nonce, deadline,
        failReason: null, reservedSoft: 0, reservedHard: 0, batchId: null,
        createdAt: new Date() },
//     ↑ 좌표 4칸이 없다
```

거절된 행은 사용자가 다시 베팅하면 **재활용된다.** 재활용은 좌표를 안 지운다 — 지금은
애초에 비어 있어서 문제가 안 될 뿐이다.

🔴 **좌표를 쓰기 시작하면 그 전제가 성립한다.** 새 베팅이 낡은 좌표를 물려받아 **엉뚱한
행에 표식이 붙는다** — S15P21A503-512 가 *"거절 행에 좌표가 없어서"* 성립하지 않는다고
닫은 바로 그 문제다.

| | A (좌표) | **B (인수) — 선택** |
|---|---|---|
| 512 버그 | 🔴 되살린다 | ✅ 없다 |
| 건드리는 모듈 | `indexer/` + `modules/bets/` | `reorg/` 하나 |
| 스키마 계약 | 🔴 깨진다 | ✅ 그대로 |
| 과거 거절 행 | ❌ | ✅ 찾는다 |

### 🔴 파서를 재사용한 이유는 DRY 가 아니다

```ts
// indexer/handlers/args.ts:52-62 — address()
return getAddress(value).toLowerCase();
```

`(walletAddress, nonce)` 조회는 **표기가 한 칸만 달라도 조용히 0건**이 된다. 실패가 예외가
아니라 *"없음"* 으로 나오므로 아무도 모른다. `handleBetRejected` 가 **이미 그 값으로** 행을
찾고 있으니, 같은 파서를 쓰면 어긋날 수 없다. 복제하면 언젠가 한쪽만 고쳐진다.

⚠️ **`reorg/ → indexer/` 는 이 저장소의 첫 간선이다** (실측: 기존 0건). `depcruise` 로
확인했다 — `modules-cannot-touch-indexer` 는 `^src/modules/` 에서만 걸린다.

---

## §4 🔴 완료 기준을 하나 넓혔다 — 가장 위험한 경우엔 찍을 자리가 없다

완료 기준 ①은 *"해당 베팅에 표식을 남긴다"* 다. **그런데 티켓이 서술한 위험 시나리오에는
표식을 찍을 행이 없다.**

```
거절 → REJECTED → 사용자가 재활용 → 다른 베팅(QUEUED)
                                     ↑ 여기 찍으면 틀렸다 (= 512)
```

재활용은 **논스를 갈아 끼우므로** 옛 논스로는 안 찾힌다. A 를 골랐어도(좌표를 지웠다면)
마찬가지로 0건이다. **세 길 모두 이 경우를 놓친다.**

그래서 **못 찾았을 때 경보를 남긴다.** `flagRows` 의 0건 침묵은 *"인덱서가 아직 안
읽었다"* 를 전제로 한 것이고, 거절 갈래에서는 그 전제가 다르다 — **인수로 찾았는데 없다면
행이 사라졌거나 재활용됐다는 뜻**이고 그것이 정확히 사람을 부를 상황이다.

### 그래서 `flagRows` 의 반환을 바꿔야 했다

```ts
// 고치기 전 — 표식을 남겼을 때만 경보로 셌다
const flagged = await this.flagRows(block, event, target);
if (flagged > 0) result.alerts += 1;
```

**0건 경보는 이 셈법에 안 잡힌다.** 로그는 나가는데 스케줄러가 찍는 집계
(`reorg.scheduler.ts:94` 의 `경보=${r.alerts}`)가 0 이 된다. `{ flagged, alerted }` 로
나눴다.

⚠️ **기준을 넓힌 것이므로 착수 전에 보고하고 승인받았다.**

---

## §5 검증 결과

| # | 확인한 것 | 결과 |
|---|---|---|
| ① 🔴 **표식이 붙는가** (단위·통합) | `failReason` 이 `REORG_MANUAL_REVIEW:` 로 시작 | ✅ |
| ② 🔴 **변이 — `BET_COORD` 로 되돌리면** | 완료 기준 ②가 명시한 것 | ✅ 단위: 표식이 `""` · 통합: `failReason` 이 **`null`** |
| ③ 🔴 **변이 — 0건 경보를 지우면** | 재활용·모호·파싱실패 | ✅ **3건이 조용해진다** |
| ④ 🔴 **재활용된 새 베팅을 안 더럽힌다** | 통합 — 논스를 갈고 재조직 | ✅ `failReason` 이 `null` · `status` `QUEUED` 유지 · `alerts` 는 2 |
| ⑤ 좌표를 안 쓴다 | `betFindUnique` 미호출 · `(지갑, 논스)` 로 조회 | ✅ |
| ⑥ 모호(2행) | 찍지 않고 경보만 | ✅ |
| ⑦ 인수 파싱 실패 | 던지지 않고 경보만 | ✅ (던지면 그 블록의 나머지 처방까지 멈춘다) |
| ⑧ 잔액 불변 | `executeRaw` 미호출 · 통합에서 잔액 대조 | ✅ 431 의 규칙 그대로 |
| ⑨ reorg 스펙 | 단위 24 · 통합 12 | ✅ (`BetRejected` 단위 6 · 통합 2 신설 — 완료 기준 ③) |
| ⑩ 회귀 (단위) | `pnpm --filter be test` | ✅ **66 suites / 1,350 passed** |
| ⑪ 🔴 경계 | `pnpm depcruise` | ✅ 위반 0 (347 modules) — **첫 `reorg/ → indexer/` 간선 통과** |
| ⑫ 타입체크 | `tsc --noEmit` | ✅ |
| ⑬ e2e 전체 | §7 | ⚠️ **이 변경 이전부터 깨져 있다** |

### 🔴 ②가 완료 기준 ②다

*"수정을 되돌리면 그 테스트가 실패한다"* — 되돌리니 **고치기 전 동작이 그대로 재현됐다.**
단위는 빈 문자열, 통합은 `failReason: null`. 즉 이 스펙들은 *"되던 것을 다시 확인"* 이
아니라 **없던 것을 새로 잡는다.**

### ④가 512 를 되살리지 않았다는 증거다

①③은 *"이제 표식이 붙는다"* 이고, ④만이 **엉뚱한 행에 안 붙는다**를 말한다. 좌표 방식을
골랐다면 이 테스트가 깨졌을 것이다 — 그래서 이것이 설계 선택의 회귀 그물이다.

### 스펙을 쓰다 알게 된 것 둘

- **체인 인수의 수치는 JSON 에 문자열로 들어간다.** `reason: 1` 로 심었더니 파서가
  *"reason 가 문자열이 아니다: number"* 로 거절했다. 실패한 것은 구현이 아니라 **내
  스펙**이었다.
- **뒤집힌 블록은 그 자체로 경보 1건을 낸다** (`reorg.service.ts:207`). 그래서 단정에
  `BLOCK_ALERT` 상수를 두고 더해 센다 — 빼고 쓰면 **기준선을 내 경보로 착각**한다.

---

## §6 🔴 작업이 한 번 날아갔다 — 절차를 바꿨다

`develop` 기준선을 재려고 `git stash` 로 변경을 잠시 치웠는데, 되돌리는 사이 **작업 트리가
다른 작업(649)으로 교체되면서 미커밋 변경이 사라졌다.**

```
git fsck --dangling → f945234 "WIP on bugfix/S15P21A503-640-…"
  be/src/reorg/reorg.service.spec.ts | 172 ++
  be/src/reorg/reorg.service.ts      | 161 ++
  be/test/reorg.integration-spec.ts  |  75 ++
```

그 커밋에서 **내 3개 파일만** 꺼내 복원했고, 다른 사람의 변경 7개가 그대로인 것을 확인한
뒤 진행했다.

**절차를 바꾼다 — 검증 실험 전에 먼저 커밋한다.** 이 저장소는 여러 작업이 동시에 돌고
작업 트리가 밖에서 바뀐다. `stash` 로 기준선을 재는 것은 그 환경에서 안전하지 않다.

---

## §7 아직 안 한 것 / 남은 위험

### 🔴 `develop` 의 e2e 전체 실행이 이미 깨져 있다 — 이 변경과 무관하다

전체 실행에서 7개 suite 가 실패했다. **제 변경을 의심해 치우고 재측정했다.**

| | Test Suites | Tests |
|---|---|---|
| 깨끗한 `develop` | **7 failed** / 39 passed | **48 failed** / 831 passed |
| 이 브랜치 | 6 failed / 40 passed | 41 failed / 840 passed |

`replay` · `bet-placement` · `admin-create-event` · `claim` · `reorg` ·
`charge-consistency` · `event-created` 가 **전체 실행에서만** 깨지고 **단독 실행은 전부
통과**한다(`charge-consistency` 8/8, `reorg.integration` 12/12 실측). 공유 테스트 DB
교차 간섭 신호이고, 최근 머지된 648·621·649 쪽을 봐야 한다. **별도 티켓이 필요하다.**

⚠️ **그래서 이 브랜치의 e2e 는 전체 초록을 보여 주지 못한다.** 대신 `reorg.integration`
단독 12/12 와 단위 1,350 으로 갈음했다. 숨기지 않고 적는다.

### 그 밖

- **`args` 가 배열·원시값이면 빈 객체로 넘긴다** (`asArgsRecord`). 파서가 *"키가 없다"* 로
  실패하고 경보가 난다. 여기서 던지면 그 블록의 나머지 도메인 처방까지 멈춘다.
- **`(지갑, 논스)` 가 둘 이상이면 아무것도 안 찍는다.** `handleBetRejected` 의 `findBet` 과
  같은 판단이다. 어느 쪽인지 모르는 채 찍으면 틀린 행을 건드린다.
- **자동 되돌림은 여전히 없다.** 431 의 결정이고 이 티켓은 표식과 경보까지다.
- **`reorg/ → indexer/` 간선이 생겼다.** 규칙은 통과하지만 **전례가 없던 방향**이다.
  파서만 가져오는 읽기 전용 의존이고 ADR-0002(*"쓰기 주체는 인덱서뿐"*)와 충돌하지
  않는다. 다만 다음 사람이 이 간선을 근거로 더 무거운 것을 끌어오지 않도록
  `findRejectedBetIds` 주석에 이유를 적었다.

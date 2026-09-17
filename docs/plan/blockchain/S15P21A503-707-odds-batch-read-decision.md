# [S15P21A503-707] 배당률 묶음 조회 수단 도입 검토 — 계획서

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-707](https://ssafy.atlassian.net/browse/S15P21A503-707) |
| 제목 | [블록체인] 배당률 묶음 조회 수단 도입 검토 (previewOddsMany 또는 Multicall3) |
| 상위 에픽 | [S15P21A503-440](https://ssafy.atlassian.net/browse/S15P21A503-440) `[DEV-BE] 백엔드 전수 감사 결함 수정` |
| 브랜치 | `docs/S15P21A503-707-odds-batch-read-decision` (`develop` 기준 `c82a595f`) |
| 담당 | 이정태 (티켓 담당자) |
| 우선순위 | Low |
| 근거 문서 | [`raw/CHN-clients-chain.md`](../../result/backend/raw/CHN-clients-chain.md) `CHN-10` · [`S15P21A503-641 결과`](../../result/backend/S15P21A503-641-odds-rpc-batch.md) §5-1 |
| 관련 티켓 | [S15P21A503-641](https://ssafy.atlassian.net/browse/S15P21A503-641)(상한 도입, 완료) · [S15P21A503-606](https://ssafy.atlassian.net/browse/S15P21A503-606)(재배포 방침, 해야 할 일) · [S15P21A503-557](https://ssafy.atlassian.net/browse/S15P21A503-557)(`sweepRake`, 완료) |

**완료 기준(티켓 원문)**

1. 묶음 조회를 도입할지 말지 **근거와 함께 결정하고 문서로 남긴다**
2. 도입한다면 한 페이지의 배당률 조회가 **eth_call 몇 건으로 줄어드는지 수치로** 제시한다
3. 하지 않기로 하면 `ODDS_MAX_CALLS` 로 유계인 **현 상태를 유지하는 근거**를 남긴다

> 이 티켓은 **결정과 기록**이 산출물이다. 세 갈래 모두 완료 기준을 채울 수 있고,
> 어느 쪽이든 `.sol` 과 `be/src` 를 이 티켓에서 고칠지는 §7 의 답에 달려 있다.

---

## 1. 왜 이 작업이 필요한가

[S15P21A503-641](https://ssafy.atlassian.net/browse/S15P21A503-641) 이 배당률 조회의 **총
eth_call 수에 상한**(`ODDS_MAX_CALLS`, 기본 200)을 뒀다. 무계였던 것이 유계가 됐지만
**콜 수 자체는 1건도 줄지 않았다** — 그 결과 문서가 §5-1 에 `🔴 증상을 유계로 만들었을 뿐`
이라고 스스로 적었고, 그 잔여 위험을 넘긴 자리가 이 티켓이다.

감사 `CHN-10` 은 두 갈래를 제시하면서 2안(포트에 묶음 조회 추가)에 대해
*"컨트랙트에 묶음 view 가 없어 어댑터가 여전히 N콜을 한다 — 모양만 바뀌고 실익이 없다"* 고
적었다. **즉 실익을 내려면 체인 쪽 수단이 먼저 있어야 한다**는 것이 이 티켓이 서 있는 자리다.

문제는 그 "체인 쪽 수단" 두 후보의 **비용 차이가 압도적으로 크다**는 것이다. 한쪽은 재배포를
요구하고, 재배포는 이 프로젝트에서 **모든 사용자 잔액이 0 이 되는 사건**이다(§3-3).
그래서 이 티켓은 *"묶음 조회가 좋은가"* 가 아니라 **"지금 무엇을 지불할 가치가 있는가"** 를
정하는 티켓이다.

---

## 2. 현재 상태 — 확인한 사실

### 2-1. 실제로 나가는 콜 수는 티켓·감사가 가정한 것보다 **훨씬 적다**

감사와 641 이 모두 *"최대 페이지"* 기준으로 말했는데, **화면이 그 크기를 요청하지 않는다.**

| 경로 | 요청 size | 선택지 | eth_call | 근거 |
|---|---|---|---|---|
| 공개 목록 (실사용) | **8** | 2 | **16** + `eth_blockNumber` 1 = **17** | [`publicBettingEventsApi.ts:26`](../../../fe/src/features/betting-events/api/publicBettingEventsApi.ts) `PUBLIC_PAGE_SIZE = 8` |
| 관리자 목록 | 20 | 2 | 40 + 1 = **41** | [`AdminEventList.tsx:16`](../../../fe/src/features/betting-events/components/AdminEventList.tsx) `PAGE_SIZE = 20` |
| API 최대 페이지 | 100 | 2 | 200 + 1 = **201** | [`list-betting-events.query.dto.ts:27`](../../../be/src/modules/betting-events/dto/list-betting-events.query.dto.ts) `MAX_SIZE = 100` |
| DTO 가 허용하는 최악 | 100 | 255 | 25,500 → **상한 200 에서 차단** | `@ArrayMaxSize(255)` · `ODDS_MAX_CALLS` |

> ⚠️ `publicBettingEventsAdapter.ts:75` 의 `size: 100` 은 **목업 어댑터 전용**이다
> (상세 화면이 목록 목업을 원본으로 삼는 자리). http 경로에는 영향이 없다.

**실사용 17콜은 ethers 기본 배치(`batchMaxCount: 100`) 안에 들어가 POST 한 번으로 나간다.**
즉 오늘 이 문제는 **화면에 보이는 증상이 없다.** 641 이 상한을 넘겨 배당을 비운 사례도 아직
없다(공개 목록이 8건이라 상한의 8.5% 만 쓴다).

### 2-2. 지금 콜 수가 늘어나는 경로는 둘뿐

1. **선택지가 3개 이상인 이벤트** — KBO 승/패는 2개로 고정이고, 무승부는
   [ADR-0012](../../adr/0012-rake-sweep.md) §결정 5 가 **선택지가 아니라 예약 번호
   `_NO_WINNER`(255)** 로 표현하기로 이미 정했다. **KBO 경로에서 선택지가 늘 이유가 없다.**
2. **페이지 크기를 키우는 화면 변경** — `PUBLIC_PAGE_SIZE` 를 8 → 100 으로 올리면 201콜.

두 경로 모두 **아직 존재하지 않고**, 둘 다 코드 변경을 동반하므로 조용히 발생하지 않는다.

### 2-3. 컨트랙트 쪽

`previewOdds(uint256,uint8)` 는 [`PredictionMarket.sol:1188`](../../../contracts/contracts/PredictionMarket.sol)
에 있고 **단건 전용**이다. 묶음 view 는 없다.

ABI 표면은 [`contracts/test/PredictionMarket.ts:359`](../../../contracts/test/PredictionMarket.ts)
가 *"external 함수는 계획한 12개뿐이다"* 로 잠가 두었다. 늘리면 그 테스트가 먼저 깨진다 —
**의도된 잠금이므로 우회 대상이 아니라 결정 대상이다.**

### 2-4. 🔴 배포된 컨트랙트는 이미 소스보다 한 함수 뒤처져 있다

```text
Amoy(80002) 배포 ABI  admin cancel claimFor createEvent isNonceUsed placeBetBatch
                      previewOdds relayer settle token withdrawFor          (11개)
저장소 소스 ABI       … + sweepRake                                          (12개)
```

`sweepRake`(S15P21A503-557 · ADR-0012)가 **소스에는 있고 체인에는 없다.** 그 ADR 이
*"Amoy 재배포는 `-606` 대기"* 라고 적어 두었고, [S15P21A503-606](https://ssafy.atlassian.net/browse/S15P21A503-606)
은 **아직 `해야 할 일`** 이다.

---

## 3. 후보 세 갈래

### 3-1. (A) 컨트랙트에 `previewOddsMany` 추가

```solidity
function previewOddsMany(uint256[] calldata eventIds, uint8[] calldata optionIndexes)
    external view returns (bool[] memory, uint256[] memory, uint256[] memory);
```

| | |
|---|---|
| 콜 수 | 한 페이지 **1건** (+ `eth_blockNumber` 1 = 2건) |
| 장점 | 배당 산정 논리가 한 컨트랙트 안에 남는다. 외부 의존이 없다 |
| 비용 | **재배포** — §3-3 |
| 부수 | ABI 잠금 12 → 13, `deployments/*.json` · BE ABI 조각 · 목 어댑터 동반 수정 |

### 3-2. (B) Multicall3 경유

`0xcA11bde05977b3631167028862bE2a173976CA11` 의 `aggregate3` 로 `previewOdds` calldata N개를
한 `eth_call` 에 실어 보낸다. **컨트랙트를 고치지 않는다.**

**✅ Amoy 에 실제로 배포돼 있는 것을 확인했다** (2026-09-17, `polygon-amoy-bor-rpc.publicnode.com`):

```bash
eth_getCode(0xcA11bde05977b3631167028862bE2a173976CA11) → 바이트코드 있음
eth_call getBlockNumber() → 0x2d98b08 (47,809,800)
```

| | |
|---|---|
| 콜 수 | 한 페이지 **1건**. `Multicall3.getBlockNumber()` 를 묶음의 한 항목으로 넣으면 `eth_blockNumber` 도 사라져 **정확히 1건** |
| 장점 | 재배포가 필요 없다. **블록 일관성이 더 강해진다** — 지금은 "블록번호를 먼저 묻고 그 블록에 핀"이라 두 요청 사이에 리오그 여지가 있으나, 묶음은 한 `eth_call` 이라 원자적이다 |
| 비용 | 🔴 **로컬 체인(31337)에 Multicall3 가 없다** — Hardhat 2.29.1 에 프리디플로이가 없는 것을 `node_modules` 조회로 확인했다. `deploy-local.ts` 가 함께 깔거나, 어댑터가 부재 시 N콜로 내려가야 한다 |
| 부수 | 외부 컨트랙트 의존이 하나 늘고, 그 주소가 체인마다 같다는 성질에 기댄다 |

### 3-3. 🔴 (A) 의 진짜 가격 — 재배포는 "모든 사용자 잔액 0"이다

```text
PointToken.setMarket 은 1회성 (PointToken.sol:68 · 185-209)
  → 마켓만 따로 재배포할 수 없다
  → 토큰까지 새로 깔아야 한다
  → 그 순간 모든 사용자 잔액이 0 이 된다          (감사 PT-04)
```

이 대가를 어떻게 치를지가 **[S15P21A503-606] 의 전부**이고 그 티켓은 아직 시작도 안 했다.
즉 (A)는 **이 티켓 혼자 결정할 수 있는 항목이 아니다** — 결정하더라도 실행 시점이 606 에
묶인다.

> 📌 **반대 방향의 사실도 있다.** `sweepRake` 때문에 재배포는 **어차피 예정돼 있다.**
> 그 배포에 `previewOddsMany` 를 같이 실으면 **추가 배포 비용은 0** 이다.
> 그래서 (A)는 *"지금 비싸다"* 가 아니라 **"지금 결정할 수 없다"** 가 정확한 진단이다.

### 3-4. (C) 도입하지 않는다 — 현 상태 유지

`ODDS_MAX_CALLS` 로 유계인 지금을 그대로 둔다. 근거는 §2-1(실사용 17콜) · §2-2(늘어날 경로
없음) · 루트 `CLAUDE.md` 2-2(예상에 근거한 것을 넣지 않는다).

---

## 4. 잠정 결론 — **(C)를 기본으로, (A)를 606 에 예약한다**

세 갈래를 다 저울에 올린 결과 **지금 코드를 고치는 쪽을 권하지 않는다.**

| 판단 | 근거 |
|---|---|
| 지금 고칠 문제가 아니다 | 실사용이 상한의 8.5%(17/200)다. 증상이 없다 |
| 늘어날 경로가 닫혀 있다 | 무승부가 선택지가 아니라 예약 번호로 정해져(ADR-0012) KBO 선택지는 2로 고정이다 |
| (B)는 이득보다 부채가 크다 | 오늘 **16콜을 1콜로 줄이는 대가로** 외부 컨트랙트 의존 + 로컬 체인 프리디플로이 + 부재 시 폴백을 산다. 200콜을 1콜로 줄이는 것이라면 값어치가 있지만 지금은 16콜이다 |
| (A)는 값이 아니라 **시점**이 문제다 | 재배포가 `sweepRake` 로 이미 예정돼 있어 **그 배에 같이 태우면 공짜**다. 606 이 정하기 전에 여기서 정하면 순서가 뒤집힌다 |

**그래서 이 티켓의 산출물은 "안 한다" 가 아니라 "조건부로 (A), 시점은 606"** 이다.
그 조건을 문서에 박아 두지 않으면 641 의 잔여 위험이 두 번째로 잊힌다.

### 4-1. 남길 트리거 — 언제 다시 꺼내는가

```text
① PUBLIC_PAGE_SIZE 또는 MAX_SIZE 를 올리는 변경이 들어올 때
② 선택지 3개 이상인 이벤트 종류가 생길 때
③ S15P21A503-606 이 재배포 방침을 정할 때  ← (A)를 그 배에 태울지 판단하는 자리
```

---

## 5. 무엇을 할 것인가 — 파일 단위

> §7 의 답에 따라 범위가 갈린다. 아래는 **잠정 결론(C+예약)** 을 택했을 때다.

| 파일 | 변경 |
|---|---|
| `docs/adr/0017-odds-batch-read.md` (신규) | 결정·근거·기각한 대안·재검토 트리거. **정본** |
| `docs/result/blockchain/S15P21A503-707-odds-batch-read-decision.md` (신규) | 결과 문서 |
| `docs/adr/README.md` | ADR 목록에 0017 한 줄 |
| `docs/adr/0012-rake-sweep.md` | 🟡 §관련 에 707 한 줄 — 재배포 배에 실을 후보가 하나 더 있다는 사실 |
| `be/src/modules/betting-events/betting-events.service.ts` | 🟡 `fetchOdds` 상단 주석에 *"묶음 조회는 707 이 보류했다 · 트리거 3가지"* 3줄. **코드는 건드리지 않는다** |

**`.sol` 은 한 줄도 고치지 않는다.**

---

## 6. 검증

| # | 단계 | 확인 방법 |
|---|---|---|
| 1 | Multicall3 Amoy 존재 | ✅ 완료 — `eth_getCode` 바이트코드 · `getBlockNumber()` 응답 (§3-2) |
| 2 | 로컬 체인에 없음 | ✅ 완료 — Hardhat 2.29.1 `node_modules` 에 해당 주소 문자열 없음 |
| 3 | 실사용 콜 수 | ✅ 완료 — `PUBLIC_PAGE_SIZE = 8` · `PAGE_SIZE = 20` · `MAX_SIZE = 100` 소스 확인 (§2-1) |
| 4 | 배포 ABI 드리프트 | ✅ 완료 — `deployments/80002.json` 11개 vs `abi/PredictionMarket.json` 12개 (§2-4) |
| 5 | 문서 링크 | 상대경로가 실제 파일을 가리키는지 육안 확인 |
| 6 | lint · typecheck | **문서와 주석만 바뀌면 실행 대상이 아니다.** 결과 문서에 그 사실을 적는다. §7 에서 코드를 고치기로 하면 MR 직전 각각 1회 |

---

## 7. 열린 질문 — **닫혔다**

### Q1. 🔴 세 갈래 중 무엇으로 갑니까? → **(A) 를 지금 `.sol` 에 넣는다** (2026-09-17 담당자 결정)

| # | 선택지 | 이 티켓에서 하는 일 | 판정 |
|---|---|---|---|
| 1 | (C) + (A) 예약 | ADR 만. 코드 0줄 | 계획서 권고였으나 **택하지 않음** |
| 2 | (B) Multicall3 지금 도입 | 어댑터·포트·목 어댑터·`deploy-local.ts` + 테스트 | 기각 |
| **3** | **(A) `previewOddsMany` 구현** | `.sol` + ABI 잠금 12→13 + 테스트 + 로컬 재배포. **배포는 606 대기** | ✅ **택함** |

> ⚠️ **계획서가 제기한 위험은 그대로 남는다** — 606 이 재배포를 안 하기로 정하면 **체인에서
> 쓰이지 않는 함수가 소스에 남는다.** 담당자가 그 위험을 확인하고 3번을 택했다. §4 의
> 잠정 결론(C)은 **기각된 대안**으로 §8-1 에 남긴다.
>
> 📌 그래서 **§5 의 파일 표는 무효**다. 실제 범위는 §9 다.

### Q2. 🟡 문서 위치 → `docs/{plan,result}/blockchain/` 로 간다

티켓 제목은 `[블록체인]`, 담당자는 블록체인 파트인데 **라벨은 `BE` 이고 상위 에픽은
`[DEV-BE] 백엔드 전수 감사 결함 수정`** 이다. 선례(`-557`·`-606`)를 따라 `blockchain/` 으로
잡았다. 다르게 두어야 하면 알려 주십시오 — **되돌리기 쉬운 항목이라 막지 않고 진행한다.**

### Q3. 🟡 ADR 번호 0017 → **비어 있다. 쓴다**

`docs/adr/` 의 마지막이 0016 이고, **원격 브랜치 전부를 훑어 `0017` 이상을 잡은 곳이 없는 것을
확인했다**(`git ls-tree` 로 remote 40개 대조).

---

## 8. 기각한 대안

### 8-1. (C) 현 상태 유지 — §4 의 잠정 결론이었다

실사용이 상한의 8.5%(17/200)이고 선택지가 늘 경로가 닫혀 있다는 근거는 **여전히 사실이다.**
그럼에도 기각한 이유는 **재배포가 어차피 예정돼 있다**는 §3-3 📌 의 사실이다 — 그 배에 같이
태우면 추가 배포 비용이 0 이므로, *"필요해질 때 넣는다"* 의 이득이 *"그때는 배가 이미 떠났다"*
의 손실보다 작다.

### 8-2. (B) Multicall3

오늘 16콜을 1콜로 줄이는 대가로 **외부 컨트랙트 의존 + 로컬 체인 프리디플로이 + 부재 시 폴백**
세 가지를 산다. (A)가 같은 결과를 **의존 없이** 내므로 (A)를 택하는 순간 (B)의 존재 이유가 없다.

### 8-3. 두 배열(`uint256[]` + `uint8[]`) 입력 — 티켓 원문이 제안한 모양

```solidity
previewOddsMany(uint256[] calldata eventIds, uint8[] calldata optionIndexes)   // 기각
```

**길이가 어긋날 수 있다.** 그러면 검증과 새 `error` 가 필요하고 ABI 표면이 함수 1 + 에러 1
만큼 는다. 구조체 배열 하나를 받으면 **어긋남이 구조적으로 불가능**해 검증도 에러도 필요
없다. `placeBetBatch` 가 이미 구조체 배열을 받는 선례이기도 하다.

---

## 9. 실제 범위 — (A) 를 택한 뒤

| 파일 | 변경 |
|---|---|
| `contracts/contracts/PredictionMarket.sol` | `struct OddsQuery` · `previewOddsMany` 추가. 기존 `previewOdds` 본문을 `_previewOdds` 로 빼고 **둘이 같은 본문을 쓴다** |
| `contracts/test/PredictionMarket.ts` | ABI 잠금 12 → **13** · `previewOddsMany((uint256,uint8)[])` 를 `view` 로 고정 · 동작 테스트 |
| `contracts/abi/PredictionMarket.json` | `pnpm --filter contracts export-abi` 로 재생성 (**직접 편집하지 않는다**) |
| `contracts/deployments/31337.json` | 로컬 재배포로 갱신. 드리프트 테스트가 31337 은 면제하지 않는다 |
| `contracts/test/deployments.ts` | `ACCEPTED_DRIFT['80002.json']` 사유에 707 한 줄 — 뒤처진 이유가 하나 늘었다 |
| `docs/adr/0017-odds-batch-read.md` (신규) | 결정·근거·기각한 대안·재검토 트리거 |
| `docs/adr/README.md` · `docs/adr/0012-rake-sweep.md` | 목록 한 줄 · 관련 한 줄 |
| `docs/result/blockchain/S15P21A503-707-odds-batch-read-decision.md` (신규) | 결과 문서 |

**`be/src` 는 건드리지 않는다.** 배포되지 않은 함수를 백엔드가 부르면 Amoy 에서 즉시
깨진다 — 소비는 재배포 뒤의 별도 티켓이다 (§10).

---

## 8. 하지 않을 것

- **`.sol` 수정** — Q1 이 3번으로 답하지 않는 한
- **재배포 방침 결정** — [S15P21A503-606](https://ssafy.atlassian.net/browse/S15P21A503-606) 의 몫이다. 이 문서는 *"그 배에 태울 후보가 있다"* 까지만 적는다
- **`ODDS_MAX_CALLS` 기본값 조정** — 641 이 정한 200 을 건드리지 않는다. 실사용이 그 8.5% 라 조일 이유도 늘릴 이유도 없다
- **`PUBLIC_PAGE_SIZE` 변경** — FE 영역이고 요청받지 않았다
- **배당률 캐시·레이트리밋** — 641 결과 §5-4 가 *"범위 밖이고 티켓도 없다"* 로 남긴 항목. 여기서도 다루지 않는다
- **`batchMaxCount` 조정** — 641 이 이미 기각했다

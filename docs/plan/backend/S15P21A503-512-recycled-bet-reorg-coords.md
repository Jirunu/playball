# S15P21A503-512 · 재활용된 베팅이 낡은 좌표로 리오그 표식을 받는 문제 해소

| | |
|---|---|
| **티켓** | [S15P21A503-512](https://ssafy.atlassian.net/browse/S15P21A503-512) |
| **브랜치** | `bugfix/S15P21A503-512-recycled-bet-reorg-coords` (base `develop` = `9421b5d`) |
| **담당** | 이예준 · SP 2 · Low · `BE` · 에픽 [440](https://ssafy.atlassian.net/browse/S15P21A503-440) |
| **완료 기준** | 재활용된 행이 옛 좌표로 리오그 표식을 받지 않는다. **온체인 거절 → 재활용 → 그 블록 리오그** 순서를 심어 표식이 붙지 않는지 통합 테스트로 확인한다 |
| **출처** | S15P21A503-510 결과 문서 §6-1 |

---

## 1. 무엇이 문제인가

재활용(S15P21A503-315)은 거절된 베팅 행을 **그 자리에서 덮어써** 같은 사용자가 같은 경기에
다시 걸 수 있게 한다. 그때 거절 흔적을 지우는데, **온체인 좌표 4종만 안 지운다.**

```ts
// bets.service.ts — 재활용 UPDATE 가 덮는 것
failReason: null, reservedSoft: 0, reservedHard: 0, batchId: null, createdAt: new Date(),
// chainId · txHash · logIndex · blockNumber 는 옛 값 그대로 남는다
```

그 옛 블록이 재조직되면 `reorg.service.ts` 의 `findAffectedIds('BET_COORD')` 가
`chainId_txHash_logIndex` 로 **그 행을 찾아** `REORG_MANUAL_REVIEW:` 를 붙인다.

🔴 **뒤집힌 것은 옛 인카네이션인데, 지금 그 행에 담긴 베팅은 서명·논스·금액·선택지가 모두
새 값이다.** 사람이 표식을 보고 열면 **엉뚱한 베팅**을 본다.

자금 손실은 아니다. 빈도도 낮다 — 그 블록이 실제로 재조직돼야 한다.

---

## 2. 선택지 둘 — ① 을 고른다

티켓이 제시한 둘이다.

| | ① 재활용이 좌표 4종을 비운다 | ② 431 이 좌표 외 조건을 함께 본다 |
|---|---|---|
| 건드리는 곳 | `bets.service.ts` (접수 도메인) | `reorg/reorg.service.ts` |
| 하는 일 | UPDATE 에 4칸 추가 | `findAffectedIds` 에 조건 추가 |

### 근거 ①-1 — 접수 경로가 **이미 그 원칙을 선언**하고 있다

같은 파일, 신규 INSERT 경로의 주석이다.

```ts
// 체인 컬럼 4종과 failReason 은 **비워 둔다** — 인덱서가 소유한다. 미리 채우면
// 확정 핸들러의 좌표 유니크와 다툰다(-189 담당자 확인 사항).
```

**재활용된 행은 의미상 새 접수다.** 그런데 혼자 옛 좌표를 달고 있다 — 같은 파일 안의
불일치이고, 재활용이 `failReason` 은 지우면서 좌표만 남긴 것이 **의도라고 볼 근거가 없다.**

### 근거 ①-2 — ② 는 `reorg/` 가 접수 도메인의 규칙을 **추론**하게 만든다

②로 쓸 수 있는 조건은 사실상 *"`status` 가 `QUEUED` 면 재활용된 것"* 하나다.

| 뒤집힌 이벤트 | 그 행의 상태 |
|---|---|
| `BetPlaced` | `CONFIRMED` |
| `BetRejected` | `REJECTED` |
| **재활용된 행** | **`QUEUED`** ← 오탐은 여기뿐 |

성립하지만 **모듈 경계를 넘는 가정**이다. 재활용 규칙이 바뀌면(예: 만료 건도 재활용하게
되면) 이 추론이 **조용히 깨진다.** `reorg/` 는 원장과 좌표만 알면 되는 자리다.

### 근거 ①-3 — ② 는 소비자 **한 명만** 고친다

낡은 좌표는 행에 그대로 남는다. 지금 `bets` 좌표를 읽는 곳은 `reorg.service.ts` 뿐이지만,
남겨 두면 다음에 읽는 사람이 같은 착각을 한다. **①은 원인을, ②는 증상을 고친다.**

### ① 의 걸림돌과 그 해소

> *"모듈이 체인 유래 컬럼을 쓰는 것은 ADR-0002 규칙 2 위반 아닌가?"*

- **같은 UPDATE 가 이미 `failReason` 과 `batchId` 를 비운다.** 둘 다 인덱서·릴레이어가
  쓰는 칸이고, 각각 주석으로 근거를 남겨 두었다. 전례가 있다.
- 규칙 2 가 막는 것은 **체인에서 온 사실을 모듈이 지어내는 것**이다. 여기서 하는 일은
  *"이 행은 더 이상 그 로그와 무관하다"* 를 표시하는 **지우기**이고, 지어내는 값이 없다.
- **원장은 그대로다.** `chain_events` 에 원래 `BetRejected` 로그가 남아 있어 감사 추적을
  잃지 않는다. 재활용 로그도 옛 논스를 이미 기록한다.

---

## 3. 무엇을 할 것인가

### 3-1. `bets.service.ts` 의 재활용 UPDATE

```ts
// 🔴 옛 인카네이션의 온체인 좌표를 지운다 (S15P21A503-512).
chainId: null, txHash: null, logIndex: null, blockNumber: null,
```

왜 지우는지(리오그 오탐)와 왜 여기서 지워도 되는지(§2 의 걸림돌 해소)를 주석에 남긴다.

### 3-2. 통합 테스트 — 완료 기준이 명시한 순서 그대로

`be/test/` 에 **온체인 거절 → 재활용 → 그 블록 리오그** 를 심고 표식이 안 붙는지 본다.
기존 리오그 통합 스펙(`reorg` 관련)이 있으면 그 안에, 없으면 새 파일.

🔴 **변이 검증을 함께 한다.** 3-1 을 되돌리면 그 테스트가 **실패해야** 한다. 실패하지
않으면 테스트가 이 결함을 잡고 있지 않은 것이고, 그건 초록불일 뿐 검증이 아니다.

---

## 4. 검증

| 단계 | 확인 방법 |
|---|---|
| ① 결함 재현 | 3-1 을 넣기 **전에** 테스트를 돌려 표식이 붙는 것을 본다 |
| ② 수정 확인 | 3-1 후 표식이 안 붙는다 |
| ③ 변이 | 3-1 의 4칸을 되돌리면 ①로 돌아간다 |
| ④ 회귀 | `pnpm --filter be test` · `test:e2e` |
| ⑤ 린트·타입체크·경계 | MR 직전 1회 + `depcruise` |

---

## 5. 하지 않을 것

- **`reorg/` 를 건드리지 않는다** — ①을 골랐다
- **다른 재활용 흔적** — `payoutAmount`·`claimedAt`·`claimTxHash` 는 거절된 베팅에 채워질
  수 없다(수령은 확정된 베팅만 한다). 확인만 하고 건드리지 않는다
- **리오그가 조용히 넘어가는 것** — 좌표를 지우면 그 블록의 리오그는 `flagRows` 가 0건을
  돌려주고 경보 없이 지나간다. **그것이 맞다** — 되돌릴 대상이 없다. §6 에 적는다

---

## 6. 리오그 처리와의 정합성 (부연)

좌표 4종(`chainId`, `txHash`, `logIndex`, `blockNumber`)을 `null`로 초기화하면, 이후 해당 블록이
실제로 리오그되었을 때 `reorg.service.ts`는 일치하는 좌표를 찾지 못해 `flagRows`가 0건으로 끝난다.

이것은 정상 동작이다:
- 거절된 옛 베팅은 이미 온체인에서 무효화되었고,
- DB의 재활용 행은 아직 체인에 나가지 않은 새로운 접수 건(`QUEUED`)이므로,
- 옛 블록의 재조직(리오그)이 현재의 새로운 베팅에 영향을 주어서는 안 된다.
따라서 경보가 울리지 않고 지나가는 것이 데이터 정합성 관점에서 완전히 올바르다.

---

## 7. 변경 대상 파일

| 파일 경로 | 변경 유형 | 설명 |
|---|---|---|
| `docs/plan/backend/S15P21A503-512-recycled-bet-reorg-coords.md` | `NEW` | 작업 계획서 (본 문서) |
| `be/src/modules/bets/bets.service.ts` | `MODIFY` | 베팅 재활용 UPDATE 시 온체인 좌표 4종(`chainId`, `txHash`, `logIndex`, `blockNumber`) null 초기화 |
| `be/test/reorg-recycled-bet.e2e-spec.ts` | `NEW` | 온체인 거절 → 재활용 → 리오그 발생 시 오탐 방지 검증 통합 테스트 |
| `docs/result/backend/S15P21A503-512-recycled-bet-reorg-coords.md` | `NEW` | 작업 결과 문서 |

---

## 8. 커밋 계획

`git-convention` 및 `codex-work-rule` 에 따라 명시적 커밋을 진행한다.

- **브랜치**: `bugfix/S15P21A503-512-recycled-bet-reorg-coords`
- **커밋 메시지**:
  ```text
  fix: [S15P21A503-512] 재활용된 베팅 행에서 옛 온체인 좌표 4종 초기화
  ```
- **스테이징 계획**:
  ```bash
  git add docs/plan/backend/S15P21A503-512-recycled-bet-reorg-coords.md
  git add be/src/modules/bets/bets.service.ts
  git add be/test/reorg-recycled-bet.e2e-spec.ts
  git add docs/result/backend/S15P21A503-512-recycled-bet-reorg-coords.md
  ```

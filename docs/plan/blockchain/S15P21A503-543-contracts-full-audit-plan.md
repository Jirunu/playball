# [S15P21A503-543] 컨트랙트 전수 감사 — 결함 목록과 수정 계획

| 항목 | 내용 |
|---|---|
| **작성일** | 2026-09-14 |
| **기준 커밋** | `develop` `f8796d7a` (`Merge branch 'chore/S15P21A503-461-invariants-fixture'`) |
| **범위** | `contracts/` 전체 — Solidity 2파일 1,652줄 · 테스트 2파일 4,158줄(144건) · scripts 3파일 767줄 · `hardhat.config.ts` · `Dockerfile` · `README.md` · `abi/` · `deployments/` |
| **발견** | 28건 — 🔴 0 · 🟠 4 · 🟡 17 · 🔵 7 (§3) |
| **상태** | **계획서. 코드는 한 줄도 바꾸지 않았다.** 0단계 결정 완료(2026-09-14), 1단계부터 착수 대기 |
| **작업 트리** | 브랜치 `docs/S15P21A503-543-contracts-full-audit-plan`. 감사 중 `contracts/` 에 미커밋 변경 없음 |

---

## §0. 이 문서를 읽는 법

### 0-1. 발견 ID 접두사

| 접두사 | 영역 | 대상 |
|---|---|---|
| `PT-` | 포인트 토큰 | `contracts/contracts/PointToken.sol` |
| `PM-` | 예측 마켓 | `contracts/contracts/PredictionMarket.sol` |
| `XPT-` | 파트 간 계약 정합 | 컨트랙트 ↔ `packages/shared` ↔ `be/` 의 **표면 대조** |
| `SCR-` | 배포·운영 스크립트 | `contracts/scripts/` |
| `CFG-` | 툴체인·설정 | `hardhat.config.ts` · `package.json` · `tsconfig.json` · `Dockerfile` · CI |
| `TST-` | 테스트 스위트 | `contracts/test/` |
| `ART-` | 커밋된 산출물 | `contracts/abi/` · `contracts/deployments/` |
| `DOC-` | 문서·주석 정합 | `contracts/README.md` · 소스 주석 · ADR 대조 |

### 0-2. 심각도

`docs/plan/backend/S15P21A503-352-be-full-audit-plan.md` §0-2 와 같은 기준을 쓴다.

| 표시 | 뜻 | 기준 |
|---|---|---|
| 🔴 | **치명** | 자금 손실·회계 불일치가 남거나, 시스템이 스스로 회복하지 못하고 멈춘다 |
| 🟠 | **중요** | 기능이 잘못 동작하고 사람이 손으로 복구해야 한다 |
| 🟡 | **품질** | 동작은 하나 일관성·문서·유지보수에 문제가 있다 |
| 🔵 | **사소** | 죽은 선언·주석·비대칭 |

심각도는 **지금 이 코드가 실제로 만들 수 있는 결과**로 매겼다.

> ⚠️ **🔴 이 0건인 것을 "안전하다" 로 읽지 말 것.** 이 감사는 읽어서 찾을 수 있는 것만 찾았고,
> 정적 분석기(slither 등)를 돌리지 않았으며 어떤 공격도 재현하지 않았다 (§2-2 · §7-1).

### 0-3. 확인 수준

- **파일로 확인** — 코드를 직접 읽어 그 자리에 그것이 있음을 확인
- **코드 추적** — 여러 파일의 호출·참조 관계를 따라간 결론
- **실행 확인** — 이 감사 중 실제로 명령을 돌려 결과를 본 것 (§7-2 에 목록)

### 0-4. 컨트랙트는 되돌릴 수 없다 — 이 감사의 전제

`PredictionMarket` · `PointToken` 은 **프록시도 `delegatecall` 도 두지 않았다.** 배포된 코드는
수정할 수 없고, 권한 주소 셋은 `immutable` 이며 `_market` 은 1회 setter 다.

따라서 이 문서의 컨트랙트 결함은 전부 **재배포로만** 고쳐진다. 그리고 재배포는
Amoy(`80002`)에 이미 올라간 배포물(`deployments/80002.json`, 2026-09-09)을 버리고
백엔드 `.env` 의 주소 둘 · `INDEXER_START_BLOCK` 을 바꾸며 인덱서 커서를 초기화하는 일이다.

**그런데 대가가 그보다 크다.** `PointToken.setMarket` 이 1회성이라 **마켓만 따로 재배포할 수
없고**, 토큰까지 새로 깔면 모든 사용자 잔액이 0 이 된다. 감사 중에 드러난 이 사실이
`PT-04` 이고, 사용자가 요구한 무효화 장치(§6-0-1)가 이 고리를 끊는 장치다.

**그래서 `.sol` 을 고치는 항목과 고치지 않는 항목을 §6 에서 명확히 나눴다.**

---

## §1. 왜 이 작업이 필요한가

### 1-1. 컨트랙트는 세 종류의 사본을 갖는 유일한 파트다

같은 사실이 **컨트랙트 상수 · `packages/shared` · 테스트 리터럴** 세 곳에 각각 적혀 있다.
EIP-712 타입 문자열이 그렇고, 거절 사유 번호가 그렇고, 이벤트 시그니처가 그렇다.

| 사실 | 사본 1 | 사본 2 | 사본 3 |
|---|---|---|---|
| `Bet` 타입 문자열 | `PredictionMarket.sol:1146` | `packages/shared/src/eip712.ts` `BET_EIP712_TYPES` | `test/PredictionMarket.ts:760` |
| `Claim` 타입 문자열 | `PredictionMarket.sol:1160` | `CLAIM_EIP712_TYPES` | `test/PredictionMarket.ts:2149` |
| `Withdraw` 타입 문자열 | `PredictionMarket.sol:1177` | `WITHDRAW_EIP712_TYPES` | `test/PredictionMarket.ts:3082` |
| 거절 사유 1~7 | `RejectReason` enum | `REJECT_REASONS` | `test/PredictionMarket.ts:778` |
| 이벤트 8종 | `event` 선언 | — | `MARKET_EVENT_FRAGMENTS`(`be/`) |

**이 감사에서 손으로 대조한 결과 다섯 항목 모두 현재는 일치한다** (§8 부록 A). 문제는
**셋이 갈라져도 아무 테스트도 깨지지 않는다**는 것이다. 갈라졌을 때의 증상은
*"서명은 정상적으로 만들어지고 컨트랙트만 거부한다"* 이고, 화면에 뜨는 것은
`SIGNATURE_INVALID` 하나뿐이라 원인을 찾기 어렵다 — 세 파일의 주석이 **각자** 그 위험을
경고하고 있는데, 그 경고를 자동으로 지키는 장치는 없다.

**그런데 이 저장소는 이미 그 문제를 한 번 풀었다.** 정산 산식은 컨트랙트(Solidity)와
인덱서(TypeScript)에 따로 구현돼 있었고, `-192` 가 `packages/test-vectors/payout/settlement.json`
하나를 양쪽이 읽게 만들어 해결했다. `contracts` 워크스페이스는 `@app/shared` 에 의존하지
않지만 **파일은 읽는다** — `test/PredictionMarket.ts:80` 이 상대 경로로 `packages/test-vectors`
를 읽는다. 즉 같은 수법을 EIP-712 타입과 사유 번호에 쓰지 못할 이유가 없다 (`XPT-01`).

### 1-2. 마켓에 쌓이는 포인트를 꺼낼 함수가 없다

`PredictionMarket` 의 external 함수는 11개이고, 그중 토큰을 밖으로 내보내는 것은
`claimFor` 하나다. 그 함수는 **참가자에게 자기 몫을 주는 경로**다.

따라서 아래 세 가지는 마켓 주소에 **영구히 남는다.**

| 남는 것 | 발생 지점 | 규모 |
|---|---|---|
| 수수료(rake) | `_rake`(`:1346`) — 정산마다 `totalPool` 의 5% | 모든 정산 |
| 절사 먼지(dust) | `claimFor`(`:897`) 의 내림 나눗셈 | 정산마다 최대 (승자 수 − 1) |
| 적중자 0명 이벤트의 풀 **전체** | `_rake` 의 `winnerPool == 0` 분기 | 한쪽 쏠림이면 발생 |

**이것은 몰랐던 결과가 아니다.** `docs/adr/0005-closed-point-token.md` §6 이 *"rake 5% 의
처분 경로를 정해야 한다"* 를 항목으로 세우고, 표로 두 선택지를 적고,
*"정하지 않으면 자동으로 첫 번째(영구 잠금)가 된다. **그 사실을 알고 고르는 것과 모르고
그렇게 되는 것은 다르다**"* 라고 못 박았다. 그리고 §9 체크리스트의
`[ ] rake 5% 의 처분 경로를 정했다 (§6)` 는 **아직 비어 있다.**

즉 승인된 ADR 이 결정을 요구했고, 코드는 기본값을 택했으며, 그 선택을 기록한 문서가 없다 (`PM-01`).

> ✅ **2026-09-14 에 결정됐다 — ② 회수한다.** `sweepRake()` 를 추가하고 ADR-0005 를 갱신한다.
> 설계는 §6-0-1, 검증은 §7-1-1. 그런데 그 수정이 재배포를 부르고, 재배포가 `PT-04` 를
> 드러냈다 — §4 를 이어서 읽어라.

### 1-3. 문서와 주석이 스텁 시대에 멈춰 있는 곳이 다섯이다

`-198` 이 마지막 스텁(`_stub()` · `error NotImplemented()`)을 제거했는데, 그 사실을
**같은 파일 안에서 스스로 부정하는 서술**이 남아 있다.

| 위치 | 뭐라고 적혀 있나 |
|---|---|
| `README.md:121` | *"쓰기 함수가 아직 스텁이라 확인할 기능이 없기 때문입니다"* |
| `README.md:131` | *"`PredictionMarket` 은 스텁 본문이 전부 `revert` 라서(`_stub()` 주석)"* |
| `test/PredictionMarket.ts:20` | *"나머지 쓰기 함수는 아직 `NotImplemented` 로 되돌린다(§8)"* |
| `README.md:87` | (반대로) *"스텁이 남아 있지 않으므로 `_stub()` 도 제거됐습니다"* ← 34줄 뒤에 위의 것이 온다 |
| `deployments/31337.json` | ABI 에 `error NotImplemented()` 가 **아직 들어 있다** |

마지막 것이 특히 나쁘다. 문서는 사람이 의심하지만 **커밋된 JSON 은 의심하지 않는다** (`ART-01`).

### 1-4. 검사가 CI 에 하나 빠져 있다

`infra/jenkins/run-ci.sh:31-35` 가 컨트랙트 파트에서 도는 것은 `compile` · `test` · `typecheck`
셋이다 (**실행 확인** — 파일 내용). 여기 없는 것들이 문제를 통과시켰다.

- **lint 가 없다.** `contracts/` 에 ESLint 설정 파일이 없고, 루트 `pnpm lint` 는
  `--filter be --filter @app/shared` 뿐이라 컨트랙트 TS 4,900줄이 한 번도 린트되지 않는다 (`CFG-02`)
- **커버리지가 없다.** `solidity-coverage` 가 devDependency 에 있는데 스크립트도 CI 단계도 없다 (`CFG-03`)
- **정적 분석이 없다.** slither·mythril 류를 한 번도 돌리지 않았다 (`CFG-06`)
- **`deployments/*.json` 을 대조하는 테스트가 없다.** `abi/*.json` 은 테스트가 지키는데
  (`test/PredictionMarket.ts:234`), 같은 ABI 를 품은 `deployments/` 는 아무도 안 본다 (`ART-01`)
- **`has-changes.sh:25`** 의 contracts 패턴은 `packages/test-vectors/` 를 포함하지만
  **`packages/shared/` 는 포함하지 않는다.** §1-1 의 사본이 갈라져도 컨트랙트 CI 가 안 돈다

---

## §2. 감사 방법과 범위

### 2-1. 수행 방식

파일 수가 적어(소스 13개) **전량을 순서대로 읽었다.** 나눈 단위는 다음과 같다.

1. `PointToken.sol` 전문 → 권한 모델·ERC20 이탈 3종
2. `PredictionMarket.sol` 전문 → 상태·검사 순서·산식·서명·논스
3. `scripts/` 3파일 → 배포 절차·검증·중복
4. `hardhat.config.ts` · `package.json` · `tsconfig.json` · `Dockerfile` · CI 스크립트
5. `test/` 2파일 → 커버리지 방향·픽스처 구조
6. `abi/` · `deployments/` → 산출물 드리프트 (**프로그램으로 대조**)
7. 컨트랙트가 주석으로 선언한 **외부 불변식**을 하나씩 원본과 대조 (§8 부록 A)

7번이 이 감사의 중심이다. 이 컨트랙트의 주석은 *"X 와 한 글자도 달라선 안 된다"* 를
반복해서 선언한다. **선언된 불변식은 검증 대상이다** — 그래서 전부 원본을 열어 확인했다.

### 2-2. 읽기 전용 제약 — 하지 않은 것

| 하지 않은 것 | 이유 |
|---|---|
| 코드·문서 수정 | 계획서 확인 전에는 손대지 않는다 (`claude-work-rule`) |
| `pnpm --filter contracts test` · `compile` · `typecheck` | 감사 중 실행하지 않았다. **인용한 테스트의 통과 여부는 미확인** |
| `pnpm lint` · `pnpm typecheck`(루트) | 이 티켓은 문서만 바꾼다 (§7-2) |
| 노드 기동 · 배포 · 실제 트랜잭션 | 재현 실험 없음 |
| slither·mythril 등 정적 분석 | 도입 자체가 제안 항목이다 (`CFG-06`) |
| 가스 실측 | `hardhat-gas-reporter` 를 돌리지 않았다 |
| docker 이미지 빌드 | `CFG-08` 검증은 pnpm 수준 재현으로 대신했다 (§7-2) |

### 2-3. 범위 밖

- **BE 체인 어댑터(`be/src/clients/chain`)** — 티켓이 명시적으로 제외했다 (`-352` 가 감사함)
- **BE 인덱서·릴레이어 내부 구현** — 컨트랙트가 **선언한 계약**의 정합만 봤다 (§8 부록 A)
- **FE · AI · infra** — 컨트랙트와 맞물리는 표면이 없다
- **`artifacts/` · `typechain-types/` · `cache/`** — 생성물
- **ADR 자체의 설계 타당성** — ADR 이 요구한 결정이 **비어 있는지**만 봤다 (`PM-01`)

### 2-4. 보증하지 않는 것

- **"여기 없는 것은 문제가 없다"를 뜻하지 않는다.** 특히 🔴 0건은 정적 분석·감사 도구를
  돌리지 않은 상태의 결과다
- 가스·성능 판정은 전부 정적 추론이다
- 경제 모델(수수료율 5%·마이너스섬 구조)의 타당성은 판단하지 않았다
- **동시성**: 컨트랙트는 단일 트랜잭션 안에서 원자적이므로 경합 판정 대상이 아니었다.
  릴레이어·관리자 계정의 논스 경합은 BE 쪽 문제이고 범위 밖이다

---

## §3. 한눈에 보기

### 3-1. 영역별 발견 수

| 영역 | 🔴 | 🟠 | 🟡 | 🔵 | 합 |
|---|---|---|---|---|---|
| `PM-` 예측 마켓 | 0 | 1 | 3 | 1 | 5 |
| `PT-` 포인트 토큰 | 0 | 1 | 0 | 3 | 4 |
| `XPT-` 계약 정합 | 0 | 1 | 0 | 0 | 1 |
| `SCR-` 스크립트 | 0 | 1 | 2 | 0 | 3 |
| `CFG-` 툴체인·CI | 0 | 0 | 6 | 1 | 7 |
| `TST-` 테스트 | 0 | 0 | 3 | 0 | 3 |
| `ART-` 산출물 | 0 | 0 | 1 | 0 | 1 |
| `DOC-` 문서·주석 | 0 | 0 | 2 | 2 | 4 |
| **합** | **0** | **4** | **17** | **7** | **28** |

### 3-2. 판정 요약

**컨트랙트 본문 자체는 견고하다.** 서명 검증(가변성 차단 · 0 주소 처리 · 도메인 동적 계산),
검사 순서(서명을 맨 앞에 두어 이후 모든 로그가 확인된 주소를 싣게 한 것),
checks-effects-interactions, 내림 나눗셈과 뺄셈으로 만든 `netPool` — 전부 근거가 적혀 있고
그 근거가 맞다. 반례를 찾으려 한 자리에서 대부분 **이미 막혀 있었다** (§8 부록 B).

**결함은 컨트랙트 바깥에 몰려 있다** — 28건 중 20건이 스크립트·설정·테스트·문서·산출물이다.
🟠 4건 중 2건(`XPT-01` · `SCR-01`)은 *"같은 것을 두 벌 적어 두고 대조하지 않는다"* 라는
한 가지 형태이고, 나머지 2건(`PM-01` · `PT-04`)은 **컨트랙트가 견고한 대가로 유연성이 0 이라는
같은 뿌리**에서 나온다 — 잠긴 돈을 꺼낼 수 없고, 잘못을 고치려면 전부 다시 깔아야 한다.

### 3-3. 🟠 전수

| ID | 심각도 | 한 줄 | 위치 | 확인 수준 |
|---|---|---|---|---|
| `PM-01` | 🟠 | 마켓에 쌓이는 수수료·먼지·적중자0명 풀을 꺼낼 함수가 없다. ADR-0005 §6 의 미결 항목 | `PredictionMarket.sol:1345-1347` · `docs/adr/0005-closed-point-token.md:376-382,420` | 파일로 확인 (external 함수 11개 전수) |
| `PT-04` | 🟠 | `setMarket` 이 1회성이라 **마켓만 재배포할 수 없다.** 토큰까지 새로 배포해야 하고 그 순간 모든 사용자 잔액이 0 이 된다 — 이 대가가 어디에도 적혀 있지 않다 | `PointToken.sol:204-209` | 파일로 확인 |
| `XPT-01` | 🟠 | EIP-712 타입 3종·거절 사유 번호가 세 곳에 리터럴로 복제돼 있고 대조 장치가 없다 | `PredictionMarket.sol:1146,1160,1177` · `packages/shared/src/eip712.ts` · `test/PredictionMarket.ts:760,778,2149,3082` | 파일로 확인 (현재 값은 일치) |
| `SCR-01` | 🟠 | `deploy-local.ts`(338) · `deploy-amoy.ts`(363) 가 약 280줄 중복. 이미 두 곳이 갈라졌다 | `contracts/scripts/deploy-local.ts` · `deploy-amoy.ts` | 파일로 확인 |

---

## §4. 🟠 상세

### PM-01 🟠 마켓에 잠긴 포인트를 꺼낼 경로가 없다

**무엇이 일어나는가.** `settle` 이 불리면 `_rake(totalPool, winnerPool)` 이 계산되어
`EventSettled` 에 실린다(`:608`). 그 값은 **저장되지 않고** 로그로만 나간다. 그리고
`claimFor` 가 지급하는 총액은 `netPool = totalPool - rake` 를 넘지 못한다. 차액은
마켓 주소의 `PointToken` 잔액으로 남는다.

```solidity
// PredictionMarket.sol:1345-1347
function _rake(uint256 totalPool, uint256 winnerPool) private pure returns (uint256) {
    return winnerPool == 0 ? totalPool : totalPool - ((totalPool * 95) / 100);
}
```

`winnerPool == 0` 분기가 특히 크다 — 아무도 적중 선택지에 걸지 않은 정산에서는
**풀 전체가 rake 가 되고**, `claimFor` 에 오는 모든 참가자가
`bet.optionIndex != winningOptionIndex` 줄(`:872`)에서 `NothingToClaim` 으로 떨어진다.
KBO 2지선다에서 한쪽 쏠림은 소규모 시연에서 충분히 일어난다.

**왜 나갈 수 없는가.** `PointToken` 의 잔액을 옮길 수 있는 주소는 `market()` 하나이고
(`PointToken.sol:223,250,278`), 마켓이 `transfer` 를 부르는 자리는 `claimFor` 의 두 곳
(`:861` 환불 · `:909` 배당)뿐이다. 둘 다 **참가 기록(`_bets[eventId][bettor].amount != 0`)이
있는 사람에게만** 지급한다. 관리자용 인출 함수는 선언 자체가 없다 — 커밋된 ABI 의
external 함수 11개를 전수 확인했다(`admin` · `cancel` · `claimFor` · `createEvent` ·
`isNonceUsed` · `placeBetBatch` · `previewOdds` · `relayer` · `settle` · `token` · `withdrawFor`).

**왜 🔴 이 아닌가.** 사용자에게 약속한 금액은 산식대로 전부 지급되고, 인덱서(`settle.ts:105`)도
적중자 0명을 전원 미지급으로 처리해 DB 와 체인이 같은 말을 한다. 잠기는 것은
**규칙상 사용자 몫이 아닌 돈**이다. 그리고 클로즈드 포인트라 운영자는 `mint` 로 보충할 수 있다.

**왜 🟡 도 아닌가.** ADR-0005 §6 이 이것을 **결정해야 할 항목**으로 세우고 체크리스트
(`:420`)에 올려 두었는데 비어 있다. 코드가 기본값을 택했다는 사실 자체가 아니라,
**그 선택이 어디에도 기록되지 않은 것**이 문제다.

> 참고: ADR §6 은 이 논의를 ETH 담보(2단계) 전제로 쓰여 있지만, 현재의 클로즈드 포인트
> 단계에서도 같은 잠금이 **이미 발생하고 있다.** ADR 이 예상한 시점보다 빠르다.

### PT-04 🟠 마켓만 재배포할 수 없다 — 토큰까지 새로 깔아야 하고 잔액이 전부 사라진다

**감사 중 `PM-01` 의 수정 방법을 검토하다 드러났다.** 이 항목은 *"코드가 틀렸다"* 가 아니라
*"설계의 대가가 기록되지 않았다"* 다.

```solidity
// PointToken.sol:204-209
function setMarket(address market_) external {
    if (msg.sender != _minter) revert NotMinter();
    if (market_ == address(0)) revert ZeroAddress();
    if (_market != address(0)) revert MarketAlreadySet();   // ← 한 번 정하면 끝
    _market = market_;
}
```

`_market` 에 쓰는 경로는 이 함수 하나뿐이고, 두 번째 호출은 반드시 되돌아간다.
`PredictionMarket` 만 새로 배포하면 **새 마켓은 토큰 권한을 영영 얻지 못한다** —
`transfer` · `transferFrom` · `burnFrom` 이 전부 `NotMarket` 으로 되돌아
(`PointToken.sol:223,250,278`) 예치도 배당도 소각도 할 수 없다.

**그래서 컨트랙트 수정은 항상 두 개를 함께 재배포하는 일이 된다.** 그 결과가 이것이다.

| 잃는 것 | 왜 |
|---|---|
| 모든 사용자의 포인트 잔액 | 새 `PointToken` 의 `_balances` 는 비어 있다 |
| `totalSupply` | 0 에서 시작한다 |
| 진행 중인 이벤트의 예치금 | 옛 마켓 주소에 그대로 남고, 옛 토큰으로만 표현된다 |

복구하려면 백엔드가 DB 잔액을 근거로 **전 사용자에게 다시 `mint`** 해야 한다. 이 티켓의
범위 밖이라 그런 도구가 있는지는 확인하지 않았다 (§7-3).

**이것이 `PM-01` 수정을 가로막는다.** `sweepRake()` 는 `.sol` 변경이고, `.sol` 변경은
재배포이며, 재배포는 위 표의 대가를 청구한다. 즉 **"수수료를 회수하려면 먼저 잔액을
전부 날려야 한다"** 는 상태다. 사용자가 요구한 *무효화 장치*(§6-0-1)가 이 고리를 끊는
유일한 방법이고, 그래서 이 항목과 `PM-01` 은 같은 3단계에 묶인다.

> `docs/adr/0005-closed-point-token.md` 는 고정 operator 의 **이점**(민터 키 피해 범위 한정)은
> 적었지만 **이 비용**은 적지 않았다. 3단계 3-1 이 ADR 을 먼저 고치는 이유다.

### XPT-01 🟠 서명 규약이 세 곳에 복제돼 있고 대조 장치가 없다

**사실관계.** 서명이 성립하려면 아래 셋이 정확히 같아야 한다.

```
① 컨트랙트   PredictionMarket.sol:1146    keccak256("Bet(uint256 eventId,address bettor,...)")
② 공유 패키지 packages/shared/src/eip712.ts  BET_EIP712_TYPES
③ 테스트     test/PredictionMarket.ts:760   const BET_TYPES = { Bet: [...] }
```

세 파일 모두 주석으로 *"한 글자도 달라선 안 된다"* 를 선언한다. 그런데 ③ 은 ① 만 검증한다 —
같은 값을 스스로 적어 서명하고 컨트랙트에 넣어 보므로, **② 가 혼자 바뀌면 컨트랙트 테스트는
전부 초록인 채로 실서비스만 깨진다.** 도메인 문자열(`'PredictionMarket'` · `'1'`)도 테스트
안에서 **7곳에 인라인**돼 있다(`:1465,1687,2227,2280,3154,3518` 외).

거절 사유 번호도 같다 — `test/PredictionMarket.ts:778` 의 `REASON` 상수가
`packages/shared/src/reject-reasons.ts` 를 리터럴로 옮겨 적었고, 주석이 그 이유를
*"contracts 워크스페이스는 `@app/shared` 에 의존하지 않으므로"* 라고 적었다.

**그 이유가 더는 성립하지 않는다.** 같은 파일 `:80` 의 `loadVector()` 가
`../../packages/test-vectors/...` 를 **상대 경로로 읽는다** — 워크스페이스 의존 없이
파일을 공유하는 방법이 이미 이 파일 안에 있다. `-192` 가 정산 산식에 대해 정확히 같은
문제를 그렇게 풀었고, 그때 남긴 경고가 이것이다:

> ⚠️ **값을 리터럴로 옮겨 적지 말 것.** 그러면 벡터가 바뀌어도 이쪽은 옛날 값으로
> 조용히 통과한다 — `-192` 이전이 정확히 그 상태였다.

EIP-712 타입과 사유 번호는 **아직 그 상태다.**

**현재 값은 일치한다** (§8 부록 A 에서 손으로 대조). 이 항목은 *"지금 틀렸다"* 가 아니라
*"틀려도 아무도 모른다"* 다.

### SCR-01 🟠 배포 스크립트 두 개가 약 280줄 중복이고 이미 갈라졌다

`deploy-local.ts`(338줄)와 `deploy-amoy.ts`(363줄)는 아래를 **전부 각자 갖고 있다.**

`DeploymentFile` · `DeployedContract` · `PointTokenView` · `PredictionMarketView` 인터페이스,
`assertAddress()` · `readExisting()` · `deployOne()` 함수, 배포 순서 ①②③, `decimals !== 0` 검사,
다섯 주소 대조 블록, `isNonceUsed` 확인, 산출물 기록, 주소 충돌 탐지, 백엔드 안내 출력.
파일 상단 30줄 주석 블록까지 거의 같다.

**이미 갈라진 지점이 둘이다.**

| 항목 | `deploy-local.ts` | `deploy-amoy.ts` |
|---|---|---|
| `INDEXER_START_BLOCK` 안내 | **없음** | 있음 (`:342`) — 빠뜨리면 인덱서가 블록 1부터 훑는다(`-368`) |
| admin ≠ relayer 검사 | **없음** | 있음 (`:196`) |

로컬에서 두 값이 문제가 안 되는 이유는 있다(하드햇 계정은 항상 다르고 블록 번호가 작다).
그러나 **그 판단을 한 흔적이 없다** — 한쪽에만 넣은 것인지 넣다 만 것인지 파일이 말하지 않는다.
다음에 한쪽을 고치는 사람은 나머지 한쪽을 고칠 이유를 알지 못한다.

---

## §5. 🟡 · 🔵 전수표

### 5-1. 🟡 품질 (17건)

| ID | 한 줄 | 위치 | 확인 |
|---|---|---|---|
| `PM-02` | `createEvent` 가 `metadataHash == 0` 을 막지 않는다. 나머지 세 인자는 *"이 값이면 그 이벤트는 영영 쓸모없다"* 를 이유로 막는데, 0 해시는 인덱서가 `pending_event_metadata` 와 영원히 맺어지지 못하는 같은 종류의 값이다 | `PredictionMarket.sol:523-560` | 파일로 확인 |
| `PM-03` | 토큰 호출의 반환값을 검사하지 않는다(`transferFrom`·`transfer` 3곳). 현재 `PointToken` 은 실패 시 revert 하므로 무해하나, 토큰 구현이 바뀌면 **풀은 늘고 예치는 안 된 상태**가 조용히 만들어진다 | `PredictionMarket.sol:763,861,909` | 코드 추적 |
| `PM-04` | 수수료율 `95/100` 이 식 안에 인라인된 매직넘버다. 이름도 상수도 없고 `immutable` 로도 뽑히지 않아 요율 변경 = 재배포다 | `PredictionMarket.sol:1346` | 파일로 확인 |
| `SCR-02` | `deploy-amoy.ts` 의 주소 충돌 경고 주석이 로컬 체인 서술 그대로다 — *"로컬 체인은 노드를 다시 띄우면 초기화되고"*. Amoy 에서는 거짓이다 | `contracts/scripts/deploy-amoy.ts:303` | 파일로 확인 |
| `SCR-03` | `deploy-local.ts` 가 `INDEXER_START_BLOCK` 을 안내하지 않는다 (`SCR-01` 의 구체적 결과) | `contracts/scripts/deploy-local.ts:277-289` | 파일로 확인 |
| `CFG-02` | `contracts/` 에 ESLint 설정이 없고 루트 `pnpm lint` 대상도 아니다 — TS 약 4,900줄이 한 번도 린트되지 않는다 | `package.json:16` · `contracts/` | 파일로 확인 |
| `CFG-03` | `solidity-coverage` 가 설치돼 있으나 `coverage` 스크립트도 CI 단계도 없다 — 커버리지를 한 번도 잰 적이 없다 | `contracts/package.json:12-22` · `infra/jenkins/run-ci.sh:31-35` | 파일로 확인 |
| `CFG-04` | `hardhat.config.ts` 에 `etherscan` 블록이 없어 Amoy 배포분이 **소스 검증되지 않았다**. 블록 탐색기에서 코드를 읽을 수 없다 — "투명하게 처리한다" 는 프로젝트 전제와 어긋난다 | `contracts/hardhat.config.ts` · `contracts/.env.example`(`ETHERSCAN_API_KEY` 주석이 이 사실을 이미 적어 둠) | 파일로 확인 |
| `CFG-05` | `contracts/package.json` 이 `packageManager` 를 따로 선언한다. 루트가 결정하는 값이라 무시되며, 두 값이 갈라지면 어느 쪽이 참인지 파일만 보고 알 수 없다 | `contracts/package.json:11` · `package.json:33` | 파일로 확인 |
| `CFG-06` | 정적 분석기(slither 등)를 도입하지 않았다. 🔴 0건이라는 이 감사의 결과도 그만큼만 신뢰해야 한다 | — | 파일로 확인(부재) |
| `CFG-07` | `has-changes.sh` 의 contracts 패턴에 `packages/shared/` 가 없다. `XPT-01` 의 사본 ② 만 바뀌면 컨트랙트 CI 가 아예 돌지 않는다 | `infra/jenkins/has-changes.sh:25` | 파일로 확인 |
| `TST-01` | 테스트 파일 헤더가 *"나머지 쓰기 함수는 아직 `NotImplemented` 로 되돌린다"* 라고 적는다. `-198` 이 지운 것이다 | `test/PredictionMarket.ts:19-20` | 파일로 확인 |
| `TST-02` | `deployWired()`·`now()` 가 각각 5벌, `signBet`·`place` 가 3벌 복제돼 있고 `loadFixture` 를 쓰지 않는다 — 144개 테스트가 매번 컨트랙트 2개를 새로 배포한다 | `test/PredictionMarket.ts:816,1623,2169,3095,3487` | 파일로 확인 |
| `TST-03` | `PointToken.ts` 는 커스텀 에러 셀렉터를 고정하지 않는다. `PredictionMarket.ts:416` 은 고정한다 — 같은 이유(BE 가 에러 조각을 손으로 선언한다)가 양쪽에 있는데 한쪽만 지킨다 | `test/PointToken.ts` | 파일로 확인 |
| `ART-01` | `deployments/31337.json` 의 `PredictionMarket` ABI 가 **스텁 시대 것**이다 — `error NotImplemented()` 가 남아 있고 `previewOdds`·`InvalidAmount`·`InvalidClosesAt`·`InvalidOptionCount`·`InvalidBetRange` 5개가 없다. `abi/` 는 테스트가 지키는데 여기는 아무도 안 본다 | `contracts/deployments/31337.json` | **실행 확인** (§7-2) |
| `DOC-01` | `settle` 의 ⚠️ 주석이 *"DB 쪽은 아직 전액 환불입니다 … 적중자 0명 정산에서 체인과 DB 가 다른 값을 말합니다"* 라고 경고하는데, `be/src/indexer/handlers/settle.ts:104-107` 은 이미 전원 미지급으로 처리한다. **경고가 낡았다** | `PredictionMarket.sol:614-616` | 코드 추적 |
| `DOC-02` | README 가 스텁 시대 서술을 두 곳에 남겼고, 34줄 앞의 자기 서술과 모순된다 | `contracts/README.md:121,131` (vs `:87`) | 파일로 확인 |

### 5-2. 🔵 사소 (7건)

| ID | 한 줄 | 위치 |
|---|---|---|
| `PT-01` | `event Approval` 이 선언만 되고 어디서도 방출되지 않는다 (`approve` 가 항상 revert) | `PointToken.sol:86` |
| `PT-02` | `_allowances` 매핑에 쓰는 경로가 없다. `allowance()` 를 `view` 로 유지하기 위한 의도된 죽은 상태이고 주석이 그렇게 적고 있다 — **지우자는 제안이 아니라 기록이다** | `PointToken.sol:128` |
| `PT-03` | `mint(to, 0)` 을 막지 않는다. `withdrawFor` 는 *"0 을 통과시키면 되돌릴 수 없는 로그가 남는다"* 를 이유로 `InvalidAmount` 를 두는데, 발행 쪽에는 같은 방어가 없다 | `PointToken.sol:263-271` |
| `PM-05` | `placeBetBatch` 에 배열 길이 상한이 없다. 묶음 편성은 릴레이어(`-186`) 몫이라고 주석이 위임하고 있으나, 컨트랙트 쪽 방어는 없다 | `PredictionMarket.sol:697` |
| `CFG-08` | `Dockerfile:22` 의 주석이 *"매니페스트가 하나라도 없으면 `--frozen-lockfile` 이 불일치로 실패한다"* 라고 단정하는데 **틀렸다**. `packages/shared/package.json` 을 복사하지 않는데도 설치가 통과한다 — §7-2 에서 재현해 확인했다 | `contracts/Dockerfile:22` |
| `DOC-03` | README 가 *"나중에 테스트넷에 올리면 `11155111.json` 처럼"* 이라고 Sepolia 를 예로 든다. ADR-0003 이 Amoy 로 확정했고 `deployments/80002.json` 이 이미 있다 | `contracts/README.md:281` |
| `DOC-04` | README 의 명령 표·배포 절차에 **Amoy(`deploy:amoy`)가 없다.** 로컬 배포만 설명하는데 커밋된 배포물은 둘이다 | `contracts/README.md:74-81,140-` |

---

## §6. 수정 계획 — 무엇을 어떤 순서로

`.sol` 을 고치는 것은 재배포를 뜻한다(§0-4). 그래서 **재배포가 필요 없는 것을 먼저 전부 치우고**,
재배포가 필요한 것은 한 번에 묶는다.

### 0단계 — 결정 (2026-09-14 확정)

| 항목 | 결정 |
|---|---|
| `PM-01` rake 처분 경로 | **② `sweepRake()` 를 추가한다** — 관리자가 정해진 주소로 회수한다 |
| 재배포 시 이전 컨트랙트 처리 | **무효화 장치를 함께 만든다** — 설계는 §6-0-1, 파생 결함은 `PT-04` |
| 문서 최신성 | **유지한다** — 1-6 을 필수로 둔다 |
| **`.sol` 변경 착수 시점** | **미정 — 뒤로 미룬다.** 범위가 커서 따로 판단한다 (S15P21A503-557) |

앞의 셋은 방향 결정이고, **언제 손대는지는 별개로 미뤄졌다.** 아래 §6-0-2 가 실제 실행 순서다.
§6-0-1 은 그때 쓸 설계이므로 착수 전까지 참고 자료로 둔다.

#### 6-0-2. 실행 순서 — 티켓으로 확정된 것 (2026-09-14)

감사 후속 작업은 에픽 **S15P21A503-556** `[DEV-블록체인] 컨트랙트 전수 감사 결함 수정` 아래
9건으로 쪼갰다. 담당은 전부 이정태.

| 차수 | 티켓 | 내용 | 이 문서의 단계 |
|---|---|---|---|
| **1차** | 558 | 서명 규약 사본을 공용 픽스처로 단일화 | 1-2 |
| | 559 | 문서·주석을 실제 구현과 맞추기 | 1-6 |
| **2차** | 562 | 정적 분석(slither) 도입 | 2단계 |
| | 563 | 배포 스크립트 공통부 분리 | 1-3 |
| | 564 | `deployments` 낡은 ABI 제거 | 1-1 |
| | 565 | Amoy 소스 검증(verify) | 4단계 |
| | 566 | contracts 를 루트 lint 에 편입 | 1-5 |
| | 567 | 커버리지 측정을 CI 에 추가 | 1-5 |
| | 568 | 테스트 픽스처를 `loadFixture` 로 정리 | 1-4 |
| **미정** | 557 | 수수료 회수 방안 결정 (`.sol` 변경·재배포 판단) | 0단계·3단계 |

**이 순서가 지키는 것과 깨는 것.**

- ✅ **562(slither)가 557 판단보다 먼저 온다.** §2-4 가 적어 둔 *"🔴 0건은 도구를 안 돌린
  결과"* 라는 한계가 557 을 결정하기 전에 메워진다. 새 🔴 가 나오면 재배포는 선택이 아니게 되고,
  557 의 고민 자체가 달라진다
- ✅ **563(배포 스크립트)이 어떤 재배포보다 먼저 온다.** 실전에서 처음 돌려 보는 상황을 피한다
- ⚠️ **565(verify)는 557 보다 앞선다.** 나중에 557 이 재배포로 결론 나면 **그 주소는 버려지고
  verify 를 다시 해야 한다.** 설정을 붙여 두는 일 자체는 재사용되므로 손해는 verify 실행 한 번이다.
  557 을 언제 볼지 모르는 상태에서 탐색기에 코드가 안 보이는 기간을 늘리는 것보다 낫다는 판단이다

> `TST-03`(PointToken 에러 셀렉터 고정)만 아직 티켓이 없다. SP 1 규모다.

세 결정이 3단계의 범위를 바꿨다. 아래 §6-0-1 이 그 설계다.

#### 6-0-1. `sweepRake()` + 무효화 장치 설계

**(가) `sweepRake(address to)` — 회수 가능한 금액만 움직인다**

가장 큰 위험은 *"관리자가 실수로 미수령 배당까지 쓸어 간다"* 이다. 잔액에서 채무를 빼는
방식(`balanceOf - 미지급 채무`)은 채무 원장을 새로 들여야 하고, 그 원장이 틀리면 그대로
사용자 돈이 나간다. **더 짧고 안전한 방법이 있다.**

```solidity
uint256 private _sweepable;      // settle 이 rake 만큼만 올린다

// settle() 안, 로그 발행 직전
_sweepable += rake;

function sweepRake(address to) external {
    if (msg.sender != _admin) revert NotAdmin();
    if (to == address(0)) revert ZeroAddress();
    uint256 amount = _sweepable;
    if (amount == 0) revert NothingToSweep();
    _sweepable = 0;                                   // effects 먼저
    IPointToken(_token).transfer(to, amount);
    emit RakeSwept(to, amount);
}
```

**왜 안전한가 — 산식이 증명한다.** 한 이벤트의 지급 총액은
`Σ floor(staked × netPool / winnerPool) ≤ netPool = totalPool − rake` 다. 즉 그 이벤트가
받은 예치금 중 **최소 `rake` 만큼은 어떤 경우에도 지급 대상이 아니다.** 이벤트별로 성립하므로
합해도 성립한다 — 마켓 잔액 ≥ `Σ rake` = `_sweepable` 이 항상 참이다. 채무 원장이 필요 없다.

- `cancel` 은 `rake` 를 계산하지 않으므로 `_sweepable` 을 건드리지 않는다 (전액 환불 유지)
- 적중자 0명(`winnerPool == 0`)이면 `rake == totalPool` 이라 풀 전체가 회수 대상이 된다
- **절사 먼지(dust)는 회수되지 않는다.** 먼지를 회수하려면 *"이제 아무도 수령하지 않는다"* 를
  판정해야 하고, 그것은 수령 마감 시한이라는 새 개념을 들여온다. **이번 범위에 넣지 않는다**
  — 정산당 최대 (승자 수 − 1) 포인트다

**(나) 무효화 — 먼저 확인해야 할 사실이 하나 있다**

`PointToken.setMarket` 은 **1회성이고 되돌릴 수 없다**(`PointToken.sol:204-209`).

```solidity
if (_market != address(0)) revert MarketAlreadySet();
```

그래서 `PredictionMarket` 만 새로 배포하면 **새 마켓은 토큰 권한을 얻을 수 없다.**
`transferFrom`·`transfer`·`burnFrom` 이 전부 `NotMarket` 으로 되돌아 예치도 지급도 소각도
못 한다. 즉 **마켓 재배포는 토큰 재배포를 강제하고, 토큰이 새로 배포되면 모든 사용자 잔액이
0 에서 시작한다.** 이 대가는 지금 어느 문서에도 적혀 있지 않다 (→ `PT-04`).

따라서 "무효화 장치" 는 두 조각이 함께 있어야 뜻이 있다.

| 조각 | 어디에 | 하는 일 |
|---|---|---|
| ① `retire()` | `PredictionMarket` | 신규 유입만 막는다. 정리는 계속 된다 |
| ② `migrateMarket()` | `PointToken` | 토큰을 유지한 채 operator 를 새 마켓으로 넘긴다 |

**① `retire()` — 한 방향, 관리자 전용**

```solidity
bool private _retired;

function retire() external {
    if (msg.sender != _admin) revert NotAdmin();
    if (_retired) revert AlreadyRetired();
    _retired = true;
    emit MarketRetired();
}
```

`createEvent` 와 `placeBetBatch` 만 막는다. `settle` · `cancel` · `claimFor` · `withdrawFor` 는
**열어 둔다** — 이미 예치된 돈을 참가자에게 돌려줄 경로가 살아 있어야 하기 때문이다.
`placeBetBatch` 는 revert 하지 않고 항목별 거절로 처리한다(그 함수의 유일한 revert 는 권한
실패뿐이라는 규칙을 지킨다). 사유 번호는 기존 `EVENT_NOT_OPEN(4)` 을 재사용한다 — 새 번호를
만들면 `packages/shared` · 인덱서 · 화면 문구가 전부 따라 움직여야 한다.

**② `migrateMarket()` — ADR-0005 를 바꾸는 결정이다**

이것 없이는 (나)의 전제가 성립하지 않는다. 그런데 **ADR-0005 결정 2 가
*"배포 후 바뀌지 않는 고정 operator"* 를 명시**하고, `PointToken.sol` 상단 주석이
`immutable` 만큼은 아니어도 그 성질을 지킨다고 적어 두었다. 바꾸면 위험이 하나 생긴다 —
**민터 키가 털리면 `_market` 을 공격자 컨트랙트로 돌려 전체 잔액을 가져갈 수 있다.**
지금은 `_market` 이 고정이라 민터 키의 피해 범위가 "포인트 추가 발행" 으로 묶여 있다.

그래서 두 단계로 좁힌다.

```solidity
address private _pendingMarket;

/// 1단계: 후보를 등록한다. 민터만.
function proposeMarket(address next) external { ... _pendingMarket = next; emit MarketProposed(next); }

/// 2단계: **현재 마켓이 은퇴한 뒤에만** 승격된다. 민터만.
function migrateMarket() external {
    if (msg.sender != _minter) revert NotMinter();
    if (_pendingMarket == address(0)) revert NoPendingMarket();
    if (!IRetirable(_market).retired()) revert MarketNotRetired();   // ← 핵심
    _market = _pendingMarket;
    _pendingMarket = address(0);
    emit MarketMigrated(_market);
}
```

**`retired()` 를 요구하는 것이 이 설계의 핵심이다.** 공격자가 민터 키만으로는 승격시킬 수
없다 — 현재 마켓이 관리자 키로 `retire()` 된 상태여야 한다. 두 키가 같은 계정이라
(ADR-0005 §근거 4: 민터 = 관리자) 키 분리 효과는 없지만, **두 트랜잭션이 필요하고 그 사이에
`MarketRetired` 로그가 남는다** — 조용히 일어나지 않는다.

> ⚠️ **이것은 ADR 변경이다.** ADR-0005 를 고치거나 새 ADR 을 쓰지 않고 코드만 바꾸면
> 문서와 코드가 갈라진다 (`CLAUDE.md` §3: *"되돌리기 어려운 결정은 `docs/adr/`"*).
> §6 3단계에 ADR 작업을 항목으로 넣었다.

**(다) 운영 순서** — 무효화는 함수가 아니라 절차다.

```text
① 새 마켓 v2 배포 (token 주소는 기존 토큰 그대로)
② token.proposeMarket(v2)                     ← 민터
③ v1 의 남은 이벤트를 전부 settle 또는 cancel   ← 관리자
④ v1.retire()                                 ← 관리자. 이후 신규 유입 없음
⑤ v1 의 미수령 배당·환불을 전부 claimFor 로 소진 ← 릴레이어
⑥ v1.sweepRake(운영 주소)                      ← 관리자. v1 에 남는 것은 먼지뿐
⑦ token.migrateMarket()                        ← 민터. 이제 v1 은 아무 권한도 없다
⑧ BE .env 의 CHAIN_MARKET_ADDRESS 교체 · 인덱서 커서 조정
```

**⑤ 를 ⑦ 보다 먼저 해야 한다.** 순서를 뒤집으면 v1 이 `NotMarket` 이 되어 미수령분을
영영 지급할 수 없다. 이 순서를 `README.md` 와 결과 문서에 절차로 남긴다.

> 🔴 **⑤ 가 끝나지 않을 수 있다.** 수령은 사용자 서명이 있어야 하는데, 안 받아 가는 사람을
> 강제할 수단이 없다. 그 경우 v1 에 남는 돈을 어떻게 할지는 **이번 범위 밖**이고,
> 실제로 migration 을 하게 될 때 결정할 항목으로 §9 위험 5 에 올린다.

### 1단계 — 재배포 없이 되는 것 (🟠 2 · 🟡 12 · 🔵 3)

| 순서 | 하는 일 | 해소 |
|---|---|---|
| 1-1 | **산출물 드리프트 제거** — `deploy:local` 재실행으로 `deployments/31337.json` 갱신 + `deployments/*.json` 의 ABI 가 `abi/` 와 같은지 검사하는 테스트 추가 | `ART-01` |
| 1-2 | **서명 규약 단일화** — §6-1-1 의 방식으로 리터럴 사본을 없앤다 | `XPT-01` |
| 1-3 | **배포 스크립트 통합** — 공통부를 `scripts/lib/deploy-common.ts` 로 빼고 두 스크립트를 네트워크별 차이만 남긴다. `INDEXER_START_BLOCK` 안내를 공통부에 둔다 | `SCR-01` `SCR-02` `SCR-03` |
| 1-4 | **테스트 픽스처 정리** — `loadFixture` 도입, `deployWired`/`now`/`signBet`/`place` 를 describe 밖 한 벌로 | `TST-02` |
| 1-5 | **CI 보강** — contracts ESLint 설정 + 루트 `lint` 에 편입, `coverage` 스크립트·CI 단계, `has-changes.sh` 에 `packages/shared/` 추가 | `CFG-02` `CFG-03` `CFG-07` |
| 1-6 | **문서·주석 정합** — 스텁 시대 서술 3곳, `settle` 의 낡은 ⚠️, Sepolia 예시, Amoy 절차 추가, `Dockerfile` 주석 정정, `packageManager` 중복 제거 | `DOC-01`~`04` `TST-01` `CFG-05` `CFG-08` |
| 1-7 | **`PointToken` 에러 셀렉터 고정 테스트** 추가 | `TST-03` |

#### 6-1-1. 서명 규약 단일화 — "의존성이 새로 묶이는가" 에 대한 답

**묶이지 않는다.** 확인한 사실 셋이다.

1. **`packages/test-vectors` 는 워크스페이스 프로젝트가 아니다.** `package.json` 이 없다
   (파일로 확인). `pnpm-workspace.yaml` 의 `packages/*` 가 잡는 것은 `package.json` 이 있는
   디렉터리뿐이라, 이 폴더는 pnpm 에게 **그냥 파일 묶음**이다
2. **`contracts` 는 이미 그것을 읽고 있다.** `test/PredictionMarket.ts:80` 의 `loadVector()` 가
   `../../packages/test-vectors/...` 를 **상대 경로**로 읽는다. 추가 파일 하나를 같은 폴더에
   두는 것은 구조적으로 아무것도 바꾸지 않는다
3. **`@app/shared` 를 의존성으로 넣는 것과는 전혀 다른 일이다.** 그쪽은 `package.json` 항목 ·
   락파일 변경 · `pnpm build` 선행(=`dist/` 생성) 이 따라온다 — `run-ci.sh` 의 fe·be 분기가
   `pnpm --filter @app/shared build` 를 먼저 부르는 이유가 그것이다. **JSON 은 빌드가 없다**

**진짜 비용은 다른 데 있다 — 사본이 4개가 되는 것.** JSON 을 그냥 추가하면
컨트랙트 · `eip712.ts` · 테스트 리터럴 · JSON 이 되어 원래 문제가 커진다.
그래서 **JSON 을 독립 사본이 아니라 "검사받는 거울" 로 만든다.**

```text
원천        packages/shared/src/eip712.ts          ← TS 상수. 여기만 사람이 고친다
  │  (jest 가 같은지 본다)
거울        packages/test-vectors/eip712/*.json    ← 빌드 산출물이 아니라 커밋된 거울
  │  (상대 경로로 읽는다)
소비자      contracts/test/PredictionMarket.ts     ← 리터럴 3벌 + 도메인 7벌을 여기서 지운다
```

- **신규** `packages/shared/src/eip712.spec.ts` — JSON 이 `EIP712_DOMAIN_NAME` ·
  `*_EIP712_TYPES` 와 같은지 단언한다. `packages/shared` 는 이미 jest 와 ethers 를 갖고 있어
  (`package.json` 확인) **새 의존성이 필요 없다**
- 거절 사유 번호도 같은 방식. 기존 `reject-reasons.spec.ts` 에 단언을 더한다

**두 CI 레인이 사슬로 맞물린다** (`run-ci.sh` · `has-changes.sh` 로 확인).

| 누가 무엇을 고치면 | 어느 레인이 돌고 | 무엇이 깨지나 |
|---|---|---|
| `eip712.ts` 만 고치고 거울을 안 고침 | `be` (패턴에 `packages/` 포함) → `pnpm --filter @app/shared test` | 거울 대조 spec 이 실패 |
| 거울을 고침 | `contracts` (패턴에 `packages/test-vectors/` 포함) | 그 값으로 서명해 컨트랙트에 넣으므로, 컨트랙트와 어긋나면 실패 |

즉 **두 사본이 갈라지는 모든 경로가 CI 에서 막힌다.** 지금은 셋 다 손으로만 맞춰져 있다.

> `CFG-07`(`has-changes.sh` 에 `packages/shared/` 추가)은 이 사슬이 있으면 필수는 아니지만,
> 거울을 거치지 않는 변경까지 덮으므로 1-5 에 그대로 둔다.

### 2단계 — 정적 분석 도입 (🟡 1)

slither 를 로컬·CI 에서 한 번 돌리고 **결과를 이 문서에 덧붙인다.** 새 🔴 가 나오면 3단계 범위가 바뀐다.
→ `CFG-06`

### 3단계 — `.sol` 변경과 재배포 (🟠 2 · 🟡 3 · 🔵 2)

0단계 결정으로 **착수가 확정됐다.** `.sol` 을 여는 것은 이번 한 번이므로
**전부 한 번에 묶어 한 번만 배포한다.**

| 순서 | 항목 | 변경 | 해소 |
|---|---|---|---|
| 3-1 | ADR 먼저 | ADR-0005 를 고치거나 새 ADR 을 쓴다 — ① rake 를 회수한다(결정 기록) ② 고정 operator 를 **2단계 교체 가능**으로 바꾼다(결정 2 수정) | `PM-01` `PT-04` |
| 3-2 | `PredictionMarket` | `_sweepable` + `sweepRake(address to)` + `RakeSwept` · `NothingToSweep` | `PM-01` |
| 3-3 | `PredictionMarket` | `_retired` + `retire()` + `retired()` 조회 + `MarketRetired` · `AlreadyRetired`. `createEvent` 차단, `placeBetBatch` 는 `EVENT_NOT_OPEN(4)` 거절 | `PT-04` |
| 3-4 | `PointToken` | `proposeMarket` · `migrateMarket` · `MarketProposed` · `MarketMigrated` · `NoPendingMarket` · `MarketNotRetired`. `setMarket` 은 최초 1회용으로 남긴다 | `PT-04` |
| 3-5 | `PredictionMarket` | `createEvent` 에 `metadataHash == 0` 거부 + `InvalidMetadataHash` | `PM-02` |
| 3-6 | `PredictionMarket` | 토큰 호출 반환값 검사 3곳 | `PM-03` |
| 3-7 | `PredictionMarket` | 수수료율을 이름 있는 상수로 | `PM-04` |
| 3-8 | 양쪽 | `mint(to, 0)` 거부 · `placeBetBatch` 배열 길이 상한 | `PT-03` `PM-05` |
| 3-9 | 후속 | `export-abi` 재실행 · `deployments/*.json` 갱신 · BE `.env` 교체 · 인덱서 커서 조정 · README 에 §6-0-1(다) 운영 순서 기재 | — |

⚠️ **3단계는 양쪽 ABI 를 크게 바꾼다.** `PredictionMarket` 함수 11 → 13,
`PointToken` 함수 14 → 17, 이벤트·에러 다수 추가. 아래를 **같은 MR 에서** 올려야 한다.

- `test/*.ts` 의 "함수 N개뿐이다" 개수 고정과 셀렉터·topic0 리터럴
- `abi/*.json` · `deployments/*.json`
- `be/src/clients/chain` 의 에러 조각 선언 (`-352` 가 지적한 `mapEthersError` 분기)

**`MARKET_EVENT_FRAGMENTS` 8종은 건드리지 않는다** — 새 이벤트(`RakeSwept` ·
`MarketRetired` 등)는 인덱서가 볼 대상이 아니다. 감시 목록을 늘리면 프로젝션 규약이 바뀐다.

> 🔴 **3-4 는 되돌릴 수 없는 설계 변경이다.** `_market` 을 고정에서 교체 가능으로 바꾸면
> 민터 키의 피해 범위가 "추가 발행" 에서 "**전체 잔액**" 으로 넓어진다. §6-0-1(나)②의
> `retired()` 요구가 그 완화책이고, 그 이상은 키 분리(민터 ≠ 관리자)뿐인데 그것은
> ADR-0005 §근거 4 를 다시 여는 일이라 **이번 범위 밖**이다.

### 4단계 — Amoy 소스 검증 (🟡 1)

`hardhat.config.ts` 에 `etherscan` 블록을 붙이고 배포분을 verify 한다. 3단계 재배포가
확정됐으므로 **반드시 그 뒤에** 한다. → `CFG-04`

### 손대지 않는 것 (🔵 2)

`PT-01`(방출되지 않는 `event Approval`) · `PT-02`(쓰이지 않는 `_allowances`)는
**의도된 죽은 선언**이다. 둘 다 `allowance()` 표면을 ERC20 답게 유지하기 위한 것이고
소스 주석이 그 이유를 적어 두었다. 지우면 지갑·탐색기의 ERC20 인식이 깨진다 —
**기록으로만 남기고 조치하지 않는다** (`CLAUDE.md` §2-3: 관련 없는 dead code 는 보고만 한다).

---

## §7. 검증

### 7-1. 각 단계의 확인 방법

| 단계 | 확인 방법 |
|---|---|
| 1-1 | 새 테스트가 **현재 코드에서 먼저 실패**하는 것을 확인한 뒤 `deployments/` 를 갱신해 통과시킨다 |
| 1-2 | 픽스처의 `Bet` 타입 문자열을 일부러 한 글자 바꾸면 컨트랙트 테스트가 깨지는지 본다. 안 깨지면 단일화가 안 된 것이다 |
| 1-3 | 통합 후 `pnpm chain:node` + `pnpm chain:deploy:local` 이 끝까지 통과하고, 출력에 `INDEXER_START_BLOCK` 이 있는지 본다. Amoy 는 `--network amoy` 없이 실행해 거부 메시지가 나오는 것까지 |
| 1-4 | `pnpm --filter contracts test` 통과 + **테스트 수가 144 그대로**인지. 소요 시간을 전후 비교해 기록한다 |
| 1-5 | `pnpm lint` 가 contracts 를 포함해 통과. 커버리지 리포트가 생성되고 수치를 결과 문서에 적는다 |
| 1-6 | `grep -rn "스텁\|NotImplemented\|11155111" contracts/` 가 비는지 |
| 2 | slither 출력 전문을 결과 문서에 붙이고, High/Medium 을 이 문서의 ID 체계로 편입 |
| 3 | §7-1-1 |
| 4 | Polygonscan 에서 소스가 보이는지 육안 확인 |

#### 7-1-1. 3단계 — `sweepRake` · `retire` · `migrateMarket` 을 무엇으로 검증하는가

새 함수 셋은 **돈을 옮기거나 권한을 넘긴다.** 아래를 테스트로 못 박지 않으면 올리지 않는다.

| 검증할 명제 | 어떻게 |
|---|---|
| `sweepRake` 가 **미수령 배당을 건드릴 수 없다** | 적중자 3명 정산 → 1명만 수령 → `sweepRake` → **나머지 2명이 원래 금액 그대로 수령되는지**. 이 하나가 핵심이다 |
| 회수액이 정확히 `Σ rake` 다 | 공용 벡터 시나리오 1·2·5·6·8 을 돌린 뒤 `sweepRake` 금액이 각 `EventSettled.rake` 의 합과 같은지 |
| 적중자 0명 풀 전체가 회수된다 | 시나리오 3 (`winnerPool == 0`, `rake == totalPool`) |
| 취소는 회수 대상이 아니다 | 시나리오 4 → `sweepRake` 가 `NothingToSweep` |
| 두 번 쓸어도 두 번 나가지 않는다 | 연속 호출 시 두 번째가 `NothingToSweep` (`_sweepable = 0` 이 외부 호출 **앞**) |
| 관리자만 | 릴레이어·일반 계정 → `NotAdmin` |
| `retire` 후 신규 유입만 막힌다 | `createEvent` → revert, `placeBetBatch` → `EVENT_NOT_OPEN(4)` 거절 로그, **`settle`·`cancel`·`claimFor`·`withdrawFor` 는 그대로 통과** |
| `retire` 는 한 방향 | 두 번째 호출 → `AlreadyRetired`. 되돌리는 함수가 **없는지** ABI 개수 고정으로 |
| `migrateMarket` 이 은퇴 전에는 안 된다 | v1 을 `retire` 하지 않고 시도 → `MarketNotRetired` |
| 승격 후 옛 마켓이 무력해진다 | v1 으로 `placeBetBatch`·`claimFor` → `NotMarket` 으로 되돌아가는지 |
| 승격 후 새 마켓이 동작한다 | v2 로 예치·지급·소각 전 경로 |
| **잔액이 보존된다** | migration 전후 `balanceOf` · `totalSupply` 가 같은지 — `PT-04` 가 풀렸다는 증거 |
| §6-0-1(다) 순서를 지키지 않으면 실패한다 | ⑦ 을 ⑤ 보다 먼저 한 시나리오에서 미수령분이 `NotMarket` 으로 막히는 것을 **테스트로 고정**한다 |

그 뒤 `pnpm --filter contracts test` · `pnpm test`(루트, 공용 벡터 대조 포함) ·
재배포 후 `deploy` 스크립트의 다섯 주소 대조가 통과해야 한다.

### 7-2. 이 티켓에서 실제로 실행한 것

**문서만 바뀌므로 `pnpm lint` · `pnpm typecheck` 는 실행 대상이 아니다.**
감사 중 돌린 것은 읽기·대조 목적의 아래 셋뿐이다.

| 명령 | 결과 |
|---|---|
| `abi/*.json` ↔ `deployments/*.json` ABI 대조 (node 스크립트) | `PointToken` 양쪽 **일치**. `PredictionMarket` 은 `80002` **일치** · `31337` **불일치** → `ART-01` |
| 매니페스트 4개만 둔 사본에서 `pnpm install --frozen-lockfile --filter contracts... --lockfile-only` | **통과**. `packages/shared` 가 없어도 실패하지 않는다 |
| 같은 사본에 락파일에 없는 의존성을 넣고 재실행 (음성 대조) | `ERR_PNPM_OUTDATED_LOCKFILE` 발생 → 검사가 살아 있음이 확인됨 |

두 번째·세 번째는 **가설을 기각하기 위해** 돌렸다. 처음에는
*"`Dockerfile` 이 `packages/shared/package.json` 을 복사하지 않으므로
`packages/shared` 가 추가된 2026-08-31 이후 chain 컨테이너 빌드가 깨졌을 것"* 이라고 봤다.
재현 결과 **그렇지 않았고**, 남은 것은 그 단정을 적어 둔 주석이 틀렸다는 사실뿐이다(`CFG-08`).
docker 이미지를 실제로 빌드하지는 않았다.

### 7-3. 실행하지 못한 검증

- `pnpm --filter contracts test` · `compile` · `typecheck` — **인용한 테스트 144건의 통과 여부 미확인**
- slither 등 정적 분석 — 🔴 0건이라는 결론의 한계 (§2-4)
- docker 이미지 빌드 (`--profile chain`)
- 가스 실측 — `TST-02` 가 주장하는 시간 단축 효과의 크기 미확인
- Amoy 배포물이 현재 소스와 같은 바이트코드인지 — ABI 는 일치하나(§7-2) **바이트코드는 대조하지 않았다**
- **`PT-04` 의 복구 비용** — 토큰 재배포 후 전 사용자 잔액을 DB 에서 다시 `mint` 할 도구가
  백엔드에 있는지 확인하지 않았다 (`be/` 는 범위 밖). 3단계 착수 전에 백엔드 담당과 확인해야 한다
- **§6-0-1 의 설계는 아직 컴파일되지 않은 의사코드다.** `retired()` 를 읽기 위한 인터페이스
  선언, `_sweepable` 슬롯 배치, 새 에러의 셀렉터 충돌 여부는 구현 단계에서 확인한다

---

## §8. 부록

### 부록 A. 컨트랙트가 선언한 외부 불변식 — 전수 대조 결과

컨트랙트 주석이 *"X 와 달라선 안 된다"* 고 선언한 것을 전부 원본과 대조했다. **전부 일치한다.**

| 불변식 | 대조 상대 | 결과 |
|---|---|---|
| EIP-712 도메인 `name`/`version` | `packages/shared/src/eip712.ts` `EIP712_DOMAIN_NAME`/`_VERSION` | ✅ `PredictionMarket` / `1` |
| `Bet` 타입 문자열 | `BET_EIP712_TYPES` | ✅ 6필드 이름·타입·순서 일치 |
| `Claim` 타입 문자열 | `CLAIM_EIP712_TYPES` | ✅ 4필드 일치 |
| `Withdraw` 타입 문자열 | `WITHDRAW_EIP712_TYPES` | ✅ 4필드 일치 (`account` 명칭 포함) |
| `RejectReason` 1~7 | `packages/shared/src/reject-reasons.ts` `REJECT_REASONS` | ✅ 번호·코드 일치. 8·9 는 수령 전용이라 enum 에 없음 — 의도대로 |
| 도메인 이벤트 8종 | `be/src/clients/chain/watched-events.ts` `MARKET_EVENT_FRAGMENTS` | ✅ 이름·타입·`indexed` 전부 일치 |
| `Transfer` 이벤트 | `TOKEN_EVENT_FRAGMENTS` | ✅ 일치 |
| 배당 산식 `floor(staked × netPool / winnerPool)` | `be/src/indexer/handlers/settle.ts:137,149` | ✅ 일치. `netPool = totalPool − rake` 도 동일 |
| 정산 시나리오 1~8 | `packages/test-vectors/payout/settlement.json` | ✅ 컨트랙트 테스트가 **파일을 직접 읽어** 대조 중 |
| `abi/*.json` ↔ 컴파일 산출물 | `test/*.ts` 의 "ABI 가 컴파일 산출물과 같다" | ✅ 테스트가 지킴 (실행은 안 함) |

**이 표가 `XPT-01` 의 근거다** — 전부 맞는데, 맞는지 확인한 것이 사람(이 감사)뿐이다.

### 부록 B. 반례를 찾으려 했으나 이미 막혀 있던 것

각 항목은 *"이렇게 하면 깨지지 않을까"* 를 코드로 추적한 결과다. 결함이 아니라 **판정 기록**이다.

| 시도한 공격/시나리오 | 왜 막혀 있나 |
|---|---|
| 배치 안에서 같은 사람이 두 번 참가 | `_checkBet` 의 `ALREADY_PARTICIPATED` 가 `_bets` 를 매 항목마다 다시 읽는다 (테스트 `:1257`) |
| 배치 안에서 잔액을 나눠 여러 이벤트에 초과 베팅 | `balanceOf` 를 항목마다 **다시 읽는다**. 앞 항목의 `transferFrom` 이 이미 반영됐다 |
| 마켓 잔액보다 많이 지급시키기 | 정산당 지급 총액 ≤ `netPool` < `totalPool` ≤ 그 이벤트가 받은 예치액. 내림 나눗셈이라 초과 불가 |
| 정산 후 베팅을 밀어 넣어 `winnerPool` 흔들기 | `_checkBet` 의 `state != OPEN` 이 막는다. `settle` 이후 `_optionPool` 은 동결된다 |
| 서명 가변성으로 같은 서명 두 번 쓰기 | `_HALF_CURVE_ORDER` 로 상위 절반 `s` 거부 + 비트맵 논스 |
| `ecrecover` 실패를 0 주소 서명자로 통과시키기 | 세 진입점 모두 `bettor/account == address(0)` 을 함께 본다 (`:720,829,967`) |
| 다른 체인/포크의 서명 재사용 | `_domainSeparator()` 가 `block.chainid` 를 **호출 시점에** 넣는다 (캐시 안 함) |
| 남의 주소로 논스를 소모시키기 | 서명 검사가 논스 소비보다 **앞**이다 (세 함수 모두) |
| 재진입으로 이중 수령 | `_claimed` 를 외부 호출 **전에** 쓴다. `PointToken` 은 사용자 코드를 부르지 않는다 |
| `winnerPool == 0` 인데 나눗셈이 도는 경우 | 미적중 검사(`:874`)에서 전원 걸러져 나눗셈에 도달하지 않는다 |
| 논스 워드 덮어쓰기로 255개 기록 지우기 | `_tryUseNonce` 가 `bits \| bit` 로 얹는다 (테스트 `:1574`) |
| 마켓 자신의 잔액을 `withdrawFor` 로 태우기 | 컨트랙트는 ECDSA 서명을 만들 수 없다 |
| 논스 공간(uint64 난수) 충돌로 정상 요청이 거부 | `packages/shared/src/nonce.ts` — 계정당 요청 수를 감안하면 무시할 수준. 충돌 시 결과는 거부(안전 방향) |

### 부록 C. 후속 티켓 분해 제안

| # | 제목(안) | 범위 | 심각도 |
|---|---|---|---|
| 1 | [블록체인] 배포 산출물 ABI 드리프트 제거와 대조 테스트 | `ART-01` | 🟡 |
| 2 | [블록체인] EIP-712 서명 규약을 공용 픽스처로 단일화 | `XPT-01` `CFG-07` | 🟠 |
| 3 | [블록체인] 배포 스크립트 공통부 분리 | `SCR-01`~`03` | 🟠 |
| 4 | [블록체인] 컨트랙트 테스트 픽스처 정리(`loadFixture`) | `TST-02` `TST-03` | 🟡 |
| 5 | [블록체인] contracts lint·coverage 를 CI 에 편입 | `CFG-02` `CFG-03` `CFG-05` | 🟡 |
| 6 | [블록체인] 컨트랙트 문서·주석 정합 (스텁 시대 서술 제거) | `DOC-01`~`04` `TST-01` `CFG-08` | 🟡 |
| 7 | [블록체인] slither 정적 분석 도입과 1차 결과 반영 | `CFG-06` | 🟡 |
| 8 | [블록체인] ADR-0005 개정 — rake 회수와 교체 가능 operator | `PM-01` `PT-04` (3-1) | 🟠 |
| 9 | [블록체인] `sweepRake` · `retire` · `migrateMarket` 구현 | `PM-01` `PT-04` (3-2~3-4) | 🟠 |
| 10 | [블록체인] 컨트랙트 방어 보강 (`metadataHash`·반환값·상수화·0금액·배치상한) | `PM-02`~`05` `PT-03` (3-5~3-8) | 🟡 |
| 11 | [블록체인] 컨트랙트 재배포와 백엔드 전환 | 3-9 · BE `.env` · 인덱서 커서 | 🟠 |
| 12 | [블록체인] Amoy 배포분 소스 검증(verify) | `CFG-04` | 🟡 |

1·4·5·6 은 서로 독립이라 병렬로 가도 된다.
**8 → 9 → 10 → 11 → 12 는 순서가 있다** — ADR 이 먼저이고, 재배포(11)는 한 번만 하며,
verify(12)는 그 뒤다. 9·10 은 코드가 같은 파일이라 한 MR 로 합쳐도 된다.

---

## §9. 남은 위험

1. **🔴 0건은 도구를 안 돌린 상태의 결과다.** 2단계(slither)가 이 문서의 결론을 바꿀 수 있다.
   그 전까지 *"컨트랙트에 치명 결함이 없다"* 고 대외적으로 말하지 않는 편이 안전하다
2. **Amoy 배포물의 바이트코드를 대조하지 않았다.** ABI 는 현재 소스와 일치하지만(§7-2),
   그것이 같은 컴파일 산출물이라는 증명은 아니다 — `CFG-04`(verify)가 이 공백을 정확히 메운다
3. **🔴 `migrateMarket` 은 민터 키의 피해 범위를 넓힌다.** 지금은 그 키가 털려도 "추가 발행"
   까지인데, 교체 가능해지면 **전체 잔액**이 된다. §6-0-1(나)②의 `retired()` 요구가 완화책이지만
   민터 = 관리자(ADR-0005 §근거 4)라 **키 분리 효과는 없다.** 이것을 알고 고르는 것이 3-1(ADR)의
   내용이어야 한다
4. **🔴 migration ⑤ 가 끝나지 않을 수 있다.** 미수령 배당은 사용자 서명이 있어야 지급되는데,
   안 받아 가는 사람을 강제할 수단이 없다. 그러면 ⑦(`migrateMarket`)을 영원히 못 하거나,
   못 받은 사람을 버리고 넘어가야 한다. **실제로 migration 을 할 때 정책을 정해야 한다** —
   후보는 수령 마감 시한, 또는 옛 마켓 잔여분을 새 토큰에서 관리자가 대신 `mint` 해 주는 보상
5. **`sweepRake` 는 먼지를 회수하지 못한다.** 설계상 그렇다(§6-0-1 가). 정산당 최대
   (승자 수 − 1) 포인트가 계속 쌓이므로, 장기 운영 시 규모를 한 번은 재 봐야 한다
6. **기준선 이동.** 이 문서의 줄 번호는 `f8796d7a` 기준이다. 착수 전에 해당 파일을 먼저 열어
   확인하라

# S15P21A503-558 — 컨트랙트 서명 규약 사본을 공용 픽스처로 단일화 (계획)

- 티켓: [S15P21A503-558](https://ssafy.atlassian.net/browse/S15P21A503-558)
- 제목: [블록체인] 컨트랙트 서명 규약 사본을 공용 픽스처로 단일화
- 브랜치: `chore/S15P21A503-558-eip712-shared-fixture`
- 담당: 이정태
- 상위 에픽: [S15P21A503-556](https://ssafy.atlassian.net/browse/S15P21A503-556) `[DEV-블록체인] 컨트랙트 전수 감사 결함 수정`
- 설계 원본: [`S15P21A503-543-contracts-full-audit-plan.md`](./S15P21A503-543-contracts-full-audit-plan.md) §4(`XPT-01`) · §6-1-1

## 완료 기준 (티켓 원문)

- `packages/test-vectors/eip712/` 거울 JSON 을 두고 `packages/shared` 스펙이 TS 상수와 같은지 단언한다 (거절 사유 번호 포함)
- 컨트랙트 테스트가 그 JSON 을 읽어 서명하고, 타입 리터럴 3벌·도메인 리터럴 7벌을 제거한다
- 거울 값을 한 글자 바꾸면 컨트랙트 테스트가 실제로 깨지는 것을 확인한다
- `has-changes.sh` 의 contracts 패턴에 `packages/shared/` 를 추가한다

---

## 1. 왜 이 작업이 필요한가

EIP-712 서명이 성립하려면 **도메인(name·version) · 타입 정의(필드 이름·타입·순서)** 가 서명하는 쪽과
검증하는 쪽에서 글자 하나까지 같아야 한다. 타입 문자열이 달라지면 typehash 가 달라지고,
그 순간 **서명은 정상적으로 만들어지는데 컨트랙트만 거부한다.** 사용자에게는
`SIGNATURE_INVALID` 하나만 보이므로 원인을 추적하기 어렵다.

지금 이 규약은 세 곳에 각각 적혀 있다.

| # | 위치 | 형태 |
|---|---|---|
| ① | `contracts/contracts/PredictionMarket.sol:1135,1138,1147,1160,1177` | `keccak256("Bet(...)")` 등 Solidity 상수 |
| ② | `packages/shared/src/eip712.ts` | `EIP712_DOMAIN_NAME` · `*_EIP712_TYPES` — BE 가 실제로 쓰는 원천 |
| ③ | `contracts/test/PredictionMarket.ts` | 테스트 안의 리터럴 |

그런데 **③ 은 ① 만 검증한다.** ③ 이 자기가 적은 값으로 서명해 ① 에 넣어 보기 때문에,
①③ 이 같으면 통과한다. 즉 **② 가 혼자 바뀌면 컨트랙트 테스트는 전부 초록인 채로
실서비스 서명만 깨진다.** BE(`bet-signature.ts` · `claim-signature.ts` ·
`withdraw-signature.ts`)는 ② 를 import 해서 쓰고, FE 는 BE 가 내려 준 typed data 를
그대로 서명하므로, ② 가 어긋나면 **사용자 전원의 서명이 거부된다.**

거절 사유 번호도 같은 상태다. 컨트랙트의 `RejectReason` enum ·
`packages/shared/src/reject-reasons.ts` · 테스트의 `REASON` 상수가 각자 적혀 있고,
테스트 주석이 그 이유를 *"contracts 워크스페이스는 `@app/shared` 에 의존하지 않으므로"*
라고 적어 두었다. **그 이유는 더는 성립하지 않는다** — 같은 파일 `:80` 의 `loadVector()` 가
`../../packages/test-vectors/...` 를 상대 경로로 읽고 있어서, 워크스페이스 의존 없이
파일을 공유하는 방법이 **이미 이 파일 안에 있다.**

`-192`(정산 산식)가 정확히 같은 문제를 그 방법으로 풀었다. 같은 수법을 서명 규약에 쓴다.

## 2. 현재 상태 — 실제로 세어 본 사본

`contracts/test/PredictionMarket.ts` (3,600여 줄) 안의 사본을 전수로 세었다.

**타입 리터럴 — 8블록** (티켓은 "3벌" 이라고 적었는데, 그것은 *타입 종류* 3종을 센 것이다.
파일에 실제로 박혀 있는 블록은 8개다.)

| 줄 | 무엇 | 어느 describe |
|---|---|---|
| 761 | `BET_TYPES` | `placeBetBatch` |
| 1413 | `BET_TYPES` | 비트맵 논스 |
| 1606 | `BET_TYPES` | `settle · cancel` |
| 2135 | `BET_TYPES` | `claimFor` |
| 2149 | `CLAIM_TYPES` | `claimFor` |
| 3082 | `WITHDRAW_TYPES` | `withdrawFor` |
| 3461 | `BET_TYPES` | `previewOdds` |
| 3472 | `CLAIM_TYPES` | `previewOdds` |

**도메인 리터럴 — 7곳 + 상수 1쌍**

| 줄 | 형태 |
|---|---|
| 758–759 | `const DOMAIN_NAME = 'PredictionMarket'` · `const DOMAIN_VERSION = '1'` |
| 1465 · 1687 · 2227 · 2280 · 3154 · 3518 · 3566 | `name: 'PredictionMarket', version: '1'` 인라인 — **7곳** |

**거절 사유 번호 리터럴 — 3곳**

| 줄 | 형태 |
|---|---|
| 778–786 | `REASON = { SIGNATURE_INVALID: 1, … INSUFFICIENT_BALANCE: 7 }` |
| 1424 | `const NONCE_ALREADY_USED = 3` |
| 1617–1618 | `const REASON_EVENT_NOT_OPEN = 4` · `const REASON_AMOUNT_OUT_OF_RANGE = 6` |

**이미 있는 것 / 없는 것**

- ✅ `packages/test-vectors/` 는 `package.json` 이 없어 pnpm 워크스페이스 구성원이 아니다. 그냥 파일 묶음이다
- ✅ `contracts/test/PredictionMarket.ts:80` 의 `loadVector()` 가 이미 그 폴더를 상대 경로로 읽는다
- ✅ `packages/shared` 는 jest 를 갖고 있다 (`package.json` 의 `test` 스크립트 + `jest` 설정)
- ❌ `packages/shared/src/eip712.spec.ts` 가 **없다** — `eip712.ts` 는 지금 아무 테스트도 받지 않는다
- ❌ `has-changes.sh` 의 `contracts` 패턴에 `packages/shared/` 가 없다

**범위 밖이지만 확인한 것** — BE 의 세 서명 모듈은 전부 `@app/shared` 를 import 하고 있어
리터럴 사본이 없다. FE 는 BE 가 내려 준 typed data 를 그대로 서명한다. 즉 **사본은 컨트랙트
테스트 하나뿐**이고, 이 티켓이 그것을 없애면 남는 사본은 `.sol` ↔ `eip712.ts` 둘이 된다.
그 둘은 서명→검증 왕복 테스트가 대조한다.

## 3. 설계 — 사본을 4개로 늘리지 않는 방법

JSON 을 그냥 하나 더 두면 **① .sol · ② eip712.ts · ③ 테스트 · ④ JSON** 이 되어 문제가 커진다.
그래서 JSON 을 독립 사본이 아니라 **"검사받는 거울"** 로 만든다 (§6-1-1 설계).

```text
원천    packages/shared/src/eip712.ts          ← TS 상수. 사람이 고치는 곳은 여기 하나
  │        reject-reasons.ts
  │  ↕  (jest 가 "같은가" 를 단언한다 — 갈라지면 be 레인이 깨진다)
거울    packages/test-vectors/eip712/*.json    ← 빌드 산출물이 아니라 커밋된 거울
  │
  │  ↓  (readFileSync 상대 경로)
소비자  contracts/test/PredictionMarket.ts     ← 리터럴을 전부 지우고 거울로 서명한다
  │
  │  ↓  (서명 → 컨트랙트 검증)
검증자  contracts/contracts/PredictionMarket.sol
```

**두 CI 레인이 사슬로 맞물린다.**

| 누가 무엇을 고치면 | 어느 레인이 돌고 | 무엇이 깨지나 |
|---|---|---|
| `eip712.ts` 만 고치고 거울을 안 고침 | `be` (패턴에 `packages/` 포함) → `pnpm --filter @app/shared test` | 거울 대조 spec 실패 |
| 거울만 고침 | `contracts` (패턴에 `packages/test-vectors/` 포함) | 그 값으로 서명해 컨트랙트에 넣으므로 `.sol` 과 어긋나면 실패 |
| `.sol` 의 typehash 를 고침 | `contracts` | 거울로 만든 서명이 거부되어 실패 |

즉 **세 사본이 갈라지는 모든 경로가 CI 에서 막힌다.** 지금은 셋 다 손으로만 맞춰져 있다.

> **의존성이 새로 묶이지 않는다.** JSON 은 빌드가 없고, `contracts` 는 이미 같은 폴더를
> 상대 경로로 읽고 있다. `@app/shared` 를 `contracts` 의 의존성에 넣는 것과는 전혀 다른
> 일이다 — 그쪽은 `package.json`·락파일 변경 + `pnpm build` 선행이 따라온다.

## 4. 무엇을 할 것인가 — 파일 단위

### 4-1. 신규 `packages/test-vectors/eip712/signing.json`

```jsonc
{
  "description": "EIP-712 서명 규약 거울. 원천은 packages/shared/src/eip712.ts …",
  "domain": { "name": "PredictionMarket", "version": "1" },
  "types": {
    "Bet":      [{ "name": "eventId", "type": "uint256" }, …],
    "Claim":    […],
    "Withdraw": […]
  }
}
```

`chainId` · `verifyingContract` 는 넣지 않는다 — 체인·배포마다 달라지는 값이라 고정할 대상이
아니다(`eip712.ts` 의 `Eip712Domain` 주석과 같은 이유).

### 4-2. 신규 `packages/test-vectors/eip712/reject-reasons.json`

```jsonc
{
  "description": "온체인 거절 사유 번호 거울. 원천은 packages/shared/src/reject-reasons.ts …",
  "reasons": [{ "reason": 1, "code": "SIGNATURE_INVALID" }, … { "reason": 9, … }]
}
```

**문구(`message`)는 넣지 않는다.** 컨트랙트 쪽 소비자가 쓰지 않는 값이고, 넣으면 한국어
문구의 사본이 하나 더 생긴다. 문구는 `reject-reasons.spec.ts` 가 이미 합의 가이드 원문과
대조하고 있다. 거울이 보증할 것은 **번호 ↔ 코드** 하나다.

### 4-3. 신규 `packages/shared/src/eip712.spec.ts`

- 거울의 `domain.name` · `domain.version` 이 `EIP712_DOMAIN_NAME` · `EIP712_DOMAIN_VERSION` 과 같다
- 거울의 `types.Bet` · `types.Claim` · `types.Withdraw` 가 `BET_EIP712_TYPES.Bet` 등과 **깊은 동등**이다
  (필드 이름·타입뿐 아니라 **순서**까지. 순서가 typehash 를 바꾼다)
- 거울에 `types` 키가 정확히 3개다 — 한쪽에만 타입이 추가되는 것을 막는다
- `buildEip712Domain()` 결과가 거울의 name·version 을 싣는다

읽기는 `readFileSync` + 상대 경로다 (`packages/shared/tsconfig.json` 에 `resolveJsonModule`
이 없고, 스펙 파일은 빌드 산출물에서 제외되므로 import 로 끌어오면 설정이 흔들린다).

### 4-4. 기존 `packages/shared/src/reject-reasons.spec.ts` 에 단언 추가

- 거울의 `reasons` 가 `REJECT_REASONS` 의 `(reason, code)` 열과 순서까지 같다
- 거울에 `SERVER_REJECT_REASONS` 의 코드가 섞여 있지 않다 — 번호 없는 사유가 번호표에 들어가면
  `rejectReasonFromNumber` 가 없는 온체인 사유를 있는 것처럼 돌려준다 (그 파일이 이미 지키는 규칙)

기존 테스트는 건드리지 않고 `describe('공용 거울 대조')` 를 하나 더한다.

### 4-5. `contracts/test/PredictionMarket.ts` — 리터럴 제거

바깥 `describe('PredictionMarket')` 의 `loadVector()` 옆에 **한 벌만** 둔다.

```ts
const SIGNING = loadVector<SigningVectors>('eip712', 'signing.json');
const DOMAIN_NAME = SIGNING.domain.name;
const DOMAIN_VERSION = SIGNING.domain.version;
const BET_TYPES = { Bet: SIGNING.types.Bet };
const CLAIM_TYPES = { Claim: SIGNING.types.Claim };
const WITHDRAW_TYPES = { Withdraw: SIGNING.types.Withdraw };
const REASON = /* reject-reasons.json 을 code → reason 맵으로 */;
```

그리고 지운다.

- 안쪽 describe 의 `BET_TYPES`·`CLAIM_TYPES`·`WITHDRAW_TYPES` **8블록** → 바깥 것이 쓰인다
- 인라인 도메인 **7곳** → `name: DOMAIN_NAME, version: DOMAIN_VERSION`
- `NONCE_ALREADY_USED`(1424) · `REASON_EVENT_NOT_OPEN`/`REASON_AMOUNT_OUT_OF_RANGE`(1617–1618)
  → 호출부를 `REASON.*` 로 바꾸고 상수를 지운다
- "리터럴로 못 박는 이유는…" · "contracts 워크스페이스는 `@app/shared` 에 의존하지 않으므로"
  주석은 **더는 사실이 아니므로** 거울을 가리키는 서술로 고친다

`REASON` 을 `code → number` 맵으로 만드는 이유: 기존 호출부가 전부 `REASON.INSUFFICIENT_BALANCE`
꼴이라 **호출부를 한 줄도 고치지 않고** 출처만 바뀐다. 1424·1617 두 곳만 이름이 달라 바꾼다.

### 4-6. `infra/jenkins/has-changes.sh`

`contracts` 패턴에 `packages/shared/` 를 더한다. `be` 패턴은 이미 `packages/` 로 둘 다 덮는다.

```diff
-  contracts) pattern='^(contracts/|packages/test-vectors/|package.json$|…
+  contracts) pattern='^(contracts/|packages/test-vectors/|packages/shared/|package.json$|…
```

§6-1-1 이 적어 둔 대로 이 사슬만으로는 필수가 아니지만(거울이 이미 막는다), **거울을 거치지
않는 변경**(예: `eip712.ts` 의 주석이 가리키는 계약이 바뀌는 경우)까지 contracts 레인을
돌게 한다.

### 4-7. `packages/test-vectors/README.md` · `packages/shared/src/eip712.ts` 주석

- README 의 "파일" 표와 "읽는 쪽" 표에 새 두 파일을 넣는다. 넣지 않으면 README 가 곧 거짓이 된다
- `eip712.ts` 상단에 **"여기가 원천이고 거울이 어디 있는지"** 를 두 줄로 적는다.
  이 파일을 고치는 사람이 거울을 모르면 spec 이 깨진 이유를 못 찾는다
- `reject-reasons.ts` 도 같은 두 줄

## 5. 검증

| # | 단계 | 확인 방법 |
|---|---|---|
| 1 | 거울 대조 spec 이 실제로 돈다 | `pnpm --filter @app/shared test` — 새 `eip712.spec.ts` 와 보강된 `reject-reasons.spec.ts` 가 통과 |
| 2 | 컨트랙트 테스트가 거울로 서명해도 전부 통과한다 | `pnpm --filter contracts test` — 기존 전 케이스 초록 |
| 3 | **거울을 한 글자 바꾸면 컨트랙트 테스트가 깨진다** (티켓 필수) | `signing.json` 의 `"bettor"` → `"better"` 로 바꾸고 `pnpm --filter contracts test` → 서명 검증 실패. **되돌린다** |
| 4 | 거울이 갈라지면 shared spec 이 깨진다 | 같은 상태에서 `pnpm --filter @app/shared test` → 대조 실패. **되돌린다** |
| 5 | 거절 사유 거울도 같은 성질이다 | `reject-reasons.json` 의 번호 하나를 바꿔 2·4 를 반복. **되돌린다** |
| 6 | 리터럴이 실제로 사라졌다 | `grep -n "name: 'PredictionMarket'" contracts/test/PredictionMarket.ts` → 0건. `grep -c "{ name: 'eventId'" → 1`(거울 타입 정의는 JSON 에만) |
| 7 | `has-changes.sh` 가 문법적으로 성립한다 | `bash -n infra/jenkins/has-changes.sh` + shellcheck (infra 레인이 도는 것과 같은 이미지) |
| 8 | 워크스페이스를 오염시키지 않았다 | `git status` 에 새 lockfile·`package.json` 변경이 없다. `packages/test-vectors` 는 여전히 `package.json` 이 없다 |
| 9 | MR 직전 1회 | `pnpm lint` · `pnpm typecheck` |

3·4·5 는 **일부러 깨뜨려 보는 단계**다. 결과 문서에 실제 실패 출력을 옮겨 적는다 —
"깨질 것이다" 가 아니라 "깨졌다" 가 이 티켓의 산출물이다.

## 6. 하지 않을 것

- **`.sol` 을 고치지 않는다.** 재배포를 부른다(감사 §0-4). 3단계는 S15P21A503-557 의 판단 대상이다
- **`contracts` 에 `@app/shared` 의존성을 추가하지 않는다.** 락파일·빌드 선행이 따라온다
- **`packages/test-vectors` 를 워크스페이스 패키지로 만들지 않는다.** 별도 티켓으로 이미 분리돼 있다
  (`-192` 계획서 §7-①)
- **BE·FE 를 건드리지 않는다.** 둘 다 이미 `@app/shared` 를 소비하고 있어 사본이 없다
- **테스트 픽스처 구조를 정리하지 않는다** (`loadFixture` 도입 등) — S15P21A503-568 의 범위다
- **`contracts` 를 루트 lint 에 넣지 않는다** — S15P21A503-566 의 범위다
- **거절 사유 문구(message)를 거울에 넣지 않는다** (§4-2 의 이유)
- **테스트의 셀렉터·topic0 리터럴은 그대로 둔다.** 그것들은 커밋된 ABI 와 대조되는 별개 장치다

## 7. 열린 질문

**① 거울을 파일 2개로 나누는 것이 맞나?**

티켓은 *"`packages/test-vectors/eip712/` 거울 JSON 을 두고 … (거절 사유 번호 포함)"* 라고
적어 한 파일로 읽을 여지도 있다. 계획은 **두 파일**(`eip712/signing.json` ·
`eip712/reject-reasons.json`)로 잡았다.

- 두 파일인 이유: 소비하는 spec 이 둘로 나뉘고(`eip712.spec.ts` · `reject-reasons.spec.ts`),
  거절 사유는 EIP-712 와 무관한 값이다. 한 파일이면 `reject-reasons.spec.ts` 가
  `eip712/signing.json` 을 읽는 모양이 되어 이름이 거짓말을 한다
- 한 파일이 나은 이유: 거울이 하나면 볼 곳이 하나다

폴더 이름 `eip712/` 는 티켓이 지정했으므로 그대로 쓴다. 거절 사유가 그 폴더에 들어가는 것이
어색하다면 **`eip712/` 대신 `signing/`** 으로 하거나, 거절 사유만 `betting/` 으로 빼는
선택지도 있다. → **권고: 두 파일 · 둘 다 `eip712/`.** 다른 의견 있으면 말해 달라.

**② `chore` 브랜치 타입이 맞나?**

테스트·CI·픽스처만 바뀌고 프로덕션 코드(`.sol` · `be` · `fe`)는 안 바뀐다. `chore` 로 잡았다.
커밋 타입은 `test:` 와 `chore:` 를 섞지 않기 위해 **한 커밋으로 묶어 `test:`** 로 할지,
거울·spec(`test:`) 과 `has-changes.sh`(`chore:`) 를 **두 커밋**으로 나눌지는 커밋 단계에서
다시 제시하겠다. → **권고: 두 커밋.** "하나의 커밋은 하나의 목적" 규칙에 맞다

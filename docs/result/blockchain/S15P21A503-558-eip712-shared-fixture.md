# S15P21A503-558 — 컨트랙트 서명 규약 사본을 공용 픽스처로 단일화 (결과)

- 티켓: [S15P21A503-558](https://ssafy.atlassian.net/browse/S15P21A503-558)
- 브랜치: `chore/S15P21A503-558-eip712-shared-fixture`
- 계획서: [`S15P21A503-558-eip712-shared-fixture.md`](../../plan/blockchain/S15P21A503-558-eip712-shared-fixture.md)
- 상위 에픽: [S15P21A503-556](https://ssafy.atlassian.net/browse/S15P21A503-556) · 감사 원본 [`-543` 계획서](../../plan/blockchain/S15P21A503-543-contracts-full-audit-plan.md) §4(`XPT-01`) · §6-1-1

**한 줄 결과.** EIP-712 도메인·타입 3종과 거절 사유 번호가 컨트랙트 테스트 안에 18곳
리터럴로 복제돼 있던 것을 **공용 JSON 거울 한 벌**로 모으고, 그 거울이 `packages/shared`
와 갈라지면 CI 가 깨지도록 `jest` 단언을 붙였다. 컨트랙트 테스트 196개 전부 통과하고,
**거울을 한 글자 바꾸면 71개가 실제로 깨지는 것을 확인했다.**

---

## §0. 개념 정리 — 먼저 알아야 하는 것 셋

이 문서를 처음 읽는 사람을 위해 용어부터 잡는다.

**① EIP-712 typed data 서명.** 사용자가 지갑으로 서명할 때, 바이트 덩어리가 아니라
**구조체**에 서명하는 표준이다. 지갑이 "무엇에 서명하는지" 를 사람이 읽을 수 있게 보여 줄 수
있다. 이 프로젝트에서는 **베팅·수령·인출** 세 흐름이 이 방식을 쓴다 — 사용자가 서명하고,
가스는 백엔드 릴레이어가 대신 낸다.

**② typehash 는 "타입을 적은 문자열의 해시" 다.** 서명 대상에는 값뿐 아니라 **타입 정의**가
함께 들어간다.

```text
"Bet(uint256 eventId,address bettor,uint8 optionIndex,uint256 amount,uint256 nonce,uint64 deadline)"
                                 ↓ keccak256
                            _BET_TYPEHASH
```

**필드 이름 하나, 순서 하나만 달라져도 다른 해시가 나온다.** 도메인(`name` · `version`)도
같은 방식으로 서명에 섞인다. 그래서 서명하는 쪽과 검증하는 쪽이 **글자 하나까지** 같아야 한다.

**③ 어긋나면 조용히 실패한다.** 이것이 이 티켓의 핵심이다. 타입이 갈라져도 **서명은
정상적으로 만들어진다.** 지갑은 아무 불평도 하지 않는다. 컨트랙트만 복원한 주소가 다르다고
판단해 `SIGNATURE_INVALID` 로 거절한다. 화면에는 *"서명을 확인할 수 없습니다"* 한 줄만 뜨고,
진짜 원인(타입 문자열 불일치)은 어디에도 나타나지 않는다.

> 거절 사유 번호(`uint8`)도 같은 성질이다. 컨트랙트가 방출한 번호와 백엔드의 대응표가
> 갈라지면 사용자는 **엉뚱한 이유**를 보게 되고, 아무도 그 사실을 눈치채지 못한다.

---

## §1. 무엇이 문제였나

서명 규약이 **세 곳**에 각각 적혀 있었고, 셋을 대조하는 장치가 없었다.

| # | 위치 | 형태 |
|---|---|---|
| ① | `contracts/contracts/PredictionMarket.sol` | `keccak256("Bet(...)")` Solidity 상수 |
| ② | `packages/shared/src/eip712.ts` | TS 상수. **BE 가 실제로 import 해서 쓰는 원천** |
| ③ | `contracts/test/PredictionMarket.ts` | 테스트 안의 리터럴 |

문제는 **③ 이 ① 만 검증한다**는 것이다. ③ 은 *자기가 적은 값*으로 서명해 ① 에 넣어 본다.
①③ 이 같으면 통과한다. 그래서:

```text
② 만 바뀐다  →  컨트랙트 테스트 196개 전부 초록  →  머지됨
             →  BE 가 ② 로 만든 요청을 사용자가 서명
             →  체인이 전원 거부. 프로덕션에서 처음 발견
```

**②→③ 방향의 감시가 통째로 비어 있었다.** 세 사본은 순전히 사람 손으로만 맞춰져 있었다.

### 실제로 세어 본 사본 — 18곳

`contracts/test/PredictionMarket.ts`(3,700여 줄) 전수 확인 결과다.

| 종류 | 개수 | 어디 |
|---|---|---|
| 타입 정의 블록 | **8** | `BET_TYPES` 5 · `CLAIM_TYPES` 2 · `WITHDRAW_TYPES` 1 |
| 도메인 | **7** | `name: 'PredictionMarket', version: '1'` 인라인 (+ 상수 1쌍) |
| 거절 사유 번호 | **3** | `REASON` 객체 · `NONCE_ALREADY_USED` · `REASON_EVENT_NOT_OPEN`/`..._AMOUNT_OUT_OF_RANGE` |

> 티켓은 *"타입 리터럴 3벌"* 이라고 적었는데, 그것은 타입 **종류** 3종(Bet·Claim·Withdraw)을
> 센 것이다. 파일에 실제로 박혀 있던 블록은 **8개**였고 8개 모두 제거했다.

**범위 확인 결과, 사본은 컨트랙트 테스트 하나뿐이었다.** BE 의 세 서명 모듈
(`bet-signature.ts` · `claim-signature.ts` · `withdraw-signature.ts`)은 전부 `@app/shared` 를
import 하고 있고, FE 는 BE 가 내려 준 typed data 를 그대로 서명한다. 즉 이 티켓이 ③ 을
없애면 남는 사본은 ①②뿐이고, 그 둘은 서명→검증 왕복이 대조한다.

---

## §2. 구조 — 무엇이 어디에 생겼나

### 2-1. 파일 트리

```text
packages/
├─ test-vectors/
│  ├─ eip712/                      ← 신규 폴더
│  │  ├─ signing.json              ← 신규. 도메인 + 타입 3종
│  │  └─ reject-reasons.json       ← 신규. 번호 ↔ 코드
│  ├─ betting/acceptance.json      (기존)
│  ├─ payout/{settlement,preview}.json  (기존)
│  └─ README.md                    ← "거울" 절 추가
└─ shared/src/
   ├─ eip712.ts                    ← 원천. 주석에 거울 위치 명시
   ├─ eip712.spec.ts               ← 신규. 거울 대조 (이 파일은 원래 테스트가 없었다)
   ├─ reject-reasons.ts            ← 원천. 주석에 거울 위치 명시
   └─ reject-reasons.spec.ts       ← `공용 거울 대조` describe 추가

contracts/
├─ test/PredictionMarket.ts        ← 리터럴 18곳 제거, 거울 1벌로 대체
└─ README.md                       ← 테스트 픽스처 공유 절 보강

infra/jenkins/has-changes.sh       ← contracts 패턴에 packages/shared/ 추가
```

### 2-2. 왜 JSON 을 추가했는데 사본이 늘지 않는가

**이것이 이 설계에서 가장 헷갈리는 지점이다.** JSON 을 그냥 하나 더 두면 사본이 3개에서
4개가 되어 문제가 커진다. 그래서 JSON 을 **독립 사본이 아니라 "검사받는 거울"** 로 만들었다.

```text
        packages/shared/src/eip712.ts · reject-reasons.ts
                    ↑ 사람이 값을 고치는 곳은 여기 하나뿐이다
                    │
                    ↕  eip712.spec.ts · reject-reasons.spec.ts 가
                    │   "둘이 같은가" 를 단언한다          ← be 레인
                    │
        packages/test-vectors/eip712/*.json
                    │
                    ↓  상대 경로 readFileSync
                    │
        contracts/test/PredictionMarket.ts
                    │
                    ↓  이 값으로 서명해서 넣어 본다        ← contracts 레인
                    │
        contracts/contracts/PredictionMarket.sol 의 typehash
```

거울은 **원천을 따라가는 쪽**이지 앞서가는 쪽이 아니다. 거울에만 값을 추가하면 spec 이
깨지고, 원천만 고쳐도 spec 이 깨진다.

### 2-3. 두 CI 레인이 사슬로 맞물린다

`infra/jenkins/run-ci.sh` · `has-changes.sh` 로 확인한 실제 동작이다.

| 누가 무엇을 고치면 | 도는 레인 | 깨지는 것 |
|---|---|---|
| `eip712.ts` 만 고치고 거울을 안 고침 | `be` (패턴에 `packages/` 포함) → `pnpm --filter @app/shared test` | 거울 대조 spec |
| 거울만 고침 | `contracts` (패턴에 `packages/test-vectors/` 포함) | 그 값으로 만든 서명을 `.sol` 이 거부 |
| `.sol` 의 typehash 만 고침 | `contracts` | 같은 이유 |
| `packages/shared` 를 고침 | **`contracts` 도 추가로 돈다** ← 이번에 추가한 패턴 | — |

**세 사본이 갈라지는 모든 경로가 막힌다.** 전에는 셋 다 손으로만 맞춰져 있었다.

### 2-4. 왜 `@app/shared` 를 그냥 import 하지 않았나

`contracts` 워크스페이스는 `@app/shared` 를 의존성으로 갖지 않는다. 넣으면 따라오는 것이 셋이다.

1. `contracts/package.json` 항목 추가 + `pnpm-lock.yaml` 변경
2. `pnpm --filter @app/shared build` 선행 (`dist/` 가 있어야 import 가 된다) —
   `run-ci.sh` 의 fe·be 분기가 그 명령을 먼저 부르는 이유가 이것이다
3. contracts 레인의 실행 시간과 실패 지점이 늘어난다

**JSON 은 빌드가 없다.** 그리고 `contracts/test/PredictionMarket.ts:80` 의 `loadVector()` 가
이미 `../../packages/test-vectors/` 를 상대 경로로 읽고 있었다 — 구조적으로 **아무것도
새로 묶이지 않는다.** `packages/test-vectors` 는 `package.json` 이 없어 pnpm 워크스페이스
구성원이 아니고, 그냥 파일 묶음이다. (이번 작업 후에도 여전히 없다 — §4 검증 8)

---

## §3. 코드 — 파일별로 무엇을 왜

### 3-1. `packages/test-vectors/eip712/signing.json` (신규)

```jsonc
{
  "description": "EIP-712 서명 규약 거울 (S15P21A503-558). 원천은 …",
  "notes": { "domain": "…", "types": "…" },
  "domain": { "name": "PredictionMarket", "version": "1" },
  "types": {
    "Bet":      [{ "name": "eventId", "type": "uint256" }, … 6개],
    "Claim":    [… 4개],
    "Withdraw": [… 4개]
  }
}
```

**설명을 `notes` 로 뺀 이유.** 처음에는 `domain.note` · `types.note` 로 각 객체 안에 넣었다.
그러면 `types` 의 키가 4개가 되어 *"타입이 정확히 세 종류다"* 라는 단언이 성립하지 않고,
`Object.values(types)` 를 도는 코드가 문자열을 만난다. **데이터 객체에는 데이터만 둔다.**

**`chainId` · `verifyingContract` 는 담지 않는다.** 체인·배포마다 달라지는 값이라 고정할
대상이 아니다. 읽는 쪽이 런타임 값을 채운다.

### 3-2. `packages/test-vectors/eip712/reject-reasons.json` (신규)

```jsonc
{ "reasons": [ { "reason": 1, "code": "SIGNATURE_INVALID" }, … { "reason": 9, … } ] }
```

**문구(`message`)를 일부러 담지 않았다.** 컨트랙트 쪽 소비자가 쓰지 않는 값이라, 넣으면
한국어 문구의 사본이 하나 더 생긴다. 문구는 `reject-reasons.spec.ts` 가 이미 합의 가이드
§4-5 원문과 직접 대조하고 있다. **거울이 보증할 것은 번호 ↔ 코드 하나다.**

번호는 9개를 전부 담았지만 컨트랙트의 `RejectReason` enum 은 `NONE(0)` + 1~7 뿐이다 —
8·9(`ALREADY_CLAIMED` · `NOTHING_TO_CLAIM`)는 배치 거절이 아니라 `claimFor` 의 **revert** 이고,
백엔드가 그 revert 를 같은 번호에 사상한다. 이 사정을 JSON 의 `notes.scope` 에 적어 두었다.

### 3-3. `packages/shared/src/eip712.spec.ts` (신규)

**이 파일은 원래 존재하지 않았다.** `eip712.ts` 는 지금까지 아무 테스트도 받지 않았다 —
그 자체가 `XPT-01` 의 일부다.

| 단언 | 무엇을 막나 |
|---|---|
| 거울의 `domain.name` · `version` 이 TS 상수와 같다 | 도메인 드리프트 |
| `Bet`·`Claim`·`Withdraw` 가 거울과 **`toEqual`** | 필드 이름·타입·**순서** 드리프트 |
| `buildEip712Domain()` 이 거울과 같은 name·version 을 싣는다 | 상수는 맞는데 함수만 어긋나는 경우 |
| 거울의 타입이 **정확히 세 종류** | 한쪽에만 타입이 추가되는 것 |
| 어느 타입에도 `signature` 필드가 없다 | 서명 대상에 서명을 담는 실수 |

순서까지 보는 `toEqual` 인 것이 중요하다. **필드 순서만 바뀌어도 typehash 가 달라진다**(§0-②).

`import` 가 아니라 `readFileSync` 인 이유는 둘이다 — `packages/shared/tsconfig.json` 에
`resolveJsonModule` 이 없고, 스펙은 빌드 대상에서 제외돼 있어(`tsconfig.build.json`)
산출물 기준 상대 경로가 어긋난다. 컨트랙트 테스트의 `loadVector()` 와 같은 방식이다.

### 3-4. `packages/shared/src/reject-reasons.spec.ts` (추가)

기존 테스트는 한 줄도 건드리지 않고 `describe('공용 거울 대조')` 를 더했다.

- 거울의 `reasons` 가 `REJECT_REASONS` 의 `(reason, code)` 열과 **순서까지** 같다
- 거울에 `message` 가 들어오지 않는다 — 키가 정확히 `code`·`reason` 둘이다
- 🔴 `SERVER_REJECT_REASONS`(`SOFT_CLAWBACK`)가 거울에 섞이지 않는다.
  번호 없는 사유가 번호표에 들어가면 `rejectReasonFromNumber` 가
  **없는 온체인 사유를 있는 것처럼** 돌려준다 (그 파일이 이미 지키던 규칙을 거울로 확장)

### 3-5. `contracts/test/PredictionMarket.ts` — `+74 / −135`

바깥 `describe` 의 `loadVector()` 옆에 **한 벌만** 둔다.

```ts
const SIGNING_VECTORS = loadVector<{…}>('eip712', 'signing.json');

const DOMAIN_NAME = SIGNING_VECTORS.domain.name;
const DOMAIN_VERSION = SIGNING_VECTORS.domain.version;
const BET_TYPES = { Bet: SIGNING_VECTORS.types.Bet };
const CLAIM_TYPES = { Claim: SIGNING_VECTORS.types.Claim };
const WITHDRAW_TYPES = { Withdraw: SIGNING_VECTORS.types.Withdraw };

const REASON: Record<string, number> = Object.fromEntries(
  REJECT_REASON_VECTORS.reasons.map(({ code, reason }) => [code, reason]),
);
```

**`REASON` 을 `code → number` 맵으로 만든 것이 의도적이다.** 기존 호출부가 전부
`REASON.INSUFFICIENT_BALANCE` 꼴이라, **호출부를 한 줄도 고치지 않고 출처만 바뀐다.**
이름이 달랐던 두 곳(`NONCE_ALREADY_USED` · `REASON_EVENT_NOT_OPEN`/`..._AMOUNT_OUT_OF_RANGE`)만
`REASON.*` 로 맞췄다.

지운 것과 바꾼 것:

| | 전 | 후 |
|---|---|---|
| 타입 블록 | 8개가 describe 마다 | 거울에서 온 3개, 파일 전체에 1벌 |
| 도메인 | 인라인 7곳 + 상수 1쌍 | `name: DOMAIN_NAME, version: DOMAIN_VERSION` 8곳 |
| 사유 번호 | 3곳에 숫자 리터럴 | `REASON` 1벌 |

**주석도 고쳤다.** 기존 주석은 리터럴의 근거를 *"contracts 워크스페이스는 `@app/shared` 에
의존하지 않으므로"* 라고 적고 있었다 — **더는 사실이 아니다.** 같은 파일이 이미 상대 경로로
공용 폴더를 읽고 있었기 때문이다. 새 주석은 사슬 그림과 *"값을 리터럴로 옮겨 적지 말 것"*
경고를 담는다 (정산 벡터에 붙은 `-192` 의 경고와 같은 문장).

### 3-6. `infra/jenkins/has-changes.sh`

```diff
-  contracts) pattern='^(contracts/|packages/test-vectors/|package.json$|…
+  contracts) pattern='^(contracts/|packages/test-vectors/|packages/shared/|package.json$|…
```

`be` 패턴은 이미 `packages/` 로 둘 다 덮고 있어 그대로 뒀다. 이 한 줄이 없어도 §2-3 의
사슬은 성립하지만(거울이 막는다), **거울을 거치지 않는 `packages/shared` 변경**까지
contracts 레인을 돌게 한다.

### 3-7. 문서 · 주석

- `packages/test-vectors/README.md` — 파일 표에 두 줄 추가 + **"`eip712/` 는 정답표가 아니라
  거울이다"** 절 신설. 나머지 벡터는 *"어느 쪽도 원천이 아닌 정답표"* 인데 `eip712/` 만
  성격이 다르다. 그 차이를 적지 않으면 다음 사람이 거울에 값을 직접 추가한다
- `packages/shared/src/eip712.ts` · `reject-reasons.ts` — 상단에 🔴 주석으로
  *"여기가 원천이고 거울이 어디 있다. 여기를 고치면 거울도 고쳐야 한다"*
- `contracts/README.md` — 테스트 픽스처 공유 절에 서명 규약 문단 추가

---

## §4. 검증 결과 — 실제로 돌린 것

| # | 명령 | 결과 |
|---|---|---|
| 1 | `pnpm --filter @app/shared test` | ✅ **5 suites / 69 tests 통과** (전에는 4 suites — `eip712.spec.ts` 가 새로 생겼다) |
| 2 | `pnpm --filter contracts test` | ✅ **196 passing** |
| 3 | `pnpm --filter be test` (단위) | ✅ **62 suites / 1,235 tests 통과** |
| 4 | `pnpm --filter be test:e2e` | ✅ **43 suites 통과 / 실패 0** (801 passed · 29 skipped · 6 todo) |
| 5 | 체인 통합 스펙 3종 (로컬 체인 띄우고) | ⚠️ **2건 실패 — 기존 실패임을 A/B 로 확인**. 아래 §4-2 |
| 6 | 리터럴 잔존 확인 (grep) | ✅ 도메인 0건 · 타입 필드 0건 · 사유 번호 0건 |
| 7 | `bash -n` + `docker run koalaman/shellcheck:stable` | ✅ 둘 다 통과 (shellcheck 무출력, exit 0) |
| 8 | `packages/test-vectors` 에 `package.json` 없음 · lockfile 무변경 | ✅ `git status` 에 `pnpm-lock.yaml` 없음 |
| 9 | `pnpm lint` · `pnpm typecheck` (각 1회) | ✅ 전 워크스페이스 통과 |

> ⚠️ **`pnpm test`(루트) 한 방으로는 못 돌린다.** `be test` 가 내부에서
> `pnpm --filter @app/shared build` 를 한 번 더 부르는데, 그 **중첩 호출은 `engines` 를
> 경고가 아니라 에러로 처리한다**(`ERR_PNPM_UNSUPPORTED_ENGINE`). 로컬 PowerShell 셸의
> Node 가 v24 였던 탓이다. Node 22 셸에서 `be test` · `be test:e2e` 를 따로 돌려 통과시켰다.

### 4-2. 체인 통합 스펙 3종 — 스킵되는 것을 띄워서 돌렸다

`be test:e2e` 는 46개 suite 중 3개를 **조건부로 스킵한다** —
`rpc-chain` · `rpc-claim` · `rpc-withdrawal` 통합 스펙이고, 로컬 체인이 없으면
`describe.skip` 으로 넘어간다.

**하필 이 셋이 이 티켓과 가장 가까운 BE 커버리지다.** `@app/shared` 의
`CLAIM_EIP712_TYPES` · `buildEip712Domain` 을 그대로 써서 **실제 배포된 컨트랙트에 서명을
넣어 보기** 때문이다. 그냥 스킵된 채로 두면 "원천이 맞는지" 를 확인할 기회를 버리는 것이라
`pnpm chain:node` + `pnpm chain:deploy:local` 로 띄워서 돌렸다.

```text
Test Suites: 1 failed, 2 passed, 3 total
Tests:       2 failed, 27 passed, 29 total
```

- ✅ `rpc-claim` · `rpc-withdrawal` **전부 통과.** 수령·인출 서명이 실제 체인에서 받아들여진다
- ❌ `rpc-chain` 에서 2건 실패

**실패 2건은 이 작업과 무관하다 — 스태시로 A/B 해서 확인했다.**

| 조건 | 결과 |
|---|---|
| 내 변경 적용 · 새로 배포한 체인 | 2 failed / 27 passed |
| **`git stash` 로 변경을 걷어낸 상태** · 새로 배포한 체인 | **2 failed / 27 passed — 같은 2건** |

```text
● 민팅이 원장 줄을 완료 처리하고 잔액을 늘린다
    Expected: "COMPLETED"   Received: "PAID"
● 실제 체인에서 거절 건은 REJECTED + failReason 이 채워지고 잔액이 복구된다
    Expected: 700n          Received: 0n
```

둘 다 **충전 상태 전이와 원장 잔액 프로젝션**이고 서명·사유 번호와 무관하다. 오히려 같은
테스트 안에서 `betA.failReason === 'INSUFFICIENT_BALANCE'` 단언은 **통과했다** — 거울에서
온 사유 번호가 실제 체인 로그에서 코드로 옮겨지는 경로가 동작한다는 뜻이다.

> 이 2건은 **별개의 기존 결함**이다. 이 티켓에서 고치지 않았고, §6-5 에 남긴다.

### 3·4·5 — 일부러 깨뜨려 본 결과 (티켓 필수 항목)

**"거울 값을 한 글자 바꾸면 컨트랙트 테스트가 실제로 깨지는 것을 확인한다."**
두 번 했고, 둘 다 되돌렸다.

**변이 ① — `signing.json` 의 `Bet.bettor` → `better` (한 글자)**

```text
pnpm --filter @app/shared test
  ● 타입 정의 › Bet 가 거울과 필드·타입·순서까지 같다
    expect(received).toEqual(expected) // deep equality
    - Expected  - 1
    + Received  + 1
  Tests: 1 failed, 68 passed, 69 total

pnpm --filter contracts test
  125 passing (4s)
  71 failing          ← 서명이 걸린 전 흐름이 무너진다
    5) 서명이 맞지 않으면 SIGNATURE_INVALID(1) 로 거절한다
   34) 서명자가 bettor 와 다르면 InvalidSignature 로 되돌린다
```

`withdrawFor` 테스트는 **전부 통과했다** — `Withdraw` 타입을 건드리지 않았기 때문이다.
변이가 닿은 범위만 정확히 깨졌다.

**변이 ② — `reject-reasons.json` 의 `INSUFFICIENT_BALANCE` 번호 `7` → `70`**

```text
pnpm --filter @app/shared test
  ● 거절 사유 표 › 공용 거울 대조 › 거울이 번호·코드를 순서까지 그대로 옮겼다
  Tests: 1 failed, 68 passed, 69 total

pnpm --filter contracts test
  194 passing (5s)
  2 failing
    2) 잔액이 모자라면 INSUFFICIENT_BALANCE(7) 로 거절한다 — 배치는 살아남는다
```

**두 변이 모두 두 레인에서 동시에 잡혔다.** 되돌린 뒤 재실행해 69 / 196 전부 초록을
확인했다(위 표 1·2). 즉 이 거울은 장식이 아니라 **실제로 하중을 받는다.**

---

## §5. 완료 기준 대조

| 티켓 완료 기준 | 상태 |
|---|---|
| `packages/test-vectors/eip712/` 거울 JSON + `packages/shared` 스펙이 TS 상수와 대조 (거절 사유 번호 포함) | ✅ 파일 2개 · spec 2개 |
| 컨트랙트 테스트가 그 JSON 으로 서명하고 타입 리터럴 3벌·도메인 리터럴 7벌 제거 | ✅ 타입은 **8블록**(3종) · 도메인 7곳 전부 제거. 사유 번호 3곳도 함께 |
| 거울 값을 한 글자 바꾸면 컨트랙트 테스트가 깨지는 것 확인 | ✅ §4 변이 ①② |
| `has-changes.sh` 의 contracts 패턴에 `packages/shared/` 추가 | ✅ |

**못 채운 완료 기준은 없다.**

---

## §6. 아직 안 끝난 것 · 남은 위험

### 6-1. 이 거울이 막지 **못하는** 것

**`.sol` 과 `packages/shared` 가 "함께" 틀리는 경우.** 예를 들어 누군가 타입 필드를 바꾸면서
`.sol` · 거울 · `eip712.ts` 셋을 모두 고치면 테스트는 전부 통과한다. 그것이 맞다 — 셋이
합의된 변경이기 때문이다. 다만 **이미 배포된 컨트랙트의 기존 서명은 전부 무효가 된다.**
그 위험은 테스트가 아니라 `eip712.ts` 의 기존 주석(*"이 값을 바꾸면 이미 배포된 컨트랙트의
서명이 전부 무효가 되므로 바꾸지 않는다"*)이 지키는 몫이다.

**BE 의 `signTypedData` 호출 방식 자체는 이 사슬 밖이다.** BE 는 `@app/shared` 상수를
import 하므로 값은 맞지만, 그 상수를 **잘못 조합**하는 버그(예: 도메인의 `verifyingContract`
에 토큰 주소를 넣는 것)는 여기서 안 잡힌다. 그것은 BE e2e 의 몫이다.

### 6-2. 검증 환경 — 실행하지 못한 것

- ⚠️ **CI 에서 실제로 돌려 보지 않았다.** §2-3 의 레인 사슬은 `run-ci.sh` · `has-changes.sh`
  를 **읽어서** 확인한 것이고, Jenkins 에서 `packages/shared` 변경이 contracts 레인을
  실제로 깨우는지는 이 MR 이 올라가야 확인된다
- ⚠️ **로컬 셸의 Node 가 둘이다.** 저장소는 Node 22 고정인데(`.nvmrc` · `engines`)
  PowerShell 셸은 v24.18.0, bash 셸은 fnm 이 v22.23.2 를 잡는다. `lint` · `typecheck` ·
  `contracts test` · `shared test` 는 24 에서, `be test` · `be test:e2e` 는 22 에서 돌았다
  (24 에서는 중첩 pnpm 호출이 `ERR_PNPM_UNSUPPORTED_ENGINE` 으로 막힌다).
  **이 티켓과 무관한 로컬 환경 문제이므로 고치지 않고 보고만 한다.** CI 는 22 로 돈다

### 6-5. 이 티켓 밖에서 발견한 기존 결함 — 보고만 한다

`be/test/rpc-chain.integration-spec.ts` 의 **2건이 `develop` 기준으로도 실패한다**
(§4-2 의 A/B). 평소 이 스펙은 로컬 체인이 없으면 스킵되므로 **아무도 실패를 보지 못하는
상태**였다.

| 실패 | 기대 → 실제 |
|---|---|
| 민팅이 원장 줄을 완료 처리하고 잔액을 늘린다 | `COMPLETED` → `PAID` |
| 거절 건은 REJECTED + failReason 이 채워지고 잔액이 복구된다 | `700n` → `0n` (예약 해제 안 됨) |

둘 다 **충전 상태 전이·잔액 예약 해제** 쪽이다. 서명·사유 번호와 무관해 이번 범위에서
고치지 않았다. **별도 티켓으로 올릴 것을 권한다** — 실제 체인을 붙였을 때만 드러나는
결함이라 방치하면 시연 직전에 발견된다.

### 6-3. 범위 밖으로 둔 것 (계획서 §6 그대로)

| 항목 | 왜 안 했나 |
|---|---|
| `.sol` 수정 | 재배포를 부른다. S15P21A503-557 의 판단 대상 |
| `contracts` 에 `@app/shared` 의존성 추가 | 락파일·빌드 선행이 따라온다 (§2-4) |
| `packages/test-vectors` 패키지화 | 별도 티켓 (`-192` 계획서 §7-①) |
| `loadFixture` 도입 등 픽스처 정리 | S15P21A503-568 |
| `contracts` 를 루트 lint 에 편입 | S15P21A503-566 |
| 셀렉터·topic0 리터럴 | 커밋된 ABI 와 대조하는 **별개 장치**다. 건드리지 않았다 |

### 6-4. 보고만 하고 고치지 않은 것

`contracts/README.md:121` 에 *"쓰기 함수가 아직 스텁이라 확인할 기능이 없기 때문입니다"*
라는 **스텁 시대 서술**이 남아 있다. 감사 `DOC-01` 로 이미 잡혀 있고
**S15P21A503-559 의 범위**라 이번에 건드리지 않았다.

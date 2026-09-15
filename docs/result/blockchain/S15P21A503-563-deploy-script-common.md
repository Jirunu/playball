# S15P21A503-563 — 배포 스크립트 공통부 분리 (결과)

| | |
|---|---|
| 티켓 | [S15P21A503-563](https://ssafy.atlassian.net/browse/S15P21A503-563) [블록체인] 배포 스크립트 공통부 분리 |
| 함께 닫는 티켓 | [S15P21A503-564](https://ssafy.atlassian.net/browse/S15P21A503-564) [블록체인] deployments 산출물의 낡은 ABI 제거 — §4-1 |
| 상위 에픽 | [S15P21A503-556](https://ssafy.atlassian.net/browse/S15P21A503-556) [DEV-블록체인] 컨트랙트 전수 감사 결함 수정 |
| 브랜치 | `chore/S15P21A503-563-deploy-script-common` |
| 계획서 | [`docs/plan/blockchain/S15P21A503-563-deploy-script-common.md`](../../plan/blockchain/S15P21A503-563-deploy-script-common.md) |
| 감사 항목 | `SCR-01`(🟠) · `SCR-02`(🟡) · `SCR-03`(🟡) · `ART-01`(🟡) — **넷 다 해소** |

**한 줄 결과** — 배포 스크립트 두 개가 공유하던 약 280줄을 `scripts/lib/deploy-common.ts`
한 벌로 모았다. 그 과정에서 한쪽에만 있던 검사 두 개(`INDEXER_START_BLOCK` 안내 ·
admin ≠ relayer)가 양쪽에서 돌게 됐고, 로컬 배포를 실제로 돌려 끝까지 통과하는 것을 확인했다.
그 실행이 낡은 산출물까지 갱신했으므로, **같은 드리프트가 다시 생기지 않게 막는 대조 테스트**
(`-564`)를 함께 넣었다.

---

## §0. 개념 정리 — 이 문서에 계속 나오는 것들

처음 보는 사람을 위해 먼저 잡아 둔다.

| 말 | 뜻 |
|---|---|
| **배포 스크립트** | 컴파일된 컨트랙트를 체인에 올리고, 그 주소를 파일로 남기는 프로그램. `hardhat run` 으로 실행한다 |
| **로컬 체인 / Amoy** | 배포 대상 두 곳. 로컬은 내 PC 에 뜨는 체인(chainId 31337), Amoy 는 Polygon 의 공개 테스트넷(80002) |
| **산출물(`deployments/<chainId>.json`)** | 배포 결과를 적어 둔 파일. 주소·배포된 블록 번호·txHash·ABI 가 들어간다. **백엔드가 이 값을 `.env` 로 옮겨 쓴다** |
| **ABI** | 컨트랙트를 바깥에서 부르는 방법을 적은 표. 이게 실제 배포된 코드와 다르면 호출이 조용히 어긋난다 |
| **관리자(admin) / 릴레이어(relayer)** | 컨트랙트를 조작할 수 있는 두 계정. 관리자는 발행·정산, 릴레이어는 사용자 베팅 대납을 맡는다 |
| **`INDEXER_START_BLOCK`** | 백엔드 인덱서가 **몇 번 블록부터** 로그를 훑을지 정하는 값 |
| **`SCR-01`·`SCR-02`·`SCR-03`** | [전수 감사](S15P21A503-543-contracts-full-audit-plan.md)가 매긴 결함 번호. 이 티켓이 셋을 담당한다 |

### 이 티켓이 왜 생겼는가 — 한 문단

`deploy-local.ts`(338줄)와 `deploy-amoy.ts`(363줄)는 **로그 접두어만 다른 같은 파일 두 벌**이었다.
중복 자체보다 문제였던 것은 **이미 갈라져 있었다**는 점이다. `INDEXER_START_BLOCK` 안내와
admin ≠ relayer 검사가 Amoy 쪽에만 있었고, 어느 파일도 *"저쪽에는 왜 안 넣었는가"* 를 적어 두지
않았다. 두 값 모두 **어기면 조용히 잘못되는** 종류다 — 전자는 인덱서가 블록 1부터 훑으며
헛돌고(에러도 로그도 안 난다), 후자는 백엔드가 아예 부팅하지 못한다.

---

## §1. 구조 — 무엇이 어디에 생겼나

### 1-1. 파일

```text
contracts/
├── scripts/
│   ├── lib/
│   │   └── deploy-common.ts     ★ 신규 464줄 — 배포 절차 전부        (-563)
│   ├── deploy-local.ts            338 → 66줄                        (-563)
│   ├── deploy-amoy.ts             363 → 85줄                        (-563)
│   └── export-abi.ts              66줄 (손대지 않음)
├── test/
│   └── deployments.ts           ★ 신규 — 산출물 ABI 대조 테스트      (-564)
└── deployments/
    └── 31337.json               ○ 갱신 — 낡은 ABI 제거              (-564)
```

| | 이전 | 이후 |
|---|---|---|
| 합계 | 701줄 | 615줄 |
| **같은 내용이 두 벌 있던 줄** | **약 280줄** | **0줄** |

> 줄 수가 크게 줄지 않은 것은 공통부의 주석을 버리지 않고 옮겼기 때문이다.
> 이 티켓이 없앤 것은 *분량* 이 아니라 **사본** 이다.

### 1-2. 실행 흐름

두 스크립트 모두 공통부의 단계 함수를 **순서대로** 부른다. 아래에서 색이 있는 칸만 다르다.

```text
deploy-local.ts                      deploy-amoy.ts
──────────────────────               ──────────────────────
requireNetwork('localhost')          requireNetwork('amoy')          ← 차이: 네트워크 이름·안내
                                     requireAmoyEnv()                ← 차이: Amoy 에만 있는 .env 점검
resolveContext()                     resolveContext()                ← 차이: 계정 부족 시 안내 문구
deployAndWire()                      deployAndWire()                   같음
recordDeployment()                   recordDeployment()                같음
printBackendEnv({ rpcUrl, … })       printBackendEnv({ rpcUrl, … })  ← 차이: RPC 주소·키 안내
printPermissions()                   printPermissions()                같음
```

### 1-3. 공통부가 내보내는 것

| 이름 | 하는 일 |
|---|---|
| `DeploymentFile` · `DeployedContract` | 산출물 파일의 모양 |
| `DeployContext` | `{ prefix, chainId, admin, relayer }` — 단계 함수들이 주고받는 값 |
| `DeployedPair` | `{ token, market }` |
| `requireNetwork(prefix, expected, hint)` | `--network` 가 맞는지 |
| `resolveContext(prefix, accountsHint)` | chainId 조회 + 계정 2개 확보 + **admin ≠ relayer 검사** |
| `deployAndWire(ctx)` | 배포 ①② → `setMarket` ③ → 값 5개 읽어 대조 + `decimals` + `isNonceUsed` |
| `recordDeployment(ctx, pair)` | 산출물 기록 + 주소 충돌 경고 |
| `printBackendEnv(ctx, pair, guidance)` | `be/.env` 안내 (**`INDEXER_START_BLOCK` 포함**) |
| `printPermissions(ctx, pair)` | 온체인 권한 대조 결과 출력 |

`assertAddress()` · `readExisting()` · `deployOne()` 과 뷰 인터페이스 2개는
**내보내지 않는다.** 공통부 안에서만 쓰는 도구다.

---

## §2. 코드 — 무엇을 왜 그렇게 썼나

### 2-1. 설정 객체가 아니라 단계 함수로 나눴다

`runDeployment(options)` 하나에 네트워크별 차이를 콜백으로 주입하는 방법도 있었지만
택하지 않았다. 이유는 **순서**다.

Amoy 는 `.env` 점검을 **네트워크 검사 뒤, 프로바이더 접근 전** 에 해야 한다. 앞에 두면
`--network localhost` 로 잘못 부른 사람에게 *"`.env` 가 비었다"* 고 말하게 되어 엉뚱한 곳을
고치게 만들고, 뒤에 두면 hardhat 이 먼저 `HH117: Empty string` 스택 트레이스를 뱉는다.
설정 객체 방식으로 이 위치를 표현하려면 `preflight` 훅과 지연 평가되는 `rpcUrl` 이 필요해진다.

단계 함수로 나누면 그 순서가 `main()` 에 **그냥 보인다.**

```ts
// deploy-amoy.ts
async function main(): Promise<void> {
  // 네트워크 검사가 먼저다. `--network localhost` 로 잘못 부른 사람에게
  // `.env` 가 비었다고 말하면 엉뚱한 곳을 고치게 된다.
  requireNetwork(PREFIX, 'amoy', ['Polygon Amoy 전용 배포 스크립트입니다.']);
  requireAmoyEnv();
  ...
}
```

### 2-2. `DEPLOYMENTS_DIR` 의 `..` 이 하나 늘었다

파일이 `scripts/` 에서 `scripts/lib/` 로 한 단계 깊어졌으므로 상대 경로가 바뀐다.
**이것을 놓치면 `contracts/scripts/deployments/` 라는 엉뚱한 폴더가 조용히 생긴다.**

```ts
const DEPLOYMENTS_DIR = join(__dirname, '..', '..', 'deployments');
```

실제 배포로 확인했다 — 기록 위치가 `contracts\deployments\31337.json` 로 찍혔다(§3-2).

### 2-3. 서명자 타입을 플러그인 내부 경로에서 가져오지 않았다

```ts
type DeploySigner = Awaited<ReturnType<typeof ethers.getSigners>>[number];
```

`@nomicfoundation/hardhat-ethers/signers` 를 직접 import 하면 플러그인 내부 구조에 묶인다.
`getSigners()` 의 반환 타입에서 뽑으면 플러그인이 무엇을 주든 따라간다.
`typechain-types/` 를 쓰지 않는 것과 같은 판단이다.

### 2-4. 동작이 바뀐 곳 — 3군데

| # | 바뀐 것 | 해소 | 근거 |
|---|---|---|---|
| 1 | **로컬 배포도 `INDEXER_START_BLOCK` 을 출력한다** | `SCR-03` | 완료 기준 2 |
| 2 | **로컬 배포도 admin ≠ relayer 를 검사한다** | `SCR-01` | 하드햇 계정은 항상 다르므로 로컬에서 걸릴 일은 없다. *"한쪽에만 있는 검사"* 를 없애는 것이 목적이다 |
| 3 | **주소 충돌 경고의 주석·문구가 네트워크 중립이 됐다** | `SCR-02` | 이전 Amoy 주석은 *"로컬 체인은 노드를 다시 띄우면 초기화되고"* 로 시작했다 — Amoy 에서 거짓이다 |

3번의 새 주석은 **원인이 다르고 결과가 같다**는 것을 적는다.

```ts
// 겹치는 이유는 네트워크마다 다르다. 로컬 체인은 노드를 다시 띄우면 초기화되고 주소가
// 배포 순서로만 정해지므로 다른 노드 세션의 기록과 겹치고, 테스트넷은 이전 배포 기록이
// 그대로 남아 겹친다. **원인은 달라도 결과는 같다** — 조용히 두면 그 파일을 읽는 쪽이
// 잘못된 주소를 믿는다.
```

### 2-5. "컨트랙트가 무엇을 동작하는가" 안내를 양쪽에서 찍는다

계획서 §6 질문 1 → **A안**(사용자 확정). 로컬에만 있던 7줄을 공통부로 옮겼다.
네트워크와 무관한 사실이므로 로컬에만 있을 이유가 없었다. **Amoy 출력이 7줄 늘어난다.**

### 2-6. 계획서에 없던 변경 1건 — Amoy 헤더의 실행 명령

> 이 절부터 §2-7 까지는 `-563`(배포 스크립트) 이야기다. `-564`(산출물 대조 테스트)는 §2-8.

`deploy-amoy.ts` 머리 주석의 실행 예시를 바꿨다.

```diff
- *   npx hardhat run scripts/deploy-amoy.ts --network amoy
+ *   pnpm chain:deploy:amoy
```

루트 `package.json` 에 `chain:deploy:amoy` 가 이미 있는데 헤더만 날것의 `npx` 명령을 적고
있었다. 같은 파일의 `deploy-local.ts` 는 `pnpm` 쪽을 적는다 — **둘을 맞췄다.**

### 2-7. 네트워크별로 남은 차이 (전부)

| # | `deploy-local.ts` | `deploy-amoy.ts` |
|---|---|---|
| 접두어 | `deploy-local` | `deploy-amoy` |
| 네트워크 | `localhost` + "인메모리 체인에 배포하면 주소가 즉시 사라진다" | `amoy` + "Amoy 전용 스크립트다" |
| 사전 점검 | 없음 | `.env` 3개 확인 (`requireAmoyEnv`) |
| 계정 부족 안내 | "`pnpm chain:node` 로 띄운 노드인지 확인" | "`.env` 를 채우고 faucet 으로 POL 을 받아라" |
| `CHAIN_RPC_URL` | `http://127.0.0.1:8545` 리터럴 | `process.env.AMOY_RPC_URL` (호스트를 박지 않는다 — `-425`) |
| 개인키 안내 | "`pnpm chain:node` 출력에서 복사. 이 스크립트는 키를 찍지 않는다" | "주소 ↔ 키를 대조해 넣어라" |

### 2-8. `-564` — 산출물 ABI 를 대조하는 테스트를 새로 넣었다

`contracts/test/deployments.ts` (신규).

**무엇이 문제였나.** ABI 사본이 저장소에 **두 군데** 있다.

| 위치 | 누가 지켰나 |
|---|---|
| `contracts/abi/*.json` | *"컴파일 산출물과 같다"* 테스트 2개 (`test/PointToken.ts` · `test/PredictionMarket.ts`) |
| `contracts/deployments/*.json` 안의 `abi` | **아무도 안 봤다** |

그 결과 `deployments/31337.json` 의 `PredictionMarket` ABI 가 12일간 스텁 시대에 멈춰 있었다.
산출물은 **백엔드가 주소와 ABI 를 가져가는 곳**이다. 낡은 사본으로 호출하면 없는 에러를 찾고
있는 함수를 못 찾는데, **깨진 티가 안 난다.**

새 테스트가 붙으면 세 값이 한 줄로 묶인다.

```text
컴파일 산출물  ==  abi/*.json  ==  deployments/*.json 의 abi
└─ 기존 두 테스트가 지킴 ─┘   └──── 새 테스트가 지킴 ────┘
```

**구현에서 신경 쓴 두 가지.**

1. **`deployments/` 를 훑어서 파일마다 테스트를 만든다.** 컨트랙트 이름을 손으로 적지 않으므로
   새 네트워크 산출물이 생기면 자동으로 대상에 들어간다. 지금은 `31337.json` · `80002.json` 이다
2. **"검사할 게 없었다" 를 초록으로 보이지 않게 한다.** 산출물이 0개면 아래 테스트가 하나도 안
   돌면서 통과로 보인다. 그래서 존재 확인을 한 건 따로 둔다

```ts
// 산출물이 한 개도 없으면 아래 테스트가 하나도 안 돌면서 초록으로 보인다.
// "검사할 게 없었다" 와 "검사해서 통과했다" 는 다르다.
it('대조할 산출물 파일이 존재한다', () => {
  expect(files).to.not.be.empty;
});
```

체인을 띄우지 않는다 — 파일 대 파일 비교다.

---

## §3. 검증 결과

### 3-1. 실행한 것

| # | 명령 | 결과 |
|---|---|---|
| 1 | `pnpm --filter contracts typecheck` | ✅ 통과 |
| 2 | `npx hardhat run scripts/deploy-local.ts` (**네트워크 미지정**) | ✅ 거부, 종료코드 1 |
| 3 | `npx hardhat run scripts/deploy-amoy.ts --network localhost` | ✅ 거부 — **`.env` 가 아니라 네트워크를 탓한다** |
| 4 | `pnpm chain:node` + `pnpm chain:deploy:local` | ✅ **끝까지 통과, 종료코드 0** |
| 5 | `npx hardhat test test/deployments.ts` — **낡은 산출물을 되살린 상태에서** | ✅ **의도대로 실패** (`-564` 기준 3) — §3-5 |
| 6 | `pnpm --filter contracts test` | ✅ **201 passing** (이전 196 + 새 테스트 5) |
| 7 | `pnpm lint` | ✅ 통과 (be · @app/shared · fe) |
| 8 | `pnpm typecheck` | ✅ 통과 (contracts · be · @app/shared · fe) |

#### 2·3번 — 거부 메시지

```text
Error: [deploy-local] --network localhost 로 실행해야 합니다 (현재: hardhat).
            인메모리 체인에 배포하면 주소가 즉시 사라집니다.
            먼저 `pnpm chain:node` 로 노드를 띄우고 `pnpm chain:deploy:local` 을 쓰세요.

Error: [deploy-amoy] --network amoy 로 실행해야 합니다 (현재: localhost).
            Polygon Amoy 전용 배포 스크립트입니다.
```

두 번째가 중요하다. `.env` 점검을 네트워크 검사 **뒤** 에 두었으므로, Amoy 스크립트를
로컬에 잘못 겨눠도 *"`.env` 가 비었다"* 고 말하지 않는다 (§2-1).

#### 3-1-1. `pnpm lint` 는 `contracts` 를 보지 않는다

표의 7번이 통과했다고 해서 이 티켓의 코드가 린트를 거친 것은 아니다. §4-4 를 보라.

### 3-2. 4번 — 로컬 배포 실제 실행

완료 기준 3 이다. 발췌 (전체는 종료코드 0 으로 끝났다):

```text
[deploy-local] network=localhost chainId=31337
[deploy-local] PointToken       0x5FbDB2315678afecb367f032d93F642f64180aa3  (block 1)
[deploy-local] PredictionMarket 0xe7f1725E7734CE288F8367e1Bb143E90bb3F0512  (block 2)
[deploy-local] setMarket 완료 (tx 0xcd5d4b26…)
[deploy-local] 조회 함수 응답 확인 — 커밋된 ABI 와 배포 코드가 일치합니다.
[deploy-local] 기록 위치 = …\contracts\deployments\31337.json     ← §2-2 경로 확인

[deploy-local] ── 백엔드 be/.env 에 넣을 값 ──
[deploy-local]   CHAIN_ADAPTER=rpc
[deploy-local]   CHAIN_RPC_URL=http://127.0.0.1:8545
[deploy-local]   CHAIN_ID=31337
[deploy-local]   CHAIN_POINT_TOKEN_ADDRESS=0x5FbDB2315678afecb367f032d93F642f64180aa3
[deploy-local]   CHAIN_MARKET_ADDRESS=0xe7f1725E7734CE288F8367e1Bb143E90bb3F0512
[deploy-local]   INDEXER_START_BLOCK=1          ← ★ 완료 기준 2. 이전에는 로컬에서 안 찍혔다
```

### 3-3. `pnpm lint` · `pnpm typecheck` 가 처음에는 실패했다 — 원인은 이 변경이 아니다

기록해 둔다. 처음 돌렸을 때 `be` 에서 19개 lint 오류와 `Cannot find module '@nestjs/throttler'`
타입 오류가 났다. **이 변경과 무관하다** — 근거 둘이다.

1. `pnpm lint` 는 `be` · `@app/shared` · `fe` 만 본다. 이 티켓은 그 셋에서 **한 줄도 바꾸지 않았다**
   (`contracts` 는 아직 루트 lint 대상이 아니다 — `CFG-02` = [`-566`](https://ssafy.atlassian.net/browse/S15P21A503-566))
2. `@nestjs/throttler` 가 `be/package.json` 과 `pnpm-lock.yaml` 에는 있는데 `node_modules` 에
   **설치돼 있지 않았다** — 작업 사본이 낡은 상태였다

`pnpm install --frozen-lockfile` 과 `pnpm build`(= `@app/shared` 재빌드) 후 **둘 다 통과**했다.
`--frozen-lockfile` 이므로 **`pnpm-lock.yaml` 은 바뀌지 않았다.**

> 📌 다른 사람이 이 브랜치를 받으면 같은 실패를 볼 수 있다. `pnpm install` 을 먼저 하면 된다.

### 3-4. 산출물 `deployments/31337.json` 이 갱신됐다

계획서 §6 질문 2 → **B안**(사용자 확정, 이 MR 에 포함). 실제 배포(§3-2)의 결과다.

| 항목 | 이전 | 이후 |
|---|---|---|
| `deployedAt` | `2026-09-02T01:56:22Z` | `2026-09-15T02:00:53Z` |
| `PredictionMarket` ABI 항목 수 | 35 | **39** |
| `error NotImplemented()` | **있음** (스텁 시대 잔재) | 없음 |
| `previewOdds` | 없음 | **있음** |
| `PredictionMarket.deploymentTxHash` | `0x356bed0a…` | `0x351b879d…` (바이트코드가 달라졌으니 당연) |
| 주소 2개 · 블록 번호 2개 | — | **완전히 같다** |

주소가 재현된 것은 우연이 아니다. 로컬 체인의 주소는 배포 계정과 순서로만 정해진다.

이것으로 감사 `ART-01` 의 실체(낡은 ABI)가 사라졌다.

### 3-5. 새 대조 테스트가 **갱신 전 파일에서 실제로 실패하는 것**을 확인했다

`-564` 완료 기준 3 이다. *"통과하는 테스트를 새로 넣었다"* 만으로는 그 테스트가 무언가를
실제로 잡는지 알 수 없다 — 항상 통과하는 테스트도 통과한다.

낡은 산출물을 되살려(`git show HEAD:contracts/deployments/31337.json`) 돌린 결과다.

```text
  √ 대조할 산출물 파일이 존재한다
    √ PointToken 의 ABI 가 abi/PointToken.json 과 같다
    1) PredictionMarket 의 ABI 가 abi/PredictionMarket.json 과 같다     ← 31337.json
    √ PointToken 의 ABI 가 abi/PointToken.json 과 같다                  ← 80002.json
    √ PredictionMarket 의 ABI 가 abi/PredictionMarket.json 과 같다      ← 80002.json

  4 passing / 1 failing

  AssertionError: deployments/31337.json 의 PredictionMarket ABI 가 낡았다.
                  그 네트워크에 재배포해 산출물을 갱신하라
                  (로컬이면 `pnpm chain:node` 후 `pnpm chain:deploy:local`).
```

**드리프트가 있던 한 항목만** 실패했다. Amoy(`80002.json`)는 감사 기록대로 최신이었으므로
통과했다 — 테스트가 무차별로 실패하는 것이 아니라 **정확히 낡은 것을 집는다**는 뜻이다.

확인 후 갱신본으로 되돌렸고, 전체 스위트가 **201 passing** 으로 통과한다.

---

## §4. 아직 안 끝난 것 · 남은 위험

### 4-1. ✅ `S15P21A503-564`(`ART-01`)를 함께 닫았다

처음에는 산출물 갱신만 담을 생각이었는데, `-564` 의 완료 기준을 다시 읽어 보니 3개였고
갱신은 그중 하나였다. **나머지 둘이 그 티켓의 핵심이다** — *"아무도 대조하지 않아 12일간
방치됐다"* 가 문제의식이므로, 대조 테스트가 없으면 같은 드리프트가 내일 다시 생긴다.

| # | `-564` 완료 기준 | 상태 |
|---|---|---|
| 1 | 로컬 재배포로 `deployments/31337.json` 을 현재 컴파일 결과와 맞춘다 | ✅ §3-4 |
| 2 | `deployments/*.json` 의 ABI 가 `abi/*.json` 과 같은지 검사하는 **테스트 추가** | ✅ §2-8 |
| 3 | 그 테스트가 **갱신 전 파일에서 실제로 실패하는 것을 먼저 확인** | ✅ §3-5 |

그래서 이 MR 은 티켓 둘을 닫는다. 커밋은 목적별로 나눴다 — `-563`(스크립트 정리)과
`-564`(산출물·대조 테스트)가 서로 다른 커밋이다.

**남는 구멍 하나**: 이 테스트는 `deployments/*.json` 이 `abi/*.json` 과 같은지만 본다.
**Amoy 산출물이 그 체인에 실제로 배포된 것과 같은지는 아무도 확인하지 않는다.** 로컬은
재배포가 싸니 언제든 맞출 수 있지만, Amoy 는 재배포가 곧 주소 변경이라 그렇지 않다.
그 확인은 소스 검증(verify)에 가까운 일이고 [`-565`](https://ssafy.atlassian.net/browse/S15P21A503-565) 의 범위다.

### 4-2. 🟠 Amoy 배포는 돌려 보지 못했다

`deploy-amoy.ts` 가 실제 Amoy 에서 도는 것은 **확인하지 못했다.** 확인한 것은
타입체크 · 잘못된 네트워크 거부(§3-1 3번)와, 공통부가 로컬에서 끝까지 도는 것뿐이다.

돌리지 않은 이유 둘:

1. 가스(POL)가 있는 테스트넷 계정 2개가 필요하다
2. [`-557`](https://ssafy.atlassian.net/browse/S15P21A503-557)(수수료 회수 방안)이 결론 나기 전에
   새 주소를 만들면 백엔드 `.env` 와 인덱서 커서가 어긋난다

**남는 위험**: Amoy 경로에서만 드러나는 실수가 있다면 지금은 잡히지 않는다. 다만 로컬과 Amoy 가
**같은 공통부를 통과하게 됐으므로**, 로컬 배포가 도는 것이 이전보다 훨씬 강한 근거다
(이전에는 두 파일이 별개라 로컬이 돌아도 Amoy 에 대해 아무것도 말해 주지 않았다).

→ 실제 검증은 `-557` 이 재배포로 결론 날 때 함께 한다.

### 4-3. 🔵 검증 환경의 Node 버전이 규정과 다르다

`.nvmrc` · `engines` 는 Node 22.x 를 고정하는데 검증은 **v24.18.0** 에서 돌았다
(`WARN Unsupported engine` 이 계속 떴다). 모든 검증이 통과했으므로 결과를 뒤집을 이유는
보이지 않지만, **규정대로 돌린 것은 아니다.** CI 는 22.x 에서 다시 확인한다.

### 4-4. 🔵 `contracts/` 는 여전히 lint 되지 않는다

이 티켓이 새로 쓴 코드(`scripts/lib/deploy-common.ts` 464줄 + `test/deployments.ts`)는
**ESLint 를 거치지 않았다.** `contracts` 가 루트 `pnpm lint` 대상이 아니기 때문이다
(`CFG-02` = [`-566`](https://ssafy.atlassian.net/browse/S15P21A503-566)).
`tsc --noEmit` 만 통과했다. 이 티켓의 범위 밖이다.

---

## §5. 감사 항목 대조

| ID | 심각도 | 내용 | 상태 |
|---|---|---|---|
| `SCR-01` | 🟠 | 배포 스크립트 약 280줄 중복, 이미 갈라짐 | ✅ 사본 0, 갈라진 검사 2개 통합 |
| `SCR-02` | 🟡 | Amoy 의 주소 충돌 주석이 로컬 체인 서술 그대로 | ✅ 네트워크 중립으로 고침 |
| `SCR-03` | 🟡 | 로컬이 `INDEXER_START_BLOCK` 을 안내하지 않음 | ✅ 공통부로 옮겨 양쪽 출력 (§3-2 확인) |
| `ART-01` | 🟡 | `deployments/31337.json` ABI 가 스텁 시대 | ✅ 산출물 갱신 + **재발 방지 대조 테스트** (§2-8 · §3-5) |

# S15P21A503-563 — 배포 스크립트 공통부 분리

| | |
|---|---|
| 티켓 | [S15P21A503-563](https://ssafy.atlassian.net/browse/S15P21A503-563) |
| 제목 | [블록체인] 배포 스크립트 공통부 분리 |
| 상위 에픽 | [S15P21A503-556](https://ssafy.atlassian.net/browse/S15P21A503-556) [DEV-블록체인] 컨트랙트 전수 감사 결함 수정 |
| 브랜치 | `chore/S15P21A503-563-deploy-script-common` |
| 담당 | 이정태 (블록체인) |
| 감사 항목 | `SCR-01`(🟠) · `SCR-02`(🟡) · `SCR-03`(🟡) |

**완료 기준** (티켓 원문)

1. 공통부를 `scripts/lib/` 로 빼고 두 스크립트에 네트워크별 차이만 남긴다
2. `INDEXER_START_BLOCK` 안내를 공통부에 두어 로컬에서도 출력되게 한다
3. 로컬 배포를 실제로 돌려 끝까지 통과하는지, 네트워크를 안 주면 거부되는지 확인한다

---

## §1. 왜 이 작업이 필요한가

`deploy-local.ts`(338줄)와 `deploy-amoy.ts`(363줄)는 **거의 같은 파일 두 벌**이다.
`diff` 를 떠 보면 실제로 다른 것은 아래 6가지뿐이고 나머지 약 280줄은 로그 접두어
(`[deploy-local]` ↔ `[deploy-amoy]`)만 바뀐 같은 코드다.

문제는 중복 자체가 아니라 **이미 갈라졌다**는 것이다.

| 항목 | `deploy-local.ts` | `deploy-amoy.ts` | 결과 |
|---|---|---|---|
| `INDEXER_START_BLOCK` 안내 | **없음** | 있음 (`:338`) | `SCR-03` |
| admin ≠ relayer 검사 | **없음** | 있음 (`:202`) | `SCR-01` |
| 주소 충돌 경고 주석 | 로컬 체인 서술 (맞음) | **로컬 체인 서술 그대로** (`:303`, Amoy 에선 거짓) | `SCR-02` |

두 스크립트 중 어느 쪽도 *"이 검사를 저쪽에는 왜 안 넣었는가"* 를 적어 두지 않았다.
그래서 다음에 한쪽을 고치는 사람은 **나머지 한쪽을 고칠 이유를 알 수 없다.**
`INDEXER_START_BLOCK` 은 빠뜨리면 인덱서가 블록 1부터 훑으며 조용히 헛도는 값이고
(`S15P21A503-368`), admin ≠ relayer 는 어기면 백엔드가 아예 부팅하지 못하는 값이다.
**둘 다 "조용히 잘못되는" 종류**라서 한쪽에만 있는 상태를 두면 안 된다.

시점도 지금이 맞다. [S15P21A503-557](https://ssafy.atlassian.net/browse/S15P21A503-557)
(수수료 회수 방안)이 *재배포* 로 결론 나면 이 스크립트를 실제로 돌리게 된다.
**돌리기 전에 정리한다.**

---

## §2. 현재 상태

```text
contracts/scripts/
├── deploy-local.ts   338줄   ← 로컬(31337) 배포
├── deploy-amoy.ts    363줄   ← Amoy(80002) 배포
└── export-abi.ts      66줄   ← 이 티켓과 무관
```

`contracts/scripts/lib/` 는 **없다.** 두 스크립트가 각자 전부 갖고 있는 것:

- 타입 4개 — `DeploymentFile` · `DeployedContract` · `PointTokenView` · `PredictionMarketView`
- 함수 3개 — `assertAddress()` · `readExisting()` · `deployOne()`
- `main()` 안의 흐름 전부 — 배포 순서 ①②③, `decimals !== 0` 검사, 다섯 주소 대조,
  `isNonceUsed` 확인, 산출물 기록, 주소 충돌 탐지, 백엔드 안내 출력
- 파일 상단 30줄 주석 블록 (권한 연결 ①②③ 설명) — 거의 글자 단위로 같다

### 2-1. 진짜로 다른 6가지

| # | 차이 | local | amoy |
|---|---|---|---|
| ① | 로그·에러 접두어 | `[deploy-local]` | `[deploy-amoy]` |
| ② | 허용 네트워크 이름과 안내 | `localhost` — "인메모리 체인에 배포하면 주소가 즉시 사라진다" | `amoy` — "Amoy 전용 스크립트다" |
| ③ | 사전 점검 | 없음 | `.env` 3개(`AMOY_RPC_URL`·`AMOY_PRIVATE_KEY`·`AMOY_RELAYER_PRIVATE_KEY`) 확인 |
| ④ | 계정 부족 시 안내 | "`pnpm chain:node` 로 띄운 노드인지 확인" | "`contracts/.env` 를 채우고 faucet 으로 POL 을 받아라" |
| ⑤ | `CHAIN_RPC_URL` 안내값 | `http://127.0.0.1:8545` 리터럴 | `process.env.AMOY_RPC_URL` (호스트를 박지 않는다 — `S15P21A503-425`) |
| ⑥ | 개인키 안내 | "`pnpm chain:node` 출력에서 복사한다. 이 스크립트는 키를 찍지 않는다" | "주소 ↔ 키를 대조해 넣어라" |

**나머지 차이는 전부 갈라짐(버그)이거나 의미 없는 문구 차이다.**

---

## §3. 무엇을 할 것인가

### 3-1. 구조

```text
contracts/scripts/
├── lib/
│   └── deploy-common.ts   ← 신규. 타입 + 단계 함수 6개
├── deploy-local.ts        ← 축소. §2-1 의 ①②④⑤⑥ 만 남는다
├── deploy-amoy.ts         ← 축소. §2-1 의 ①②③④⑤⑥ 만 남는다
└── export-abi.ts          ← 손대지 않는다
```

**설계 방침 — 설정 객체가 아니라 단계 함수로 나눈다.**

공통부를 `runDeployment(options)` 하나로 묶고 네트워크별 차이를 콜백으로 주입하는 방법도
있지만 택하지 않는다. 그러면 스크립트를 읽어도 *무슨 순서로 무엇이 일어나는지* 보이지 않고,
콜백 훅이 6개나 필요하다(사전 점검 위치, 지연 평가되는 RPC URL, …).
**단계 함수를 순서대로 부르는 짧은 `main()`** 이면 두 스크립트 모두 위에서 아래로 읽힌다.

### 3-2. `contracts/scripts/lib/deploy-common.ts` (신규, 약 280줄)

두 스크립트가 각자 갖고 있던 것을 그대로 옮긴다. **동작을 바꾸는 곳은 §3-4 에 따로 적은 3곳뿐이다.**

| 내보내는 것 | 무엇 |
|---|---|
| `DeployedContract` · `DeploymentFile` | 산출물 파일의 모양 (이동) |
| `DeployContext` | `{ prefix, chainId, admin, relayer }` — 단계 함수들이 주고받는 값 |
| `DeployedPair` | `{ token, market }` |
| `requireNetwork(prefix, expected, hint)` | `--network` 검사. `hint` 로 네트워크별 안내 한 줄을 받는다 |
| `resolveContext(prefix, accountsHint)` | chainId 조회 + 서명자 2개 확보 + **admin ≠ relayer 검사** |
| `deployAndWire(ctx)` | 배포 ①② → `setMarket` ③ → `decimals` · 다섯 주소 · `isNonceUsed` 검증 |
| `recordDeployment(ctx, pair)` | `deployments/<chainId>.json` 기록 + 주소 충돌 경고 |
| `printBackendEnv(ctx, pair, { rpcUrl, keyGuidance })` | `be/.env` 안내. **`INDEXER_START_BLOCK` 포함** |
| `printPermissions(ctx, pair)` | 온체인 권한 대조 결과 출력 |

`assertAddress()` · `readExisting()` · `deployOne()` 과 `PointTokenView` · `PredictionMarketView`
는 **내보내지 않는다.** 공통부 안에서만 쓰는 도구다.

### 3-3. 축소된 두 스크립트 (각 약 60~80줄)

```ts
// deploy-local.ts — 뼈대
const PREFIX = 'deploy-local';

async function main(): Promise<void> {
  requireNetwork(PREFIX, 'localhost', '인메모리 체인에 배포하면 …');
  const ctx = await resolveContext(PREFIX, '`pnpm chain:node` 로 띄운 노드인지 확인하세요.');
  const pair = await deployAndWire(ctx);
  recordDeployment(ctx, pair);
  printBackendEnv(ctx, pair, {
    rpcUrl: 'http://127.0.0.1:8545',
    keyGuidance: (admin, relayer) => [ /* §2-1 ⑥ 의 local 문구 */ ],
  });
  printPermissions(ctx, pair);
}
```

`deploy-amoy.ts` 는 `requireNetwork` **뒤에** `.env` 점검(§2-1 ③)이 한 블록 더 들어가고
`rpcUrl` 로 `process.env['AMOY_RPC_URL']` 을 넘긴다. 순서는 지금과 같다 —
네트워크 검사가 먼저이므로 `deploy-amoy.ts --network localhost` 는 여전히
*"Amoy 로 실행하라"* 로 거부된다(`.env` 가 비었다고 말하지 않는다).

파일 상단 30줄 주석 블록(권한 연결 ①②③)은 **`deploy-common.ts` 로 한 벌만 옮기고**,
두 스크립트 상단에는 *"무엇을 어떤 네트워크에 배포하는가 + 실행법"* 만 남긴다.

### 3-4. 동작이 바뀌는 곳 — 3군데

| # | 바뀌는 것 | 근거 |
|---|---|---|
| 1 | **로컬 배포도 `INDEXER_START_BLOCK` 을 출력한다** | 완료 기준 2 · `SCR-03` |
| 2 | **로컬 배포도 admin ≠ relayer 를 검사한다** | `SCR-01`. 하드햇 계정은 항상 다르므로 로컬에서 걸릴 일은 없다. *"검사가 있다"* 가 값이다 |
| 3 | **주소 충돌 경고 주석·문구를 네트워크 중립으로 고친다** | `SCR-02`. 지금 amoy 쪽 주석은 *"로컬 체인은 노드를 다시 띄우면 초기화되고"* 로 시작하는데 Amoy 에서 거짓이다 |

그 밖에 `deploy-local.ts` 끝에만 있던 **"컨트랙트가 무엇을 할 수 있는가" 안내 블록**
(`PointToken 은 동작합니다…` 5줄, 권한 블록 뒤 2줄)은 네트워크와 무관한 사실이므로
공통부에 두어 **Amoy 배포에서도 출력된다.** (§6 질문 1 — **A안으로 확정**)

### 3-5. 손대지 않는 것과 그 이유

| | |
|---|---|
| `contracts/README.md` | 인용된 출력 블록(`:224-229`)은 `[deploy-local]` 접두어와 권한 5줄 — **그대로 유지된다** |
| `package.json` 의 `deploy:local` · `deploy:amoy` | 파일 경로가 안 바뀐다 |
| `tsconfig.json` 의 `include: ["… scripts …"]` | 폴더 단위라 `scripts/lib/` 가 자동 포함된다 |

---

## §4. 검증

| # | 단계 | 확인 방법 |
|---|---|---|
| 1 | 타입이 맞는가 | `pnpm --filter contracts typecheck` → 통과 |
| 2 | **로컬 배포가 끝까지 도는가** (완료 기준 3) | 터미널 1 `pnpm chain:node`, 터미널 2 `pnpm chain:deploy:local` → 종료코드 0 |
| 3 | **`INDEXER_START_BLOCK` 이 찍히는가** (완료 기준 2) | 2번 출력에 해당 줄 존재 |
| 4 | **네트워크를 안 주면 거부되는가** (완료 기준 3) | `npx hardhat run scripts/deploy-local.ts` → *"--network localhost 로 실행해야 합니다"* 로 실패, 종료코드 1 |
| 5 | 네트워크가 틀리면 거부되는가 | `npx hardhat run scripts/deploy-amoy.ts --network localhost` → *"--network amoy 로 실행해야 합니다"* (`.env` 를 탓하지 않아야 한다) |
| 6 | 기존 테스트가 그대로 통과하는가 | `pnpm --filter contracts test` |
| 7 | MR 직전 1회 | `pnpm lint` · `pnpm typecheck` |

**Amoy 실제 배포는 하지 않는다.** 가스가 있는 테스트넷 키가 필요하고, `-557` 이 재배포로
결론 나기 전에 새 주소를 만들면 백엔드 `.env` 와 인덱서 커서가 어긋난다.
→ *실행하지 못한 검증* 으로 결과 문서에 남긴다.

---

## §5. 하지 않을 것

- **컨트랙트(`.sol`)를 건드리지 않는다.** 이 티켓은 스크립트 정리다
- **`export-abi.ts` 를 손대지 않는다.** 중복 대상이 아니다
- **`hardhat.config.ts` 를 손대지 않는다** (`etherscan` 블록 = `CFG-04` = `-565`)
- **contracts 에 ESLint 를 붙이지 않는다** (`CFG-02` = `-566`)
- **테스트 픽스처를 정리하지 않는다** (`TST-02` = `-568`)
- **배포 스크립트를 하나로 합치지 않는다.** `deploy.ts --network <x>` 한 개로 만드는 선택지가
  있지만, 그러면 `.env` 요구·안내 문구가 전부 분기문이 되고 오히려 읽기 어려워진다.
  티켓이 요구한 것도 *"공통부를 빼고 네트워크별 차이만 남긴다"* 이지 파일 통합이 아니다

---

## §6. 열린 질문 — **답변 받음 (질문 1 → A안 · 질문 2 → B안)**

### 질문 1. `deploy-local.ts` 끝의 "컨트랙트 동작 안내" 블록을 어떻게 할까요 → **A안**

지금 **로컬 배포에서만** 이 7줄이 찍힙니다.

```text
[deploy-local]   → 잔액을 옮기고 소각할 수 있는 것은 market 뿐이고, 다시 바꿀 수 없습니다.
[deploy-local]   → 사용자 간 전송은 막혀 있습니다 (transfer·transferFrom·approve).
[deploy-local] PointToken 은 동작합니다 (mint·transfer·burnFrom, S15P21A503-173).
[deploy-local] PredictionMarket 의 쓰기 함수 6개가 모두 동작합니다 —
[deploy-local]   관리자: createEvent(-176) · settle·cancel(-190)
[deploy-local]   릴레이어: placeBetBatch(-184) · claimFor(-195) · withdrawFor(-198)
[deploy-local] 스텁은 남아 있지 않습니다 (NotImplemented() 제거, S15P21A503-198).
```

| 안 | 내용 | 평가 |
|---|---|---|
| **A (권장)** | 공통부로 옮겨 **양쪽 다 출력** | 네트워크와 무관한 사실이다. local 에만 있을 이유가 없다 |
| B | `deploy-local.ts` 에 남겨 네트워크별 차이로 취급 | 차이가 아닌 것을 차이로 굳힌다 |
| C | 지운다 | 티켓 번호가 박힌 진행상황 서술이라 낡기 쉽다. 다만 **삭제는 요청 범위 밖**이다 |

### 질문 2. 로컬 배포를 돌리면 `contracts/deployments/31337.json` 이 덮어써집니다 → **B안**

완료 기준 3(로컬 배포 실행)을 수행하면 이 파일이 갱신됩니다. 그런데 이 파일의
`PredictionMarket` ABI 는 **스텁 시대 것**입니다(`error NotImplemented()` 가 남아 있음 — 확인함).
즉 배포를 돌리는 순간 **`ART-01` 이 곁다리로 고쳐집니다.**

`ART-01` 은 별도 티켓 [S15P21A503-564](https://ssafy.atlassian.net/browse/S15P21A503-564)
(`해야 할 일`)의 범위입니다.

| 안 | 내용 |
|---|---|
| A | 검증만 하고 `git restore contracts/deployments/31337.json` 로 되돌린다. `-564` 의 범위를 침범하지 않는다 |
| **B (채택)** | 이 MR 에 함께 담고 `-564` 를 닫는다. MR 하나에 티켓 둘이 섞인다 |

#### B안을 택한 뒤 남은 문제 — `-564` 는 이것만으로 닫히지 않는다

답변을 받은 뒤 `-564` 의 완료 기준을 다시 읽었다. **세 줄이고, 이 MR 이 채우는 것은 첫 줄뿐이다.**

| # | `-564` 완료 기준 | 이 MR 이 채우는가 |
|---|---|---|
| 1 | 로컬 노드에 재배포해 `deployments/31337.json` 을 현재 컴파일 결과와 맞춘다 | ✅ — 완료 기준 3 의 검증 실행이 그대로 이것이다 |
| 2 | `deployments/*.json` 의 ABI 가 `abi/*.json` 과 같은지 검사하는 **테스트를 추가**한다 | ❌ |
| 3 | 그 테스트가 **갱신 전 파일에서 실제로 실패하는 것을 먼저 확인**한다 | ❌ |

그러므로 산출물만 담아서는 `-564` 를 `완료` 로 바꿀 수 없다. 갈림길은 둘이다.

| 안 | 내용 | 평가 |
|---|---|---|
| B-1 | 산출물만 이 MR 에 담고 **`-564` 는 열어 둔다.** 티켓 설명에 *"기준 1 은 `-563` 에서 처리됨"* 을 남긴다 | 이 MR 의 범위가 *"배포 스크립트 정리 + 그 실행 결과"* 로 유지된다 |
| **B-2 (채택)** | 대조 테스트까지 여기서 추가하고 `-564` 를 닫는다 | 기준 3(갱신 전 파일에서 실패 확인)을 지키려면 **낡은 파일을 되살려 테스트를 한 번 실패시키는** 과정이 필요하다. 이 MR 의 diff 와 커밋이 두 티켓짜리가 된다 |

**B-2 로 확정** (구현·검증을 마친 뒤 사용자 확인). 이 MR 이 티켓 둘(`-563` · `-564`)을 닫는다.
그에 따라 아래가 계획에 추가된다.

| 추가 작업 | 내용 |
|---|---|
| `contracts/test/deployments.ts` (신규) | `deployments/*.json` 의 ABI 가 `abi/*.json` 과 같은지 검사 |
| 추가 검증 | 낡은 산출물을 되살려 그 테스트가 **실제로 실패하는 것** 을 먼저 확인 (`-564` 기준 3) |
| 커밋 분리 | 배포 스크립트 정리(`-563`)와 산출물·대조 테스트(`-564`)를 **커밋 2개로 나눈다.** 하나의 커밋은 하나의 목적만 가진다 |

---

> ✅ 세 질문에 모두 답을 받았다.

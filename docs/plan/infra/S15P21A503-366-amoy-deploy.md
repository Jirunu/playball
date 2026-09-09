# [S15P21A503-366] Polygon Amoy 테스트넷 컨트랙트 배포 — 계획서

| 항목 | 내용 |
|---|---|
| **티켓** | [S15P21A503-366](https://ssafy.atlassian.net/browse/S15P21A503-366) — `[INFRA] Polygon Amoy 테스트넷 스마트 컨트랙트 배포` |
| **브랜치** | `chore/S15P21A503-366-amoy-deploy` |
| **담당** | 이예준 (INFRA) · SP 2 · 우선순위 **High** |
| **관련** | [365](https://ssafy.atlassian.net/browse/S15P21A503-365) 사전 준비(머지됨) · [372](https://ssafy.atlassian.net/browse/S15P21A503-372) `relates to` 전환 데이터 처리 방침 |
| **참고** | [ADR-0003](../../adr/0003-public-testnet.md) — 테스트넷은 Amoy 하나. Sepolia 제외 |

### 완료 기준

1. 배포 스크립트 실행 후 `contracts/deployments/80002.json` 이 생성된다
2. 블록 익스플로러에서 컨트랙트가 확인된다

---

## 1. 현재 상태 — 스크립트는 이미 있다

365 가 사전 준비로 다음을 넣었다(`7c9af91`).

| 항목 | 상태 |
|---|---|
| `contracts/scripts/deploy-amoy.ts` | ✅ 배포 → `setMarket` 연결 → **다섯 값을 실제로 읽어 대조** → 산출물 기록 |
| `hardhat.config.ts` 의 `amoy` 네트워크 | ✅ `AMOY_RPC_URL` · `AMOY_PRIVATE_KEY` |
| `contracts` 의 `deploy:amoy` 스크립트 | ✅ |

티켓 설명의 *"전용 배포 스크립트를 작성하고"* 는 끝나 있다. **남은 것은 실제 배포다.**

---

## 2. 🔴 그런데 지금 배포하면 백엔드가 뜨지 않는다

`hardhat.config.ts` 가 계정을 **하나만** 넘긴다.

```ts
accounts: AMOY_PRIVATE_KEY ? [AMOY_PRIVATE_KEY] : [],
```

그래서 `deploy-amoy.ts` 가 릴레이어를 관리자로 폴백한다.

```ts
const relayer = signers.length > 1 ? signers[1] : signers[0];   // admin === relayer
```

그런데 백엔드 [`env.schema.ts`](../../../be/src/common/config/env.schema.ts) 에 이 검증이 있다.

```ts
// 관리자 계정과 릴레이어 계정 분리 검증 (논스 경합 방지 및 권한 분리)
.refine((e) => … e.CHAIN_ADMIN_PRIVATE_KEY !== e.CHAIN_RELAYER_PRIVATE_KEY …)
```

**단일 계정으로 배포하면 그 주소를 `be/.env` 에 넣는 순간 부팅이 실패한다.** 배포는 성공했다고 보고되고, 쓸 수는 없는 상태가 된다.

### 스키마 문제가 아니라 실제 결함이다

`AdminTxPort`(민팅·정산·취소)와 `RelayerTxPort`(배치 베팅 대납)는 **서로를 모른 채** 각자 트랜잭션을 보낸다. 같은 계정이면 둘이 같은 논스를 집어 한쪽이 떨어진다 — 코드베이스에 `NONCE_CONFLICT` 가 이미 실패 사유로 정의돼 있는 이유가 그것이다.

### 문서 두 곳이 서로 어긋나 있다

| 위치 | 내용 | 판정 |
|---|---|---|
| `deploy-local.ts:168` | *"env.schema.ts 가 admin 과 relayer 를 서로 다른 계정으로 요구한다"* | ✅ 맞다 |
| `be/.env.example:119` | *"단일 계정 배포 시 ADMIN과 같은 계정을 사용할 수 있다"* | ❌ **틀렸다** |

---

## 3. 무엇을 할 것인가

### 3-1. 내가 하는 것 — 코드·문서

| # | 파일 | 변경 |
|---|---|---|
| 1 | `contracts/hardhat.config.ts` | `AMOY_RELAYER_PRIVATE_KEY` 추가 → 계정 둘. 채워진 키만 넘겨 로컬 작업을 막지 않는다 |
| 2 | `contracts/scripts/deploy-amoy.ts` | 단일 계정 폴백 **제거**. 계정이 둘이 아니거나 같으면 **배포를 거부**한다 |
| 3 | `contracts/scripts/deploy-amoy.ts` | **환경변수를 프로바이더보다 먼저 확인**한다 ([§3-2](#3-2-왜-env-검사를-먼저-하나)) |
| 4 | `contracts/.env.example` | 새 변수 + **낡은 안내 정정** — *"아직 hardhat 이 읽지 않는다"* 는 365 이후 사실이 아니다 |
| 5 | `be/.env.example` | 위 표의 틀린 안내 정정 |
| 6 | `package.json`(루트) | `chain:deploy:amoy` 추가 — 지금 `local` 만 있다 |

### 3-2. 왜 env 검사를 먼저 하나

`.env` 를 채우지 않고 `pnpm chain:deploy:amoy` 를 돌리면 이렇게 끝난다.

```text
HardhatError: HH117: Empty string `` for network or forking URL
    at new HttpProvider (…/hardhat/src/internal/core/providers/http.ts:55:13)
    … 스택 트레이스 10줄
```

**무엇을 하라는 말이 없다.** [`be/prisma/db-sync.mts`](../../../be/prisma/db-sync.mts) 가 DB 포트를 먼저 찔러 보는 것과 같은 이유로, 프로바이더를 건드리기 전에 세 변수를 확인하고 채울 곳을 알려 준다.

### 3-3. 담당자가 해야 하는 것 — 실제 배포

**나는 배포할 수 없다.** 지갑도 faucet POL 도 없고, **개인키를 대화에 넣는 것은 안 된다** — 이 키는 배포된 컨트랙트의 `admin` · `minter` · `relayer` 권한 그 자체다.

| # | 무엇 |
|---|---|
| 7 | 테스트넷 전용 지갑 **둘** 생성 → faucet 에서 **양쪽 모두** POL 수령 |
| 8 | `contracts/.env` 채우고 `pnpm chain:deploy:amoy` 실행 |
| 9 | 출력을 전달 → 내가 `deployments/80002.json` 커밋 · 익스플로러 확인 · 결과 문서 작성 |

---

## 4. 검증

| # | 단계 | 확인 방법 |
|---|---|---|
| 1 | 컨트랙트 컴파일·타입 | `pnpm --filter contracts typecheck` |
| 2 | 컨트랙트 테스트 회귀 | `pnpm --filter contracts test` (196건) |
| 3 | **env 미설정 안내** | 빈 `.env` 로 실행 → 채울 변수 이름과 예시 파일 경로가 나온다 |
| 4 | **네트워크 가드** | `--network` 없이 실행 → *"--network amoy 로 실행해야 합니다"* |
| 5 | 로컬 경로 무영향 | `deploy-local.ts` 무변경 · `pnpm chain:deploy:local` 경로 그대로 |
| 6 | MR 직전 | `pnpm lint` · `pnpm typecheck` 각 1회 |
| 7 | **실제 배포** | 담당자 실행 후 산출물·익스플로러 확인 → **이것이 완료 기준이다** |

⚠️ 7번은 이 브랜치의 코드 변경만으로는 채워지지 않는다. **배포 전까지 티켓은 `진행 중` 이다.**

---

## 5. 하지 않을 것

| 안 하는 것 | 이유 |
|---|---|
| 개인키를 받아서 내가 배포 | 키가 곧 컨트랙트 권한이다. 대화에 남으면 회수할 수 없다 |
| 백엔드의 admin ≠ relayer 검증 완화 | 논스 경합이 실재한다. 검증이 옳다 |
| `be/.env` 실제 값 채우기 | 배포 주소가 나온 뒤의 일이고, 그 파일은 커밋 대상이 아니다 |
| 컨트랙트 소스 verify (Etherscan) | 티켓 완료 기준은 *"익스플로러에서 컨트랙트 확인"* 까지다. verify 는 별도 판단 |
| 기존 로컬 배포 스크립트 수정 | 로컬은 hardhat 계정 20개라 이 문제가 없다 |
| 전환 데이터 처리 | [372](https://ssafy.atlassian.net/browse/S15P21A503-372) |

---

## 6. 열린 질문

없다. 두 가지를 확인받았다 — 릴레이어 계정 분리(✅), 배포는 담당자가 직접 실행(✅).

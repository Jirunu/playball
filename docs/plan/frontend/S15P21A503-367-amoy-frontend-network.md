# [S15P21A503-367 · 425] Amoy 프론트엔드 네트워크 설정 + RPC 안내 정정 — 계획서

| 항목 | 내용 |
|---|---|
| **티켓** | [367](https://ssafy.atlassian.net/browse/S15P21A503-367) `[FE] Polygon Amoy 네트워크 메타데이터 및 환경변수 갱신` (SP 1 · **High** · `FE`)<br>[425](https://ssafy.atlassian.net/browse/S15P21A503-425) `[INFRA] Amoy RPC 엔드포인트 안내를 동작 확인된 값으로 정정` (SP 1 · Medium · `INFRA` `BE`) |
| **브랜치** | `feature/S15P21A503-367-amoy-frontend-network` (기준 `bcc0e3c`) |
| **담당** | 이예준 |
| **에픽** | [S15P21A503-2](https://ssafy.atlassian.net/browse/S15P21A503-2) `[DEV] 개발 관련 기본 세팅 준비` (367 누락 에픽 연결 권고, 425 동일 에픽) |
| **선행** | [366](https://ssafy.atlassian.net/browse/S15P21A503-366) Amoy 컨트랙트 배포 · [368](https://ssafy.atlassian.net/browse/S15P21A503-368) 백엔드 Amoy 연동 완료 |

### 완료 기준

| 티켓 | 완료 기준 (Jira 원문 기반) | 충족 확인 방법 |
|---|---|---|
| **367** | 지갑 연결 시 Polygon Amoy 네트워크 전환/추가를 정상 요청하고, 프론트엔드가 Amoy 네트워크 환경변수를 해석할 수 있다 | `resolveTargetChain()` 유효성 검증 + `fe/.env.example` Amoy 전환 절 신설 + MetaMask 네트워크 추가/전환 팝업 동작 확인 |
| **425** | 안내 4곳이 동작 확인된 RPC를 가리키고, 후보가 둘 이상이며, 공개 RPC의 한계(336 교훈)가 함께 적혀 있다. 오기록 2곳도 정정한다 | 대상 6곳 파일 정정 완료 + `grep` 결과 죽은 도메인 제거 확인 |

> ⚠️ **두 티켓을 한 브랜치·한 MR 로 묶는다** — 사용자 명시적 지시다. 두 티켓이 `fe/.env.example` 의 동일 구역을 건드리고 연관성이 매우 높아 분리 시 불필요한 리베이스 충돌이 발생한다. 컨벤션 충족을 위해 **커밋을 2개로 분리**하고 MR 본문에 `Closes` 를 두 줄 기재한다([Q1](#7-열린-질문)).

---

## 1. 조사 결과 — 367 은 **FE 소스코드 변경이 없다 (0줄)**

티켓 설명은 *"`networks.ts` 의 체인 ID 및 메타데이터를 Polygon Amoy 로 갱신"* 이라고 명시되어 있으나, 실사 결과 **이미 완벽하게 구현되어 있다.**

```ts
// fe/src/features/wallet/model/networks.ts:31-35
80002: {
  name: 'Polygon Amoy',
  nativeCurrency: { name: 'POL', symbol: 'POL', decimals: 18 },
  explorerUrl: 'https://amoy.polygonscan.com',
},
```

또한 네트워크 전환/등록 로직(`networkGuard.ts`) 역시 **완전한 체인 비종속(Chain-Agnostic)** 구조다. 하드코딩된 체인 ID 없이 `targetChain.*` 메타데이터만 참조한다.

| 대상 코드 | 현재 상태 | 분석 결과 |
|---|---|---|
| `KNOWN_CHAINS` (networks.ts) | ✅ `80002` (Polygon Amoy, POL, 18, amoy.polygonscan.com) 등록됨 | 추가/수정 불필요 |
| `resolveTargetChain()` | ✅ `VITE_CHAIN_ID` 환경변수 평가. 미지원 체인은 **로드 시점에 Fail-Fast** | 추가/수정 불필요 |
| `requestNetworkSwitch()` | ✅ `wallet_switchEthereumChain` 호출 → 미등록(4902) 시 `wallet_addEthereumChain` 자동 위임 | 추가/수정 불필요 |
| `describeChain()` | ✅ 과거 이력에 기록된 체인 ID(예: Sepolia 등)도 사람이 읽는 이름으로 변환 | 추가/수정 불필요 |

### 아키텍처적 불변식: Fail-Fast 체인 바인딩
`networks.ts:66`은 모듈 로드 시점에 `export const targetChain: TargetChain = resolveTargetChain()`을 즉시 실행한다.
만약 `VITE_CHAIN_ID`가 비어 있거나 지원 목록(31337, 11155111, 80002)에 없으면 **앱 번들이 브라우저에서 실행되는 첫 순간에 즉시 Crash**한다. 조용히 기본값으로 대체되어 엉뚱한 네트워크에 서명하거나 트랜잭션을 전송하는 사고를 원천 방지한다.

**결론**: 367의 실질 작업은 `fe/src/` 코드를 건드리는 것이 아니라, 개발자가 Amoy로 전환할 때 필요한 **`fe/.env.example` 안내 및 Amoy 설정 절을 신설**하는 것이다. 그리고 그 안내에 들어갈 올바른 RPC 엔드포인트가 바로 **425가 정정하려는 핵심 값**이다.

---

## 2. 🔴 함정과 대응 — 코드 근거

### 2-1. Amoy 는 `VITE_CHAIN_RPC_URL` 이 **필수**다 (코드 근거)

```ts
// fe/src/features/wallet/lib/networkGuard.ts:54-59
async function addTargetChain(provider: Eip1193Provider): Promise<void> {
  // RPC 주소가 없으면 등록할 방법이 없다. Sepolia 처럼 지갑에 내장된 체인은 여기까지 오지 않는다.
  if (targetChain.rpcUrl === null) {
    throw new WalletError(WALLET_ERROR_CODES.NETWORK_NOT_ADDED)
  }
```

- **MetaMask 동작 특성**: Sepolia나 이더리움 메인넷과 달리, **Polygon Amoy(80002)는 MetaMask에 기본 내장되어 있지 않다.**
- 사용자가 지갑을 연결할 때:
  1. `wallet_switchEthereumChain({ chainId: '0x13882' })` 호출
  2. MetaMask가 미등록 체인 에러인 **`4902`** 반환
  3. 프론트엔드가 이를 잡고 `wallet_addEthereumChain`으로 네트워크 추가 시도
  4. 이때 `targetChain.rpcUrl`이 `null`이면 즉시 `NETWORK_NOT_ADDED` 에러로 폭파되어 지갑 연결이 완전히 불가능해진다.
- 따라서 Amoy 환경에서는 `VITE_CHAIN_RPC_URL`이 생략 가능한 옵션이 아니라 **필수 환경변수**다. 이 점을 `fe/.env.example`에 강력하게 명시해야 한다.

### 2-2. `rpc-amoy.polygon.technology` 사망 원인과 425의 발단

368 백엔드 기동 및 366 배포 과정에서 구 공식 RPC가 완전히 실패했다:
```
Error: getaddrinfo ENOTFOUND rpc-amoy.polygon.technology
```
- **원인**: 단순 일시적 서버 다운이 아니라, SSAFY 망 및 로컬 환경에서 **OS DNS 리졸버 수준의 호스트 해석 실패(`ENOTFOUND`)**다.
- 브라우저 역시 OS DNS 리졸버를 공유하므로, MetaMask에 이 URL을 넘겨 네트워크 등록을 시도하면 MetaMask가 엔드포인트 응답을 받지 못해 등록을 거부하거나, 등록되더라도 잔액 조회·가스 추정이 모두 불능에 빠진다.
- 366 배포와 368 백엔드 통합에서 실제로 동작이 확인된 호스트는 `https://polygon-amoy-bor-rpc.publicnode.com` 이다. 저장소의 Sepolia 안내도 `ethereum-sepolia-rpc.publicnode.com`을 쓰고 있으므로([ADR-0003](../../adr/0003-public-testnet.md)) publicnode 계열로 통일하는 것이 일관성을 제공한다.

### 2-3. Vite 환경변수 노출 한계와 공개 RPC의 주의사항 (336 교훈 반영)

- **클라이언트 번들 인라인 노출**: `VITE_` 접두사가 붙은 환경변수는 빌드 시 자바스크립트 번들에 평문 인라인된다. 따라서 Alchemy나 Infura처럼 개인 API 키가 URL 쿼리에 들어가는 유료 엔드포인트를 예시 파일에 기본값으로 둘 수 없다. **키 없는 공개 RPC**를 기본 안내로 제공해야 한다.
- **공개 RPC(publicnode)의 로드밸런싱 한계**:
  - [S15P21A503-336 결과 문서](../../result/backend/S15P21A503-336-tx-failure-classification.md)에서 검증되었듯, publicnode는 다수의 노드 클러스터로 로드밸런싱된다.
  - 직전에 브로드캐스팅한 pending 트랜잭션을 `eth_getTransactionByHash`로 즉시 조회할 경우, 아직 전파를 받지 못한 다른 노드로 요청이 들어가 `null`이 반환되는 현상이 발생한다.
  - **프론트엔드 영향**: FE는 현재 pending 트랜잭션 직접 조회를 수행하지 않으므로 직접적인 문제가 없다.
  - **백엔드/배포 가이드 반영**: 425가 수정하는 `be/.env.example` 및 `contracts/.env.example`에는 이 한계점과 함께 백업 공개 RPC(`https://rpc.ankr.com/polygon_amoy`) 및 트래픽 폭증 시 전용 RPC(Alchemy) 도입 가이드를 반드시 명시한다.

### 2-4. Sepolia(`11155111`)를 `KNOWN_CHAINS`에서 제거하지 않는 이유

ADR-0003이 메인 테스트넷을 Amoy로 확정했으므로 Sepolia가 불필요해 보일 수 있다. 그러나:
```ts
// fe/src/features/bets/adapters/mockBetsAdapter.ts:323
chainId: eventId === OTHER_CHAIN_EVENT_ID ? SEPOLIA_CHAIN_ID : targetChain.chainId,
```
- 모의 어댑터 및 화면에서 "다른 체인에서 생성된 과거 베팅 기록"을 렌더링하는 픽스처가 `11155111`을 사용한다.
- `describeChain(11155111)`이 이를 'Sepolia'라는 이름으로 정상 표시해야 하므로, `KNOWN_CHAINS`의 Sepolia 항목은 **의도된 픽스처 지원 코드**다. 절대 지우지 않는다.

### 2-5. 컨트랙트 주소 환경변수의 취급 원칙 (FE 관점)

- `fe/.env.example`의 `VITE_MARKET_CONTRACT_ADDRESS`와 `VITE_POINT_TOKEN_CONTRACT_ADDRESS`는 현재 FE 소스코드(`fe/src/`) 어디에서도 참조하지 않는다 (grep 결과 0건).
- 지금 주석을 해제하여 활성화하면 개발자에게 "FE가 Amoy 컨트랙트를 직접 호출하는 코드가 구현되었나?" 하는 오해를 준다.
- 따라서 **주석 처리 상태를 유지**하되, 366에서 배포 완료된 실제 80002 컨트랙트 주소를 주석 예시로 정확히 채워 넣어 향후 기능 구현 시 바로 쓸 수 있도록 한다.

---

## 3. 무엇을 할 것인가 — 상세 변경 명세

### 3-1. 367: `fe/.env.example` 정비 (코드 무변경)

#### (1) 상단 기존 안내 주석 정정 (line 25~31)
죽은 도메인 `https://rpc-amoy.polygon.technology`를 제거하고 동작 확인된 publicnode 및 예비 엔드포인트를 기재한다.

```diff
 # MetaMask 에 네트워크를 등록할 때만 쓴다. 비우면 등록하지 않고 안내 문구로 떨어진다.
 # Polygon Amoy는 내장되지 않은 경우가 많아 등록이 필요할 수 있다.
 #
 # ⚠️ VITE_ 가 붙은 값은 빌드 시점에 브라우저 번들로 인라인된다. 누구나 볼 수 있다.
 #    API 키가 들어간 RPC URL(Alchemy·Infura)을 넣지 않는다. 키 없는 공개 RPC 를 쓴다.
-#      https://rpc-amoy.polygon.technology
+#      기본: https://polygon-amoy-bor-rpc.publicnode.com
+#      예비: https://rpc.ankr.com/polygon_amoy
+#      (주의: https://rpc-amoy.polygon.technology 는 DNS 실패로 사용 불가)
 VITE_CHAIN_RPC_URL=http://127.0.0.1:8545
```

#### (2) 파일 최하단에 "Polygon Amoy (80002) 전환 절" 신설 (line 39 이후)
`be/.env.example`의 전환 절과 1:1로 대응되는 복사-붙여넣기 블록을 제공한다.

```env
# ---------------------------------------------------------------------------
# Polygon Amoy (chainId 80002) 테스트넷으로 전환할 때
# ---------------------------------------------------------------------------
# 통합 검증과 시연에만 쓴다. 일상 개발은 위의 로컬 hardhat(31337) 설정 그대로다.
# 아래 블록을 복사해 fe/.env 에 덮어쓰고 개발 서버(pnpm fe:dev)를 재기동한다.
#
# VITE_CHAIN_ID=80002
#
# Amoy 는 MetaMask 에 기본 내장되지 않아 등록이 필요하므로 VITE_CHAIN_RPC_URL 이 필수다.
# 누락 시 지갑 연결 과정(wallet_addEthereumChain)에서 오류로 차단된다.
# VITE_CHAIN_RPC_URL=https://polygon-amoy-bor-rpc.publicnode.com
# # 예비 공개 RPC: https://rpc.ankr.com/polygon_amoy
#
# 배포된 컨트랙트 주소 (366 배포 결과 — 현재 FE 내 직접 호출 코드는 미구현이므로 예약 주석 유지)
# VITE_POINT_TOKEN_CONTRACT_ADDRESS=0x06413d17171006eE42cA2948a62983c111f4bc5B
# VITE_MARKET_CONTRACT_ADDRESS=0x86B21106779D0A24317bb338A0e8fbfd0e3c8438
```

---

### 3-2. 425: RPC 안내 6곳 정정 명세

| # | 대상 파일 및 위치 | 현재 내용 (문제점) | 변경 내용 (정정 스펙) |
|---|---|---|---|
| **1** | `be/.env.example:161` | `CHAIN_RPC_URL=https://rpc-amoy.polygon.technology` | `CHAIN_RPC_URL=https://polygon-amoy-bor-rpc.publicnode.com`<br>+ 예비 공개 RPC(`https://rpc.ankr.com/polygon_amoy`)<br>+ 336 pending null 주의사항 및 전용 RPC(Alchemy) 안내 추가 |
| **2** | `contracts/.env.example:24-30` | 공개 RPC로 `rpc-amoy.polygon.technology`만 기재 | 동작 확인된 공개 RPC 2종(publicnode, ankr) 명시<br>+ 구 도메인 폐기 경고 명시 |
| **3** | `contracts/scripts/deploy-amoy.ts:330` | 배포 후 콘솔 출력에 `rpc-amoy.polygon.technology` 찍음 | `console.log('[deploy-amoy]   CHAIN_RPC_URL=https://polygon-amoy-bor-rpc.publicnode.com');` 로 정정 |
| **4** | `fe/.env.example:30` | 공개 RPC로 `rpc-amoy.polygon.technology` 기재 | 3-1 명세에 따라 publicnode + 예비 ankr로 정정 |
| **5** | `docs/result/infra/S15P21A503-366-amoy-deploy.md:26,61,70` | 실제 배포에 쓴 RPC 및 후속 설정에 구 도메인 오기록 | 사실관계 정정: 표(26행), `be/.env`(61행), `fe/.env`(70행)의 RPC를 `https://polygon-amoy-bor-rpc.publicnode.com`으로 정정 |
| **6** | `docs/result/backend/S15P21A503-368-amoy-backend-integration.md:319` | 백엔드 플레이북의 `be/.env` 예시에 구 도메인 기재 | `CHAIN_RPC_URL=https://polygon-amoy-bor-rpc.publicnode.com`으로 정정 |

---

## 4. 검증 계획

### 4-1. 검증 도구 환경 파악
- **FE 빌드/타입체크**: `pnpm --filter fe typecheck` (`tsc -b`), `pnpm --filter fe build`
- **FE 린터**: `pnpm --filter fe lint` (`oxlint`)
- ⚠️ **주의**: 루트 `pnpm lint`는 `be`와 `@app/shared`만 검사하므로 FE 변경 검증 시 반드시 `pnpm --filter fe lint`를 명시적으로 실행해야 한다.
- 루트 `pnpm typecheck`는 `-r` 플래그로 전 워크스페이스(FE 포함)를 검사하므로 전체 무결성 확인에 사용한다.

### 4-2. 세부 검증 단계 및 성공 기준

| 단계 | 항목 | 검증 실행 명령어 | 기대 결과 / 성공 기준 |
|---|---|---|---|
| **1** | FE 린트 검증 | `pnpm --filter fe lint` | lint error 0건 통과 |
| **2** | FE 타입체크 및 빌드 | `pnpm --filter fe typecheck`<br>`pnpm fe:build` | 컴파일 에러 없이 빌드 성공 (`dist/` 생성) |
| **3** | 백엔드/공통 영향 없음 검증 | `pnpm typecheck`<br>`pnpm --filter be exec eslint` | 기존 백엔드 및 컨트랙트 빌드 무결성 유지 |
| **4** | **체인 ID 해석 로직 검증**<br>(31337 로컬 기본값) | Node 인라인 스크립트로 `resolveTargetChain()` 검증 | `chainId === 31337`, `chainIdHex === '0x7a69'` 확인 |
| **5** | **체인 ID 해석 로직 검증**<br>(80002 Amoy 전환값) | Node 인라인 스크립트로 `resolveTargetChain()` 검증 | `chainId === 80002`, `chainIdHex === '0x13882'`, name: 'Polygon Amoy', POL/18 확인 |
| **6** | **Fail-Fast 동작 검증**<br>(미지원 체인 차단) | Node 인라인 스크립트로 `VITE_CHAIN_ID=1` 검증 | Error throw (`VITE_CHAIN_ID 가 올바르지 않습니다: 1...`) 발생 확인 |
| **7** | 구 도메인 잔존 여부 전수 조사 | `git grep "rpc-amoy.polygon.technology"` | 정정된 6개 파일에서 완전히 제거되고, "사망/접속불가 주의" 주석 문맥 외에는 남지 않음 |
| **8** | **지갑 전환 실물 확인**<br>(수동 확인 가이드) | 로컬 개발 서버(`pnpm fe:dev`) 구동 후 MetaMask 연결 | `VITE_CHAIN_ID=80002` 주입 시 MetaMask에 Polygon Amoy (0x13882) 추가/전환 팝업이 정상 호출되는지 확인 ([Q4](#7-열린-질문)) |

> **검증 스크립트 작성 방식 (단계 4~6)**:
> Node 실행 시 `import.meta.env`를 모킹하는 일회성 scratch 스크립트(`scratch/test-target-chain.mjs`)를 실행하여 검증 완료 후 즉시 삭제한다 (`AGENTS.md` 임시 파일 금지 규칙 준수).

---

## 5. 하지 않을 것 (경계 명확화)

| 대상 | 하지 않는 이유 |
|---|---|
| `fe/src/features/wallet/model/networks.ts` 수정 | 80002가 이미 완벽하게 정의되어 있음(§1). 불필요한 코드 변경 금지(`AGENTS.md` 최소 변경 원칙). |
| `KNOWN_CHAINS`에서 Sepolia 제거 | 과거 체인 렌더링 픽스처(`mockBetsAdapter.ts`)가 사용 중임(§2-4). |
| `VITE_POINT_TOKEN_CONTRACT_ADDRESS` 주석 해제 | 이를 읽고 쓰는 FE 컴포넌트나 훅이 아직 존재하지 않음. 주석 예시로만 제공. |
| `fe/.env` 실값 커밋 | 개인 로컬 환경 파일이므로 커밋 대상이 아님(`.gitignore` 대상). |
| `docs/plan/fe` ↔ `docs/plan/frontend` 폴더 통합 | 본 작업의 범위를 벗어남. [Q3](#7-열린-질문)에서 현황 보고. |
| 백엔드 런타임 코드 수정 | 425는 **안내 문서 및 예시 파일** 정정 티켓임. |

---

## 6. 작업 순서 및 커밋 계획

425(인프라/RPC 정정)를 먼저 커밋하여 기반 엔드포인트를 확정하고, 그 위에 367(FE 환경변수 안내)을 올린다.

```
커밋 1  docs+chore: [S15P21A503-425] Amoy RPC 엔드포인트를 동작 확인된 publicnode로 정정
        - be/.env.example, contracts/.env.example, deploy-amoy.ts 수정
        - 366 배포 결과 문서 및 368 백엔드 결과 문서 사실관계 정정
        - fe/.env.example 상단 RPC 주석 수정

커밋 2  feat: [S15P21A503-367] FE Amoy 환경변수 전환 절 및 네트워크 설정 안내 추가
        - fe/.env.example 최하단 Polygon Amoy (80002) 전환 절 신설
```

### MR 본문 템플릿 방침
- **제목**: `feat: [S15P21A503-367] Polygon Amoy FE 네트워크 환경변수 갱신 및 RPC 안내 정정`
- **본문**:
  - `Closes S15P21A503-367`
  - `Closes S15P21A503-425`
  - 두 티켓의 완료 기준 각각에 대한 충족 증적(검증 로그, Diff 요약)을 명시.

---

## 7. 열린 질문

### Q1. 한 MR 로 두 티켓을 닫아도 되나
- **판단**: 지시대로 단일 MR로 진행한다. 두 티켓이 `fe/.env.example`의 동일 구역을 수정하므로 PR을 분리하면 리베이스 충돌 및 코드 리뷰 분산이 발생한다.
- **대응**: 커밋을 425 / 367로 깔끔하게 2분할하고, MR 본문에 `Closes`를 2건 명시하여 이력과 Jira 자동 전환을 모두 만족시킨다.

### Q2. 367 에 에픽을 붙일까
- **권고**: 367 티켓에 에픽이 누락되어 있다. 425 및 368과 동일하게 **`S15P21A503-2` `[DEV] 개발 관련 기본 세팅 준비`** 에 연결할 것을 제안한다.

### Q3. `docs/plan/fe` 와 `docs/plan/frontend` 디렉터리 분기
- **현황**:
  - `docs/plan/frontend` · `docs/result/frontend`: **58개 · 59개** (정본 디렉터리)
  - `docs/plan/fe` · `docs/result/fe`: 10개 · 9개 (과거 파편화된 디렉터리)
- **판단**: 본 계획서 및 결과 문서는 정본인 `frontend`에 작성한다. 디렉터리 통합은 타 작업자들의 진행 중인 PR과의 충돌 위험이 있으므로 별도 인프라/문서 정리 티켓으로 처리할 것을 보고한다.

### Q4. 367 완료 기준의 "지갑 전환" 실물 확인 방식
- **권고**: **안 A 채택**.
  - 나는 코드 레벨의 체인 비종속성 증명, `resolveTargetChain()` 자동 검증(단계 4~6), FE 빌드 및 린트 통과까지 완료한다.
  - 완료 기준 원문의 *"지갑 연결 시 Amoy 전환을 정상 요청"* 은 브라우저 확장 프로그램(MetaMask)과의 IPC 통신이므로, 로컬 기동 후 수동 확인 결과를 최종 확인하여 티켓을 완료 처리한다.

---

## 8. 계획서와 다르게 한 것 (구현 중 기록)

### 8-1. 예비 RPC 로 `rpc.ankr.com/polygon_amoy` 를 적지 않았다

계획서 §2-3 · §3-2 가 예비 공개 RPC 로 그 주소를 제시했다. **동작을 확인하지 못했다.**

- GET 으로 찔러 보니 `301` 로 `ankr.com/rpc/polygon_amoy`(마케팅 페이지)로 리다이렉트된다. 무료 공개 엔드포인트가 키 등록 모델로 옮겨갔을 때의 전형적 패턴이다.
- 내 확인 환경에서는 JSON-RPC `POST` 를 보낼 수 없어(외부 직결 없음) `eth_chainId` 응답을 받아 보지 못했다.
- 425 의 완료 기준이 *"**동작 확인된** RPC"* 다. 확인하지 못한 주소를 예비로 적으면 그 기준을 스스로 위반한다.

**그래서 이렇게 바꿨다.** 실제 트랜잭션이 통과한 증거가 있는 호스트는 `polygon-amoy-bor-rpc.publicnode.com` 하나다(366 배포 · 368 왕복). 그것만 값으로 적고, "후보가 둘 이상" 요구는 **찾는 방법 + 쓰기 전 확인 명령**으로 충족했다.

```
다른 후보는 https://chainlist.org/chain/80002 에서 찾는다. 쓰기 전에 응답을 확인한다:
  Invoke-RestMethod -Uri <주소> -Method Post -ContentType application/json `
    -Body '{"jsonrpc":"2.0","id":1,"method":"eth_chainId","params":[]}'
→ 0x13882(=80002) 가 나와야 한다
```

[ADR-0003](../../adr/0003-public-testnet.md) 이 Sepolia 에 쓴 방식과 같다. 죽은 주소를 다른 미검증 주소로 바꾸는 것보다, **확인하는 법을 남기는 것**이 같은 사고를 막는다.

### 8-2. `deploy-amoy.ts` 는 호스트를 박지 않고 **실제 쓴 값**을 찍게 했다

계획서 §3-2 의 3번은 `console.log('… CHAIN_RPC_URL=https://polygon-amoy-bor-rpc.publicnode.com')` 로 정정하라고 했다. 그렇게 하면 **같은 결함을 반복한다** — 안내가 실물과 어긋나는 순간이 또 온다. 이 티켓 자체가 그 사고다.

```ts
console.log(`[deploy-amoy]   CHAIN_RPC_URL=${process.env['AMOY_RPC_URL'] ?? ''}`);
```

배포가 방금 통과한 주소를 그대로 찍는다. 구조적으로 어긋날 수 없다.

### 8-3. 같은 자리에 `INDEXER_START_BLOCK` 도 찍게 했다

`deploy-amoy.ts` 가 출력하는 것은 *"백엔드 `be/.env` 에 넣을 값"* 묶음인데, 368 이 추가한 필수 값이 빠져 있어 **묶음이 불완전했다.** 빠뜨리면 인덱서가 블록 1 부터 훑어 약 78시간을 헛돈다(그리고 에러도 안 난다). 배포 스크립트는 두 컨트랙트의 배포 블록을 이미 알고 있으므로 더 앞선 값을 찍는다.

```ts
console.log(`[deploy-amoy]   INDEXER_START_BLOCK=${Math.min(token.deploymentBlock, market.deploymentBlock)}`);
```

425 의 범위는 "안내 정정" 이고 이 출력이 바로 그 안내다 — 틀린 값을 고치면서 빠진 값을 그대로 두면 안내가 여전히 사람을 함정에 빠뜨린다.

### 8-4. 366 결과 문서에는 정정 사유를 한 줄 남겼다

이미 머지된 문서라 값만 조용히 바꾸면 "왜 달라졌나" 를 다시 조사하게 된다. 표에 정정 근거 행을 덧붙였다.
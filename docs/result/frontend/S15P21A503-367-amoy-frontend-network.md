# [S15P21A503-367 · 425] Amoy 프론트엔드 네트워크 설정 + RPC 안내 정정 — 결과

| 항목 | 내용 |
|---|---|
| **티켓** | [367](https://ssafy.atlassian.net/browse/S15P21A503-367) `[FE] Polygon Amoy 네트워크 메타데이터 및 환경변수 갱신` (SP 1 · High · `FE`)<br>[425](https://ssafy.atlassian.net/browse/S15P21A503-425) `[INFRA] Amoy RPC 엔드포인트 안내를 동작 확인된 값으로 정정` (SP 1 · Medium · `INFRA` `BE`) |
| **계획서** | [`docs/plan/frontend/S15P21A503-367-amoy-frontend-network.md`](../../plan/frontend/S15P21A503-367-amoy-frontend-network.md) |
| **브랜치** | `feature/S15P21A503-367-amoy-frontend-network` (기준 `bcc0e3c`) |
| **담당** | 이예준 |
| **결과** | **FE 소스코드는 한 줄도 바꾸지 않았다.** `networks.ts` 가 이미 Amoy 를 완전히 지원하고 전환 경로가 체인 비종속이었다. 실제 작업은 죽은 RPC 안내를 걷어내고(425) `fe/.env.example` 에 Amoy 전환 절을 만든 것(367)이다. |

> ✅ **367 완료 기준을 충족했다.** 담당자 지갑에서 Amoy 전환이 정상 동작했다([§4-5](#4-5-지갑-전환-실물-확인)). 다만 그 지갑에는 Amoy 가 이미 등록돼 있어 **등록(`wallet_addEthereumChain`) 폴백 경로는 확인되지 않았다** — 그 함의를 §4-5 와 §5 에 적었다.

---

## §0 왜 두 티켓을 함께 했나

367 의 실질 작업이 *"`fe/.env.example` 에 Amoy 안내를 만드는 것"* 이고, **그 안내에 들어갈 RPC 값이 425 가 정정하려는 바로 그 값**이었다. 나눠 진행하면 두 번째 브랜치가 같은 구역을 리베이스해야 한다.

커밋은 티켓별로 분리했다.

```
8d913d1  chore: [S15P21A503-425] Amoy RPC 안내를 동작 확인된 값으로 정정
   ↓
(이번)   feat: [S15P21A503-367] FE Amoy 전환 절 추가
```

---

## §1 구조 — 무엇이 어디에 바뀌었나

```
425 ─ be/.env.example                 Amoy 절의 CHAIN_RPC_URL + 확인 명령 + 336 주의사항
    ├ contracts/.env.example          공개 RPC 후보 + 폐기 경고 + 확인 명령
    ├ contracts/scripts/deploy-amoy.ts  호스트 하드코딩 제거 → 실제 쓴 값 출력
    │                                   + INDEXER_START_BLOCK 출력 추가
    ├ fe/.env.example (상단)          RPC 주석 정정 + "Amoy 에서 필수" 근거
    ├ docs/result/infra/366           배포에 쓴 RPC 오기록 정정 (3곳) + 정정 사유
    └ docs/result/backend/368         플레이북 예시 정정

367 ─ fe/.env.example (하단)          Polygon Amoy 전환 절 신설

fe/src/**                             ❌ 무변경
```

---

## §2 367 은 왜 코드 변경이 없었나

티켓 설명은 *"`networks.ts` 의 체인 ID 및 메타데이터를 Polygon Amoy 로 갱신"* 이었는데 **이미 되어 있었다.**

| 대상 | 상태 |
|---|---|
| `KNOWN_CHAINS` 의 `80002` | ✅ `Polygon Amoy` · POL/18 · `amoy.polygonscan.com` |
| `resolveTargetChain()` | ✅ `VITE_CHAIN_ID` 를 읽고 모르는 값이면 **모듈 로드 시점에 던진다** |
| `requestNetworkSwitch()` | ✅ `wallet_switchEthereumChain` → 미등록(4902)이면 `wallet_addEthereumChain` |
| `describeChain()` | ✅ 과거 기록의 chainId 도 이름으로 바꾼다 |

`networkGuard.ts` 는 하드코딩된 체인 없이 `targetChain.*` 만 참조한다 — **체인 비종속**이다. 그래서 환경변수만 바꾸면 Amoy 로 동작한다.

### 2-1. 그래서 남은 함정은 환경변수 쪽이었다

```ts
// fe/src/features/wallet/lib/networkGuard.ts:55-59
async function addTargetChain(provider: Eip1193Provider): Promise<void> {
  // RPC 주소가 없으면 등록할 방법이 없다. Sepolia 처럼 지갑에 내장된 체인은 여기까지 오지 않는다.
  if (targetChain.rpcUrl === null) {
    throw new WalletError(WALLET_ERROR_CODES.NETWORK_NOT_ADDED)
  }
```

Amoy 는 MetaMask 에 기본 내장되지 않는 경우가 많다. 그러면 전환 요청이 **4902** 로 떨어져 등록 경로를 타는데, `VITE_CHAIN_RPC_URL` 이 비어 있으면 여기서 막혀 **지갑 연결 자체가 불가능**하다.

그런데 착수 전 `fe/.env.example` 은 값이 로컬 hardhat 주소였고, Amoy 용 안내는 **죽은 호스트**로 적혀 있었다. 그래서 `fe/.env.example` 에 "Amoy 에서는 필수" 라는 근거를 코드 위치와 함께 적었다.

### 2-2. Sepolia 를 지우지 않았다 — 죽은 설정이 아니다

ADR-0003 이 Sepolia 를 제외했으니 `KNOWN_CHAINS` 의 `11155111` 이 죽은 값처럼 보인다. **아니다.**

```ts
// fe/src/features/bets/adapters/mockBetsAdapter.ts:323
chainId: eventId === OTHER_CHAIN_EVENT_ID ? SEPOLIA_CHAIN_ID : targetChain.chainId,
```

*"기록에 남은 다른 체인"* 픽스처가 쓰고, `describeChain()` 이 그것을 이름으로 바꿔야 한다. 실물 검증에서도 `describeChain(11155111) = 'Sepolia'` 가 나왔다(§4-2). **지우면 픽스처가 깨진다.**

---

## §3 425 — 무엇을 어떻게 고쳤나

### 3-1. 죽은 호스트

368 백엔드 기동에서 드러났다.

```
Error: getaddrinfo ENOTFOUND rpc-amoy.polygon.technology
```

**OS 리졸버 단계의 실패**다. 브라우저도 같은 리졸버를 쓰므로 함께 실패한다 — 그래서 FE 안내에도 같은 정정이 필요했다.

366 배포와 368 왕복이 실제로 통과한 호스트는 `https://polygon-amoy-bor-rpc.publicnode.com` 이다. 저장소는 이미 Sepolia 를 `ethereum-sepolia-rpc.publicnode.com` 으로 안내하므로(ADR-0003) 같은 계열로 맞췄다.

### 3-2. 🔴 계획서는 예비 RPC 를 하나 더 적으라고 했는데, 적지 않았다

계획서가 `https://rpc.ankr.com/polygon_amoy` 를 예비로 제시했다. **동작을 확인하지 못했다.**

- GET 으로 찔러 보니 `301` 로 `ankr.com/rpc/polygon_amoy`(마케팅 페이지)로 리다이렉트된다 — 무료 공개 엔드포인트가 키 등록 모델로 옮겨갔을 때의 전형적 패턴이다.
- 내 확인 환경에는 외부 직결이 없어 JSON-RPC `POST` 로 `eth_chainId` 를 받아 보지 못했다.

**425 의 완료 기준이 *"동작 확인된 RPC"* 다.** 확인하지 못한 주소를 예비로 적으면 그 기준을 스스로 위반한다. 죽은 주소를 다른 미검증 주소로 바꾸는 것은 같은 사고의 반복이다.

그래서 *"후보가 둘 이상"* 요구를 **찾는 방법 + 쓰기 전 확인 명령**으로 충족했다.

```
다른 후보는 https://chainlist.org/chain/80002 에서 찾는다. 쓰기 전에 응답을 확인한다:
  Invoke-RestMethod -Uri <주소> -Method Post -ContentType application/json `
    -Body '{"jsonrpc":"2.0","id":1,"method":"eth_chainId","params":[]}'
→ 0x13882(=80002) 가 나와야 한다
```

ADR-0003 이 Sepolia 에 쓴 방식과 같다. **확인하는 법을 남기는 것**이 같은 사고를 막는다.

### 3-3. `deploy-amoy.ts` 는 호스트를 박지 않고 실제 쓴 값을 찍게 했다

계획서는 새 호스트로 바꾸라고 했다. 그러면 **같은 결함이 반복된다** — 안내가 실물과 어긋나는 순간이 또 온다. 이 티켓 자체가 그 사고다.

```ts
console.log(`[deploy-amoy]   CHAIN_RPC_URL=${process.env['AMOY_RPC_URL'] ?? ''}`);
```

배포가 방금 통과한 주소를 그대로 찍으므로 구조적으로 어긋날 수 없다.

### 3-4. 같은 출력에 `INDEXER_START_BLOCK` 을 추가했다

그 출력은 *"백엔드 `be/.env` 에 넣을 값"* 묶음인데 368 이 만든 필수 값이 빠져 **묶음이 불완전**했다. 빠뜨리면 인덱서가 블록 1 부터 훑어 약 78시간을 헛돌고, 그런데 에러도 로그도 안 난다.

```ts
console.log(`[deploy-amoy]   INDEXER_START_BLOCK=${Math.min(token.deploymentBlock, market.deploymentBlock)}`);
```

틀린 값을 고치면서 빠진 값을 두면 안내가 여전히 사람을 함정에 빠뜨린다.

### 3-5. 366 결과 문서의 사실관계를 정정했다

배포에 쓴 RPC 를 `rpc-amoy.polygon.technology` 로 적어 두었는데 **실제로는 publicnode 였다.** 내가 366 결과 문서를 쓸 때 `.env` 실값을 확인하지 않고 `.env.example` 값을 옮겼다. 이미 머지된 문서라 값만 조용히 바꾸면 "왜 달라졌나" 를 다시 조사하게 되므로 정정 사유 행을 함께 남겼다.

---

## §4 검증 결과

### 4-1. 도구 환경 — FE 에는 테스트 러너가 없다

`fe/package.json` 에 `test` 스크립트가 없다(`lint`=oxlint · `typecheck`=tsc -b · `build`). 또 **루트 `pnpm lint` 는 `be` 와 `@app/shared` 만** 돈다(402 가 그렇게 만들었다). FE 는 따로 불러야 한다.

### 4-2. `resolveTargetChain()` 을 실물 번들로 검증했다

Vite 8 은 esbuild 가 아니라 **rolldown** 을 쓴다. 그래서 `vite build --ssr` 로 `networks.ts` 를 Node 실행 가능한 번들로 만들어(그 과정에서 Vite 가 `import.meta.env` 를 인라인한다) 값을 바꿔가며 실제 동작을 확인했다.

| `VITE_CHAIN_ID` | 결과 |
|---|---|
| `31337` | ✅ `chainId=31337 hex=0x7a69 name="Hardhat Local" ETH/18 rpcUrl=set` |
| **`80002`** | ✅ **`chainId=80002 hex=0x13882 name="Polygon Amoy" POL/18 rpcUrl=set`** |
| `80002`, RPC 미설정 | ✅ 해석은 되고 `rpcUrl=null` — §2-1 의 등록 불가 상태가 그대로 재현된다 |
| `1` | ✅ `Error: VITE_CHAIN_ID 가 올바르지 않습니다: 1. 31337 또는 80002 또는 11155111 여야 합니다.` |
| 빈 값 | ✅ `Error: … : undefined. …` |

보조 함수도 확인했다.

```
describeChain(11155111) = Sepolia          ← 과거 기록 렌더링용 (§2-2)
describeChain(31337)    = Hardhat Local
isSupportedChain(80002) = True
isSupportedChain(31337) = False            ← 대상이 Amoy 면 로컬은 거부
```

검증에 쓴 임시 파일(`fe/probe-entry.ts`, `fe/probe-out/`)은 삭제했고 `git status` 에 남지 않는다.

### 4-3. 정적 검사

| 명령 | 결과 |
|---|---|
| `pnpm --filter fe lint` (oxlint) | ✅ exit 0 |
| `pnpm --filter fe typecheck` (`tsc -b`) | ✅ exit 0 |
| `pnpm fe:build` | ✅ **351 modules transformed**, built in 1.10s |
| `pnpm typecheck` (전 워크스페이스) | ✅ be · fe · contracts · shared 전부 |
| `pnpm lint` (be + shared) | ✅ exit 0 |
| `pnpm --filter contracts test` | ✅ **196 passing** — `deploy-amoy.ts` 변경 회귀 없음 |

### 4-4. 죽은 호스트 잔존 확인

```
grep -rn "rpc-amoy.polygon.technology"
→ 남은 것은 전부 "쓰지 않는다 / DNS 실패" 경고 문맥과 계획서 서술뿐이다.
  값으로 안내하는 곳은 0곳.
```

### 4-5. 지갑 전환 실물 확인

담당자가 `fe/.env` 를 Amoy 로 두고 확인했다. **전환이 자연스럽게 됐다.**

그 지갑에는 **Polygon Amoy 가 이미 등록돼 있었다.** 그래서 실제로 밟은 경로는 이것이다.

```
wallet_switchEthereumChain({ chainId: '0x13882' })  →  성공 (4902 가 나지 않음)
```

완료 기준의 *"지갑 연결 시 Amoy 전환을 정상적으로 요청"* 은 **충족**이다. 요청이 나가고 전환됐다.

#### 🔴 그런데 이것으로 등록 경로가 검증된 것은 아니다

`requestNetworkSwitch()` 의 두 갈래 중 **하나만** 지났다.

| 경로 | 조건 | 이번 확인 |
|---|---|---|
| `wallet_switchEthereumChain` 성공 | 지갑에 그 체인이 이미 있다 | ✅ 확인됨 |
| 4902 → `wallet_addEthereumChain` | **지갑에 없다** | ❌ 안 밟았다 |

두 번째 경로에서만 `VITE_CHAIN_RPC_URL` 이 쓰인다(§2-1). 즉 **"내 지갑에서 되니까 된다" 로는 그 값이 맞는지 알 수 없다.** 팀원이나 시연장 심사위원 지갑에 Amoy 가 없으면 그때 처음 그 경로를 타고, 값이 틀렸으면 그 자리에서 막힌다.

그래서 `fe/.env.example` 의 문구를 *"Amoy 에서는 필수"* 가 아니라 **"지갑에 대상 체인이 없는 사용자에게 필수"** 로 바로잡고, 내 지갑으로는 확인되지 않는다는 것을 함께 적었다. 처음 쓴 문구는 조건을 빼먹어 과했다.

> 로컬 hardhat(31337)은 MetaMask 가 알 방법이 없어 **항상** 등록 경로를 탄다. 그래서 로컬 개발에서는 이 값이 계속 검증되고 있다 — Amoy 만 검증 공백이 생긴다.

---
---

## §5 아직 안 끝난 것 · 남은 위험

| # | 항목 | 상태 |
|---|---|---|
| 1 | **등록(`wallet_addEthereumChain`) 폴백 경로** | ⚠️ **미확인.** 확인한 지갑에 Amoy 가 이미 있어 전환만 일어났다(§4-5). 이 경로에서만 `VITE_CHAIN_RPC_URL` 이 쓰이므로, Amoy 가 없는 지갑으로 한 번 밟아 보는 것이 남았다 — [371](https://ssafy.atlassian.net/browse/S15P21A503-371) 인수 검증이나 시연 리허설 때가 적기다 |
| 2 | *"프론트엔드가 Amoy 컨트랙트와 통신"* 의 해석 | FE 에는 **컨트랙트를 직접 호출하는 코드가 없다**(주소 변수를 읽는 곳 0곳). FE 는 백엔드 API 를 쓰고, 체인과 닿는 지점은 **지갑 서명**이다. 베팅 서명의 EIP-712 도메인(`chainId` · `verifyingContract`)은 백엔드가 `/bets/intents` 로 내려주므로, 백엔드가 Amoy 면 FE 도 Amoy 컨트랙트에 서명한다(368 에서 확인). **그 의미로는 충족**이고, "FE 가 직접 컨트랙트를 호출한다" 는 의미라면 그런 코드가 아직 없다 |
| 3 | 예비 공개 RPC 가 확인되지 않았다 | §3-2. 후보를 찾는 방법과 확인 명령으로 대체했다. publicnode 가 막히면 그때 확인해서 채운다 |
| 4 | `docs/plan/fe`(10건) ↔ `docs/plan/frontend`(58건) 중복 | 이 문서는 정본인 `frontend` 에 뒀다. 폴더 통합은 다른 사람의 진행 중 브랜치와 충돌할 수 있어 **범위 밖 — 보고만 한다** |
| 5 | `VITE_*_CONTRACT_ADDRESS` 두 개가 여전히 주석이다 | 읽는 FE 코드가 없다. 366 배포 주소를 주석 예시로 채워 뒀으니 소비 코드가 생길 때 바로 쓸 수 있다 |

### 5-1. 실행하지 못한 검증

- **`wallet_addEthereumChain` 이 publicnode 주소를 받아들이는지.** 지갑이 등록 시 엔드포인트를 실제로 찔러 보는데, 확인한 지갑에는 Amoy 가 이미 있어 등록이 일어나지 않았다(§4-5). **`VITE_CHAIN_RPC_URL` 값이 실제로 쓰이는 유일한 경로가 이것이므로, 그 값 자체는 아직 지갑 관점에서 검증되지 않았다.** 다만 같은 주소로 366 배포와 368 왕복이 통과했으므로 엔드포인트가 살아 있다는 것은 확인돼 있다.
- **FE 를 Amoy · 백엔드를 로컬로 둔 조합**은 시험하지 않았다. 서명 도메인이 어긋나므로 의미가 없다 — 전체 흐름은 371 에서 본다.
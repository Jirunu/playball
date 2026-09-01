# S15P21A503-159 — 로컬 체인 배포 스크립트 작성 (계획서)

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-159](https://ssafy.atlassian.net/browse/S15P21A503-159) |
| 제목 | [BE] 로컬 체인 배포 스크립트 작성 |
| 브랜치 | `feature/S15P21A503-159-local-deploy-script` |
| 상위 에픽 | [S15P21A503-2](https://ssafy.atlassian.net/browse/S15P21A503-2) [DEV] 개발 관련 기본 세팅 준비 |
| 담당 (Jira) | 이정태 |
| 우선순위 · 라벨 | Medium · `BE` |
| 상태 | 진행 중 (이미 그 상태였다 — 변경하지 않았다) |

**티켓 본문 (원문)**

> 로컬 hardhat에 PointToken·PredictionMarket을 배포하고 권한을 연결하는 스크립트를 만든다.
> 체크리스트: Market에 소각 권한 부여, 고정 operator 지정, 릴레이어와 관리자 계정 설정, 배포 주소 산출물 파일.
> **완료 기준: B가 rpc 어댑터로 전환해 실체 검증을 시작할 수 있다.**

> ✅ **결정 완료 (2026-09-01).** §7-1 → **안 A (배포만, 권한 연결은 `-173` 이관)**.
> §7-3 → 담당자 이정태가 현재 이 작업을 진행 중인 것으로 확인, 그대로 진행.
> §7-2 → **(b)** 체크리스트는 두고 결과 문서에 미충족으로 명시. Jira 반영은 사람이 한다(스코프 제약).

---

## §1. 왜 이 작업이 필요한가

지금 백엔드는 체인에 **한 번도 붙어 본 적이 없다.**

`be/src/clients/chain/` 에는 어댑터가 두 벌 있다.

- `mock-chain.adapter.ts` · `mock-admin-tx.adapter.ts` — 지금 쓰는 것
- `rpc-chain.adapter.ts` · `rpc-admin-tx.adapter.ts` — 실체인용. **아직 아무도 실행해 본 적이 없다**

`rpc-admin-tx.adapter.ts` 주석이 그 사실을 직접 적어 두었다.

> 실제 전송 검증은 컨트랙트가 배포된 뒤(S15P21A503-159·-160)에야 가능하다.

`-151`(컨트랙트 스텁·ABI 커밋) 결과 문서 §4-5 도 같은 것을 남겼다.

> **실체인 검증을 하지 않았다.** 배포해서 실제로 트랜잭션을 보내 본 적이 없다.
> 모든 함수가 되돌리므로 지금 할 수 있는 것도 없다. `-159`·`-160` 의 몫이다.

그리고 `-151` 결과 문서 §5 가 기록한 사고 — **합의 가이드와 컨트랙트 이벤트 정의가 어긋났는데
양쪽 테스트가 모두 초록이었던 일** — 이 이 티켓의 존재 이유를 가장 잘 설명한다.
백엔드 테스트는 자기 선언과 자기 리터럴만 비교하고, 컨트랙트 테스트도 자기끼리만 비교한다.
**두 갈래를 실제로 맞대 보는 지점이 지금 저장소에 없다.** 배포된 주소로 백엔드가 진짜
트랜잭션을 쏘는 순간이 그 지점이고, 이 티켓이 그 순간을 만든다.

`-160`(테스트넷 배포)도 이 스크립트를 재료로 쓴다. 로컬에서 검증되지 않은 배포 절차를
테스트넷에 그대로 올리면 가스를 태워 가며 디버깅하게 된다.

---

## §2. 현재 상태

### 2-1. 있는 것

```
contracts/
├── contracts/
│   ├── DemoEmitter.sol          인덱서 검증용. 유일하게 배포되어 있다
│   ├── Ping.sol                 하드햇 셋업 확인용
│   ├── PointToken.sol           ← 스텁 (-151). 배포 안 됨
│   └── PredictionMarket.sol     ← 스텁 (-151). 배포 안 됨
├── scripts/
│   ├── deploy-demo.ts           DemoEmitter 만 배포. CONTRACT_NAME 이 하드코딩
│   └── export-abi.ts            컴파일 산출물 → abi/*.json
├── abi/
│   ├── PointToken.json          커밋됨 (-151)
│   └── PredictionMarket.json    커밋됨 (-151)
└── deployments/
    └── 31337.json               DemoEmitter 항목 하나뿐
```

`deploy-demo.ts` 는 **이미 이 티켓이 필요로 하는 산출물 형식을 갖고 있다.**

```ts
interface DeploymentFile {
  chainId: number;
  network: string;
  deployedAt: string;
  contracts: Record<string, DeployedContract>;   // ← 키만 추가하면 된다
}
```

`readExisting()` 이 기존 파일을 읽고 키만 덧붙이도록 이미 짜여 있다. 주석도 그 의도를 적어 두었다.

> 왜 읽고 시작하나: 나중에 컨트랙트가 늘어나면 같은 파일에 키만 추가해야 하는데,
> 매번 새로 쓰면 먼저 배포한 컨트랙트 정보가 날아간다.

### 2-2. 백엔드가 기다리는 값

`be/src/common/config/env.schema.ts` 와 `be/src/clients/chain/chain.module.ts` 가 이미 요구한다.

| 환경변수 | 쓰는 곳 | 비고 |
|---|---|---|
| `CHAIN_ADAPTER=rpc` | `chain.module.ts` · `admin-tx.module.ts` | 전환 스위치 |
| `CHAIN_RPC_URL` | 양쪽 | `http://127.0.0.1:8545` |
| `CHAIN_ID` | 양쪽 | `31337` |
| `CHAIN_MARKET_ADDRESS` | `rpc-admin-tx.adapter.ts` | **이 티켓이 만든다** |
| `CHAIN_POINT_TOKEN_ADDRESS` | `chain.module.ts` | **이 티켓이 만든다** |
| `CHAIN_ADMIN_PRIVATE_KEY` | `rpc-admin-tx.adapter.ts` | 하드햇 계정 |
| `CHAIN_RELAYER_PRIVATE_KEY` | (릴레이어 `-186`) | 하드햇 계정. admin 과 **달라야** 한다 |

스키마에 검증 규칙이 이미 있다 — 두 주소가 서로 달라야 하고, 두 개인키도 서로 달라야 한다.
즉 배포 스크립트는 **서로 다른 두 계정**을 admin·relayer 로 배정해 안내해야 한다.

### 2-3. 없는 것 — 이 티켓의 핵심 문제

`PointToken.sol` · `PredictionMarket.sol` 에 **constructor 가 없다.**
`grep -n 'constructor' contracts/contracts/*.sol` → 결과 0건.

`PointToken` 의 권한 상태는 이렇게 선언되어 있다.

```solidity
address private _market;    // 고정 operator
address private _minter;    // 발행 권한(백엔드)

function market() external view returns (address) { return _market; }
function minter() external view returns (address) { return _minter; }
```

**`private` 이고, 값을 넣는 경로가 존재하지 않는다.** constructor 도 setter 도 없다.
배포하면 둘 다 영원히 `address(0)` 이다.

`PredictionMarket` 은 더하다. 상태가 `_nonceBitmap` 하나뿐이고
**`token`·`admin`·`relayer` 를 담을 변수 자체가 없다.** 조회 함수도 없다.

이것은 `-151` 의 의도적 선택이다. 결과 문서 §4-3 이 경계를 명시했다.

| 항목 | 누가 |
|---|---|
| 모든 쓰기 함수의 본문 로직 | `-173`·`-176`·`-183`·`-184`·`-190`·`-195`·`-198` |
| 배포 (`deployments/*.json` 에 주소 추가) | **`-159`·`-160`** |

권한 연결에 필요한 저장 공간은 "쓰기 함수의 본문" 과 함께 `-173` 에 묶여 있다.

---

## §3. 티켓 체크리스트를 현재 상태에 대조하면

| # | 체크리스트 | 지금 가능한가 | 왜 |
|---|---|---|---|
| 1 | Market 에 소각 권한 부여 | ❌ **불가** | `PointToken._market` 에 값을 넣을 함수가 없다 |
| 2 | 고정 operator 지정 | ❌ **불가** | 위와 같은 변수다 |
| 3 | 릴레이어와 관리자 계정 설정 | ❌ **불가** | `PredictionMarket` 에 `admin`·`relayer` 변수 자체가 없다 |
| 4 | 배포 주소 산출물 파일 | ✅ 가능 | `deployments/31337.json` 에 키 2개 추가 |

**1·2·3 은 배포 스크립트로 풀 수 있는 문제가 아니다.** 컨트랙트에 저장 공간과
설정 경로(constructor 또는 setter)가 먼저 생겨야 한다. 그것은 `.sol` 변경이고,
`.sol` 변경은 ABI 변경이며, `-151` 이 커밋한 `abi/*.json` 과 백엔드 대조 테스트
(`rpc-admin-tx.adapter.spec.ts:127`, `rpc-chain.adapter.spec.ts:147`)에 그대로 닿는다.

완료 기준 — "B가 rpc 어댑터로 전환해 실체 검증을 시작할 수 있다" — 은 **4번만으로도 일부 성립한다.**
주소가 생기면 백엔드는 `CHAIN_ADAPTER=rpc` 로 전환해서

- 노드 연결 · chainId 확인
- 관리자 지갑에서 실제 `eth_estimateGas` 호출
- 셀렉터가 배포된 바이트코드와 맞는지 (안 맞으면 다른 에러가 난다)
- `mapEthersError` 가 실제 ethers 예외를 어떤 코드로 접는지

까지 검증할 수 있다. 다만 모든 쓰기 함수가 `NotImplemented()` 로 되돌리므로
**성공 경로는 검증할 수 없다.** "시작할 수 있다" 까지가 한계다.

---

## §4. 무엇을 할 것인가

> ⚠️ **아래 4-A 는 §7 의 결정에 따라 달라진다.** 4-B·4-C 는 어느 쪽이든 동일하다.

### 4-A. 배포 스크립트 — `contracts/scripts/deploy-local.ts` (신규)

> **안 A 확정에 따른 3번 항목 조정**: 온체인 권한 연결은 하지 않는다.
> 다만 체크리스트 3번(릴레이어·관리자 계정 설정)의 **오프체인 절반은 이 티켓이 할 수 있다** —
> `env.schema.ts` 가 admin·relayer 를 서로 다른 계정으로 요구하므로, 스크립트가 계정을
> 역할별로 배정해 안내한다. 온체인에 그 주소를 **저장**하는 것만 `-173` 으로 넘어간다.

`deploy-demo.ts` 를 고치지 않고 **새 파일**을 만든다. 이유:

- `deploy-demo.ts` 는 `DemoEmitter` 전용이고, `-151` 결과 문서 §4-4 가
  "정리 시점은 `-178`" 이라고 그 파일의 수명을 이미 예약해 두었다.
  거기에 슬라이스 컨트랙트를 얹으면 `-178` 이 지울 수 없게 된다.
- `CONTRACT_NAME` 상수 하나로 짜인 구조라 2개 배포 + 권한 연결로 확장하면 원형이 남지 않는다.

산출물 형식(`DeploymentFile` 인터페이스)과 `readExisting()` 의 병합 동작은
**그대로 재사용한다.** 같은 `deployments/31337.json` 에 키를 더한다.

하는 일:

1. `PointToken` 배포 → 주소 · 배포블록 · txHash · ABI 기록
2. `PredictionMarket` 배포 → 동일
3. **권한 연결** ← §7 결정에 종속
4. 배포 후 상태를 **읽어서 확인**하고 로그로 남긴다 (`market()`·`minter()` 등)
5. 백엔드 `.env` 에 붙일 값을 출력 — admin·relayer 를 **서로 다른 하드햇 계정**으로 배정

계정 배정 (하드햇 기본 20계정, `hardhat.config.ts` 의 `localhost` 는 별도 accounts 설정이 없어 기본값을 쓴다):

| 인덱스 | 역할 | 근거 |
|---|---|---|
| `signers[0]` | deployer · admin | 배포자가 관리자 |
| `signers[1]` | relayer | `env.schema.ts` 가 admin 과 다를 것을 요구 |
| `signers[2]` | minter (백엔드) | 발행 권한 분리 (`PointToken` 주석 3번) |

> 개인키는 **하드햇이 공개한 고정 테스트 키**다. 스크립트가 출력하는 것은
> 로컬 31337 전용이며, `-160`(테스트넷)은 이 값을 절대 쓰지 않는다.
> 그 경고를 출력문과 README 양쪽에 적는다.

### 4-B. `package.json` 스크립트 추가

```jsonc
// contracts/package.json
"deploy:local": "hardhat run scripts/deploy-local.ts --network localhost"
```

```jsonc
// 루트 package.json — CLAUDE.md §5 가 "cd be 없이 루트에서" 를 요구한다
"chain:deploy:local": "pnpm --filter contracts deploy:local"
```

`chain:deploy:demo` 는 **건드리지 않는다.**

### 4-C. 문서

- `contracts/README.md` — 배포 절차 (노드 기동 → 배포 → 백엔드 `.env` 연결) 추가
- `docs/result/blockchain/S15P21A503-159-local-deploy-script.md` — 결과 문서

---

## §5. 검증

| # | 단계 | 확인 방법 |
|---|---|---|
| 1 | 컴파일 | `pnpm --filter contracts compile` 성공 |
| 2 | 로컬 노드 기동 | `pnpm chain:node` → 8545 응답 |
| 3 | 배포 실행 | `pnpm chain:deploy:local` 종료코드 0 |
| 4 | 산출물 병합 | `deployments/31337.json` 에 `DemoEmitter` 가 **남아 있고** 키 2개가 추가됨 |
| 5 | 권한 연결 (§7 결정 시) | 스크립트가 배포 후 `market()`·`minter()` 를 **읽어서** 기대값과 대조. 다르면 종료코드 1 |
| 6 | 재실행 안전성 | 같은 명령을 두 번 돌려도 파일이 깨지지 않음 |
| 7 | **백엔드 실체인 전환** | `be/.env` 에 출력값을 넣고 `pnpm dev` 기동 → `env.schema.ts` 검증 통과, 노드 연결 성립 |
| 8 | **되돌림이 실제로 관측되는가** | 관리자 경로로 `createEvent` 시도 → `NotImplemented()` 로 되돌아오고 `mapEthersError` 가 `REVERTED` 로 접는지 확인. **이것이 이 티켓의 진짜 산출물이다** |
| 9 | 린트·타입체크 | MR 직전 `pnpm lint` · `pnpm typecheck` 각 1회 |

> 8번은 `-151` 결과 문서 §4-2 가 남긴 인계 사항("ethers 는 ABI 를 모르는 커스텀 에러에
> `reason` 을 채우지 않는다")을 **실제로 확인하는** 첫 기회다. 추정이 맞았는지 결과 문서에 적는다.

---

## §6. 하지 않을 것

| 항목 | 누가 |
|---|---|
| 쓰기 함수 본문 로직 | `-173` 외 |
| 테스트넷(Sepolia) 배포 · `hardhat.config.ts` 에 sepolia 네트워크 추가 | `-160` |
| `WATCHED_EVENTS` 에 도메인 이벤트 8종 추가 | `-178` |
| `DemoEmitter.sol` · `deploy-demo.ts` 삭제 | `-178` |
| `AdminTxFailure` 에 `NOT_ADMIN` 추가 · `ADMIN_FUNCTIONS` 에 `error NotAdmin()` 선언 | `-191` |
| `RejectReason` 숫자 코드 확정 | `-184` |
| ADR (decimals 0 · 고정 operator · 민팅 권한) | `-166` |
| `be/` 소스 변경 | — **이 티켓은 `be/` 를 건드리지 않는다.** `.env` 값만 안내한다 |
| `packages/shared` 변경 | — |

`be/` 를 건드리지 않는 것이 중요하다. 완료 기준의 "B가 전환해" 는 **백엔드 담당자가**
전환한다는 뜻이지, 이 티켓이 백엔드 코드를 고친다는 뜻이 아니다 (CLAUDE.md §3 — 다른 파트 영역).

---

## §7. 열린 질문 — **결정이 필요하다**

### 7-1. (필수) 권한 연결을 이 티켓에서 하는가

체크리스트 1·2·3 을 하려면 `.sol` 을 고쳐야 한다. 선택지는 둘이다.

---

#### 안 A — 배포만 한다. 권한 연결은 `-173` 으로 넘긴다

- `.sol` 무변경 → 커밋된 `abi/*.json` 무변경 → 백엔드 대조 테스트 무영향
- `-151` 이 그은 경계(본문 로직 = `-173`)를 그대로 지킨다
- 산출물: 배포 스크립트 + 주소 산출물 + 백엔드 전환 안내
- 완료 기준 "실체 검증을 **시작할** 수 있다" 는 충족한다

**대가**: 체크리스트 3개가 미충족으로 남는다. 티켓 본문 수정 또는 코멘트가 필요하다.
`market()`·`minter()` 가 `address(0)` 인 채로 배포된다 — 그 상태를 아는 사람만 안전하다.

---

#### 안 B — 스텁에 constructor 를 추가해서 이 티켓에서 연결한다

```solidity
// PointToken.sol
constructor(address market_, address minter_) {
    if (market_ == address(0) || minter_ == address(0)) revert ZeroAddress();
    _market = market_;
    _minter = minter_;
}

// PredictionMarket.sol — 변수부터 새로 만들어야 한다
address private _token;
address private _admin;
address private _relayer;
constructor(address token_, address admin_, address relayer_) { ... }
function token()   external view returns (address) { return _token; }
function admin()   external view returns (address) { return _admin; }
function relayer() external view returns (address) { return _relayer; }
```

- 체크리스트 4개 전부 충족
- 배포 시점에 권한이 확정되고 **바뀌지 않는다** (setter 없음 = 고정 operator 라는 전제와 일치)
- `-173` 이 본문을 채울 때 권한 검사(`onlyMarket`·`onlyAdmin`)를 바로 붙일 수 있다

**대가 — 작지 않다:**

1. **ABI 가 바뀐다.** constructor 항목이 ABI 에 들어가고, `PredictionMarket` 에는
   조회 함수 3개가 늘어난다. `export-abi` 재실행 → `abi/*.json` 재커밋이 필요하다.
2. **백엔드 대조 테스트 2곳**(`rpc-admin-tx.adapter.spec.ts:127`, `rpc-chain.adapter.spec.ts:147`)이
   커밋된 ABI 를 읽는다. 기존 함수 시그니처는 안 바뀌므로 통과할 가능성이 높지만
   **확인해야 한다.** 이 티켓이 `be/` 를 안 건드린다는 §6 과 충돌할 여지가 있다.
3. **`-151` 이 그은 경계를 넘는다.** `-173` 담당자가 같은 자리를 건드리면 충돌한다.
   `-151` 결과 문서 §5 가 기록한 사고가 정확히 이런 종류였다 — 파일이 안 겹쳐서
   `git` 은 조용히 성공하고 의미만 어긋나는 경우.
4. `PredictionMarket` 이 `PointToken` 주소를 알아야 하고 `PointToken` 은
   Market 주소를 알아야 한다 — **순환 참조**다. 배포 순서로 풀려면
   `PointToken` 을 먼저 배포하고 Market 주소를 나중에 넣거나(setter 필요),
   `CREATE2`/주소 예측을 쓰거나, 둘 중 하나에 setter 를 남겨야 한다.
   **"constructor 만 추가" 로 깔끔하게 끝나지 않는다.**

---

**내 권고: 안 A.**

4번(순환 참조) 때문이다. 권한 연결을 제대로 하려면 배포 순서와 설정 경로를 함께
설계해야 하는데, 그것은 `-173` 이 본문 로직과 함께 정할 문제다. 지금 임시로 정하면
`-173` 이 그것을 다시 뒤집게 되고, 그 사이에 백엔드가 커밋된 ABI 를 신뢰하게 된다.
`-151` 결과 문서가 남긴 교훈 — "여섯 명이 쓰는 인터페이스를 혼자 도출하고 있다면
이미 누가 정해 놓았는지 먼저 찾아봤어야 했다" — 이 여기에도 적용된다.

안 A 로 가면 티켓 처리도 필요하다 (§7-2).

### 7-2. (안 A 를 고를 경우) 남는 체크리스트를 어떻게 기록하는가

- (a) `-159` 본문에서 1·2·3 을 빼고 `-173` 본문에 옮긴다
- (b) `-159` 에 코멘트로 사유를 남기고 체크리스트는 둔 채 결과 문서에 미충족으로 명시한다
- (c) 권한 연결 전용 티켓을 새로 만든다 (`jira-convention` 으로)

> ⚠️ **현재 Jira MCP 토큰의 스코프가 `read:jira-work` 하나뿐이다.**
> 티켓 본문 수정 · 코멘트 · 상태 변경을 Claude 가 할 수 없다.
> 어느 쪽을 고르든 **사람이 Jira 에서 직접** 해야 한다.

### 7-3. (확인) 담당자가 다르다

Jira 담당자는 **이정태**, 이 세션의 사용자는 **이예준**(티켓 보고자)이다.
대신 진행하는 것이 맞는지, 아니면 담당자에게 넘길 것인지 확인이 필요하다.
`-151`(같은 담당자, 같은 영역)도 이 저장소에서 처리된 이력이 있어 그대로 진행해도
어색하지 않지만, 명시적으로 확인하고 넘어간다.

---

## §8. 참고 문서

- [`docs/result/blockchain/S15P21A503-151-contract-stubs-abi.md`](../../result/blockchain/S15P21A503-151-contract-stubs-abi.md) — 경계(§4-3) · 인계(§4-2) · 사고 기록(§5)
- [`docs/result/blockchain/S15P21A503-31-demo-emitter.md`](../../result/blockchain/S15P21A503-31-demo-emitter.md) — `deploy-demo.ts` 산출물 형식의 유래
- [`docs/adr/0003-public-testnet.md`](../../adr/0003-public-testnet.md) — `-160` 이 쓸 테스트넷 결정
- [`contracts/README.md`](../../../contracts/README.md)

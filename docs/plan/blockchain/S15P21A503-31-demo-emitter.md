# [S15P21A503-31] 로컬 검증용 더미 이벤트 컨트랙트 작업 계획

- **티켓**: [S15P21A503-31](https://ssafy.atlassian.net/browse/S15P21A503-31) — `[BE] 로컬 검증용 더미 이벤트 컨트랙트 구축`
- **브랜치**: `feature/S15P21A503-31-demo-emitter`
- **담당**: 이정태
- **선행 티켓**: [S15P21A503-30](https://ssafy.atlassian.net/browse/S15P21A503-30) (`blocks` 링크, 완료됨)
- **완료 기준**: 배포 후 `commit()` 호출 로그가 조회되고, 컨트랙트 주소와 ABI가 저장소에 커밋된다.

---

## 1. 왜 이 작업이 필요한가

백엔드에는 체인 로그를 읽어 DB에 반영하는 **인덱서**가 들어갈 예정이다.
그런데 인덱서를 짜려면 **읽을 로그가 실제로 존재해야** 한다. 지금 로컬 체인에는
아무 컨트랙트도 배포돼 있지 않으므로, 인덱서 개발자는 검증할 대상이 없다.

이 티켓은 그 공백을 메운다. **이벤트 하나만 뱉는 최소 컨트랙트**를 만들어
로컬 노드에 올리고, 주소와 ABI를 저장소에 커밋해 두면
백엔드가 `CHAIN_ADAPTER=rpc` 로 전환해 실제 체인 위에서 인덱서를 돌려볼 수 있다.

> ⚠️ **이건 비즈니스 컨트랙트가 아니다.** 실제 슬라이스(정산·참여 등) 개발이
> 시작되면 삭제 대상이다. 그래서 이름에 `Demo` 가 붙어 있고, 로직을 일부러
> 최소로 유지한다.

---

## 2. 사전 조사 결과 (작업 전에 확인한 것들)

| 확인한 것 | 결과 | 계획에 미치는 영향 |
|---|---|---|
| `docs/git_convention.md` | `<type>/<JIRA-KEY>-<short-description>` | 브랜치·커밋 형식 결정 (§3) |
| 티켓 30 산출물 | `contracts/` 워크스페이스, Hardhat 2.29 + ethers v6 + TypeChain | 그 위에 그대로 얹으면 됨 |
| `contracts/hardhat.config.ts` | `localhost` 네트워크(8545, chainId 31337) 이미 정의됨 | 배포 시 `--network localhost` 만 붙이면 됨 |
| `contracts/tsconfig.json` | `include` 에 **`scripts` 가 이미 들어 있음** | `scripts/` 폴더를 새로 만들어도 타입체크에 자동 포함 |
| `contracts/package.json` | `compile` / `test` / `chain:node` / `typecheck` | `deploy:demo` 스크립트 추가 필요 |
| 루트 `.gitignore` | `contracts/artifacts/`, `cache/`, `typechain-types/` 무시 | **`deployments/` 는 무시 대상이 아님** → 커밋됨 (의도한 대로) |
| `be/src/common/config/env.schema.ts` | `CHAIN_RPC_URL`, `CHAIN_CONTRACT_ADDRESS` 가 `CHAIN_ADAPTER=rpc` 일 때 필수 | 배포 산출물이 이 두 값을 채워줘야 함 |
| `be/.env.example` | `CHAIN_ADAPTER=mock`, `CHAIN_ID=31337` 만 있음 | RPC 전환용 항목이 없음 → 주석으로 안내 추가 |
| 로컬 Node | 셸 기본이 **v24**, 프로젝트는 **22** 고정(`engine-strict=true`) | 검증은 Node 22로 (§6) |

---

## 3. 브랜치 · 커밋 규칙

`docs/git_convention.md` 을 따른다.

```text
브랜치   <type>/<JIRA-KEY>-<short-description>
커밋     <type>: [<JIRA-KEY>] <변경 내용>
```

- 이번 작업은 설정이 아니라 **새 코드(컨트랙트 + 배포 스크립트) 추가**이므로 prefix는 **`feature`**.
  (티켓 30은 툴체인 세팅이라 `chore` 였다. 성격이 다르다.)
- 설명은 영문 소문자·하이픈만 → `demo-emitter`

| | 값 |
|---|---|
| 브랜치 | `feature/S15P21A503-31-demo-emitter` |
| 커밋 | `feat: [S15P21A503-31] 로컬 검증용 더미 이벤트 컨트랙트 구축` |

---

## 4. 설계 결정 (사용자 확인 완료)

작업 전에 네 가지를 물어 결정했다.

### 4-1. 배포 산출물 파일명 — **chainId 동적**

티켓 문구는 `deployments/31337.json` 이라는 고정 경로를 적었지만,
스크립트는 **접속한 체인의 chainId를 읽어 `deployments/<chainId>.json` 으로 저장**한다.

- 로컬(31337)에서 돌리면 결과 파일은 `deployments/31337.json` — 티켓 요구와 동일하다.
- 나중에 테스트넷(Sepolia 11155111 등)으로 확장할 때 스크립트를 고칠 필요가 없다.
- 반대로 하드코딩하면 다른 체인에 배포했을 때 **로컬 주소를 조용히 덮어써서**
  백엔드가 존재하지 않는 주소를 바라보게 된다. 이게 더 위험하다.

### 4-2. 파일 내용 — **주소 + ABI + 배포 블록**

```jsonc
{
  "chainId": 31337,
  "deployedAt": "…",          // 사람이 언제 배포본인지 보려고
  "contracts": {
    "DemoEmitter": {
      "address": "0x…",
      "deploymentBlock": 1,   // ← 인덱서 스캔 시작점
      "deploymentTxHash": "0x…",
      "abi": [ … ]
    }
  }
}
```

`deploymentBlock` 을 넣는 이유: 인덱서가 과거 로그를 훑을 때 **0번 블록부터 시작하면
컨트랙트가 존재하지도 않던 구간을 헛돈다.** 배포 블록을 알려주면 거기서부터 스캔하면 된다.
로컬에선 블록이 몇 개 없어 체감이 없지만, 인덱서 로직 자체를 처음부터 올바른 모양으로
짜게 하려고 넣는다.

`contracts` 를 한 겹 감싼 이유: 나중에 컨트랙트가 늘어나도 같은 파일에 키만 추가하면 된다.

### 4-3. `Ping.sol` — **그대로 둔다**

티켓 30 문서에 "실제 컨트랙트 작업이 시작되면 삭제해도 된다"고 적혀 있지만,
이번 커밋에 섞으면 **하나의 커밋이 두 가지 목적**을 갖게 된다(git 컨벤션 위반).
`Ping` 은 여전히 툴체인 스모크 테스트로 기능하므로, 삭제는 별도 정리 커밋으로 미룬다.

### 4-4. `be/.env.example` — **주석만 추가**

`CHAIN_RPC_URL` / `CHAIN_CONTRACT_ADDRESS` 항목과
"주소는 `contracts/deployments/31337.json` 에서 읽어온다"는 안내를 주석으로 넣는다.
**어댑터 구현 코드는 건드리지 않는다** — 그건 인덱서 티켓의 몫이고,
지금 손대면 다른 사람 작업과 충돌한다.

---

## 5. 만들 것

```text
contracts/
├── contracts/
│   └── DemoEmitter.sol          ← 신규: 이벤트 하나만 emit
├── scripts/
│   └── deploy-demo.ts           ← 신규: 배포 + 산출물 기록
├── test/
│   └── DemoEmitter.ts           ← 신규: 이벤트 인자·indexed 필터 검증
├── deployments/
│   └── 31337.json               ← 신규(커밋 대상): 주소·ABI·배포블록
├── package.json                 ← 수정: deploy:demo 스크립트
└── README.md                    ← 수정: 사용법 + 이벤트 명세

package.json (루트)              ← 수정: chain:deploy:demo 패스스루
be/.env.example                  ← 수정: RPC 전환용 주석
```

### 5-1. `DemoEmitter.sol`

티켓이 **이벤트 하나만** 두라고 명시했다.

```solidity
event DemoCommitted(bytes32 indexed itemId, uint256 amount);

function commit(bytes32 itemId, uint256 amount) external { … }
```

- `itemId` 가 `indexed` 인 이유: 인덱서가 **특정 아이템의 로그만 골라 받는 필터**를
  구현할 수 있어야 하기 때문이다. `indexed` 필드는 로그의 `topics` 로 올라가고,
  `amount` 는 `data` 에 들어간다. 이 차이를 백엔드가 겪어보게 하는 게 이 컨트랙트의 목적 중 하나다.
- 상태 변수는 넣지 않는다 — 인덱서 검증에 불필요하고, 티켓이 "이벤트 하나만"을 요구했다.
  단, **한 트랜잭션에서 여러 로그**를 만들어보는 시나리오는 인덱서 테스트에 유용하므로
  `commitMany()` 를 추가할지 §7에서 판단한다.

### 5-2. `scripts/deploy-demo.ts`

순서:

1. `ethers.deployContract('DemoEmitter')` → 배포 대기
2. 배포 트랜잭션 영수증에서 `blockNumber`, `hash` 확보
3. artifact에서 ABI 읽기 (`hardhat.artifacts.readArtifact`)
4. `deployments/<chainId>.json` 에 기록 (기존 파일이 있으면 해당 컨트랙트 키만 갱신)
5. 콘솔에 주소와 다음 단계 안내 출력

### 5-3. `test/DemoEmitter.ts`

인메모리 체인에서 돈다(노드 불필요).

- `commit()` 호출 시 `DemoCommitted` 가 정확한 인자로 발생하는가
- `itemId` 로 **필터링**했을 때 해당 로그만 잡히는가 (indexed 가 실제로 동작하는지)
- 로그의 `topics` / `data` 배치가 명세와 일치하는가

---

## 6. 검증 절차

Node 22 셸에서 진행한다.

```powershell
pnpm --filter contracts compile     # 컴파일 + 타입 생성
pnpm --filter contracts test        # 인메모리 체인 테스트
# 터미널 A
pnpm chain:node                     # 로컬 노드 (열어 둔 채로)
# 터미널 B
pnpm --filter contracts deploy:demo # 배포 → deployments/31337.json 생성
```

배포 후 **완료 기준("commit() 호출 로그가 조회된다")** 을 실제로 확인한다.
JSON-RPC `eth_getLogs` 를 직접 쏴서, 백엔드가 보게 될 것과 같은 원본 로그를 눈으로 본다.

마지막으로 PR 직전 1회: `pnpm lint`, `pnpm typecheck`.

---

## 7. 열어둔 판단

| 항목 | 판단 시점 | 기준 |
|---|---|---|
| `commitMany()` 추가 여부 | 구현 중 | 한 트랜잭션 = 여러 로그 상황은 인덱서 버그가 가장 잘 나는 지점이다. 티켓의 "이벤트 하나만"은 **이벤트 종류**가 하나라는 뜻이지 함수가 하나라는 뜻이 아니라고 읽고, 추가하는 쪽으로 기운다. |
| `deployments/` gitignore | 확인 완료 | 무시 대상 아님 → 커밋된다 |

---

## 8. 산출 문서

| 문서 | 경로 |
|---|---|
| 계획 | `docs/plan/blockchain/S15P21A503-31-demo-emitter.md` (이 파일) |
| 결과 | `docs/result/blockchain/S15P21A503-31-demo-emitter.md` |
| 퀴즈 | `docs/quiz/blockchain/S15P21A503-31-demo-emitter.md` |
| 해설 | `docs/answer/blockchain/S15P21A503-31-demo-emitter.md` |

이벤트 명세(필드명·타입·indexed 여부)는 결과 문서와 `contracts/README.md` 양쪽에 적어
백엔드 담당(이예준)이 어느 쪽을 열어도 볼 수 있게 한다.

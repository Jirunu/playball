# [S15P21A503-33] 퍼블릭 테스트넷 선정 ADR 작업 계획

- **티켓**: [S15P21A503-33](https://ssafy.atlassian.net/browse/S15P21A503-33) — `[BE] 테스트넷 선정 ADR 작성`
- **브랜치**: `docs/S15P21A503-33-testnet-adr`
- **담당**: 이정태
- **상위 에픽**: [S15P21A503-2](https://ssafy.atlassian.net/browse/S15P21A503-2) `[DEV] 개발 관련 기본 세팅 준비`
- **완료 기준**: ADR 문서가 커밋되고, 선정한 테스트넷의 파셋에서 테스트 코인을 실제로 수령해 확인했다.

---

## 1. 왜 이 작업이 필요한가

[ADR-0000](../../adr/0000-tech-stack.md) 의 마지막 줄이 이 티켓의 출발점이다.

> **아직 안 정한 것** — 어느 퍼블릭 테스트넷을 쓸지는 미결정이다. 커서 키가
> `체인ID:컨트랙트주소` 형식이라 전환 비용이 낮아 뒤로 미뤘다. 별도 ADR로 남긴다.

즉 이 티켓은 **의도적으로 미뤄둔 결정 하나를 회수하는 작업**이다. 코드를 쓰는 티켓이 아니라
**결정을 문서로 확정하는 티켓**이고, 산출물의 본체는 ADR 한 장이다.

지금 정해야 하는 이유는 두 가지다.

1. **시연과 통합 검증에는 로컬 체인을 쓸 수 없다.** 로컬 hardhat(31337)은 내 PC에서만 산다.
   심사위원이나 다른 팀원이 지갑으로 붙어볼 수 있는 체인이 하나는 있어야 한다.
2. **파셋 수령에는 리드타임이 있다.** 파셋은 대개 하루 한도가 있고, 계정 연동이나
   본인확인 절차가 붙는 곳도 있다. 시연 전날 처음 시도하면 늦는다.

반대로 **지금 크게 고민할 필요가 없는 이유**도 티켓에 적혀 있다. 백엔드 인덱서의 커서 키가
`체인ID:컨트랙트주소` 형식이라, 나중에 다른 체인으로 갈아타도 **새 커서가 하나 더 생길 뿐
기존 데이터가 깨지지 않는다.** 되돌리기 비용이 낮은 결정이므로 길게 끌지 않는다.

> 그렇다면 왜 ADR을 쓰나? [adr/README](../../adr/README.md) 기준으로는 "5분이면 바꿀 수 있는 것"에
> 가깝다. 그럼에도 남기는 이유는 **선택지가 아니라 기각 사유를 남기기 위해서다.**
> 아래 §2-3에서 보듯 이번 선택에는 "알고도 감수하는 리스크"가 하나 있고,
> 그건 기록해 두지 않으면 두 달 뒤에 사고로 돌아온다.

---

## 2. 사전 조사 결과

### 2-1. 저장소에서 확인한 것

| 확인한 것 | 결과 | 계획에 미치는 영향 |
|---|---|---|
| [`docs/git_convention.md`](../../git_convention.md) | `<type>/<JIRA-KEY>-<short-description>`, `docs/*` = 문서 변경 | 브랜치·커밋 prefix 결정 (§4) |
| [`docs/adr/README.md`](../../adr/README.md) | 다음 번호는 **0003**, 표에 한 줄 추가 필요 | 파일명 `0003-*.md`, README 갱신도 산출물 |
| [`docs/adr/template.md`](../../adr/template.md) | 맥락 / 결정 / 근거 / 기각한 대안 / 결과 | ADR 목차를 그대로 따름 |
| [`ADR-0000`](../../adr/0000-tech-stack.md) | "퍼블릭 테스트넷은 통합 검증·시연 전용" 이미 확정 | **개발 기본값을 바꾸는 결정이 아님** — 범위를 좁게 유지 |
| [`ADR-0002`](../../adr/0002-indexer-single-writer.md) | 인덱서가 단일 기록자, `CHAIN_CONFIRMATIONS` 기본 5 | 테스트넷의 **블록 타임과 파이널리티**가 검토 항목이 됨 |
| [`be/src/common/config/env.schema.ts`](../../../be/src/common/config/env.schema.ts) | `CHAIN_ADAPTER=rpc` 면 `CHAIN_RPC_URL`·`CHAIN_CONTRACT_ADDRESS` 필수 | 테스트넷 전환은 **env 값만 바꾸면 됨** (코드 수정 불필요) |
| [`be/.env.example`](../../../be/.env.example) | 로컬(31337) 기준 주석만 있음 | 테스트넷 전환 주석을 덧붙일 자리 |
| `contracts/` | **`.env.example` 이 아예 없음** | 이번에 신규 생성 (티켓 체크리스트 4번) |
| [`contracts/hardhat.config.ts`](../../../contracts/hardhat.config.ts) | `networks` 에 `hardhat`·`localhost` 둘뿐 | `--network sepolia` 는 아직 동작하지 않음 → §3-3 |
| [`contracts/README.md`](../../../contracts/README.md) | "나중에 테스트넷에 올리면 `11155111.json` 처럼 따로 생긴다" | **문서가 이미 Sepolia를 전제하고 있었음** |
| 루트 [`.gitignore`](../../../.gitignore) | `.env.*` 무시하되 `!.env.example` 예외 | `contracts/.env.example` 은 정상 커밋됨 |
| [`.gitlab-ci.yml`](../../../.gitlab-ci.yml) | `changes:` 에 `contracts/**` 포함, `pnpm lint`·`typecheck` 실행 | 이번 변경은 `.md` 와 `.env.example` 뿐이라 **CI 영향 없음** |

`contracts/README.md` 가 이미 `11155111.json`(= Sepolia) 을 예시로 적어둔 점이 눈에 띈다.
결정은 안 났지만 팀의 암묵적 기본값은 이미 Sepolia였던 셈이고,
이번 ADR은 그걸 명시화하는 성격도 갖는다.

### 2-2. 외부 조사 — 후보 비교

티켓 체크리스트 1번(`후보 비교 — 파셋 한도 · rate limit · 은퇴 일정`)에 해당한다.
**2026-08-27 기준**이며, 파셋 정책은 자주 바뀌므로 ADR에도 조사 시점을 명시한다.

| 후보 | chainId | 계층 | 은퇴 일정 | 파셋 | 특징 |
|---|---|---|---|---|---|
| **Sepolia** | 11155111 | L1 | **2026-09-30** | Google Cloud·Alchemy·QuickNode·GetBlock·Chainlink 등 최다 | 사실상 업계 기본값. 자료·툴 호환성 1위 |
| Hoodi | 560048 | L1 | 2028-09-30 | Google Cloud·QuickNode·Stakely 각 1 ETH, PoW 최대 33 | 밸리데이터·스테이킹 검증용으로 출발. dapp 예제가 적음 |
| Base Sepolia | 84532 | L2 | Sepolia에 종속 | CDP 0.1/24h, Chainstack 0.5/24h 등 넉넉 | 블록 2초로 빠름. L1 은퇴 리스크를 그대로 상속 |
| Arbitrum Sepolia | 421614 | L2 | Sepolia에 종속 | 보통 | 위와 동일한 종속 문제 |
| Holesky | 17000 | L1 | **2025-09 은퇴 완료** | — | 후보에서 제외 |

**Sepolia 파셋 상세** (지급량 · 쿨다운 · 요구조건):

| 파셋 | 지급량 | 쿨다운 | 요구조건 |
|---|---|---|---|
| Google Cloud Web3 | 0.05 ETH 내외 (변동) | 24h | 구글 계정 로그인만. **메인넷 잔액 불필요** |
| Alchemy | 0.1 ETH 내외 | 24h | 무료 계정 가입 |
| QuickNode | 0.05 ETH | 12h | **메인넷 ETH 0.001 이상 보유** |
| GetBlock | 0.1 ETH | 24h | 무료 가입 |
| Chainlink | Sepolia ETH + 테스트 LINK | 24h | 지갑 연결 |
| PoW Faucet | 채굴량 비례 | — | 브라우저 작업증명 (계정 불필요) |

요구조건 열이 중요하다. **메인넷 잔액을 요구하는 파셋은 팀원 전원이 쓸 수 없다.**
1순위를 "구글 계정만 있으면 되는" Google Cloud로 두고, 막히면 Alchemy·GetBlock으로 넘어가는
순서를 ADR에 적어둔다.

### 2-3. 조사에서 나온 결정적 사실 하나

**Sepolia의 공식 EOL은 2026-09-30이다.** 오늘이 2026-08-27이므로 **약 한 달 뒤**이고,
프로젝트 기간 한가운데에 걸린다. 후속 테스트넷은 2026년 3월에 이미 출범해
Sepolia와 병행 운영 중이며, 이관 유예기간을 두는 구조다.

이 사실 때문에 조사 단계의 잠정 권고는 Hoodi(EOL 2028-09-30)였다. 그러나 **사용자 결정으로
Sepolia를 채택**한다. 결정 자체는 사용자의 몫이고, 계획 단계에서 할 일은 그 선택에 따라오는
리스크를 문서에 **정직하게 남기는 것**이다.

Sepolia를 택하는 것이 방어 가능한 이유:

- **로컬 hardhat이 개발 기본값**이다(ADR-0000). 테스트넷은 통합 검증과 시연에만 쓰므로
  체인이 사라져도 개발이 멈추지 않는다.
- **이관 비용이 구조적으로 낮다.** 커서 키가 `체인ID:컨트랙트주소` 이고,
  전환에 필요한 변경은 `CHAIN_ID`·`CHAIN_RPC_URL`·`CHAIN_CONTRACT_ADDRESS` **env 세 줄**뿐이다.
- **EOL은 "그날 체인이 정지" 가 아니다.** 클라이언트 팀의 공식 지원이 끝나는 날이고,
  실제로는 그 이후에도 한동안 노드가 돈다. Holesky도 발표에서 실제 종료까지 반년이 걸렸다.
- **자료와 툴 호환성이 압도적이다.** 7주 프로젝트에서 "검색하면 답이 나오는" 값어치는 크다.
  Hoodi는 dapp 예제가 적어 막혔을 때 참조할 곳이 마땅치 않다.

**그러므로 ADR의 `결과` 절에 반드시 들어가야 하는 것** — EOL 날짜, 이관 트리거(파셋이 마르거나
RPC가 불안정해지는 시점), 이관 절차, 그리고 "이건 알고 감수한 한계다" 라는 명시.
이게 빠지면 이 ADR은 두 달 뒤에 쓸모없어진다.

---

## 3. 이번 티켓의 범위 (사용자 확인 완료)

작업 전에 세 가지를 물어 결정했다.

### 3-1. 테스트넷 — **Sepolia** (사용자 결정)

조사 단계 권고는 Hoodi였으나 사용자가 Sepolia를 선택했다. §2-3의 근거와 리스크를
ADR에 함께 기록한다. **권고와 다른 결정을 내렸다는 사실 자체는 ADR에 적지 않는다.**
ADR은 팀의 결정을 적는 문서이지 논의 과정의 회의록이 아니다. 대신 기각 사유와
감수하는 한계를 충실히 적는 것으로 갈음한다.

### 3-2. 파셋 수령 — **절차만 문서화, 수령은 담당자가 직접**

파셋은 브라우저와 지갑(MetaMask)이 필요해 자동화할 수 없다. 따라서 이번 산출물은
**단계별 수령 절차 + RPC로 잔액을 검증하는 명령**까지이고, 실제 수령과
티켓 체크리스트 3번 체크는 담당자가 진행한다.

> ⚠️ 이 때문에 **티켓의 완료 기준 중 "파셋에서 테스트 코인을 실제로 수령해 확인했다" 는
> 이 브랜치의 커밋만으로는 충족되지 않는다.** 결과 문서에도 같은 내용을 명시해
> "문서는 됐는데 수령은 아무도 안 한" 상태로 티켓이 닫히지 않게 한다.

### 3-3. 작업 범위 — **문서까지만 (옵션 A)**

`hardhat.config.ts` 에 `sepolia` 네트워크를 추가하는 안(옵션 B)도 검토했다.
장점은 `.env.example` 의 변수가 즉시 쓸모를 갖는다는 것, 단점은 `dotenv` 의존성과
`pnpm-lock.yaml` 변경이 따라오고 티켓 체크리스트에 없는 범위라는 것.

**사용자 결정: 옵션 A.** 근거는 "로컬 테스트가 끝난 뒤에 그때 Sepolia로 이관해서 테스트하는
식으로 확대한다" — 즉 **config 작업은 실제 이관 티켓의 일부로 다룬다.**

이 결정의 부작용을 하나 인지하고 넘어간다. `contracts/.env.example` 에
`SEPOLIA_RPC_URL` 자리를 만들어도 **당장은 그 값을 읽는 코드가 없다.** 그래서
`.env.example` 파일 안에 "이 값들은 아직 `hardhat.config.ts` 가 읽지 않는다,
이관 티켓에서 연결된다" 는 주석을 반드시 넣는다. 안 그러면 다음 사람이 값을 채우고
왜 아무 일도 안 일어나는지 한참을 헤맨다.

| 항목 | 이번 티켓 | 다음(이관) 티켓 |
|---|---|---|
| ADR-0003 작성 | O | — |
| `adr/README.md` 표 갱신 | O | — |
| `contracts/.env.example` 신규 | O | — |
| `be/.env.example` 테스트넷 주석 | O | — |
| `hardhat.config.ts` 네트워크 추가 | X | O |
| `dotenv` 의존성 | X | O |
| 실제 배포 · `11155111.json` | X | O |

---

## 4. 브랜치 · 커밋 규칙

[`docs/git_convention.md`](../../git_convention.md) 을 따른다.

```text
브랜치   <type>/<JIRA-KEY>-<short-description>
커밋     <type>: [<JIRA-KEY>] <변경 내용>
```

- 산출물의 본체가 **ADR 문서**이므로 prefix는 **`docs`**.
  (티켓 30은 툴체인 세팅이라 `chore`, 티켓 31은 새 컨트랙트 코드라 `feature` 였다.)
- `.env.example` 이 함께 들어가지만 이는 ADR 결정을 코드베이스에 반영한 부속물이고,
  하나의 커밋이 하나의 목적("테스트넷 선정")만 갖는다는 원칙에 어긋나지 않는다.

| | 값 |
|---|---|
| 브랜치 | `docs/S15P21A503-33-testnet-adr` |
| 기준 브랜치 | `master` (저장소에 `develop` 이 없음 — 기존 브랜치들도 `master` 기준) |
| 커밋 | `docs: [S15P21A503-33] 퍼블릭 테스트넷 선정 ADR 작성` |

---

## 5. 산출물 목록

```text
S15P21A503/
├── docs/
│   ├── adr/
│   │   ├── 0003-public-testnet.md          ★ 신규 — 이 티켓의 본체
│   │   └── README.md                       ○ 수정 — 목록 표에 0003 한 줄
│   ├── plan/blockchain/
│   │   └── S15P21A503-33-testnet-adr.md    ★ 신규 — 이 문서
│   └── result/blockchain/
│       └── S15P21A503-33-testnet-adr.md    ★ 신규 — 결과 문서
├── contracts/
│   └── .env.example                        ★ 신규 — RPC URL·키 자리
└── be/
    └── .env.example                        ○ 수정 — 테스트넷 전환 주석
```

### 5-1. `docs/adr/0003-public-testnet.md`

[`template.md`](../../adr/template.md) 의 목차를 그대로 쓴다.

| 절 | 담을 내용 |
|---|---|
| 머리말 | 상태 `승인`, 날짜 `2026-08-27`, 관련 티켓과 ADR-0000 링크 |
| 맥락 | ADR-0000이 미뤄둔 결정. 시연에 로컬 체인을 쓸 수 없는 이유. 파셋 리드타임 |
| 결정 | "우리는 퍼블릭 테스트넷으로 **Sepolia(11155111)** 를 쓴다." + 용도 한정(검증·시연) + 파셋 우선순위 |
| 근거 | 툴·자료 호환성 / 파셋 다양성 / 이미 문서가 전제하고 있었음 / 이관 비용이 env 세 줄 |
| 기각한 대안 | Hoodi · Base Sepolia · Arbitrum Sepolia · Holesky · "테스트넷 없이 로컬만" |
| 결과 | **EOL 2026-09-30 명시** · 이관 트리거와 절차 · 파셋 한도가 개발 속도에 주는 제약 · 확정 블록 수 |

`기각한 대안` 표에 **"테스트넷 없이 로컬만"** 을 넣는 게 중요하다. 실제로 가능한 선택지였고,
왜 아닌지(외부인이 붙을 수 없다)를 적어두면 나중에 같은 질문이 다시 안 열린다.

### 5-2. `contracts/.env.example`

티켓 체크리스트 4번. **실제 키는 절대 커밋하지 않는다.** 자리와 설명만 둔다.

```dotenv
SEPOLIA_RPC_URL=
DEPLOYER_PRIVATE_KEY=
ETHERSCAN_API_KEY=
```

각 항목에 붙일 주석:

- 공개 RPC(키 불필요) 예시와 Alchemy/Infura(키 필요) 예시를 **둘 다** 적는다.
  키 발급 없이 시작할 수 있다는 걸 알려주는 게 진입장벽을 낮춘다.
- `DEPLOYER_PRIVATE_KEY` 에는 **"테스트넷 전용 지갑을 새로 만들어라, 메인넷 자산이 있는
  지갑의 키를 절대 넣지 마라"** 경고를 굵게 적는다. 이 경고 하나가 이 파일에서 가장 중요하다.
- §3-3에서 정한 대로 **"아직 `hardhat.config.ts` 가 이 값들을 읽지 않는다"** 주석.

### 5-3. `be/.env.example` 수정

기존 로컬(31337) 주석 블록 아래에 테스트넷 전환 예시를 덧붙인다.
`CHAIN_ID=11155111`, `CHAIN_RPC_URL`, `CHAIN_CONTRACT_ADDRESS` 를 주석 처리해 두고,
주소는 `contracts/deployments/11155111.json` 에서 읽어온다는 안내를 붙인다.
**기존 로컬 설정은 건드리지 않는다.** 기본값은 계속 `mock` / `31337` 이다.

---

## 6. 파셋 수령 절차 (문서에 담을 내용)

담당자가 그대로 따라 할 수 있게 ADR과 결과 문서에 단계로 적는다.

1. **테스트넷 전용 지갑 생성** — MetaMask에서 새 계정을 만든다. 기존 계정을 재사용하지 않는다.
2. **파셋 요청** — Google Cloud Web3 파셋(구글 로그인만 필요)을 1순위로 시도한다.
   막히면 Alchemy → GetBlock 순.
3. **수령 확인** — MetaMask 잔액만 보지 말고 **RPC로 직접 조회**한다.
   `eth_getBalance` 응답이 `0x0` 이 아니면 성공이다.
4. **기록** — 받은 주소·금액·시각을 티켓 코멘트에 남기고 체크리스트 3번을 체크한다.

3번의 검증 명령은 PowerShell 기준으로 적는다. 저장소의 다른 문서
([`contracts/README.md`](../../../contracts/README.md), [`docs/SETUP.md`](../../SETUP.md))가
모두 PowerShell 예시를 쓰고 있으므로 일관성을 맞춘다.

---

## 7. 검증 방법

코드 변경이 없으므로 테스트는 없다. 대신 아래를 확인한다.

| 확인 항목 | 방법 |
|---|---|
| ADR 번호 충돌 없음 | `docs/adr/` 에 `0003-` 이 없음을 확인 |
| README 표와 파일이 일치 | 표의 링크 경로가 실제 파일과 맞는지 확인 |
| 문서 간 상대 경로가 맞음 | plan → adr, result → plan 링크 확인 |
| `.env.example` 이 커밋 대상 | `git status` 에 나타나는지 확인 (`.gitignore` 예외 규칙 검증) |
| 실제 키가 섞이지 않음 | `git diff` 로 값이 전부 빈칸인지 확인 |
| CI 영향 없음 | 변경 파일이 `.md`·`.env.example` 뿐 → `lint`/`typecheck` 대상 아님 |

`.env.example` 이 `git status` 에 실제로 잡히는지 확인하는 항목을 넣은 이유는,
루트 `.gitignore` 에 `.env.*` 무시 규칙이 있고 `!.env.example` 예외가 그 뒤에 오기 때문이다.
규칙 순서가 잘못돼 있으면 파일을 만들어도 커밋이 안 되는데, 이건 만들어보기 전엔 모른다.

---

## 8. 작업 순서

1. 브랜치 생성 · 전환 (`docs/S15P21A503-33-testnet-adr`) — 완료
2. 이 계획 문서 작성 — 완료
3. `docs/adr/0003-public-testnet.md` 작성
4. `docs/adr/README.md` 목록 표 갱신
5. `contracts/.env.example` 신규 작성
6. `be/.env.example` 에 테스트넷 전환 주석 추가
7. §7 검증
8. `docs/result/blockchain/S15P21A503-33-testnet-adr.md` 작성
9. 커밋

---

## 9. 남는 일 (이 티켓 밖)

| 항목 | 언제 |
|---|---|
| 파셋에서 실제 수령 · 체크리스트 3번 체크 | 담당자가 문서 보고 직접 (§3-2) |
| `hardhat.config.ts` 에 `sepolia` 네트워크 · `dotenv` | 이관 티켓 (§3-3) |
| Sepolia에 `DemoEmitter` 배포 · `deployments/11155111.json` | 이관 티켓 |
| `CHAIN_ADAPTER=rpc` 로 인덱서 실체 검증 | 이관 티켓 |
| Sepolia EOL 대응 (후속 테스트넷으로 이관) | ADR-0003의 이관 트리거가 당겨질 때 |

---

## 10. 참고 자료

- [Ethereum Foundation — Holesky and Hoodi Testnet Updates](https://blog.ethereum.org/2025/03/18/hoodi-holesky)
- [Ethereum Testnets Guide (2026)](https://theethereum.wiki/learn/ethereum-testnets-guide/)
- [Sepolia's Sunset — EtherWorld](https://etherworld.co/sepolias-sunset-ethereum-plots-testnet-replacement-with-parallel-run/)
- [How to Get Sepolia Testnet Tokens — Datawallet](https://www.datawallet.com/crypto/get-sepolia-testnet-tokens)
- [Ethereum Sepolia Faucet — Google Cloud](https://cloud.google.com/application/web3/faucet/ethereum/sepolia)

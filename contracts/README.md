# contracts

스마트 컨트랙트 개발 워크스페이스입니다. **Hardhat 2 + TypeScript** 기반입니다.

컨트랙트는 백엔드의 하위 산출물이 아니라 도메인 **규칙의 원본**이므로 저장소 최상위에 둔다.
로컬 노드는 체인 ID **31337** 로 띄운다.

## 사전 준비

Node **22.x** 가 필요합니다 (`.nvmrc` 참고). `engine-strict=true` 이므로 다른 버전이면 설치가 막힙니다.

```powershell
fnm use            # .nvmrc 를 읽어 22 로 전환
pnpm i             # 저장소 루트에서
```

## 로컬 노드 띄우기

저장소 **루트**에서:

```powershell
pnpm chain:node
```

`127.0.0.1:8545` 에 chainId **31337** 인 로컬 체인이 뜨고, 잔액이 채워진 테스트 계정 20개가 출력됩니다.
**종료하지 말고 터미널을 열어 둔 채로** 다른 터미널에서 배포·연동 작업을 하세요.

붙어 있는지 확인:

```powershell
Invoke-RestMethod -Uri http://127.0.0.1:8545 -Method Post -ContentType application/json `
  -Body '{"jsonrpc":"2.0","id":1,"method":"eth_chainId","params":[]}'
```

`result` 가 `0x7a69` (= 31337) 이면 정상입니다.

### 컨테이너로 띄우기

터미널을 점유하지 않고 띄우는 방법입니다. `infra/docker-compose.yml` 의 `chain` 서비스가
이 폴더의 `Dockerfile` 로 이미지를 만듭니다.

```powershell
docker compose -f infra/docker-compose.yml --profile chain up -d
docker compose -f infra/docker-compose.yml --profile chain ps    # Up (healthy) 확인
```

`chain` 은 **profile 로 묶여 있어** 그냥 `up -d` 하면 뜨지 않습니다. DB만 필요한 사람이
체인까지 받지 않게 하려는 의도이므로, `--profile chain` 을 반드시 붙이세요.

노출 포트·chainId·계정 20개는 `pnpm chain:node` 와 완전히 동일합니다.
배포 스크립트도 그대로 붙습니다.

```powershell
pnpm chain:deploy:local
```

몇 가지 알아둘 점:

- **둘 중 하나만 쓰세요.** `pnpm chain:node` 와 컨테이너는 같은 호스트 8545를 잡습니다.
- 컨테이너를 내리면(`down`) **체인이 초기화됩니다.** 상태를 볼륨에 남기지 않습니다.
  다시 띄웠다면 `pnpm chain:deploy:local` 을 다시 실행하세요.
- 이미지의 `HEALTHCHECK` 가 10초마다 `eth_chainId` 를 쏴서 `0x7a69` 인지 확인합니다.
  `ps` 에 `healthy` 로 보이면 RPC가 실제로 응답하고 있다는 뜻입니다.
- 의존성은 저장소 루트의 `pnpm-lock.yaml` 로 고정해 설치합니다. 그래서 빌드 컨텍스트가
  `contracts/` 가 아니라 **저장소 루트**입니다 (`context: ..`).
  컨테이너의 hardhat 버전이 여러분 로컬과 어긋나지 않습니다.

로컬 개발용 이미지입니다. 테스트넷·운영에 쓰라고 만든 것이 아닙니다.

## 이 패키지 안에서 쓰는 명령

```powershell
pnpm --filter contracts compile     # 컴파일 + TypeChain 타입 생성
pnpm --filter contracts test        # 테스트 (매번 새 인메모리 체인에서 실행)
pnpm --filter contracts typecheck   # 컴파일 후 tsc --noEmit
pnpm --filter contracts deploy:local # 도메인 컨트랙트 2개를 로컬 노드(8545)에 배포
pnpm --filter contracts deploy:amoy # 같은 둘을 Polygon Amoy(80002)에 배포 — 아래 "Amoy 배포"
pnpm --filter contracts export-abi  # abi/*.json 갱신 (노드 불필요)
pnpm --filter contracts clean       # artifacts/ cache/ 정리
```

배포 둘은 저장소 루트에서 `pnpm chain:deploy:local` · `pnpm chain:deploy:amoy` 로도 부릅니다.

## 도메인 컨트랙트

`PointToken` 과 `PredictionMarket` 이 도메인 컨트랙트입니다. 표면(ABI)은
[S15P21A503-151](https://ssafy.atlassian.net/browse/S15P21A503-151) 이 먼저 확정했고
— 백엔드가 그것을 기다리느라 막혀 있었습니다 — 본문은 슬라이스별로 채웠습니다.

**`-198` 로 두 컨트랙트의 본문이 전부 채워졌습니다.** 스텁이 남아 있지 않으므로
`error NotImplemented()` 와 `_stub()` 도 제거됐습니다.

| 대상 | 상태 |
|---|---|
| **`PointToken` 전체** | ✅ **구현 완료** (`-173`, 설계 근거 ADR-0005 = `-166`) |
| `PredictionMarket` 권한·의존 주소 (`token`·`admin`·`relayer`) | ✅ 구현 완료 (`-173`, `-184`) |
| `PredictionMarket.createEvent` | ✅ **구현 완료** (`-176`) |
| `PredictionMarket.isNonceUsed` (비트맵 논스) | ✅ **구현 완료** (`-183`) |
| `PredictionMarket.placeBetBatch` | ✅ **구현 완료** (`-184`) |
| `PredictionMarket.settle` · `cancel` | ✅ **구현 완료** (`-190`) |
| `PredictionMarket.claimFor` | ✅ **구현 완료** (`-195`) |
| `PredictionMarket.withdrawFor` | ✅ **구현 완료** (`-198`) |
| `PredictionMarket.previewOdds` (현재 풀 기준 팀별 배당률 조회) | ✅ **구현 완료** (`-316`) |
| `PlayerCard.mintFor` (사용자 서명 기반 발행 · CID 중복 가드) | ✅ **구현 완료** (`-700`, 설계 근거 ADR-0015 = `-699`) |
| `PlayerCard` 전송 차단 (ERC-5192) | ✅ **구현 완료** (`-701`) |
| `PlayerCard.tokenURI` (Base64 JSON 조립) | ✅ **구현 완료** (`-702`) |
| `PlayerCard` 배포 배선 (`abi/` · 배포 스크립트) | ✅ **구현 완료** (`-703`). Amoy 배포는 `-704` |

### `PlayerCard` — 로컬에만 배포돼 있습니다

카드 NFT 입니다. 설계는 [ADR-0015](../docs/adr/0015-player-card-contract.md) 가 확정했고
**구현이 세 티켓으로 갈라져 있었습니다** — `-700`(발행·서명) · `-701`(전송 차단) ·
`-702`(`tokenURI`). **셋 다 들어왔고 컨트랙트 자체는 완성됐습니다.**

- **`abi/PlayerCard.json` 과 배포 스크립트가 들어왔습니다** (`-703`). 로컬(31337)에는
  `PointToken`·`PredictionMarket` 과 함께 배포되고, `test/PlayerCard.ts` 도 이제
  커밋된 ABI 를 대조합니다. **남은 것은 `-704` Amoy 재배포뿐입니다** —
  Amoy 배포 기록에는 아직 `PlayerCard` 가 없습니다.
- **`tokenURI` 는 `data:application/json;base64,…` 를 조립해 돌려줍니다.** 메타데이터 JSON 은
  IPFS 에 없습니다(ADR-0014) — 컨트랙트가 이미지 CID 만 저장하고 JSON 은 조회 시점에
  만듭니다. 온체인 값은 `ipfs://<cid>` 뿐이고 **게이트웨이 주소를 넣지 않습니다.**
  게이트웨이 선택은 읽는 쪽(FE/BE) 몫입니다.
  > `description` 은 한국어이고 **`;charset=utf-8` 을 붙이지 않은 것이 맞습니다.**
  > `application/json` 에는 `charset` 파라미터가 정의되어 있지 않고(RFC 8259 §11),
  > JSON 은 스펙상 UTF-8 이 의무입니다(§8.1). RFC 2397 의 US-ASCII 기본값은
  > **mediatype 을 생략했을 때**의 이야기라 여기엔 해당되지 않습니다.
- **관리자가 없습니다.** 생성자 인자는 릴레이어 주소 하나뿐이고, 권한을 바꾸는 함수도
  토큰을 태우는 함수도 없습니다.
- **OpenZeppelin 을 저장소에 처음 들여온 컨트랙트입니다** (`5.6.1` 고정). `-713` 이
  `PointToken`(ERC20)·`PredictionMarket`(EIP-712·ECDSA)까지 이관해, 지금은 **셋 다 OZ** 입니다.

> ⚠️ **`hardhat.config.ts` 의 `evmVersion` 이 `cancun` 입니다.** OZ 5.6.1 이 `mcopy`
> (Cancun 명령)를 쓰기 때문입니다. 그 결과 `PointToken`·`PredictionMarket` 도 같은
> 타깃으로 컴파일되어 **Amoy 에 이미 배포된 바이트코드가 지금 소스에서 재현되지
> 않습니다.** ABI 는 그대로라 대조 테스트는 영향이 없고, 영향이 가는 곳은 탐색기
> 소스 검증(`-565`) 하나입니다 — 그 둘을 검증하려면 `paris` 를 명시해야 합니다.
> `-704` 가 셋을 재배포하면 차이가 사라집니다. 자세한 근거는 그 파일의 주석에 있습니다.

### `abi/` 와 `deployments/` 는 다른 것입니다

| 경로 | 담는 것 | 노드 필요 | 만드는 명령 |
|---|---|---|---|
| `abi/<Contract>.json` | **계약 정의.** 주소 없음 | 불필요 | `export-abi` |
| `deployments/<chainId>.json` | **배포 결과.** 주소·배포블록·배포txHash 포함 | 필요 | `deploy:local` |

백엔드는 둘 다 테스트에서만 읽습니다 (런타임에는 자기 ABI 조각만 들고 돕니다).

- `be/.../rpc-admin-tx.adapter.spec.ts` → `abi/PredictionMarket.json`
- `be/.../rpc-chain.adapter.spec.ts` → `abi/PredictionMarket.json` · `abi/PointToken.json`

**`.sol` 을 고쳤으면 `export-abi` 를 다시 돌려야 합니다.** 잊으면 `test/PointToken.ts` ·
`test/PredictionMarket.ts` · `test/PlayerCard.ts`(`-703`) 의 "ABI 가 컴파일 산출물과 같다" 가 잡습니다.

### 테스트가 두 층으로 나뉘는 이유

`test/PredictionMarket.ts` 는 **계약(ABI)** 을 지킵니다 (§1~9) — 관리자 함수 셀렉터 3개,
도메인 이벤트 8종의 `topic0`, `indexed` 배치, `stateMutability`, 커스텀 에러 셀렉터를
리터럴로 못 박습니다. 같은 파일 §10~16 이 **동작 층**입니다.

**본문이 전부 채워진 지금도 계약 층을 남겨 둔 이유**는 백엔드가 전체 ABI 를 런타임에
들고 오지 않기 때문입니다. 필요한 조각만 문자열로 손수 선언합니다
(`be/.../rpc-admin-tx.adapter.ts` 의 `ADMIN_FUNCTIONS`, `rpc-chain.adapter.ts` 의
`WATCHED_EVENTS`) — 백엔드 이미지에 `contracts/` 가 없어서입니다. 그 대가로
**"컨트랙트가 바뀌었는데 백엔드는 모르는" 상태**가 가능해집니다. 동작 테스트는 그 틈을
못 잡습니다. 컨트랙트 안에서는 전부 앞뒤가 맞으니까요. 계약 층이 그 자리를 지킵니다.

`test/PointToken.ts` 도 같은 두 층으로 되어 있습니다 (`-173`) —
권한 저장·발행·전송·소각과, 마켓이 `approve` 없이 잔액을 옮기는 경로까지 봅니다.

`stateMutability` 를 고정하는 것이 특히 중요합니다. 그것은 JSON ABI 의 일부이고,
ethers 는 `view`/`pure` 로 선언된 함수를 트랜잭션이 아니라 `eth_call` 로 보냅니다.
셀렉터가 맞아도 mutability 가 틀리면 전송이 조용히 실패합니다.
컴파일러가 `pure` 로 좁히라고 권하는 자리마다 따르지 않은 이유가 이것입니다.
`PointToken` 의 `name`·`symbol`·`decimals` 가 그런 자리입니다 — 사실상 상수를 돌려주니
컴파일러는 `pure` 를 권합니다. 그러나 앞의 둘은 실제로 **저장된 문자열을 읽고**
(OpenZeppelin ERC20 과 같은 모양), `decimals` 는 `virtual` 로 경고만 억제했습니다.
`virtual` 은 ABI 에 나타나지 않으므로 표면이 흔들리지 않습니다.

## 로컬 배포 (도메인 컨트랙트)

[S15P21A503-159](https://ssafy.atlassian.net/browse/S15P21A503-159).
`PointToken` · `PredictionMarket` · `PlayerCard`(`-703`) 를 로컬 노드에 올려 백엔드가
`CHAIN_ADAPTER=rpc` 로 전환할 수 있게 합니다.

```powershell
# 터미널 A — 노드를 띄워 둔 채로
pnpm chain:node

# 터미널 B — 배포
pnpm chain:deploy:local
```

`--network localhost` 가 아니면 스크립트가 **거부합니다.** `hardhat run` 은 네트워크를
주지 않으면 인메모리 체인에 배포하는데, chainId 가 똑같이 31337 이라 검사로 못 걸러집니다.
그대로 두면 스크립트가 끝나는 순간 사라지는 체인의 주소를 `deployments/31337.json` 에
적게 됩니다.

배포가 끝나면 출력된 값을 `be/.env` 에 넣습니다.

```dotenv
CHAIN_ADAPTER=rpc
CHAIN_RPC_URL=http://127.0.0.1:8545
CHAIN_ID=31337
CHAIN_POINT_TOKEN_ADDRESS=0x...     # 출력에서 복사
CHAIN_MARKET_ADDRESS=0x...          # 출력에서 복사
CHAIN_PLAYER_CARD_ADDRESS=0x...     # 출력에서 복사 — rpc 면 필수
CHAIN_ADMIN_PRIVATE_KEY=0x...       # Account #0 의 키
CHAIN_RELAYER_PRIVATE_KEY=0x...     # Account #1 의 키
```

> 🔴 **`CHAIN_PLAYER_CARD_ADDRESS` 는 `CHAIN_ADAPTER=rpc` 면 필수입니다.**
> `env.schema.ts:145` 에 있고 **`:728-729` 의 `refine` 이 없으면 부팅을 거부합니다**
> ([-756](https://ssafy.atlassian.net/browse/S15P21A503-756) ·
> [-761](https://ssafy.atlassian.net/browse/S15P21A503-761)).
> 위 블록이 `rpc` 이므로 **빼먹으면 서버가 뜨지 않습니다.**
> 같은 `refine` 이 이 주소가 마켓·포인트 토큰 주소와 **달라야 한다**는 것도 봅니다(`:737-744`).

개인키는 **스크립트가 출력하지 않습니다.** `pnpm chain:node` 가 시작할 때 20개 계정의
주소와 개인키를 순서대로 찍으므로 그쪽에서 복사합니다. 배포 스크립트까지 키를 찍으면
그 값을 테스트넷에 그대로 붙이는 사고가 쉬워집니다 — 로컬 하드햇 키는 **전 세계가 아는
고정값**입니다.

`env.schema.ts` 가 admin 과 relayer 를 **서로 다른 계정**으로 요구하므로 #0·#1 을 각각 씁니다.

### 노드를 리셋했으면 백엔드 DB 도 리셋하세요

로컬 체인은 메모리에만 있어서 노드를 끄면 블록·상태가 전부 사라지고 계정 nonce 도
0 으로 돌아갑니다. **주소는 배포 순서로만 정해지므로 같은 순서로 다시 배포하면
같은 주소가 재현됩니다** — 그래서 `.env` 를 매번 고칠 필요는 없습니다.

문제는 반대쪽입니다. **인덱서의 진행 위치는 Postgres 에 남습니다**
(`indexer_cursors.lastProcessedBlock`). 체인만 0 으로 돌아가면 인덱서는
"501 부터 읽으면 된다" 고 믿는데 새 체인은 블록 3 입니다. 그 사이 블록을 영영 못 읽습니다.
배포 txHash 까지 재현되므로 `chain_events` 의 유일 제약과도 충돌합니다.

```powershell
docker compose -f infra/docker-compose.yml down -v   # -v 로 DB 볼륨까지 지운다
pnpm infra:up
pnpm migrate
```

근거와 근본 해결 후보는
[`docs/result/blockchain/S15P21A503-159-local-deploy-script.md`](../docs/result/blockchain/S15P21A503-159-local-deploy-script.md) §5-4 에 있습니다.

### 권한 연결 — 배포 순서가 정해져 있습니다

[S15P21A503-173](https://ssafy.atlassian.net/browse/S15P21A503-173) 이 채웠습니다.
스크립트가 세 단계를 순서대로 실행합니다.

```text
① PointToken 배포            constructor(minter)                  민터 = 관리자 계정
② PredictionMarket 배포       constructor(token, admin, relayer)
③ token.setMarket(마켓주소)    민터만 · 1회만 — 이후 되돌릴 수 없습니다
④ PlayerCard 배포             constructor(relayer)                 연결 단계가 없습니다
```

**④ 는 앞의 셋과 얽히지 않습니다** (`-703`). 토큰·마켓 어느 쪽도 참조하지 않고 참조당하지도
않습니다 — 발행 비용(마일리지) 차감을 백엔드가 DB 에서 끝내기 때문입니다(ADR-0015 결정 7).
그래서 연결(`setMarket` 같은 것)이 필요 없고, 순서상 뒤에 두는 이유는 하나뿐입니다:
**①②③ 이 굳어 있어야 `PointToken`·`PredictionMarket` 주소가 재현됩니다.**

> 🔴 **`PlayerCard` 에는 관리자가 없습니다.** 생성자 인자는 **릴레이어 하나뿐**이고
> (ADR-0015 결정 6), 권한을 바꾸는 함수도 토큰을 태우는 함수도 없습니다. 그래서 배포 시
> 주입할 주소도 하나입니다 — 기존 릴레이어를 그대로 재사용하므로 **새 지갑도 새 키도
> 늘지 않습니다**(ADR-0015 §근거 4).

**왜 ③ 이 따로 필요한가.** 두 컨트랙트는 서로의 주소를 알아야 하는데, 토큰을 배포하는
시점에 마켓이 아직 존재하지 않습니다. 반대 방향(마켓 → 토큰)은 ② 시점에 토큰이 이미
있으므로 `constructor` + `immutable` 로 끝납니다. 그래서 **방향은 둘인데 setter 는 하나**입니다.
`setMarket` 은 `_market` 이 비어 있을 때만 통과하므로(`MarketAlreadySet`) 한 번 정하면
바뀌지 않습니다. 근거는 [ADR-0005](../docs/adr/0005-closed-point-token.md).

연결이 끝나면 스크립트가 여섯 값을 **실제로 읽어 기대값과 대조**하고, 하나라도 다르면
배포를 실패시킵니다 (`decimals !== 0` 을 실패로 치는 것과 같은 판단입니다).

```text
[deploy-local] ── 온체인 권한 (읽어서 대조 완료) ──
[deploy-local]   PointToken.market()        = 0xe7f1…0512   ← 마켓 주소
[deploy-local]   PointToken.minter()        = 0xf39F…2266   ← Account #0 (관리자)
[deploy-local]   PredictionMarket.token()   = 0x5FbD…0aa3
[deploy-local]   PredictionMarket.admin()   = 0xf39F…2266
[deploy-local]   PredictionMarket.relayer() = 0x70997…79C8   ← Account #1
[deploy-local]   PlayerCard.relayer()       = 0x70997…79C8   ← 마켓과 같은 릴레이어
```

**민터 전용 계정은 없습니다.** `mint` 는 관리자 키로 보냅니다 (ADR-0005 §근거 4).
`env.schema.ts` 가 요구하는 키도 관리자·릴레이어 둘뿐입니다.

### 사용자 간 포인트 전송은 막혀 있습니다

포인트를 옮길 수 있는 주소는 **마켓뿐**입니다. `transfer` · `transferFrom` 은
마켓이 아닌 호출자를 `NotMarket` 으로 거부하고, `approve` 는 항상 `TransfersDisabled` 입니다.

| 흐름 | 부르는 주소 | 함수 |
|---|---|---|
| 충전 | 관리자(= 민터) | `mint` |
| 베팅 예치 | 마켓 | `transferFrom` |
| 배당·환불 | 마켓 | `transfer` |
| 인출 | 마켓 | `burnFrom` |
| **사용자 간 송금** | — | **없습니다** |

세 함수를 함께 막은 이유는 우회로입니다 — `transfer` 만 막아도
`approve` → 제3자 `transferFrom` 으로 같은 이전이 성립합니다. 그리고 **차단은 컨트랙트에서만
가능합니다.** 사용자는 자기 지갑으로 노드에 직접 트랜잭션을 보낼 수 있어서, 백엔드나 화면에서
막는 것은 효과가 없습니다.

표면(`approve`·`allowance`)은 그대로 남깁니다 — 지갑·탐색기가 이 토큰을 ERC20 으로
인식해야 합니다. `allowance()` 는 항상 0 이고, 이제 실제로도 0 입니다.

rpc 어댑터로 전환한 뒤 두 컨트랙트에서 무엇을 검증할 수 있는지입니다.
`-198` 로 양쪽 다 실제 노드 위에서 끝까지 돌려 볼 수 있게 됐습니다.

| | `PointToken` | `PredictionMarket` |
|---|---|---|
| 쓰기 함수 | **동작합니다** — `mint`(민터) · `transfer`·`transferFrom`·`burnFrom`(마켓) | **동작합니다** — 관리자 3개(`createEvent`·`settle`·`cancel`) · 릴레이어 3개(`placeBetBatch`·`claimFor`·`withdrawFor`) |
| 권한 검사 | **동작합니다** — `NotMinter` · `NotMarket` · `TransfersDisabled` | **동작합니다** — `NotAdmin` · `NotRelayer`, 그리고 릴레이어 경로는 항목별 EIP-712 서명까지 봅니다 |
| 이벤트 | **방출합니다** — `Transfer`(발행은 `from=0x0`, 소각은 `to=0x0`) | **방출합니다** — 8종 전부 |
| 정산·배당 산식 | 해당 없음 | `-190`(집계·수수료) · `-195`(지급) |

## Amoy 배포 (Polygon 테스트넷, chainId 80002)

[S15P21A503-366](https://ssafy.atlassian.net/browse/S15P21A503-366). 공개 테스트넷은
**Polygon Amoy 하나로 확정**됐습니다 ([ADR-0019](../docs/adr/0019-public-testnet-amoy.md)).
통합 검증·시연용이고, **일상 개발은 위의 로컬(31337)을 씁니다.**

### 로컬 배포와 결정적으로 다른 점

> 🔴 **Amoy 는 되돌릴 수 없습니다.** 노드를 껐다 켜서 초기화하는 수단이 없고,
> `PointToken.setMarket` 은 **1회성**이라 마켓만 따로 다시 올릴 수 없습니다.
> 마켓을 새로 배포하려면 토큰까지 새로 깔아야 하고, 그러면 **모든 사용자 잔액이 0 이 됩니다.**
> 로컬에서 "다시 배포하면 됩니다" 로 넘어가던 실수가 여기서는 넘어가지 않습니다.

### 준비 — `contracts/.env`

`.env.example` 을 복사해 채웁니다. 값마다 주의사항이 그 파일에 적혀 있으니 **먼저 읽으세요.**

```dotenv
AMOY_RPC_URL=https://polygon-amoy-bor-rpc.publicnode.com  # -366 배포가 통과한 호스트

AMOY_DEV_PRIVATE_KEY=           # dev  관리자(= 민터). 0x 없이 64자리
AMOY_DEV_RELAYER_PRIVATE_KEY=   # dev  릴레이어
AMOY_PROD_PRIVATE_KEY=          # prod 관리자(= 민터)
AMOY_PROD_RELAYER_PRIVATE_KEY=  # prod 릴레이어
```

> 🔴 **키가 넷인 것은 dev·prod 가 같은 Amoy 체인에 서로 다른 컨트랙트를 올리기 때문입니다**
> ([S15P21A503-704](https://ssafy.atlassian.net/browse/S15P21A503-704)).
> 어느 쌍을 쓸지는 `DEPLOY_ENV` 가 고르고, 배포하려는 환경의 두 줄만 채우면 됩니다.

- 🔴 **한 쌍 안의 두 키는 서로 다른 계정이어야 합니다.** 백엔드 `env.schema.ts` 가 그것을 검증하므로,
  같은 계정으로 배포하면 그 주소를 `be/.env` 에 넣는 순간 부팅이 실패합니다.
  근본 이유는 논스 경합입니다 — `AdminTxPort` 와 `RelayerTxPort` 가 서로를 모른 채
  트랜잭션을 보내므로 같은 계정이면 한쪽이 `NONCE_CONFLICT` 로 떨어집니다.
- ⚠️ **테스트넷 전용 지갑을 새로 만드세요.** 이 키가 곧 배포된 컨트랙트의
  admin · minter · relayer 권한입니다.
- 🔴 **환경 사이에서도 겹치면 안 됩니다.** 두 백엔드가 같은 키를 쓰면 같은 논스 경합이
  생기는데, `env.schema.ts` 는 **한 프로세스 안의 두 키만** 비교하므로 이 어긋남은
  부팅에서 걸리지 않습니다. 지금까지 dev 가 `CHAIN_ADAPTER=mock` 으로 묶여 있던 이유가
  이것입니다 (`infra/CI-CD.md` §11).
- **네 계정 모두** 가스(POL)가 필요합니다. 릴레이어가 사용자 베팅을 대납하므로 오히려 더 씁니다.
  faucet 목록과 실측 가스량은 `.env.example` 에 있습니다.

### 배포 — 환경마다 한 번씩, 모두 두 번

```powershell
$env:DEPLOY_ENV='dev';  pnpm chain:deploy:amoy
$env:DEPLOY_ENV='prod'; pnpm chain:deploy:amoy
```

🔴 **`DEPLOY_ENV` 없이는 실행되지 않습니다.** 한 번의 실행은 한 환경만 올립니다.
그 값이 ① 어느 키 쌍으로 배포할지와 ② 어느 파일에 기록할지를 함께 정합니다.

로컬과 달리 노드를 띄울 필요가 없습니다. 스크립트는 `--network amoy` 가 아니면 거부합니다.
`PointToken` → `PredictionMarket` → `setMarket` → `PlayerCard` 순서로 올린 뒤 **여섯 값**
(`market`·`minter`·`token`·`admin`·`relayer`·`PlayerCard.relayer`)을 **실제로 읽어**
기대값과 비교하고, 하나라도 다르면 배포를 실패시킵니다.

결과는 `deployments/80002.dev.json` · `deployments/80002.prod.json` 에 **따로** 기록됩니다.
**두 파일 모두 커밋합니다.**

> 🔴 **기록을 나눈 이유.** 파일명이 chainId 하나로 정해지면 dev·prod 가 둘 다 80002 라
> 두 번째 배포가 첫 번째 기록을 말없이 덮어씁니다. 덮어쓴 뒤에는 **어느 주소가 어느 환경
> 것인지 파일만 봐서 복구할 수 없습니다.**
>
> ⚠️ **아직 실행하지 않았습니다.** `-703` 은 스크립트만 넣었고, Amoy 배포 실행은
> [S15P21A503-704](https://ssafy.atlassian.net/browse/S15P21A503-704) 입니다.
> 선행 조건(`-606` 결정 → [ADR-0018](../docs/adr/0018-redeploy-full-reset.md), `-713` OZ
> 이관)은 모두 끝났고 **실행만 남았습니다.** 그래서 지금 배포 기록에는 `PlayerCard` 가
> 없습니다.

### 백엔드 연결

스크립트가 `be/.env` 에 넣을 값을 그대로 찍습니다. 로컬과 다른 항목이 하나 있습니다.

```dotenv
CHAIN_ADAPTER=rpc
CHAIN_RPC_URL=...                 # AMOY_RPC_URL 과 같은 값
CHAIN_ID=80002
CHAIN_POINT_TOKEN_ADDRESS=0x...
CHAIN_MARKET_ADDRESS=0x...
CHAIN_PLAYER_CARD_ADDRESS=0x...   # 백엔드가 아직 읽지 않습니다 (S15P21A503-756)
INDEXER_START_BLOCK=...           # ← 로컬 안내에는 없는 값. 반드시 넣으세요
CHAIN_ADMIN_PRIVATE_KEY=0x...     # 주소로 대조하세요 — 바꿔 넣으면 권한이 어긋납니다
CHAIN_RELAYER_PRIVATE_KEY=0x...
```

> 🔴 **넣는 파일은 `be/.env` 가 아니라 EC2 의 `/etc/pred-block/<환경>.env` 입니다.**
> `dev` 배포분은 `dev.env` 에, `prod` 배포분은 `prod.env` 에 들어갑니다. 반대쪽 파일의
> 주소를 베끼면 남의 환경 컨트랙트를 바라보는데, 주소 형식이 멀쩡해서 **부팅은 성공합니다.**
>
> 🔴 **`INDEXER_START_BLOCK` 을 빠뜨리면 인덱서가 블록 1 부터 훑습니다.** 약 78시간을
> 헛돌다가 공개 RPC 에 차단당하는데, **에러도 로그도 나지 않습니다**
> ([S15P21A503-368](https://ssafy.atlassian.net/browse/S15P21A503-368)).
> 로컬(31337)은 블록이 몇 개 없어 이 실수가 드러나지 않습니다.

### 아직 안 되어 있는 것

**블록 탐색기에서 소스를 읽을 수 없습니다.** `hardhat.config.ts` 에 `etherscan` 설정이
없어 `verify` 를 돌릴 수 없습니다. `.env.example` 의 `ETHERSCAN_API_KEY` 는 지금 채워도
읽는 코드가 없습니다. 별도 티켓
([S15P21A503-565](https://ssafy.atlassian.net/browse/S15P21A503-565))입니다.

## 배포 산출물 (`deployments/<chainId>.json`)

`pnpm chain:deploy:local` 이 끝나면 `contracts/deployments/31337.json` 이 생기거나
갱신됩니다. **이 파일은 커밋합니다.** 백엔드 테스트가 여기서 주소·ABI·스캔 시작 블록을
읽기 때문입니다.

```jsonc
{
  "chainId": 31337,
  "network": "localhost",
  "deployedAt": "2026-09-02T01:56:22.335Z",
  "contracts": {
    "PointToken": {
      "address": "0x5FbDB2315678afecb367f032d93F642f64180aa3",
      "deploymentBlock": 1,          // 인덱서는 이 블록부터 스캔하면 된다
      "deploymentTxHash": "0xaeb7…",
      "abi": [ /* … */ ]
    },
    "PredictionMarket": { /* … */ },
    "PlayerCard": { /* … */ }      // -703 부터. -704 로 Amoy 에도 올라갔다 (dev·prod 둘 다)
  }
}
```

> 파일명은 접속한 체인의 chainId 로 정해집니다. 로컬(31337)이면 `31337.json` 입니다.
> **Amoy 는 거기에 환경 이름이 하나 더 붙습니다** — `80002.dev.json` · `80002.prod.json`
> ([S15P21A503-704](https://ssafy.atlassian.net/browse/S15P21A503-704)). dev·prod 가 같은
> chainId 라 이름을 나누지 않으면 나중 배포가 앞선 기록을 덮어쓰기 때문입니다.
> 환경이 하나뿐인 로컬에는 이 접미사가 붙지 않습니다.

`hardhat node` 를 껐다 켜면 체인이 초기화되어 **주소는 같아도 배포는 사라집니다.**
노드를 다시 띄웠다면 `pnpm chain:deploy:local` 을 다시 실행하세요.

## 디렉터리

| 경로 | 설명 | git |
|---|---|---|
| `contracts/` | `.sol` 소스 | 커밋 |
| `test/` | 테스트 | 커밋 |
| `scripts/` | 배포·운영 스크립트 | 커밋 |
| `abi/` | 도메인 컨트랙트의 ABI (백엔드 테스트가 대조) | **커밋** |
| `deployments/` | 배포된 주소·ABI·배포 블록 (백엔드가 읽음) | **커밋** |
| `hardhat.config.ts` | Hardhat 설정 | 커밋 |
| `artifacts/` | 컴파일 산출물(ABI·bytecode) | 무시 |
| `cache/` | 컴파일 캐시 | 무시 |
| `typechain-types/` | 컴파일 시 생성되는 TS 타입 | 무시 |

> `contracts/contracts/` 로 한 겹 더 들어가는 구조는 Hardhat 기본 레이아웃입니다.
> 바깥 `contracts/` 는 pnpm 워크스페이스 패키지, 안쪽 `contracts/` 는 `.sol` 소스 폴더입니다.

## 테스트 픽스처 공유

정산·미리보기 산식 테스트는 `packages/test-vectors` 의 픽스처를 백엔드와 공유한다. (규칙 1)

**EIP-712 서명 규약도 같은 폴더를 거친다** (`eip712/`, S15P21A503-558). 도메인 2종·타입 4종과
거절 사유 번호는 `packages/shared` 가 원천이고, `packages/test-vectors/eip712/*.json` 이
그것을 옮겨 적은 거울이며, `test/PredictionMarket.ts` · `test/PlayerCard.ts` 가 그 거울로
서명해 `.sol` 의 typehash 에 넣어 본다.

| 거울 | 도메인 | 타입 | 읽는 테스트 |
|---|---|---|---|
| `signing.json` | `PredictionMarket` | `Bet` · `Claim` · `Withdraw` | `test/PredictionMarket.ts` |
| `player-card-signing.json` | `PlayerCard` | `MintCard` | `test/PlayerCard.ts` (`-700`) |

**테스트 안에 도메인·타입·사유 번호를 리터럴로 다시 적지 않는다** — 적는 순간
`packages/shared` 가 혼자 바뀌어도 이 테스트는 초록인 채로 실서비스 서명만 깨진다.
자세한 것은 [`packages/test-vectors/README.md`](../packages/test-vectors/README.md) 의
"거울" 절을 읽어라.

## 참고

`contracts/` 에는 **비즈니스 로직이 도는 컨트랙트만** 둡니다. 툴체인 확인용 `Ping` 과
백엔드 인덱서 검증용 `DemoEmitter` 는
[S15P21A503-307](https://ssafy.atlassian.net/browse/S15P21A503-307) 에서 제거했습니다.
도메인 컨트랙트 본문이 전부 채워지고(`-198`) 인덱서가 실제 도메인 이벤트를 보게 되면서
역할이 끝났기 때문입니다.

# S15P21A503-704 결과 — 전체 컨트랙트 Amoy dev·prod 분리 재배포

| | |
|---|---|
| **티켓** | [S15P21A503-704](https://ssafy.atlassian.net/browse/S15P21A503-704) [블록체인] 전체 컨트랙트 Amoy dev·prod 분리 재배포 |
| **브랜치** | `chore/S15P21A503-704-amoy-dev-prod-redeploy` |
| **계획서** | [`docs/plan/blockchain/S15P21A503-704-amoy-dev-prod-redeploy.md`](../../plan/blockchain/S15P21A503-704-amoy-dev-prod-redeploy.md) |
| **인계 문서** | [`S15P21A503-704-infra-handoff.md`](./S15P21A503-704-infra-handoff.md) ← 인프라 담당자에게 전달함 |
| **방침** | [ADR-0018](../../adr/0018-redeploy-full-reset.md) |
| **날짜** | 2026-09-18 |

**한 줄 결과.** `PointToken` · `PredictionMarket` · `PlayerCard` 를 Polygon Amoy 에 **dev용·prod용으로 각각 배포**하고, 배포 기록을 환경별로 나눠 서로 덮어쓰지 않게 했다. 저장소에서 끝나는 완료 기준 4개는 채웠고, **서버·DB 쪽 3개는 인프라 작업 대기 중**이다.

---

## §0 개념 정리

처음 보는 사람이 이 문서를 읽으려면 네 가지를 먼저 알아야 한다.

| 말 | 뜻 |
|---|---|
| **Amoy** | Polygon 의 테스트넷. chainId 가 **80002** 이다. 여기 올라간 포인트는 현금 가치가 없다 |
| **dev · prod** | 같은 EC2 위에서 도는 **두 개의 백엔드 인스턴스**. 지금까지는 **같은 컨트랙트를 공유**했다. 이번에 나눴다 |
| **`setMarket` 1회성** | `PointToken` 이 *"내 잔액을 옮길 수 있는 컨트랙트"* 를 **딱 한 번만** 정할 수 있다. 그래서 마켓을 새로 올리려면 토큰도 새로 올려야 하고, **그 순간 모든 잔액이 0 이 된다** |
| **ABI 드리프트** | `.sol` 을 고쳤는데 배포는 안 한 구간. 배포 기록 안의 ABI 사본이 커밋된 ABI 보다 뒤처진다 |

**이 티켓의 본질은 "배포"가 아니라 "환경 분리"다.** 컨트랙트 코드는 한 줄도 바뀌지 않았다.

---

## §1 왜 필요했나

### 1-1. 소스가 배포분보다 네 덩어리 앞서 있었다

| 티켓 | 소스에 들어간 것 | 배포됐나 |
|---|---|---|
| [-557](https://ssafy.atlassian.net/browse/S15P21A503-557) | `sweepRake` · 무승부 정산 | ⛔ |
| [-707](https://ssafy.atlassian.net/browse/S15P21A503-707) | `previewOddsMany` | ⛔ |
| [-713](https://ssafy.atlassian.net/browse/S15P21A503-713) | OpenZeppelin 이관 | ⛔ |
| [-699~703](https://ssafy.atlassian.net/browse/S15P21A503-699) | `PlayerCard` 컨트랙트 자체 | ⛔ 한 번도 |

### 1-2. dev 가 `mock` 에 묶여 있었다

`infra/CI-CD.md` §11-2 의 운영 규칙은 **prod 만 `rpc`, dev 는 `mock`** 이었다. 이유는 §11-1 에
있다 — 두 환경이 **같은 관리자·릴레이어 키를 공유**해서, 둘 다 `rpc` 로 올리면 서로를 모른 채
같은 논스를 집어 한쪽이 `NONCE_CONFLICT` 로 떨어진다. 코드에 막는 장치가 없고 실패가 조용하다.

**이 티켓이 계정과 컨트랙트를 나누면서 그 충돌 원인 자체가 사라졌다.**

### 1-3. 기록 파일 하나로는 두 배포를 담을 수 없었다

`recordDeployment()` 의 출력 경로가 `deployments/<chainId>.json` 하나였다. dev·prod 둘 다
chainId 80002 이므로 **두 번째 배포가 첫 번째 기록을 말없이 덮어쓴다.** 덮어쓴 뒤에는 어느
주소가 어느 환경 것인지 파일만 봐서는 복구할 수 없다.

---

## §2 구조 — 무엇이 어디에 생겼나

```text
contracts/
├── .env.example                     (수정) 키 2개 → 4개, DEPLOY_ENV 안내
├── hardhat.config.ts                (수정) DEPLOY_ENV 로 amoy 계정 선택
├── README.md                        (수정) 배포 절차 2회, 기록 파일 분리
├── deployments/
│   ├── 31337.json                   (그대로) 로컬 — 접미사 없음
│   ├── 80002.json                   (삭제)  옛 배포 기록
│   ├── 80002.dev.json               (신규)  dev 배포 기록
│   └── 80002.prod.json              (신규)  prod 배포 기록
├── scripts/
│   ├── deploy-amoy.ts               (수정) DEPLOY_ENV 필수화 · 환경별 키 검사
│   └── lib/
│       ├── deploy-common.ts         (수정) recordDeployment 에 label 인자
│       └── deploy-env.ts            (신규) DEPLOY_ENV ↔ 키 이름 표 (단일 출처)
└── test/deployments.ts              (수정) ACCEPTED_DRIFT 비움

be/
└── .env.example                     (수정) PlayerCard 주소 · 환경별 treasury 안내
```

### 2-1. 배포 기록이 갈라지는 규칙

```text
deploy-local.ts   label 없음       →  deployments/31337.json        (전과 같다)
deploy-amoy.ts    label='dev'      →  deployments/80002.dev.json
deploy-amoy.ts    label='prod'     →  deployments/80002.prod.json
```

로컬은 환경이 하나뿐이라 접미사를 붙이지 않는다. **`deploy-local.ts` 는 한 글자도 바뀌지 않았다.**

### 2-2. 키가 갈라지는 규칙

```text
DEPLOY_ENV=dev   →  AMOY_DEV_PRIVATE_KEY   ·  AMOY_DEV_RELAYER_PRIVATE_KEY
DEPLOY_ENV=prod  →  AMOY_PROD_PRIVATE_KEY  ·  AMOY_PROD_RELAYER_PRIVATE_KEY
```

이 표는 **`scripts/lib/deploy-env.ts` 에 한 벌만** 있고, 계정을 고르는 쪽(`hardhat.config.ts`)과
비었는지 검사하는 쪽(`deploy-amoy.ts`)이 **같은 표를 읽는다.**

### 2-3. 계정은 6개다 — 그중 배포 키가 4개

작업 중 나온 질문이다. 관리자·릴레이어 말고 **수수료 수령 지갑**이 환경마다 하나씩 더 있다.

| | 관리자 · 릴레이어 | 수수료 수령 |
|---|---|---|
| 넣는 것 | **개인키** | **주소만** |
| 가스(POL) | 필요 | 불필요 — 받기만 한다 |
| 배포 시점에 | 필요 (constructor 인자) | **불필요** — `sweepRake(to)` 의 호출 인자다 |
| 어느 파일에 | `contracts/.env` | `/etc/pred-block/<환경>.env` |

그래서 `contracts/.env` 의 키는 4개이고, faucet 도 4회다.

---

## §3 코드 — 파일별로 무엇을 왜

### 3-1. `contracts/scripts/lib/deploy-env.ts` (신규, 50줄)

`DEPLOY_ENV` 값과 환경별 키 이름을 담은 표 하나, 그리고 그 값을 읽는 함수 하나뿐이다.

**왜 파일을 따로 뺐나.** 같은 표를 `hardhat.config.ts` 와 `deploy-amoy.ts` 가 **둘 다** 읽어야
한다. 양쪽에 베껴 두면 한쪽만 고쳐지는 순간 *"검사에는 통과했는데 계정이 안 들어간다"* 가
된다 — 이 저장소가 이미 겪은 실패다 (감사 `SCR-01`, `-563` 이 공통부를 모은 이유).

**`hardhat` 을 import 하지 않는다.** `hardhat.config.ts` 가 이 파일을 읽으므로, hardhat
런타임을 끌어오면 설정이 자기 자신을 기다리게 된다.

**`readDeployEnv()` 는 값이 없어도 던지지 않는다.** `undefined` 를 돌려준다. 던지면
`hardhat.config.ts` 로드 자체가 실패해 **Amoy 와 무관한 로컬 작업까지 전부 막힌다.**
값이 필요한 쪽(`deploy-amoy.ts`)이 자기 자리에서 확인한다.

### 3-2. `contracts/scripts/deploy-amoy.ts`

`requireDeployEnv()` 를 새로 두어 네트워크 검사 **직후**, 프로바이더에 닿기 **전에** 멈춘다.

값이 없으면 원래는 `resolveContext()` 가 *"배포 계정이 둘 필요합니다"* 로 떨어졌다.
**원인과 다른 곳을 가리키는 말이다** — 키는 채워져 있는데 고를 환경이 없는 것이다.

`requireAmoyEnv(deployEnv)` 는 **이번 환경의 키만** 본다. dev 를 올리는 사람에게 prod 키를
채우라고 하면 필요 없는 지갑을 만들게 된다.

### 3-3. `contracts/scripts/lib/deploy-common.ts`

`recordDeployment(ctx, set, label?)` — 선택 인자 하나가 늘었다. 있으면 파일명이
`<chainId>.<label>.json` 이 된다. `deploy-local.ts` 는 인자를 주지 않으므로 **동작이 같다.**

`printBackendEnv()` 의 `CHAIN_PLAYER_CARD_ADDRESS` 경고 문구도 고쳤다. *"`-704` 에서 사용"*
이라고 적혀 있었는데, `-704` 는 값을 `.env` 에 **넣는 데까지**이고 스키마 키를 만들어 실제로
읽는 것은 [`-756`](https://ssafy.atlassian.net/browse/S15P21A503-756) 이다.

### 3-4. `contracts/hardhat.config.ts`

`amoy.accounts` 를 `DEPLOY_ENV` 로 고른다. 값이 없으면 **빈 배열**이고 던지지 않는다 (3-1 과 같은 이유).

### 3-5. `contracts/test/deployments.ts`

`ACCEPTED_DRIFT` 를 비웠다. 그 선언이 기다리던 재배포가 실제로 일어났다.

> 🔴 이 선언은 **스스로 만료되게** 설계돼 있다 (`-557`). 선언해 둔 네트워크가 실제로는
> 최신이면 *"이 표를 지우라"* 며 실패한다. 재배포 후 지우지 않았다면 테스트가 빨개졌을 것이다.

---

## §4 배포 결과

| | dev | prod |
|---|---|---|
| `PointToken` | `0xa8ca522f4e4D17adA77084F5a007d2E9d01Affc9` | `0x1F97EeB0710fCAc2BFC8bB9b11e4dD2B85BD5a43` |
| `PredictionMarket` | `0x320a9be1EDCe06db54c62655FF7d73a8C40265f4` | `0x5738B08408DE16eA491A5810F470b7bDfA87bE24` |
| `PlayerCard` | `0xE5270b15217e0d5E6D9e41060644945cD53C8989` | `0x1035AA5e45fC6A85BFaA9aCF1a02E1044Fabe399` |
| `INDEXER_START_BLOCK` | 47882847 | 47882880 |
| 관리자(= 민터) | `0xcA275A44DA0E129632Aa0C8916575503C4661606` | `0x4e3963B989c6dB52545A0682843da112554047f5` |
| 릴레이어 | `0x3f75668c8bce20C21C0a43B393b08010C1D6D915` | `0xF9F69185b79D82eb59D7c086163d14B655749C75` |
| 수수료 수령 | `0x7aa17Db2361C1523276aFb80De6c432F022dF45e` | `0x8bE3B39A779eeF46B299fa39E00E5e8F433b84cc` |

**옛 prod 배포분** (`PointToken 0x06413d17…` · `PredictionMarket 0x86B21106…`, 배포 블록 47108374)은
이제 쓰이지 않는다. 주소는 git 이력의 `deployments/80002.json` 에 남는다.

---

## §5 검증 결과

실제로 돌린 것만 적는다.

| 검증 | 명령 | 결과 |
|---|---|---|
| 타입 | `pnpm --filter contracts exec tsc --noEmit` | 통과 |
| `DEPLOY_ENV` 누락 방어 | `hardhat run scripts/deploy-amoy.ts --network amoy` (값 없이) | **체인에 닿기 전에** 안내와 함께 실패 |
| 환경별 키 검사 | 같은 명령, `DEPLOY_ENV=dev` · 키 없음 | `AMOY_DEV_*` **둘만** 지목하고 실패 |
| 로컬 회귀 | `pnpm chain:node` → `pnpm chain:deploy:local` | `31337.json` 이 **같은 경로·모양**으로 갱신 (`deployedAt` 한 줄만 변경 → 되돌림) |
| 키 형식·중복 | 6개 지갑 파생 주소 대조 | 전부 64자리 · **서로 겹치지 않음** |
| 가스 잔액 | 배포 전 4계정 조회 | 전부 충분 (dev 34/94 · prod 10/10 POL) |
| **dev 배포** | `DEPLOY_ENV=dev pnpm chain:deploy:amoy` | 성공 · `setMarket` 완료 · **여섯 값 읽기 대조 통과** |
| **prod 배포** | `DEPLOY_ENV=prod pnpm chain:deploy:amoy` | 성공 · 동일 |
| 주소 중복 | 두 기록의 6개 주소 비교 | **6/6 서로 다름** |
| **테스트 발행 dev** | 릴레이어로 `mintFor` | tx `0x051aa65b…` · 블록 47883970 · tokenId 1 |
| **테스트 발행 prod** | 릴레이어로 `mintFor` | tx `0x8cfbf918…` · 블록 47883976 · tokenId 1 |
| `tokenURI` | 두 토큰 디코딩 | `data:application/json;base64,…` 277자 → JSON 정상 |
| 카드 이미지 | IPFS 게이트웨이 조회 | **200 · image/jpeg · 119,762 bytes — 실제로 뜬다** |
| 전송 차단 | `locked(1)` | 양쪽 `true` (ERC-5192) |
| **ABI 드리프트** | `hardhat test test/deployments.ts` | **11 passing · 면제 선언 없이 초록** |
| 린트 | `pnpm lint` | 통과 (be · fe · packages/shared) |
| 타입체크 | `pnpm typecheck` | 통과 (be · fe · contracts · packages/shared) |

### 5-1. 테스트 발행 상세

`mintFor` 는 **릴레이어가 직접 호출**한다. 백엔드·DB·인덱서가 필요 없다.

- 카드 주인은 **일회용 테스트 지갑**을 만들어 썼다 (가스는 릴레이어가 대납)
- EIP-712 `MintCard(address owner,string cid,uint256 nonce,uint64 deadline)` 서명
- `cid` 는 `contracts/test/PlayerCard.ts:63` 의 샘플. **사람 사진이 아니라 인형 사진**임을
  실제로 내려받아 확인했다 (티켓의 주의사항)
- 방출된 이벤트: `Transfer` · `Locked` · `CardMinted` — 발행 즉시 잠긴다

디코딩된 메타데이터(양쪽 동일):

```json
{
  "name": "PlayerCard #1",
  "description": "KBO 예측 플랫폼에서 발행한 전송 불가 카드입니다.",
  "image": "ipfs://bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi"
}
```

> ⚠️ 게이트웨이마다 결과가 달랐다. `gateway.pinata.cloud` 는 200 이지만 `ipfs.io` 는 429,
> `cloudflare-ipfs.com` 은 DNS 실패였다. **이미지가 안 보이면 게이트웨이를 바꿔 본다.**

### 5-2. 린트·타입체크

MR 직전에 각각 한 번 실행했다. 결과는 아래 §8 에 적는다.

---

## §6 아직 안 끝난 것 — 인프라 대기

**완료 기준 7개 중 4개를 채웠다. 3개는 서버·DB 작업이라 인프라 담당자에게 넘겼다.**

| 완료 기준 | 상태 | 누가 |
|---|---|---|
| 1. dev·prod 배포 + 기록 분리 | ✅ | 끝 |
| 2. `setMarket` + 배포 직후 읽기 검증 | ✅ | 끝 |
| 3. `.env` 반영 · dev·prod 모두 `rpc` | ⏳ **대기** | 인프라 |
| 4. `indexer_cursors` 시드 | ⏳ **대기** | 인프라 |
| 5. DB 전면 초기화 | ⏳ **대기** | 인프라 |
| 6. 테스트 발행 + `tokenURI` | ✅ | 끝 |
| 7. ABI 드리프트 테스트 초록 | ✅ | 끝 |

넘긴 것: 인계 문서 + `be/.env.dev` + `be/.env.prod` (둘 다 gitignore 대상, 커밋되지 않음).

🔴 **인프라 확인 전에는 티켓을 `완료` 로 옮기지 않는다.**

---

## §7 남은 위험 · 인계 사항

### 7-1. 이번 변경으로 낡아진 문서 (인프라 파트 영역 — 손대지 않음)

| 위치 | 무엇이 틀리게 되는가 |
|---|---|
| `infra/CI-CD.md` §11-2 | *"dev = `mock`"* 운영 규칙 표 — dev 가 `rpc` 가 된다 |
| `infra/CI-CD.md` §11-1 | *"dev·prod 가 같은 키를 공유"* 전제 — 사라졌다 |
| `infra/CI-CD.md` §11-6 | *"dev 를 `rpc` 로 올리면 prod 관리자 작업을 멈춰야 한다"* — 무효 |
| `infra/PROD-SETUP.md` §2 표 | 개인키 두 개가 *"dev 와 같다 🔴 예외"* — **이 티켓이 그 예외를 없앴다** |
| `infra/CI-CD.md:603` · `infra/PROD-SETUP.md:149·160·247` | `deployments/80002.json` 링크 — 파일이 갈라졌다 |

### 7-2. `-756` 착수 전에 확인할 것

**지금 상태로 `-756` 을 구현하면 얻는 게 없다.** `-714` 가 ERC-721 `Transfer` 로그를
**건너뛰도록** 만들어 뒀다 (`be/src/clients/chain/adapters/rpc-chain.adapter.ts:379-384` 의
`continue`). ERC-20 과 `topic0` 가 같아 디코딩이 터지는 것을 막는 조치였다.

그래서 `PlayerCard` 를 감시 주소에 넣으면 **`eth_getLogs` 가 3회로 늘어 RPC 소모가 약 40%
증가하는데, 들어온 NFT 로그는 전부 건너뛴다.** NFT 로그를 실제로 처리하는 범위가 `-756` 에
포함되는지 먼저 정해야 한다.

### 7-3. 테스트 발행 카드가 체인에 남는다

각 환경 `tokenId 1` 이 **일회용 테스트 지갑 소유**로 영구히 남는다. ERC-5192 라 전송도 소각도
할 수 없다. 나중에 NFT 목록을 체인에서 읽는 화면이 생기면 이 카드가 보일 수 있다.
지금은 DB 기준으로 보여 주므로 영향이 없다.

### 7-4. 실행하지 못한 검증

- **인덱서가 실제로 도는지** — 인프라가 `.env` 를 반영하고 재기동해야 확인된다
- **dev·prod 가 동시에 `rpc` 로 떠도 논스 충돌이 없는지** — 같은 이유로 미확인.
  키를 나눴으므로 이론상 사라졌지만 **운영에서 확인된 것은 아니다**
- **탐색기 소스 검증(verify)** — [`-565`](https://ssafy.atlassian.net/browse/S15P21A503-565) 의 범위다
- **열린 이벤트 `settle`/`cancel`** — ADR-0018 절차 ①을 **의도적으로 건너뛰었다.**
  전면 초기화라 DB 원장도 함께 지워져 *"체인은 0 인데 DB 엔 받을 돈이 남아 있다"* 는
  불일치가 생길 자리가 없기 때문이다 (ADR-0018 §결정 3 이 근거를 적어 두었다).
  옛 마켓에 묶인 예치금은 영구히 잠긴다 — 현금 가치가 없는 클로즈드 포인트다

### 7-5. 환경 노트

작업 머신의 Node 가 **v24.18.0** 이다. `.nvmrc` · `engines` 는 22.x 고정이라 pnpm 이 매 명령마다
경고를 낸다. 이번 작업은 전부 통과했지만 **CI 와 다른 런타임에서 검증했다는 사실**은 남는다.

---

## §8 커밋

| | 담은 것 |
|---|---|
| 커밋 1 | 배포 스크립트 · 키 분리 · 문서 (배포 **전** 상태로도 테스트 전부 초록) |
| 커밋 2 | 배포 산출물 2개 · 옛 기록 삭제 · 드리프트 선언 비움 · 결과 문서 |

`contracts/.env` · `be/.env.*` 는 개인키가 들어 있어 **커밋되지 않는다** (`.gitignore` 의
`.env` · `.env.*` 규칙). `git status` 로 확인했다.

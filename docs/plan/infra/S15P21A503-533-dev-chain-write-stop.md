# [S15P21A503-533] dev 백엔드의 Amoy 체인 쓰기 중지 — 계획서

| 항목 | 내용 |
|---|---|
| **티켓** | [S15P21A503-533](https://ssafy.atlassian.net/browse/S15P21A503-533) |
| **브랜치** | `docs/S15P21A503-533-dev-chain-write-stop` (`develop` `fdbb481` 기준) |
| **담당** | 이현우 · 보고자 임지영 |
| **상위 에픽** | [S15P21A503-2](https://ssafy.atlassian.net/browse/S15P21A503-2) `[DEV] 개발 관련 기본 세팅 준비` |
| **우선순위** | High |
| **레이블** | `INFRA` |

**완료 기준** (티켓 원문)

1. `/etc/pred-block/dev.env` 의 `CHAIN_ADAPTER` 가 `mock` 이고 dev 백엔드가 그 설정으로 떠 있다
2. dev 의 릴레이어와 관리자 트랜잭션이 Amoy 로 나가지 않는다
3. 두 환경이 같은 키를 동시에 쓰면 안 되는 이유가 `infra/CI-CD.md` 에 적혀 있다

> ⚠️ **1·2 는 EC2 에서 사람이 수행해야 완료된다.** 이 티켓에서 저장소가 할 수 있는 일은
> 제약을 문서에 남기고(3) 적용 절차를 런북으로 만드는 것까지다. EC2 접속 수단이 없다.

---

## 1. 왜 이 작업이 필요한가

### 1-1. 전제 — prod 와 dev 가 같은 컨트랙트·같은 키를 쓴다

첫 릴리즈에서 prod 는 dev 와 **같은 Polygon Amoy 배포를 공유**하기로 결정됐다.
주소는 [`contracts/deployments/80002.json`](../../../contracts/deployments/80002.json) 에 있다.

| 컨트랙트 | 주소 |
|---|---|
| `PointToken` | `0x06413d17171006eE42cA2948a62983c111f4bc5B` |
| `PredictionMarket` | `0x86B21106779D0A24317bb338A0e8fbfd0e3c8438` |

`PredictionMarket` 은 생성자에서 `admin` · `relayer` 를 고정하고 **setter 가 없다**
(같은 파일 ABI — `admin` · `relayer` 는 `view` 함수뿐이고 `setAdmin` · `setRelayer` 가
없다). 그래서 이 배포를 공유하는 한 prod 백엔드는 dev 와 **같은**
`CHAIN_ADMIN_PRIVATE_KEY` · `CHAIN_RELAYER_PRIVATE_KEY` 를 쓸 수밖에 없다.

### 1-2. 같은 계정으로 두 프로세스가 쓰면 깨진다

논스는 계정당 하나의 순번이다. 두 백엔드가 같은 계정을 쓰면 **서로의 순번을 모른 채**
각자 번호를 집는다.

```text
[dev  backend] --- getNonce('pending') → 41 --- 서명 → 브로드캐스트
[prod backend] --- getNonce('pending') → 41 --- 서명 → 브로드캐스트
                                       ↑ 같은 번호. 하나만 채굴된다
```

근거는 [`be/src/clients/chain/adapters/rpc-admin-tx.adapter.ts:264`](../../../be/src/clients/chain/adapters/rpc-admin-tx.adapter.ts)
— `signMint` 가 `this.signer.getNonce('pending')` 으로 논스를 집는다.

### 1-3. 밀린 쪽은 **오류 없이** 사라진다

같은 파일 `broadcast()` 가 `nonce too low` 를 **성공으로 흡수한다.**

| 위치 | 내용 |
|---|---|
| `rpc-admin-tx.adapter.ts:122-134` | `isAlreadyBroadcast` — `NONCE_EXPIRED` · `nonce too low` 문자열을 `true` 로 본다 |
| `rpc-admin-tx.adapter.ts:309-316` | `broadcast` — `isAlreadyBroadcast(error)` 면 `return`. 던지지 않는다 |

이 흡수 자체는 **의도된 설계**다. 같은 서명 바이트를 다시 보내는 것이 결과 불명 전송의
정해진 처방이고(정책 §5-1 ③), 재브로드캐스트가 `already known` 으로 실패하면 성사된
민팅을 실패로 뒤집기 때문이다. 코드가 그 위험을 이미 알고 주석으로 적어 두었다 —
`rpc-admin-tx.adapter.ts:118-120`:

> `nonce too low` 는 **다른 트랜잭션이 그 논스를 차지한** 경우에도 나온다. 그때 이 민팅은
> 채굴되지 않지만 흡수해도 이중 민팅은 아니다 — 확정 판정이 통과하지 않아 줄이 `PAID` 로
> 남는다.

즉 **이 설계는 "같은 계정을 한 프로세스만 쓴다" 를 전제로 안전하다.** 그 전제가 깨지면
민팅이 조용히 증발한다.

### 1-4. 결말 — 사람이 불려 나온다

1. 충전 줄이 `PAID` 로 남는다 (확정 판정이 통과하지 않는다)
2. 워커가 `CHARGE_REMINT_AFTER_MINUTES` 마다 같은 바이트를 재브로드캐스트한다
   — [`charge-mint.worker.ts:190-213`](../../../be/src/modules/point-transactions/charge-mint.worker.ts)
3. `mintAttempts` 가 상한에 닿으면 복구 서비스가 `MINT_DELAY_MANUAL_REVIEW:` 를 붙이고
   자동 재시도를 멈춘다 — [`charge-recovery.service.ts:232-247`](../../../be/src/modules/point-transactions/charge-recovery.service.ts)
4. Soft 는 회수하지 않는다 (지연은 실패의 증거가 아니다). **사람이 판단한다**

### 1-5. 민팅만의 문제가 아니다

[`be/src/clients/chain/admin-tx.port.ts:147-151`](../../../be/src/clients/chain/admin-tx.port.ts) 이
적어 둔 대로, `signMint` 는 **브로드캐스트 전에 논스를 소비한다.**

> ⚠️ 서명한 트랜잭션을 브로드캐스트하지 않으면 그 논스가 비어 후속 관리자
> 트랜잭션(`createEvent`·`settle`·`cancel` 포함)이 체인에서 막힌다.

관리자 계정 하나가 `createEvent` · `settle` · `cancel` · 민팅을 전부 보낸다
(`rpc-admin-tx.adapter.ts:179-191` — 두 컨트랙트에 **같은 signer** 를 넘긴다). 논스가 한 번
어긋나면 이벤트 생성과 정산까지 함께 멈춘다.

릴레이어 계정(`placeBetBatch` · `claimFor` · `withdrawFor`)도 같은 충돌을 겪지만
**결말이 다르다.** 릴레이어 어댑터는 `nonce too low` 를 흡수하지 않고
`NONCE_CONFLICT` 로 올린다
([`ethers-error.ts:132-134`](../../../be/src/clients/chain/adapters/ethers-error.ts) →
[`rpc-relayer-tx.adapter.ts:230-239`](../../../be/src/clients/chain/adapters/rpc-relayer-tx.adapter.ts)).
즉 **릴레이어 충돌은 시끄럽고, 관리자 민팅 충돌은 조용하다.** 조용한 쪽이 더 위험하다.

### 1-6. 코드에 이를 막는 장치가 없다

`be/src/common/config/env.schema.ts` 의 refine 들은 `CHAIN_ADAPTER=rpc` 일 때 필수값의
존재와 `admin ≠ relayer` 를 검사하지만, **"이 키를 다른 인스턴스가 이미 쓰고 있는가" 는
검사할 수 없다.** 프로세스 밖의 사실이기 때문이다.

그래서 **사람이 지키는 규칙**이고, **문서가 유일한 안전장치**다. 이 티켓의 결과물이 문서인
이유가 그것이다.

---

## 2. 현재 상태

### 2-1. 있는 것

| 항목 | 상태 |
|---|---|
| `CHAIN_ADAPTER` 스위치 | 있다. `env.schema.ts:26` — `z.enum(['mock', 'rpc'])` |
| mock 분기 | 네 모듈 전부에 있다 (아래 표) |
| rpc 어댑터 기동 로그 | 있다. **적용 확인의 근거가 된다** (§2-3) |
| `infra/CI-CD.md` §2 의 dev/prod env 원칙 | 있다. 단 **체인 키 공유 얘기는 없다** |

| 모듈 | mock 분기 위치 | mock 일 때 |
|---|---|---|
| `AdminTxModule` | `admin-tx.module.ts:23-25` | `MockAdminTxAdapter` |
| `RelayerTxModule` | `relayer-tx.module.ts:23-25` | `MockRelayerTxAdapter` |
| `ChainModule` | `chain.module.ts:34-36`, `58` | `MockChainAdapter` + `mock-market`/`mock-token` 주소 |
| `FinalityModule` | `finality.module.ts:27-28` | `MockFinalityAdapter` |

### 2-2. 없는 것

- **`infra/CI-CD.md` 에 이 제약이 없다.** dev/prod env 원칙 절(§2)은 DB 분리와 `VITE_` 값
  얘기만 한다. 체인 키를 공유한다는 사실도, 동시에 쓰면 안 된다는 규칙도 없다.
- **적용 절차가 없다.** `CHAIN_ADAPTER` 를 서버에서 바꾸는 방법·확인 방법·되돌리는 방법이
  어디에도 적혀 있지 않다.
- **코드 가드가 없다.** 그리고 이 티켓에서 만들지 않는다 (§5).

### 2-3. 적용을 확인할 수 있는 신호 — 이미 코드에 있다

rpc 분기에서**만** 찍히는 로그가 둘 있다. 개인키는 찍지 않고 파생 주소만 찍는다.

| 파일·줄 | 로그 |
|---|---|
| `admin-tx.module.ts:62-64` | `관리자 전송 계정 0x… (chainId 80002)` |
| `relayer-tx.module.ts:53-55` | `릴레이어 전송 계정 0x… (chainId 80002)` |

**mock 이면 이 두 줄이 아예 없다.** 어댑터 종류를 밖에서 확인하는 가장 직접적인 신호다.

두 번째 신호는 헬스 응답이다. mock 에서는 인덱서가 한 틱도 완주하지 못한다 —
`MockChainAdapter` 의 블록 높이가 `0n` 이고(`mock-chain.adapter.ts:21,83`),
`MockFinalityAdapter` 가 `UNSUPPORTED` 를 돌려주므로(`mock-finality.adapter.ts:50`)
`safeHead = 0 − CHAIN_CONFIRMATIONS` 가 되어 `indexer.service.ts:144` 의
`if (safeHead <= 0n) return;` 에서 끝난다. 그래서
`IndexerStatusStore.recordSuccess` 가 한 번도 불리지 않고
(`indexer.service.ts:154,189`), `/api/v1/health` 의 `indexer.safeHead` ·
`indexer.lastTickAt` 이 `null` 로 남는다
(`health.controller.ts:60-77`).

> ⚠️ 위 두 문단은 **코드를 읽어 낸 예상값**이다. EC2 에서 실제로 확인하지 못했다.

---

## 3. 무엇을 할 것인가 — 파일 단위

저장소 문서 작업만이다. 코드·Compose·Jenkins 설정은 건드리지 않는다.

| # | 파일 | 내용 |
|---|---|---|
| 1 | `docs/plan/infra/S15P21A503-533-dev-chain-write-stop.md` | 이 문서 |
| 2 | `infra/CI-CD.md` | **§11 절 신설** — 제약 명시 + 적용 런북 |
| 3 | `docs/result/infra/S15P21A503-533-dev-chain-write-stop.md` | 결과 문서 |

### 3-1. `infra/CI-CD.md` 에 넣을 것

기존 절을 손대지 않는다. `## 10. 도입 검증 체크리스트` 뒤, 문서 끝의
`# AI CI 테스트 데이터` 앞에 **`## 11.` 을 새로 붙인다.**

| 하위 절 | 내용 |
|---|---|
| 11-1 | 왜 제약이 있는가 — 공유 배포·setter 없음·논스 충돌·조용한 실패 |
| 11-2 | 규칙 — **`CHAIN_ADAPTER=rpc` 는 한 환경만.** 첫 릴리즈에서는 prod |
| 11-3 | 런북 ① — `/etc/pred-block/dev.env` 수정 (권한·소유 그룹 유지) |
| 11-4 | 런북 ② — dev 백엔드만 재생성하는 Compose 명령 |
| 11-5 | 런북 ③ — 적용 확인 (기동 로그·컨테이너 env·헬스) |
| 11-6 | 런북 ④ — 되돌리기와 그 전제 조건 |

### 3-2. 런북에 반드시 들어갈 판단들

| 판단 | 근거 |
|---|---|
| 줄을 **지우지 말고 값을 바꾼다** | `CHAIN_ADAPTER` 에 기본값이 없다(`env.schema.ts:26`). 지우면 부팅이 실패한다 |
| rpc 전용 값(`CHAIN_RPC_URL` · 주소 · 키)을 **남겨 둔다** | refine 은 `rpc` 일 때만 검사한다. 남겨 둬야 되돌리기가 한 줄로 끝난다 |
| 편집 뒤 **권한·소유를 다시 못박는다** | `sed -i` 가 소유·권한을 보존하는지에 의존하지 않는다. §2 와 같은 명령을 다시 쓴다 |
| 파일 전체를 출력하지 않는다 | 같은 파일에 개인키·JWT 시크릿이 있다. `grep '^CHAIN_ADAPTER='` 로 한 줄만 본다 |
| `deploy-compose.sh config dev` 가 아니라 **직접 compose 명령**을 쓴다 | config 모드는 project 전체를 `up -d` 한다(`deploy-compose.sh:83`). frontend·postgres 까지 재생성할 이유가 없고, `--force-recreate` 를 쓰지 않아 env 파일 변경만으로 재생성되는지 확인하지 못했다 |
| `BE_IMAGE` · `FE_IMAGE` · `BE_HOST_PORT` · `FE_HOST_PORT` 를 모두 export 한다 | `compose.yml:18,24,36,38` 이 넷 다 `:?required` 다. backend 하나만 올려도 파일 전체가 보간된다 |
| 실행 중 이미지를 읽어 그대로 쓴다 | 이미지를 바꾸는 작업이 아니다. `deploy-compose.sh:67-79` 가 같은 이유로 같은 일을 한다 |

---

## 4. 검증

문서 티켓이라 `pnpm lint` · `pnpm typecheck` 의 대상이 아니다 (변경 파일이 전부 `.md`).
사용자가 실행하지 말라고 지시하기도 했다.

| 단계 | 확인 방법 |
|---|---|
| 배경 사실관계 | 코드에서 직접 확인하고 **파일·줄 번호를 문서에 남긴다** (§1 참고) |
| 런북의 Compose 명령 | `compose.yml` · `compose.dev.yml` · `deploy-compose.sh` 를 읽어 필요한 변수와 project 이름을 맞춘다. **EC2 에서 실행하지 않는다** |
| 런북의 확인 명령 | 로그 문구·헬스 응답 필드를 코드에서 찾아 근거 줄을 문서에 남긴다 |
| 문서 링크 | 상대 경로가 실제 파일을 가리키는지 확인한다 |
| 완료 기준 1·2 | **이 티켓에서 못 채운다.** 결과 문서에 "사람이 EC2 에서 수행" 으로 명시한다 |

---

## 5. 하지 않을 것

- **EC2 에 접속하지 않는다.** 접속 수단이 없다. 런북을 만드는 것까지가 범위다.
- **`be/` 코드를 고치지 않는다.** 조사만 한다. 환경별 키 충돌을 막는 코드 가드(기동 시
  선점 검사 등)는 매력적이지만 요청 범위 밖이고, 별도 티켓이 필요한 설계 판단이다.
- **Compose 파일·Jenkinsfile·배포 스크립트를 고치지 않는다.** `CHAIN_ADAPTER` 는 서버의
  env 파일에만 있고 저장소에는 없다.
- **`infra/CI-CD.md` 의 기존 내용을 재구성하거나 다듬지 않는다.** §11 만 더한다.
- **컨트랙트를 dev 용으로 새로 배포하지 않는다.** 공유는 첫 릴리즈에서 이미 내려진 결정이다.
- **커밋·push·MR 을 하지 않는다.**

---

## 6. 열린 질문

1. **`/etc/pred-block/dev.env` 의 현재 `CHAIN_ADAPTER` 값을 모른다.** 서버를 볼 수 없다.
   런북은 `rpc` 로 가정하되, 줄이 아예 없는 경우의 분기도 함께 적는다.
2. **누가 언제 적용할 것인가.** 적용 시점에 dev 백엔드가 잠깐 내려간다(재생성).
3. **dev 가 잃는 것을 팀이 받아들이는가.** mock 으로 내리면 dev 에서 온체인 왕복을
   검증할 수 없다 — 인덱서가 멈추고(§2-3), 관리자·릴레이어 전송이 메모리에만 기록된다.
   온체인 확인이 필요하면 로컬 hardhat(`pnpm chain:node`)을 쓰거나 prod 에서 본다.
4. **dev DB 의 `indexer_cursors` 는 어떻게 되는가.** 코드상 mock 에서는 커서 upsert 지점
   (`indexer.service.ts:178`)에 도달하지 못하므로 기존 Amoy 커서 행이 **그대로 남는다.**
   rpc 로 되돌리면 멈춘 지점부터 이어서 읽고, 그동안 쌓인 블록을 따라잡는다.
   실측하지 못했으므로 되돌린 뒤 `/api/v1/health` 의 `indexer.lag` 을 확인해야 한다.

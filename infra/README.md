# infra

로컬 개발용 DB와 체인은 `docker-compose.yml` 하나로 관리합니다.

배포용 Docker Compose 및 파트별 Jenkins 운영 절차는 [`CI-CD.md`](./CI-CD.md)를 참고합니다.
`compose/` 아래 파일은 EC2/GPU 배포용이며 기존 로컬 `docker-compose.yml`을 대체하지 않습니다.
EC2 Jenkins는 `compose/compose.infra.yml`의 별도 `pred-block-infra` project로 실행합니다.

아래 기동 및 서비스 설명은 **로컬 `docker-compose.yml` 전용**입니다.

## 기동

```powershell
pnpm infra:up          # = docker compose -f infra/docker-compose.yml up -d
pnpm infra:down
```

## 서비스

| 서비스 | 컨테이너 | 호스트 포트 | 계정 | 용도 |
|---|---|---|---|---|
| `db` | `infra-db-1` | **5442** | `dev` / `dev` | 개발용 |
| `db-test` | `infra-db-test-1` | **5443** | `test` / `test` | 통합·e2e 테스트용 |
| `chain` | `infra-chain-1` | **8545** | — | Hardhat 노드 (chainId 31337) |

포트가 5432 가 아닌 이유는, 로컬에 이미 PostgreSQL 이 깔려 있는 사람과 충돌하지 않기 위해서입니다.

## 알아둘 것

### chain 은 그냥 뜨지 않습니다

`profile` 로 묶여 있어서 `--profile chain` 을 붙여야 합니다. DB만 필요한 사람이 체인 이미지까지 받지 않게 하려는 의도입니다.

```powershell
docker compose -f infra/docker-compose.yml --profile chain up -d
```

`Up (healthy)` 가 되면 RPC 가 실제로 응답하고 있다는 뜻입니다. 이미지의 `HEALTHCHECK` 가 10초마다 `eth_chainId` 를 확인합니다.

첫 빌드는 이미지를 만들어야 해서 1~2분 걸립니다. 빌드 컨텍스트가 `infra/` 가 아니라 **저장소 루트**인데, pnpm 락파일이 루트에만 있어 버전을 고정하려면 그래야 합니다.

### 데이터가 남는 것과 안 남는 것

| | 재시작하면 |
|---|---|
| `db` | **남습니다** — `dbdata` 볼륨에 저장 |
| `db-test` | 날아갑니다 — 테스트가 매번 비우므로 볼륨을 두지 않았습니다 |
| `chain` | **날아갑니다** — Hardhat 은 메모리 기반입니다 |

**체인을 재시작하면 배포한 컨트랙트가 사라집니다.** `pnpm chain:deploy:local` 을 다시 실행하세요.

> ⚠️ 체인을 갈아끼웠는데 백엔드 DB를 그대로 두면, 인덱서 커서가 새 체인보다 앞서 있어
> **앞부분 이벤트를 조용히 건너뜁니다.** 체인을 초기화했으면 `indexer_cursors` 도 비우세요.
> ([S15P21A503-65](https://ssafy.atlassian.net/browse/S15P21A503-65) 에서 자동 감지를 다룹니다.)

### 8545 는 하나만

`pnpm chain:node`(터미널 방식)와 `chain` 컨테이너는 같은 포트를 잡습니다. 둘 중 하나만 띄우세요.

## 관련 문서

- 세팅 절차 — [docs/SETUP.md](../docs/SETUP.md)
- 컨트랙트·배포 — [contracts/README.md](../contracts/README.md)

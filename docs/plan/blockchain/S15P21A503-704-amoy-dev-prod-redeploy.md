# S15P21A503-704 계획서 — 전체 컨트랙트 Amoy dev·prod 분리 재배포

| | |
|---|---|
| **티켓** | [S15P21A503-704](https://ssafy.atlassian.net/browse/S15P21A503-704) |
| **제목** | [블록체인] 전체 컨트랙트 Amoy dev·prod 분리 재배포 |
| **상위 에픽** | [S15P21A503-698](https://ssafy.atlassian.net/browse/S15P21A503-698) [DEV-블록체인] 카드 NFT 발행 |
| **브랜치** | `chore/S15P21A503-704-amoy-dev-prod-redeploy` (from `develop`) |
| **담당** | 이정태 (티켓 담당자) |
| **선행** | [-606](https://ssafy.atlassian.net/browse/S15P21A503-606) 완료 → [ADR-0018](../../adr/0018-redeploy-full-reset.md) · [-713](https://ssafy.atlassian.net/browse/S15P21A503-713) · [-701](https://ssafy.atlassian.net/browse/S15P21A503-701) · [-702](https://ssafy.atlassian.net/browse/S15P21A503-702) · [-703](https://ssafy.atlassian.net/browse/S15P21A503-703) · [-714](https://ssafy.atlassian.net/browse/S15P21A503-714) 전부 완료 |
| **후행** | [-756](https://ssafy.atlassian.net/browse/S15P21A503-756) (PlayerCard 인덱서 감시) · [-565](https://ssafy.atlassian.net/browse/S15P21A503-565) (verify) |

### 완료 기준 (티켓 원문)

1. `PointToken` · `PredictionMarket` · `PlayerCard` 를 Amoy 에 dev용·prod용으로 각각 배포하고, 환경별 세 주소와 배포 블록을 서로 덮어쓰지 않게 기록한다
2. `setMarket` 배선과 배포 직후 읽기 검증이 배포 스크립트에서 통과한다
3. `dev.env` · `prod.env` 에 `CHAIN_POINT_TOKEN_ADDRESS` · `CHAIN_MARKET_ADDRESS` · `CHAIN_PLAYER_CARD_ADDRESS` · `INDEXER_START_BLOCK` 을 따로 반영하고, dev·prod 모두 `CHAIN_ADAPTER=rpc` 로 운영할 수 있게 한다 (`CHAIN_ID` 는 둘 다 80002)
4. dev·prod 각 DB 의 `indexer_cursors` 에 세 주소 행을 `lastProcessedBlock = 배포블록 - 1` 로 넣는다
5. -606 이 정한 DB 처리(전면 초기화)를 실행한다
6. 각 환경 릴레이어로 테스트 발행 1건 성공 + `tokenURI` 를 실제로 읽어 카드가 그려지는지 확인
7. 분리된 배포 기록의 ABI 드리프트 테스트가 초록으로 돌아온다

---

## 🔴 먼저 — 이 티켓은 제가 혼자 끝낼 수 없습니다

완료 기준 7개 중 **저장소 안에서 끝나는 것은 1의 "기록 방식"과 7 뿐**입니다. 나머지는
이 환경에 없는 것을 요구합니다.

| 필요한 것 | 지금 상태 |
|---|---|
| `contracts/.env` (Amoy RPC + 개인키 4개) | **파일이 없습니다.** `ls contracts/.env` → not found |
| POL 가스가 든 테스트넷 지갑 4개 | 없음 — faucet 수령은 사람이 해야 합니다 |
| `/etc/pred-block/dev.env` · `prod.env` (EC2) | 저장소 밖 · SSH 접근 없음 |
| dev · prod DB (`psql`) | 접근 없음 |
| 지갑·탐색기에서 `tokenURI` 육안 확인 | 사람이 보는 것 |

그래서 이 계획서는 **① 제가 저장소에 하는 변경**과 **② 담당자가 서버·체인에서 실행하는
절차(런북)** 로 나눕니다. ②는 제가 실행하지 않고, 그대로 따라 하면 되게 적습니다.

> 배포는 되돌릴 수 없고 다른 파트원의 시연 데이터를 지웁니다(ADR-0018 §결과).
> ②의 실행 주체와 시점은 **담당자가 정하고 팀에 공지한 뒤**여야 합니다.

---

## 1. 왜 이 작업이 필요한가

### 1-1. 소스가 배포분보다 네 덩어리 앞서 있다

| 티켓 | 소스에 들어간 것 | Amoy 배포분 |
|---|---|---|
| [-557](https://ssafy.atlassian.net/browse/S15P21A503-557) | `sweepRake` · 무승부 정산 | ⛔ 없음 |
| [-707](https://ssafy.atlassian.net/browse/S15P21A503-707) | `previewOddsMany` | ⛔ 없음 |
| [-713](https://ssafy.atlassian.net/browse/S15P21A503-713) | OZ 이관 (`eip712Domain` · 에러 셀렉터) | ⛔ 없음 |
| [-699~703](https://ssafy.atlassian.net/browse/S15P21A503-699) | `PlayerCard` 컨트랙트 | ⛔ 배포된 적 없음 |

이 차이는 재배포로만 없어집니다. 그리고 `PointToken.setMarket` 이 1회성이라 마켓만
따로 올릴 수 없어, **셋이 한 몸으로 같이 올라갑니다** (ADR-0018 §맥락).

### 1-2. dev 를 `mock` 으로 묶어 둔 이유가 이번에 풀린다

`infra/CI-CD.md` §11-2 의 현재 운영 규칙은 **prod 만 `rpc`, dev 는 `mock`** 입니다.
그 이유는 §11-1 에 있습니다 — 두 환경이 **같은 관리자·릴레이어 키를 공유**해서, 둘 다
`rpc` 로 올리면 같은 논스를 집어 한쪽이 `NONCE_CONFLICT` 로 떨어집니다. 코드에는 막는
장치가 없고 실패가 조용합니다.

이 티켓이 **환경별로 계정과 컨트랙트를 나누면 그 충돌 원인 자체가 사라집니다.**
dev 가 `rpc` 로 올라가는 것은 부수 효과가 아니라 이 티켓의 완료 기준 3입니다.

### 1-3. 기록 파일 하나로는 두 배포를 담을 수 없다

`recordDeployment()` 가 쓰는 경로는 `deployments/<chainId>.json` 하나입니다
(`contracts/scripts/lib/deploy-common.ts`). dev·prod 둘 다 chainId 80002 이므로
**두 번째 배포가 첫 번째 기록을 말없이 덮어씁니다.** 덮어쓴 뒤에는 어느 주소가 어느
환경 것인지 파일만 봐서는 복구할 수 없습니다.

---

## 2. 현재 상태

### 있는 것

- `contracts/scripts/deploy-amoy.ts` + `lib/deploy-common.ts` — 세 컨트랙트 배포 · `setMarket`
  배선 · 여섯 값 읽기 대조 · `.env` 안내까지 **이미 완성돼 있습니다** (`-703` 이 `PlayerCard`
  를 붙였습니다). 완료 기준 2는 코드상 이미 충족이고, 실행만 남았습니다.
- `contracts/test/deployments.ts` — ABI 드리프트 대조. `ACCEPTED_DRIFT['80002.json']` 에
  "-606 결정을 기다린다" 로 면제 선언이 걸려 있습니다. **재배포가 끝나면 이 선언이 스스로
  실패합니다** (`-557` 이 심어 둔 만료 장치).
- `docs/adr/0018-redeploy-full-reset.md` — 전면 초기화 방침 + 8단계 절차.
- `be/src/indexer/indexer.service.ts:89` — 커서 키가 `chainId:주소`.

### 없는 것

- `contracts/.env` (로컬에 아예 없음) · 환경별 키 이름
- `deployments/` 의 환경 구분 — 지금은 `31337.json` · `80002.json` 둘뿐
- `be/.env.example` 의 `CHAIN_PLAYER_CARD_ADDRESS` 항목 (ADR-0018 §결과가 🟡 로 남긴 것)
- `env.schema.ts` 의 `CHAIN_PLAYER_CARD_ADDRESS` 키 — **`-756` 의 몫입니다**
  (→ 열린 질문 ③)

---

## 3. 무엇을 할 것인가

### 3-A. 저장소 변경 — 제가 합니다

#### A-1. `contracts/hardhat.config.ts` — 환경별 계정 선택

`DEPLOY_ENV` (`dev` | `prod`) 를 읽어 `amoy` 네트워크의 `accounts` 를 고릅니다.

```
DEPLOY_ENV=dev   → [AMOY_DEV_PRIVATE_KEY,  AMOY_DEV_RELAYER_PRIVATE_KEY]
DEPLOY_ENV=prod  → [AMOY_PROD_PRIVATE_KEY, AMOY_PROD_RELAYER_PRIVATE_KEY]
```

**왜 키 이름을 나누는가.** 대안은 `AMOY_PRIVATE_KEY` 한 쌍을 두고 배포 사이에 `.env` 를
손으로 바꾸는 것입니다. 그러면 **prod 를 dev 키로 배포해도 아무도 모릅니다** — 배포 기록에
남는 것은 컨트랙트 주소뿐이고 어느 계정이 admin 인지는 적히지 않습니다. 이름을 나누면
그 실수가 구조적으로 불가능합니다. 대가는 **faucet 수령이 4계정**이 되는 것입니다
(→ 열린 질문 ②).

`localhost` · `hardhat` 네트워크는 건드리지 않습니다.

#### A-2. `contracts/scripts/deploy-amoy.ts` — `DEPLOY_ENV` 필수화

`requireAmoyEnv()` 를 확장합니다.

- `DEPLOY_ENV` 가 없거나 `dev`/`prod` 가 아니면 **실행 전에** 실패시킵니다.
  값 없이 돌면 키가 비어 hardhat 이 `HH117` 스택 트레이스를 뱉는데, 무엇을 하라는 말이
  없습니다 — 기존 `requireAmoyEnv()` 가 있는 이유와 같습니다.
- 필수 키 목록을 `DEPLOY_ENV` 에 따라 두 쌍 중 한 쌍만 보게 바꿉니다.

#### A-3. `contracts/scripts/lib/deploy-common.ts` — 기록 경로 분리

`recordDeployment()` 에 `label?: string` 을 넘겨 출력 파일명을 정합니다.

```
label 없음(로컬)  →  deployments/31337.json        ← 지금과 같다
label='dev'       →  deployments/80002.dev.json
label='prod'      →  deployments/80002.prod.json
```

`deploy-local.ts` 는 인자를 안 주므로 **동작이 바뀌지 않습니다.**

#### A-4. `contracts/deployments/` — 파일 정리

- 새로 생김: `80002.dev.json` · `80002.prod.json` (③ 배포가 만듭니다)
- 지움: `80002.json` — 옛 배포 기록. 남겨 두면 드리프트 테스트가 계속 빨갛고
  (완료 기준 7 미달), 어느 것이 현행인지 두 갈래가 됩니다. 옛 주소는 git 이력에 남습니다.
  (→ 열린 질문 ①)

#### A-5. `contracts/test/deployments.ts` — `ACCEPTED_DRIFT` 삭제

`'80002.json'` 줄을 지웁니다. 새 두 파일은 최신 ABI 이므로 면제 없이 대조를 통과합니다.

> ⚠️ **A-4·A-5 는 실제 배포가 끝난 뒤에만 커밋할 수 있습니다.** 배포 전에 지우면 드리프트
> 테스트가 *"선언이 실재하는 산출물을 가리킨다"* 에서 실패합니다. 그래서 **커밋을 둘로
> 나눕니다** (→ §5).

#### A-6. `be/.env.example` — `CHAIN_PLAYER_CARD_ADDRESS` 항목 추가

ADR-0018 §결과가 🟡 로 남긴 항목입니다. 로컬 블록(133행 근처)과 Amoy 블록(374행 근처)
양쪽에 주석 상태로 넣고, **`-756` 전까지는 백엔드가 읽지 않는다**는 사실을 함께 적습니다
(`deploy-common.ts` 가 이미 같은 경고를 콘솔에 찍습니다).

#### A-7. `contracts/README.md` — 배포 절차 갱신

`deployments/80002.json` 을 가리키는 3곳(118·362·421행)과 배포 명령을 새 구조에 맞춥니다.
`DEPLOY_ENV` 를 쓰는 두 번의 실행을 적습니다.

#### A-8. `docs/result/blockchain/S15P21A503-704-amoy-dev-prod-redeploy.md` — 결과 문서 + 런북

**③~⑧ 절차를 그대로 따라 할 수 있는 런북을 여기 넣습니다.** 인덱서 커서 SQL 전문,
`.env` 반영 표, 테스트 발행 확인 방법, 롤백이 불가능하다는 사실까지.

### 3-B. 서버·체인 절차 — 담당자가 실행합니다 (런북은 제가 씁니다)

ADR-0018 §결정 4 의 8단계를 dev·prod 2회분으로 펼친 것입니다.

```text
①  열린 이벤트를 전부 settle 또는 cancel                    ← prod 관리자
②  DB 전면 초기화 범위를 팀에 공지                           🔴 다른 파트 시연 데이터가 사라진다
③  contracts/.env 에 키 4개 + RPC 를 채우고 faucet 수령
④  DEPLOY_ENV=dev  pnpm chain:deploy:amoy    → 80002.dev.json
⑤  DEPLOY_ENV=prod pnpm chain:deploy:amoy    → 80002.prod.json
⑥  /etc/pred-block/dev.env  · prod.env 에 각 환경 값 반영 (주소 3 + 시작블록 + 키 2 + ADAPTER)
⑦  각 DB 포인트 원장 초기화 · indexer_cursors 시드 SQL (psql -f)
⑧  각 환경 재기동 → 인덱서 커서 진행 확인 → 릴레이어로 테스트 발행 1건 → tokenURI 육안 확인
```

**③~⑤ 사이에 `contracts/.env` 를 커밋하지 않습니다.** 루트 `.gitignore` 가 막지만
`git status` 로 한 번 더 확인합니다.

---

## 4. 검증

| 단계 | 확인 방법 |
|---|---|
| A-1~A-3 스크립트 변경 | `DEPLOY_ENV` 없이 `pnpm chain:deploy:amoy` → 안내 메시지와 함께 실패해야 한다 (체인에 닿지 않음) |
| 로컬 배포가 안 깨졌는가 | `pnpm chain:node` → `pnpm chain:deploy:local` → `deployments/31337.json` 이 **경로·모양 그대로** 갱신 |
| 완료 기준 2 (배선·읽기 검증) | ④⑤ 실행 로그에 `setMarket 완료` + `조회 함수 응답 확인` 이 찍히고 종료 코드 0. 여섯 값 대조는 스크립트가 실패로 막는다 |
| 완료 기준 1 (기록 분리) | `80002.dev.json` · `80002.prod.json` 의 세 주소가 **6개 모두 서로 다르다** |
| 완료 기준 7 (드리프트) | `pnpm --filter contracts test` → `deployments 산출물` describe 가 면제 없이 초록 |
| 완료 기준 3 (.env) | 각 환경 재기동 후 부팅 성공 (`env.schema.ts` 가 키 동일·주소 동일을 부팅에서 거른다) |
| 완료 기준 4 (커서) | 시드 SQL 후 `SELECT key, "lastProcessedBlock" FROM indexer_cursors;` 3행이 `배포블록-1` |
| 인덱서가 실제로 도는가 | 재기동 뒤 커서가 증가하는지 2틱 이상 관찰 (`INDEXER_POLL_MS` 기본 3초) |
| 완료 기준 6 (발행·tokenURI) | 각 환경 릴레이어로 `mintFor` 1건 → 탐색기에서 `tokenURI` 읽어 카드 렌더 확인 |
| MR 직전 | 저장소 루트에서 `pnpm lint` · `pnpm typecheck` **각각 1회** |

---

## 5. 커밋을 두 개로 나눈다

A-5(`ACCEPTED_DRIFT` 삭제)는 산출물이 실제로 갱신된 뒤에만 통과합니다. 그래서:

| | 담는 것 | 시점 |
|---|---|---|
| **커밋 1** | A-1 · A-2 · A-3 · A-6 · A-7 (스크립트·문서) | 배포 **전** — 이 상태로도 테스트 전부 초록 |
| **커밋 2** | A-4 · A-5 · A-8 (산출물 2개 · 옛 파일 삭제 · 드리프트 선언 삭제 · 결과 문서) | 배포 **후** |

커밋 1까지는 지금 만들 수 있고, 커밋 2는 ④⑤가 끝나야 만들어집니다.

---

## 6. 하지 않을 것

- **`.sol` 을 고치지 않습니다.** ADR-0018 이 교체 장치(`retire()`·`migrateMarket`)를 기각했습니다.
- **`env.schema.ts` 에 `CHAIN_PLAYER_CARD_ADDRESS` 를 넣지 않습니다** — `-756` 의 범위입니다
  (→ 열린 질문 ③).
- **인덱서 감시 주소에 `PlayerCard` 를 추가하지 않습니다** — 같은 이유로 `-756`.
- **`infra/` 문서를 고치지 않습니다** — `CI-CD.md` §11-2 표(dev=`mock`)와
  `PROD-SETUP.md` 의 `80002.json` 링크가 이번 변경으로 낡지만, 인프라 파트 영역입니다
  (→ 열린 질문 ④).
- **재민팅 도구를 만들지 않습니다** — ADR-0018 §기각한 대안.
- **`-565`(verify) 를 실행하지 않습니다** — 별도 티켓이고 `-704 blocks -565` 입니다.
- **`deploy-local.ts` 와 로컬 산출물(`31337.json`)의 동작을 바꾸지 않습니다.**

---

## 7. 확정된 결정 (2026-09-18, 사용자 확인)

| | 질문 | 결정 |
|---|---|---|
| ① | 옛 `deployments/80002.json` | **지운다.** 옛 주소는 git 이력에 남고, 남겨 두면 드리프트 테스트가 계속 빨갛다 (완료 기준 7 미달) |
| ② | 환경별 계정 분리 | **4계정으로 분리** (티켓 원문대로). 키 이름을 `AMOY_DEV_*` · `AMOY_PROD_*` 로 나눠 **prod 를 dev 키로 배포하는 사고를 구조적으로 막는다** |
| ③ | `CHAIN_PLAYER_CARD_ADDRESS` | **값만 `.env` 에 넣고 `env.schema.ts` 는 `-756`.** 그 전까지 그 줄은 무동작이고, 그 사실을 `.env.example` 에 적는다 |
| ④ | 낡아지는 `infra/` 문서 | **인프라 담당자에게 넘긴다.** 이 티켓에서 고치지 않고 결과 문서에 목록으로 남긴다 |
| ⑤ | 배포 실행 시점 | **지금 바로.** 커밋 1을 먼저 올리고, 배포 결과를 받아 커밋 2까지 이어서 진행한다 |
| ⑥ | `CHAIN_TREASURY_ADDRESS` | **환경별로 나눠 넣는다** (아래 §7-1) |

### 7-1. 계정은 6개다 — 그중 배포 키가 4개

작업 중 나온 질문이다. 관리자·릴레이어 말고 **수수료 수령 지갑**이 하나 더 있다
(`CHAIN_TREASURY_ADDRESS`, ADR-0012 / `-557`).

| | 관리자 · 릴레이어 | 수수료 수령 |
|---|---|---|
| `.env` 에 넣는 것 | **개인키** | **주소만** |
| 가스(POL) · faucet | 필요 | **불필요** — 받기만 한다 |
| 배포 시점에 필요한가 | 예 (constructor 인자) | **아니요** — `sweepRake(to)` 의 **호출 인자**다 |
| 어느 파일에 | `contracts/.env` | `/etc/pred-block/<환경>.env` |

그래서 `contracts/.env` 의 키는 **4개 그대로**이고, 늘어나는 것은 각 환경 `.env` 의
`CHAIN_TREASURY_ADDRESS` 한 줄씩이다. 지갑 2개를 더 만들지만 **faucet 은 4회 그대로**다.

환경별로 나누는 이유는 `be/.env.example` 에 이미 적혀 있는 문장이 환경 사이에도 그대로
적용되기 때문이다 — *"같게 두면 회수분이 섞여 얼마를 회수했는가를 잔액으로 말할 수 없다."*
dev·prod 가 같은 체인을 쓰므로 주소를 공유하면 시험 회수분과 실제 회수분이 한 잔액에 섞인다.

> ⚠️ **이 값은 지금 아무도 읽지 않는다.** `env.schema.ts:156` 에 optional 로 선언만 돼 있고
> `sweepRake` 를 호출하는 코드가 `be/src` 에 없다(`grep` 0건). `CHAIN_PLAYER_CARD_ADDRESS`
> 와 같은 상태다. 회수 실행은 아직 티켓이 없다.

### 7-2. 남은 전제 — 팀 공지

**②(DB 전면 초기화 공지)가 ③(배포)보다 먼저다.** 공지 없이 배포하면 다른 파트원의
시연 데이터를 말없이 지우는 일이 된다 (ADR-0018 §결과 🟠). 이것은 코드가 아니라 사람이
지키는 순서이고, 이 계획서가 그 유일한 기록이다.

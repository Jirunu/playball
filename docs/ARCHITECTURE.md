# 백엔드 아키텍처 구조도 (Backend Architecture)

이 문서에서는 지금까지 구축한 백엔드의 핵심 구조와 데이터 흐름을 보여줍니다.
이 구조의 핵심은 **단방향 데이터 흐름(Unidirectional Data Flow)** 과 **쓰기/읽기의 철저한 분리(CQRS 패턴 유사)** 입니다.

> 환경 세팅은 [SETUP.md](./SETUP.md), 왜 이렇게 정했는지는 [ADR](./adr/)을 보세요.

## 🏗️ 전체 시스템 구조도

![백엔드 아키텍처 구조도](./images/backend-architecture.png)

> **① 수집 → ② 저장 → ③ 제공**, 한 방향으로만 흐릅니다.
> 거꾸로 가는 화살표가 생기는 순간이 아키텍처 규칙 위반입니다.
>
> 화살표 색이 곧 권한입니다 — **회색(실선)은 쓰기**, 인덱서만 할 수 있습니다.
> **주황(점선)은 읽기**, API 영역은 이것만 할 수 있습니다.

가장 중요한 것은 그림에서 점선 상자로 표시한 **트랜잭션 경계**입니다.
원장 기록·커서 전진·통계 갱신 셋이 **함께 커밋되거나 함께 롤백됩니다.**
셋이 나뉘면 커서만 앞서고 통계가 빈 상태가 생기는데, 그 상태는 재실행으로 복구되지 않습니다.

<details>
<summary>구조도 원본 (Mermaid) — 그림을 수정할 때 참고</summary>

> 그림은 <code>docs/images/backend-architecture.svg</code> 를 직접 편집한 뒤
> PNG 로 다시 뽑습니다. 아래 Mermaid 는 구조를 글로 남겨 둔 것입니다.

```mermaid
graph TD
    BC["Blockchain / MockChain"]

    subgraph "Indexer Module"
        CP["ChainPort / Adapter"]
        Poller["Indexer Poller / Scheduler"]
        Handlers["Event Handlers"]
    end

    subgraph "Database (PostgreSQL)"
        Ledger["ChainEvents (원장)"]
        Cursor["IndexerCursor (책갈피)"]
        Proj["DemoItems (프로젝션/통계)"]
    end

    subgraph "API Module"
        Service["DemoService"]
        Controller["DemoController"]
    end

    Replay["Replay CLI Script"]
    Client["Client / Frontend"]

    BC -->|"1. 블록체인 이벤트 발생"| CP
    CP -->|"2. 이벤트 폴링 (주기적)"| Poller

    Poller -->|"3-1. 원장 기록 (불변)"| Ledger
    Poller -->|"3-2. 이벤트 전달"| Handlers
    Handlers -->|"3-3. 통계 갱신 (Upsert)"| Proj
    Poller -->|"3-4. 커서 전진"| Cursor

    Proj -.->|"4. 데이터 읽기 (Read-Only)"| Service
    Service -.-> Controller
    Controller -.->|"5. JSON 응답"| Client

    Replay -.->|"A. 기존 통계 초기화"| Proj
    Ledger -.->|"B. 과거 원장 읽기"| Replay
    Replay -.->|"C. 통계 재계산"| Proj
```

</details>

## 📍 핵심 구역 설명

### 1. 수집기 영역 (Indexer Module)

* **역할:** 블록체인의 데이터를 우리 시스템으로 안전하게 가져오는 '택배 기사'입니다.
* **특징:** 데이터를 가져와서 DB에 **쓰는(Write)** 역할만 담당합니다. API 요청을 직접 받지 않습니다.

### 2. 데이터베이스 (PostgreSQL)

* **ChainEvents (원장):** 절대 수정되거나 지워지지 않는 영구적인 원본 기록입니다.
* **IndexerCursor (책갈피):** 어디까지 읽었는지 기억합니다.
* **DemoItems (프로젝션):** 고객이 보기 편하게 미리 계산해 둔 '통계/결과' 테이블입니다.

### 3. API 영역 (Demo Module)

* **역할:** 고객(프론트엔드)이 데이터를 달라고 하면 꺼내서 보여주는 '매장 직원'입니다.
* **특징:** 오직 DB(프로젝션)를 **읽기(Read)** 만 할 수 있습니다. 절대로 이 영역에서 DB의 데이터를 직접 수정해서는 안 됩니다. (아키텍처 규칙)

### 4. 과거 복구 전담 스크립트 (Replay)

* **역할:** 프로젝션(통계)이 망가졌거나 통계 기준이 바뀌었을 때, 기존 통계를 다 지우고 원장(ChainEvents)을 바탕으로 통계를 처음부터 다시 짓는 대공사 스크립트입니다.
* **주의:** 커서(책갈피)는 **건드리지 않습니다.** 커서는 통계가 아니라 "체인을 어디까지 읽었는가" 라는 원장의 메타데이터이기 때문입니다.

---

## 🔒 지켜지는 불변식 4가지

구조도만으로는 안 보이지만, 이 넷이 깨지면 데이터가 조용히 틀어집니다.

| 불변식 | 무슨 뜻인가 | 깨지면 |
|---|---|---|
| **한 트랜잭션** | 원장 기록·통계 갱신·커서 전진이 같이 커밋된다 | 커서만 앞서고 통계가 빈 상태가 생기는데, 재실행으로 복구되지 않는다 |
| **멱등성** | 같은 이벤트를 두 번 흘려도 결과가 같다 | 서버가 재시작할 때마다 카운트가 부풀어 오른다 |
| **순서 보존** | 같은 블록 안에서는 `logIndex` 오름차순 | 재계산(Replay) 결과가 원래와 달라진다 |
| **확정 블록** | 체인 머리보다 `CHAIN_CONFIRMATIONS` 만큼 뒤에서 따라간다 | 되돌려진 블록(리오그)의 이벤트를 진짜로 착각한다 |

멱등성은 DB 제약으로 강제됩니다 — `ChainEvents` 에 `(chainId, txHash, logIndex)` 유니크 제약이 걸려 있어, 같은 로그는 두 번 들어갈 수 없습니다.

---

## 🧭 디렉터리 지도

```
be/src/
├── clients/chain/          체인과 말하는 유일한 통로
│   ├── chain.port.ts         인터페이스 (인덱서는 이것만 안다)
│   └── adapters/             구현체 — mock / rpc
├── indexer/                온체인 데이터를 쓰는 유일한 곳
│   ├── indexer.service.ts    폴러 본체 (tick)
│   ├── indexer.scheduler.ts  주기 실행
│   ├── handlers/             이벤트별 통계 갱신 규칙
│   └── replay/               재계산 CLI
├── modules/                기능 슬라이스 (읽기 전용)
│   └── demo/                 controller → service → prisma
└── common/                 공통 배선
    ├── config/               환경변수 검증 (zod)
    ├── interceptors/         응답 봉투
    ├── filters/              에러 응답
    └── prisma/               DB 클라이언트
```

**어댑터를 갈아끼우는 구조가 핵심입니다.** 인덱서는 `chain.port.ts` 라는 인터페이스만 알고, 그 뒤에 목(Mock)이 있는지 실제 노드가 있는지 모릅니다. 그래서 `CHAIN_ADAPTER` 환경변수 하나로 갈아끼워도 **인덱서 코드는 한 줄도 바뀌지 않습니다.**

---

## 🔌 API 규약 (프론트엔드용)

전역 프리픽스는 `/api/v1` 입니다. **모든 응답은 같은 봉투에 담깁니다.**

### 성공

```json
{ "success": true, "data": { ... } }
```

### 실패

```json
{ "success": false, "error": { "code": "NOT_FOUND", "message": "..." } }
```

| 코드 | HTTP |
|---|---|
| `INVALID_REQUEST` | 400 |
| `UNAUTHORIZED` | 401 |
| `FORBIDDEN` | 403 |
| `NOT_FOUND` | 404 |
| `INTERNAL_ERROR` | 5xx |

> `5xx` 는 내부 메시지를 클라이언트로 흘리지 않습니다. `message` 가 비어 있는 것이 정상입니다.

### 현재 열려 있는 엔드포인트

| 메서드 | 경로 | 설명 |
|---|---|---|
| `GET` | `/api/v1/health` | DB 연결까지 확인 (`{ "db": "ok" }`) |
| `GET` | `/api/v1/demo/items` | 프로젝션 조회 — 워킹 스켈레톤 검증용 |

```jsonc
// GET /api/v1/demo/items
{
  "success": true,
  "data": [
    {
      "id": "0x6974656d2d310000…",   // bytes32 를 hex 그대로
      "committedCount": 3,
      "lastBlock": "13",              // 숫자가 아니라 문자열
      "updatedAt": "2026-08-27T03:50:17.327Z"
    }
  ]
}
```

### ⚠️ 큰 숫자는 반드시 문자열입니다

블록체인의 `uint256` 은 최대 **10진수 78자리** 입니다. JavaScript 의 `number` 로는 표현할 수 없습니다.

```
115792089237316195423570985008687907853269984665640564039457584007913129639935
```

그래서 백엔드는 이런 값을 **항상 문자열로** 내보냅니다. 프론트에서 `Number(...)` 로 바꾸면 **조용히 값이 틀어집니다.**

```js
Number("9007199254740993")  // → 9007199254740992   ← 틀렸는데 에러가 안 난다
```

금액·수량 계산이 필요하면 `BigInt` 를 쓰세요.

---

## 📏 아키텍처 규칙 4가지

이 규칙들은 **사람이 아니라 도구가 지킵니다.** 규칙 2·3 은 `be/.dependency-cruiser.cjs` 로 기계화되어 CI 가 매번 검사합니다.

| | 규칙 | 왜 |
|---|---|---|
| **1** | 도메인 규칙(정산·미리보기 산식)을 백엔드에서 재구현하지 않는다 | 컨트랙트가 원본이다. 두 벌이면 반드시 어긋난다 |
| **2** | 온체인 유래 데이터를 쓰는 곳은 `indexer/` 뿐이다 | 쓰는 곳이 둘이면 어느 쪽이 맞는지 알 수 없다 |
| **3** | 다른 모듈을 직접 import 하지 않는다 — ID 로 참조한다 | 모듈이 서로 얽히면 하나를 고칠 때 전부를 봐야 한다 |
| **4** | 새 추상화·라이브러리·계층을 추가하면 ADR 을 남긴다 | "나중에 필요할 것 같아서" 는 도입 사유가 아니다 |

규칙 3 이 가장 자주 부딪힙니다. **다른 모듈의 Service 를 부르고 싶어지면 그게 신호입니다** — 데이터가 필요하면 ID 로 참조하고, 정말 협력이 필요하면 설계를 다시 보세요.

---

## ⚙️ 환경변수

`be/.env.example` 을 복사해서 시작합니다. 값은 zod 로 검증하며, **틀리면 서버가 아예 뜨지 않습니다.**

| 변수 | 기본값 | 설명 |
|---|---|---|
| `NODE_ENV` | `development` | `development` \| `test` \| `production` |
| `PORT` | `3000` | |
| `CORS_ORIGIN` | `http://localhost:5173` | 프론트 개발 서버 |
| `DATABASE_URL` | — | **필수** |
| `CHAIN_ADAPTER` | — | **필수** · `mock` \| `rpc` |
| `CHAIN_ID` | `31337` | 로컬 hardhat |
| `CHAIN_RPC_URL` | — | `rpc` 일 때 필수 |
| `CHAIN_CONTRACT_ADDRESS` | — | `rpc` 일 때 필수 |
| `CHAIN_CONFIRMATIONS` | `5` | **로컬은 0** — 아래 참고 |
| `INDEXER_POLL_MS` | `3000` | 폴링 주기 (최소 500) |
| `INDEXER_BATCH_BLOCKS` | `500` | 한 번에 읽는 블록 수 |
| `AI_ADAPTER` | — | **필수** · `http` \| `fallback` |
| `AI_BASE_URL` | — | `http` 일 때 필요 |
| `AI_TIMEOUT_MS` | `3000` | |
| `NOTI_ADAPTER` | `console` | |

앱이 읽지 않고 **도구가 읽는** 값도 둘 있습니다. 표에 없다고 빼먹지 마세요.

| 변수 | 누가 읽나 | 설명 |
|---|---|---|
| `SHADOW_DATABASE_URL` | `prisma.config.ts` | 마이그레이션·스키마 검사용. **DB 가 미리 만들어져 있어야** 합니다 |
| `CHAIN_TESTS` | 테스트 | `off` 면 실제 체인 테스트를 건너뜁니다. CI 에서만 씁니다 |

### ⚠️ 로컬에서는 `CHAIN_CONFIRMATIONS=0`

가장 흔하게 막히는 지점입니다.

hardhat 로컬 노드는 **트랜잭션이 있을 때만 블록을 만듭니다.** 아무도 트랜잭션을 보내지 않으면 블록 높이가 멈춰 있습니다. 그런데 인덱서는 리오그를 피하려고 머리보다 뒤에서 따라갑니다.

```
블록 높이 4, CHAIN_CONFIRMATIONS=5  →  안전 지점 = -1  →  아무것도 처리하지 않음
```

이벤트가 쌓여 있어도 한 건도 처리되지 않고, **에러도 나지 않습니다.** 로컬 체인은 리오그가 없으니 뒤에서 따라갈 이유 자체가 없습니다.

---

## 🚀 자주 쓰는 명령어

저장소 **루트**에서 실행합니다.

```powershell
pnpm infra:up          # DB 컨테이너 (개발용 5442, 테스트용 5443)
pnpm dev               # 백엔드 개발 서버 (watch)
pnpm test              # 단위 + e2e/통합 전부
pnpm lint              # ESLint
pnpm typecheck         # 워크스페이스 전체 tsc
pnpm depcruise         # 아키텍처 규칙 2·3 검사
pnpm migrate           # Prisma 마이그레이션
pnpm replay            # 프로젝션 재계산
```

체인이 필요하면:

```powershell
docker compose -f infra/docker-compose.yml --profile chain up -d
pnpm chain:deploy:demo
```

> `chain` 은 profile 로 묶여 있어 그냥 `up -d` 하면 뜨지 않습니다.
> 컨테이너를 내리면 체인이 초기화되므로 **다시 띄웠다면 배포도 다시** 해야 합니다.

---

## 🧪 테스트 3층

| 층 | 위치 | DB | 무엇을 지키나 |
|---|---|---|---|
| **단위** | `be/src/**/*.spec.ts` | 안 씀 | 로직 하나의 동작 |
| **통합** | `be/test/*.integration-spec.ts` | `db-test` (5443) | 트랜잭션·유니크 제약처럼 **DB의 성질**에 기대는 불변식 |
| **e2e** | `be/test/*.e2e-spec.ts` | `db-test` (5443) | HTTP 요청부터 응답 봉투까지 |

통합·e2e 는 `db-test` 하나를 공유하므로 **직렬로 실행됩니다**(`maxWorkers: 1`). 병렬로 돌리면 서로의 데이터를 지웁니다.

실제 체인이 필요한 테스트는 **노드가 없으면 실패합니다.** 조용히 건너뛰면 초록으로 보여서 아무도 안 돌리는 테스트가 되기 때문입니다. 노드를 띄울 수 없는 환경(CI)은 `CHAIN_TESTS=off` 로 명시적으로 끕니다.

---

## 🧹 나중에 지울 것들

지금 코드에는 **워킹 스켈레톤 검증용 임시 산출물**이 섞여 있습니다. 실제 슬라이스(참여·정산) 개발이 시작되면 정리 대상입니다.

| 대상 | 무엇 |
|---|---|
| `be/src/modules/demo/` | 데모 API |
| `be/src/indexer/handlers/demo-committed.handler.ts` | 데모 핸들러 |
| `DemoItem` 모델 | 데모 프로젝션 테이블 |
| `contracts/contracts/DemoEmitter.sol` | 더미 컨트랙트 |
| `contracts/contracts/Ping.sol` | 툴체인 스모크 테스트 |

이것들은 기능이 아니라 **아키텍처가 실제로 동작하는지 확인하는 리트머스지**입니다. "체인 이벤트 하나가 API 응답까지 도달한다" 를 증명하고 나면 역할이 끝납니다.

---

## 📚 더 읽을 것

| 문서 | 내용 |
|---|---|
| [SETUP.md](./SETUP.md) | 개발 환경 세팅 (처음이라면 여기부터) |
| [ADR-0000](./adr/0000-tech-stack.md) | 기술 스택을 왜 이걸로 골랐나 |
| [ADR-0001](./adr/0001-architecture.md) | 모듈러 모놀리스와 인덱서·프로젝션 구조 |
| [ADR-0002](./adr/0002-indexer-single-writer.md) | 왜 인덱서만 쓰기를 담당하나 |
| [ADR-0003](./adr/0003-public-testnet.md) | 퍼블릭 테스트넷 선택 |
| [git_convention.md](./git_convention.md) | 브랜치·커밋·MR 규칙 |
| [jira_convention.md](./jira_convention.md) | 이슈 작성 규칙 |

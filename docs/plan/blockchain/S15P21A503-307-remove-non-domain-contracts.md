# S15P21A503-307 — 비즈니스 로직 없는 컨트랙트 전부 제거

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-307](https://ssafy.atlassian.net/browse/S15P21A503-307) |
| 제목 | [BE] 비즈니스 로직 없는 컨트랙트 전부 제거 |
| 상위 에픽 | [S15P21A503-2](https://ssafy.atlassian.net/browse/S15P21A503-2) — [DEV] 개발 관련 기본 세팅 준비 |
| 브랜치 | `chore/S15P21A503-307-remove-non-domain-contracts` (from `develop`) |
| 담당 | 이정태 |
| 레이블 | `BE` · 우선순위 `Medium` |

**완료 기준 (티켓 원문)**

> `DemoEmitter.sol` · `Ping.sol` 과 각각의 테스트, `scripts/deploy-demo.ts`,
> `deploy:demo` · `chain:deploy:demo` 스크립트를 지우고, `deployments/31337.json` 의
> `DemoEmitter` 항목과 현행 문서(루트 README · docs/SETUP · docs/ARCHITECTURE ·
> infra/README · contracts/README)의 관련 기술을 정리한다.
> 컨트랙트 테스트와 백엔드 테스트가 그대로 통과한다.

> ⚠️ **티켓 범위가 착수 시점에 넓어졌다.** 원래는 `DemoEmitter` 만이었으나,
> "실제 비즈니스 로직이 도는 컨트랙트만 남긴다"로 바뀌면서 `Ping` 이 함께 들어왔다.
> 티켓 제목·설명도 그에 맞춰 수정했다.

---

## 1. 왜 이 작업이 필요한가

`contracts/contracts/` 에는 지금 `.sol` 이 네 개 있는데, 그중 둘은 **기능이 아니라 도구**다.

| 파일 | 원래 목적 | 만든 티켓 |
|---|---|---|
| `Ping.sol` | Hardhat 툴체인이 실제로 도는지 확인하는 스모크 테스트 | `-30` |
| `DemoEmitter.sol` | 백엔드 인덱서를 실체인 위에서 검증할 로그 발생기 | `-31` |

둘 다 자기 파일 주석에 "실제 컨트랙트 작업이 시작되면 삭제해도 된다"고 적혀 있다.
그 조건이 **이미 충족됐다.**

- `PointToken` · `PredictionMarket` 의 쓰기 함수가 전부 구현됐다 (`-198` 까지).
  `error NotImplemented()` 와 `_stub()` 도 남아 있지 않다.
- 인덱서의 감시 이벤트 목록(`WATCHED_EVENTS`)에서 `DemoCommitted` 가 빠졌고,
  프로젝션 테이블 `demo_items` 는 마이그레이션 `20260831060349_erd_v43` 에서 DROP 됐다.
- 백엔드가 실체인 검증에 쓰는 대상이 `abi/PointToken.json` ·
  `abi/PredictionMarket.json` 으로 옮겨졌다
  (`be/src/clients/chain/adapters/rpc-chain.adapter.spec.ts`).

남겨 두면 비용이 붙는다. `pnpm test` 가 쓰지 않는 컨트랙트 둘을 매번 컴파일·테스트하고,
문서 다섯 곳이 없어질 명령(`pnpm chain:deploy:demo`)을 여전히 "로컬 배포 방법"으로
안내한다. 새로 합류한 사람이 그 명령을 따라 하면 도메인 컨트랙트가 아니라 더미가 뜬다.

## 2. 현재 상태

```
contracts/
  contracts/
    DemoEmitter.sol        ← 삭제 대상
    Ping.sol               ← 삭제 대상
    PointToken.sol         ← 남김 (도메인)
    PredictionMarket.sol   ← 남김 (도메인)
  test/
    DemoEmitter.ts         ← 삭제 대상
    Ping.ts                ← 삭제 대상
    PointToken.ts          ← 남김
    PredictionMarket.ts    ← 남김
  scripts/
    deploy-demo.ts         ← 삭제 대상 (DemoEmitter 전용)
    deploy-local.ts        ← 남김 (도메인 2개 배포)
    export-abi.ts          ← 남김
  deployments/31337.json   ← DemoEmitter **항목만** 제거
```

배포 명령이 둘로 갈려 있다.

| 명령 | 배포 대상 | 처분 |
|---|---|---|
| `pnpm chain:deploy:demo` | `DemoEmitter` | **제거** |
| `pnpm chain:deploy:local` | `PointToken` · `PredictionMarket` | 유지 — 문서의 안내를 이쪽으로 모은다 |

## 3. 무엇을 할 것인가

### 3-1. 파일 삭제 (5개)

- `contracts/contracts/DemoEmitter.sol`
- `contracts/contracts/Ping.sol`
- `contracts/test/DemoEmitter.ts`
- `contracts/test/Ping.ts`
- `contracts/scripts/deploy-demo.ts`

### 3-2. 스크립트 정의 제거

| 파일 | 지울 것 |
|---|---|
| `contracts/package.json` | `"deploy:demo"` |
| `package.json` (루트) | `"chain:deploy:demo"` |

### 3-3. 배포 산출물

`contracts/deployments/31337.json` 에서 `contracts.DemoEmitter` 항목(주소·블록·txHash·ABI)을
통째로 뺀다. `PointToken` · `PredictionMarket` 항목은 값 그대로 둔다.

### 3-4. 보류된 통합 테스트의 `DemoCommitted` 원본 제거

`be/test/replay.integration-spec.ts` 는 `it.todo` 6개 아래에 `DemoCommitted` 기준 원본
약 140줄을 블록 주석으로 달고 있다. "핸들러가 생기면 되살린다"는 전제였는데, 되살릴
기준이 이 티켓으로 사라진다. 주석 블록을 지우고 **`it.todo` 6개는 남긴다** —
검증 항목 목록 자체는 인계 대상으로 여전히 유효하다. 상단 설명의 "지우지 않고 남기는
이유" 문단은 사실이 아니게 되므로 함께 고친다.

### 3-5. 사라진 파일을 가리키는 주석 정리

삭제 후 **존재하지 않는 파일을 가리키게 되는 주석**만 고친다. 주변 문장을 손대지 않는다.

| 파일 | 줄 | 무엇이 문제인가 |
|---|---|---|
| `contracts/scripts/deploy-local.ts` | 32 · 45 · 100 · 129 · 279 · 295 · 336 | `deploy-demo.ts` · `DemoEmitter` 를 근거로 든 설계 주석과, 안내 로그의 `pnpm chain:deploy:demo` |
| `contracts/scripts/export-abi.ts` | 23 · 34–35 · 66 | 같은 이유 |
| `contracts/contracts/PredictionMarket.sol` | 184 | `indexed` 배치 근거로 `DemoEmitter.sol` 을 인용 |
| `contracts/test/PredictionMarket.ts` | 195 | `rpc-chain.adapter.spec.ts` 가 `DemoCommitted` 를 검사한다고 서술 (이미 사실이 아님) |

`deploy-local.ts` 279–295 의 **주소 충돌 경고 블록**은 지우지 않는다. `deploy-demo.ts` 가
없어져도 "이전 노드 세션의 낡은 항목이 같은 주소를 물고 있다"는 상황 자체는 남는다.
안내 문구의 `chain:deploy:demo` 만 바꾼다.

### 3-6. 현행 문서

| 파일 | 줄 | 처리 |
|---|---|---|
| `README.md` | 46 | `chain:deploy:demo` 행 삭제 |
| `CLAUDE.md` · `AGENTS.md` | 126 | 스크립트 표의 `chain:deploy:demo` → `chain:deploy:local` |
| `docs/SETUP.md` | 116 | 컨테이너 재기동 후 배포 명령 → `chain:deploy:local` |
| `docs/ARCHITECTURE.md` | 367 | 같음 |
| `docs/ARCHITECTURE.md` | 402–403 | "나중에 지울 것들" 표의 `DemoEmitter.sol` · `Ping.sol` 두 행 → `✅ 제거 (S15P21A503-307)` |
| `infra/README.md` | 50 | 체인 재시작 안내 → `chain:deploy:local` |
| `contracts/README.md` | 54 · 61 · 76 · 107 · 112 | 컨테이너 배포 안내·명령 목록·`deployments/` 만드는 명령·백엔드 참조 대상 정정 |
| `contracts/README.md` | 255–316 | **"더미 컨트랙트 배포" 절과 "이벤트 명세" 절 통째로 삭제**. `deployments/31337.json` 예시는 `PointToken` 기준으로 다시 쓴다 (이 파일이 무엇인지 설명하는 역할은 남겨야 한다) |
| `contracts/README.md` | 338–352 | "참고" 절의 `Ping` · `DemoEmitter` 임시 산출물 문단 삭제 |

`contracts/README.md` 112 는 **지금도 틀린 서술**이다 —
`rpc-chain.adapter.spec.ts` 는 `deployments/31337.json` 이 아니라 `abi/*.json` 을 읽는다.
`DemoEmitter` 를 지우면서 그 줄을 사실대로 고친다.

## 4. 검증

| 단계 | 확인 방법 |
|---|---|
| 1. 삭제 후 컴파일이 깨지지 않는다 | `pnpm --filter contracts compile` — `Ping`·`DemoEmitter` TypeChain 타입이 사라져도 남은 코드가 참조하지 않아야 한다 |
| 2. 컨트랙트 테스트가 그대로 통과한다 | `pnpm --filter contracts test` — `PointToken` · `PredictionMarket` 만 남고 실패 0 |
| 3. 백엔드가 영향받지 않는다 | `pnpm --filter be test` — `deployments/31337.json` · `abi/*.json` 을 읽는 spec 포함 |
| 4. 사라진 이름이 코드·현행 문서에 남지 않는다 | `grep -rn "DemoEmitter\|DemoCommitted\|deploy:demo\|Ping.sol" --exclude-dir=node_modules …` 결과가 `docs/plan/` · `docs/result/` · `docs/adr/` · `be/test/replay.integration-spec.ts` 만 남는다 |
| 5. MR 직전 | `pnpm lint` · `pnpm typecheck` 각각 한 번 |

## 5. 하지 않을 것

- **`docs/plan/` · `docs/result/` 의 과거 문서를 고치지 않는다.** 그때의 기록이다.
  `-30` · `-31` · `-151` · `-159` 결과 문서는 `DemoEmitter` 를 계속 언급하게 둔다.
- **`docs/adr/0003-public-testnet.md` 106 을 고치지 않는다.** ADR 은 결정 기록이고,
  해당 문장은 이미 `DemoEmitter`(또는 당시 컨트랙트)라고 열어 두었다.
- 남은 두 도메인 컨트랙트의 로직·ABI·테스트를 바꾸지 않는다.
- `abi/` 는 손대지 않는다. 애초에 `DemoEmitter` · `Ping` 이 들어간 적이 없다.
- `deployments/31337.json` 의 `PointToken` · `PredictionMarket` 주소를 재배포로
  갱신하지 않는다. 항목 하나를 빼는 편집만 한다.

## 6. 파트 폴더 선택

이 문서는 `docs/plan/blockchain/` 에 둔다. 티켓 레이블은 `BE` 지만 삭제 대상이 전부
`contracts/` 안에 있고, 그것들을 만든 계획서(`-30` · `-31`)가 같은 폴더에 있어
추적이 한곳에 모인다.

## 7. 열린 질문

1. **스토리 포인트 미부여** — 티켓에 스토리 포인트가 비어 있다. 컨벤션상 필수이며
   이 작업은 **2** 정도로 보인다 (삭제 자체는 단순하지만 문서 정리 범위가 넓다).
   담당자가 채워야 한다.

2. **`be/src/clients/chain/adapters/rpc-admin-tx.adapter.spec.ts` 121** —
   "`rpc-chain.adapter.spec.ts` 가 `deployments/31337.json` 을 읽는 것과 같은 방식"이라는
   주석이 이미 사실이 아니다(그 spec 은 `abi/*.json` 을 읽는다). `DemoEmitter` 와 무관한
   기존 오류라 이번 범위에서 제외했다. **보고만 한다.**

# [S15P21A503-153] 관리자 트랜잭션 전송 클라이언트 작업 계획

- **티켓**: [S15P21A503-153](https://ssafy.atlassian.net/browse/S15P21A503-153) — `[BE] 관리자 트랜잭션 전송 클라이언트 구현`
- **브랜치**: `feature/S15P21A503-153-admin-tx-client`
- **담당**: 이예준
- **우선순위**: High (`-177`·`-191` 관리자 API를 막고 있다)
- **완료 기준**: C가 import해 관리자 API를 만들 수 있다.

---

## 1. 왜 이 작업이 필요한가

지금 백엔드가 체인과 말하는 통로는 **읽기 한 방향뿐이다.** `clients/chain/chain.port.ts` 에는
`getLatestBlockNumber()` 와 `getEvents()` 만 있고, 트랜잭션을 보낼 수단이 아예 없다.

그런데 베팅 루프의 출발점인 **이벤트 생성은 관리자가 체인에 트랜잭션을 보내는 것**이다.
이벤트가 하나도 없으면 참여도 정산도 수령도 시험할 수 없다. 티켓 설명이 "이것이 없으면
이벤트를 하나도 만들 수 없어 베팅 루프 전체가 막힌다"고 적은 것이 그 뜻이다.

이 티켓은 그 통로를 만든다. 관리자 권한 함수 세 개(`createEvent`·`settle`·`cancel`)를
**릴레이 배치를 거치지 않고 즉시 보내는** 포트와 어댑터다.

> ⚠️ **왜 릴레이 배치를 안 거치나.** 배치 릴레이어(`-186`)는 사용자 서명을 모아 한
> 트랜잭션으로 묶는 장치다. 건수·경과 시간 조건을 기다리므로 **지연이 설계에 포함**돼 있다.
> 관리자 조작은 건수가 하나고 즉시성이 필요하므로 배치에 태울 이유가 없다.

---

## 2. 사전 조사 결과

`be/` 를 훑어 확인한 것들이다.

| 확인한 것 | 결과 | 계획에 미치는 영향 |
|---|---|---|
| `src/clients/chain/chain.port.ts` | 읽기 전용 2메서드. 주석에 "인덱서가 체인에 대해 아는 것은 이 인터페이스뿐" | 확장하면 정면 충돌 → 별도 포트 (§4-1) |
| `src/clients/README.md` | 포트 표(`chain`·`ai`·`noti`), "부를 쪽이 없는 포트는 만들지 않는다" | 부를 쪽(`-177`·`-191`)이 있으므로 신설 정당. 표에 행 추가 |
| `src/clients/chain/chain.module.ts` | `CHAIN_ADAPTER` env 로 `useFactory` 분기, `exports: [CHAIN_PORT]` | 같은 패턴을 그대로 복제 (§4-3) |
| `adapters/rpc-chain.adapter.ts` | 전체 ABI 대신 `WATCHED_EVENTS` 를 **사람이 읽는 형식으로 직접 선언**. "백엔드 이미지에는 contracts/ 가 없다" | 함수 조각도 같은 방식으로 선언 (§4-2) |
| `adapters/mock-chain.adapter.ts` | "결정적 배열 재생기 이상이 되면 안 된다" | 목 어댑터는 체인 흉내를 내지 않는다 (§5-3) |
| `.dependency-cruiser.cjs` | `ports-only-no-adapter-import`: `src/(modules or indexer)/` → `src/clients/.+/adapters/` 금지 | 새 어댑터가 `clients/chain/adapters/` 아래면 **규칙 수정 없이 자동 적용** |
| `src/common/config/env.schema.ts` | zod. `CHAIN_ADAPTER=rpc` 일 때 `CHAIN_RPC_URL`·`CHAIN_CONTRACT_ADDRESS` 필수를 `.refine` 으로 강제 | 같은 자리에 조건부 필수 2개 추가 (§4-4) |
| `.env.test` (커밋됨) | `CHAIN_ADAPTER=mock` | 조건부 필수로 두면 **테스트 파일에 비밀값을 넣지 않아도 통과** |
| 루트 `.gitignore` | `.env` 무시, `.env.example`·`.env.test` 는 예외로 커밋 | 개인키 실값은 `.env` 에만 |
| `src/common/errors/codes.ts` | 코드 5종(`INVALID_REQUEST`…`INTERNAL_ERROR`)뿐, 필터가 HTTP 상태로만 매핑 | 포트는 HTTP를 모른다 → 도메인 에러로 던지고 매핑은 호출자 몫 (§4-5) |
| `ethers` | `6.17.0`. `NonceManager`·`Wallet`·`Contract` 모두 있음 | 새 의존성 없음 → 규칙 4(ADR) 대상 아님 |
| 포인트 토큰 설계 (`-173`) | **decimals 0** — 화면·DB·컨트랙트 값이 동일 | `parseUnits` 단위 변환이 없다. `bigint` 그대로 |
| `contracts/contracts/` | `DemoEmitter.sol`·`Ping.sol` 뿐. PredictionMarket 없음 | 실체인 검증 불가 → `-159`·`-160` 으로 이월 (§6) |
| `-152` (ERD 마이그레이션, 진행 중) | 13개 테이블 | **이 티켓은 DB를 건드리지 않는다** → 의존 없음, 병행 가능 |

### 2-1. 이건 ADR-0002 위반이 아니다

이 부분을 짚어두지 않으면 리뷰에서 반드시 걸린다.

[ADR-0002](../../adr/0002-indexer-single-writer.md) 와 아키텍처 규칙 2는
**"온체인 유래 데이터를 *DB에* 쓰는 곳은 인덱서뿐"** 이다. 관리자 전송 클라이언트는
**DB에 한 줄도 쓰지 않는다.** 체인에 트랜잭션을 보내고 `txHash` 를 돌려주는 것이 전부다.
상태 전이는 여전히 인덱서가 로그를 보고 한다(`-191` 완료 기준과 일치).

즉 규칙은 그대로 지켜진다. 다만 문서가 "쓴다"는 말의 대상을 명시하지 않아 **읽는 사람이
헷갈릴 여지**가 있고, 그걸 정리하는 것이 `-165`(체인 쓰기 경로 재정의 ADR)다.
이 티켓은 ADR을 쓰지 않는 대신 **포트 파일 상단에 그 이유를 주석으로 남긴다.**

---

## 3. 브랜치 · 커밋 규칙

[`docs/git_convention.md`](../../git_convention.md) 을 따른다.

브랜치는 하나(`feature/S15P21A503-153-admin-tx-client`), PR도 하나다.
커밋은 **하위 작업 키로 나눈다** — 어느 커밋이 어느 조각인지 지라에서 되짚을 수 있게.

| 하위 작업 | 커밋 |
|---|---|
| [`-207`](https://ssafy.atlassian.net/browse/S15P21A503-207) 포트·목 어댑터 | `feat: [S15P21A503-207] 관리자 트랜잭션 전송 포트와 목 어댑터 추가` |
| [`-208`](https://ssafy.atlassian.net/browse/S15P21A503-208) rpc 어댑터·환경변수 | `feat: [S15P21A503-208] 관리자 전송 rpc 어댑터와 환경변수 추가` |
| [`-209`](https://ssafy.atlassian.net/browse/S15P21A503-209) 문서 | `docs: [S15P21A503-209] clients 포트 표에 관리자 전송 경로 추가` |

PR 제목은 부모 티켓 키를 쓴다 — `[S15P21A503-153] 관리자 트랜잭션 전송 클라이언트 구현`

새 코드 추가이므로 브랜치 prefix는 `feature`. env 항목은 rpc 어댑터 없이는 의미가 없으므로
`-208` 에 묶는다(하나의 커밋 = 하나의 목적).

> ⚠️ **스토리 포인트는 `-153` 에만 둔다.** 하위 작업의 SP 는 번다운 차트에 반영되지 않는다
> ([`jira_convention.md`](../../jira_convention.md) 3절). 하위 작업은 커밋 추적용 번호일
> 뿐이므로 SP 를 비워 두고, 이중 집계를 만들지 않는다.

---

## 4. 설계 결정 (사용자 확인 완료)

작업 전에 세 가지를 물어 결정했다.

### 4-1. 포트 모양 — **별도 포트, `clients/chain/` 안**

`ChainPort` 를 확장하지 않는다.

- 확장하면 **인덱서가 절대 부르면 안 되는 메서드를 보게 된다.** 포트 파일 상단 주석
  ("인덱서가 체인에 대해 아는 것은 이 인터페이스뿐")과 정면으로 어긋난다.
- `MockChainAdapter` 도 쓰기를 구현해야 하는데, 그건 "결정적 배열 재생기" 라는 그 파일의
  자기 규정을 깨뜨린다.
- 반대로 `clients/admin-tx/` 로 폴더를 따로 파면 **같은 컨트랙트를 향한 주소·chainId·ABI
  배선이 두 폴더로 갈라진다.** 읽기와 쓰기가 같은 `PredictionMarket` 을 본다.

그래서 **폴더는 공유하고 포트는 분리**한다. 읽기 인터페이스는 손대지 않는다.

### 4-2. ABI — **이 티켓이 선언하고 셀렉터를 고정**

`-151`(컨트랙트 스텁·ABI 커밋)이 아직 시작 전이다. 기다리면 `-177`·`-191` 까지 줄줄이 밀린다.

`rpc-chain.adapter.ts` 가 `WATCHED_EVENTS` 를 직접 선언한 선례를 그대로 따른다.

```ts
export const ADMIN_FUNCTIONS = [
  'function createEvent(bytes32 metadataHash, uint64 closesAt, uint8 optionCount, uint256 minAmount, uint256 maxAmount) returns (uint256)',
  'function settle(uint256 eventId, uint8 winningOption)',
  'function cancel(uint256 eventId)',
] as const;
```

인자 구성은 `-176`("메타 해시와 마감 시각, 선택지 개수, 최소·최대 금액")과
`-190`("결과 확정과 취소")의 설명에서 가져왔다. **타입 폭은 추정이다** (§7).

추정을 안전하게 만드는 장치를 같이 넣는다.

- **4바이트 셀렉터를 리터럴로 박은 테스트.** 시그니처가 한 글자만 바뀌어도 셀렉터가 달라지므로,
  누가 무심코 타입을 고치면 테스트가 깨진다.
- `-151` PR 에 **배포 산출물과의 대조 테스트**를 요구한다 — `rpc-chain.adapter.spec.ts` 가
  `topicHash` 로 이벤트를 대조하는 것과 같은 방식이다. 이 요구를 티켓 코멘트로 남긴다.

### 4-3. 어댑터 선택 스위치 — **`CHAIN_ADAPTER` 재사용**

`ADMIN_TX_ADAPTER` 를 새로 만들지 않는다. 스위치가 둘이면 **"목으로 읽고 실체인에 쓴다"는
말이 안 되는 조합**이 설정만으로 만들어진다. 읽기와 쓰기는 같은 체인을 봐야 한다.

### 4-4. 환경변수 — **필요한 두 개만**

`-155`(env 스키마 확정)가 릴레이어 키·챌린지 시크릿·JWT·여유 상수까지 넓게 잡는다.
이 티켓은 **자기가 없으면 안 돌아가는 두 개만** 넣고 나머지는 `-155` 에 맡긴다.

| 변수 | 필수 조건 | 검증 |
|---|---|---|
| `CHAIN_ADMIN_PRIVATE_KEY` | `CHAIN_ADAPTER=rpc` 일 때 | `^0x[0-9a-fA-F]{64}$` |
| `CHAIN_MARKET_ADDRESS` | `CHAIN_ADAPTER=rpc` 일 때 | `^0x[0-9a-fA-F]{40}$` |

`CHAIN_CONTRACT_ADDRESS` 는 **건드리지 않는다.** 지금 `DemoEmitter` 를 가리키고 있고,
주소를 둘로 나누는 일(`-157` 의 "두 고정 주소 커서 분리")은 `-155`·`-157` 의 몫이다.

> ⚠️ **이름이 나중에 바뀔 수 있다.** `-155` 가 `CHAIN_MARKET_ADDRESS` →
> `CHAIN_PREDICTION_MARKET_ADDRESS` 같은 정리를 할 수 있다. 고칠 곳이 스키마·어댑터 두
> 군데뿐이라 감수한다.

### 4-5. 반환값 — **영수증을 기다리지 않는다**

`-177`·`-191` 의 완료 기준이 "응답은 즉시 반환하고 DB 상태 전이는 인덱서 로그 확인 후"다.
그러므로 포트는 `await tx.wait()` **를 부르지 않는다.**

ethers v6 의 `await contract.fn(...)` 은 브로드캐스트 직후 `ContractTransactionResponse` 를
돌려준다. 여기서 `txHash` 와 배정된 `nonce` 를 꺼내 반환하고 끝낸다.
Sepolia 블록타임 12초를 API 응답에 얹지 않기 위한 것이다.

영수증이 필요한 쪽(통합 테스트, `-160`)은 `rpc-chain.integration-spec.ts` 가 그러듯
**자기 provider 를 만들어 기다린다.** 포트에 `wait` 를 넣지 않는다.

---

## 5. 만들 것

```text
be/src/clients/chain/
├── admin-tx.port.ts                    ← 신규: 인터페이스·에러·DI 토큰
├── admin-tx.module.ts                  ← 신규: CHAIN_ADAPTER 로 어댑터 선택
├── admin-tx.module.spec.ts             ← 신규: 배선 검증 (체인 불필요)
└── adapters/
    ├── rpc-admin-tx.adapter.ts         ← 신규: Wallet + NonceManager
    ├── rpc-admin-tx.adapter.spec.ts    ← 신규: 셀렉터 고정 + 에러 매핑
    ├── mock-admin-tx.adapter.ts        ← 신규: 호출 기록 + 결정적 txHash
    └── mock-admin-tx.adapter.spec.ts   ← 신규

be/src/clients/README.md                ← 수정: 포트 표에 admin-tx 행
be/src/common/config/env.schema.ts      ← 수정: 조건부 필수 2개
be/.env.example                         ← 수정: 위 두 값 안내
```

`chain.port.ts` · `chain.module.ts` · 두 chain 어댑터 · `app.module.ts` 는 **건드리지 않는다.**

### 5-1. `admin-tx.port.ts`

```ts
/** 전송 결과. 영수증이 아니다 — 체결 여부는 인덱서가 로그로 확인한다. */
export interface SentTx {
  chainId: number;
  txHash: string;
  /** 배정된 논스. 갇힌 트랜잭션을 추적할 때 쓴다. */
  nonce: number;
}

export interface CreateEventParams {
  /** 0x + 64자 hex. 공유 패키지(-154)가 계산한 값을 그대로 받는다 — 여기서 만들지 않는다. */
  metadataHash: string;
  /** 어댑터가 unix seconds 로 바꾼다. 밀리초/초 혼동을 경계에서 끝낸다. */
  closesAt: Date;
  optionCount: number;
  /** 포인트 토큰은 decimals 0 이라(-173) 단위 변환이 없다. */
  minAmount: bigint;
  maxAmount: bigint;
}

export interface AdminTxPort {
  createEvent(params: CreateEventParams): Promise<SentTx>;
  settle(eventId: bigint, winningOption: number): Promise<SentTx>;
  cancel(eventId: bigint): Promise<SentTx>;
}

export const ADMIN_TX_PORT = Symbol('ADMIN_TX_PORT');
```

타입 선택의 근거:

- `closesAt: Date` — 유닉스 초 변환을 어댑터 안에서 끝낸다. `clients/README.md` 의
  "정규화는 어댑터 안에서 끝낸다" 를 입력 방향에도 적용한 것이다. `Date.now()`(밀리초)를
  그대로 넘기는 고전적 버그를 타입으로 막는다.
- `minAmount`·`maxAmount`·`eventId: bigint` — `uint256` 은 `number` 로 표현 못 한다.
  HTTP 경계에서 문자열 → `bigint` 변환은 `-177`·`-191` 의 zod DTO 가 한다.
  **검증은 경계에서, 포트는 정확한 타입으로.**
- `optionCount`·`winningOption: number` — `uint8` 이라 안전하다.
- `metadataHash: string` — **이 티켓은 해시를 계산하지 않는다.** 직렬화 함수는 `-154`,
  호출은 `-177` 의 몫이다. 여기서 만들면 "C와 인덱서가 반드시 같은 구현" 이라는 `-154` 의
  전제가 깨진다. 모양(`0x` + 64hex)만 검사한다.

에러는 ethers 타입이 새어 나가지 않게 도메인 에러로 좁힌다.

```ts
export type AdminTxFailure =
  | 'REVERTED'                // 컨트랙트가 되돌렸다 (사유 문자열은 detail 에)
  | 'INSUFFICIENT_GAS_FUNDS'  // 관리자 계정에 가스가 없다
  | 'CHAIN_UNREACHABLE'       // 노드에 못 붙었다
  | 'NONCE_CONFLICT';         // 논스 충돌 — 재시도 대상

export class AdminTxError extends Error {
  readonly failure: AdminTxFailure;
  readonly detail?: string;
}
```

`NOT_ADMIN` 을 따로 두지 않는 이유: 권한 실패도 결국 revert 이고, 그걸 구분하려면
`-151` 이 정할 **revert 사유 문자열이나 커스텀 에러 셀렉터**를 알아야 한다.
지금은 `REVERTED` + `detail` 에 사유를 담고, `-151` 확정 후 쪼갠다.

`HttpException` 을 던지지 않는다 — clients 계층이 Nest HTTP를 알면 안 된다.
HTTP 매핑은 `-177`·`-191` 컨트롤러가 한다.

### 5-2. `rpc-admin-tx.adapter.ts`

```
JsonRpcProvider(staticNetwork)  →  Wallet(privateKey)  →  NonceManager  →  Contract
```

세 가지가 이 어댑터의 실질이다.

**(1) 가스 추정을 끄지 않는다.** ethers v6 는 전송 전에 `eth_estimateGas` 를 부르고,
트랜잭션이 revert 할 상황이면 **브로드캐스트 전에** 던진다. 왕복 한 번을 더 쓰는 대신
"조용히 실패한 트랜잭션"이 사라진다. 관리자 조작은 초당 수십 건이 아니므로 남는 거래다.

**(2) `NonceManager` 로 논스를 지역 배정한다.** 관리자 지갑은 하나다. 두 요청이 동시에
들어오면 각자 `pending` 논스를 조회해 **같은 값을 받고, 한쪽이 다른 쪽을 대체한다**
(`replacement transaction underpriced`). `NonceManager` 는 로컬 카운터로 순차 배정한다.
ethers 내장이라 새 의존성이 없다.

> ⚠️ 전송이 실패해 논스 하나가 비면 **뒤이은 트랜잭션이 pending 에 갇힌다.**
> 전송 실패를 잡을 때 `reset()` 을 부른다. 단일 인스턴스 가정에 기댄다 —
> ADR-0002 가 인덱서에 대해 이미 같은 가정을 두고 있다.

**(3) 에러 매핑을 순수 함수로 분리해 export 한다.** `mapEthersError(e): AdminTxError`.
체인 없이 단위 테스트할 수 있는 지점이 여기다.

| ethers `code` | → `failure` |
|---|---|
| `CALL_EXCEPTION` | `REVERTED` (+ `reason` 을 detail 로) |
| `INSUFFICIENT_FUNDS` | `INSUFFICIENT_GAS_FUNDS` |
| `NETWORK_ERROR` · `SERVER_ERROR` · `TIMEOUT` | `CHAIN_UNREACHABLE` |
| `NONCE_EXPIRED` · `REPLACEMENT_UNDERPRICED` | `NONCE_CONFLICT` |
| 그 외 | `REVERTED` (detail 에 원문) |

**부팅 시 관리자 주소를 로그에 남긴다.** 개인키는 절대 로그에 넣지 않는다.
"엉뚱한 계정을 물고 있다"가 가장 흔한 삽질인데, 파생 주소 한 줄이면 즉시 잡힌다.

### 5-3. `mock-admin-tx.adapter.ts`

`MockChainAdapter` 의 자기 규정("결정적 배열 재생기 이상이 되면 안 된다")을 그대로 따른다.

- 호출을 `calls: RecordedAdminCall[]` 에 기록한다 — `-177`·`-191` 테스트가 "무엇을 어떤
  인자로 보냈나"를 단정할 수 있게.
- `txHash` 는 호출 내용 + 일련번호의 `keccak256` 이다. **결정적이면서 매번 다르다.**
  단순 카운터(`0x00…01`)로 하면 0에 가까운 값을 센티널로 다루는 코드를 우연히 통과한다.
- `failNext(failure)` 로 에러 경로를 만들 수 있다.
- ❌ **eventId 를 배정하거나 이벤트를 방출하지 않는다.** 목이 미래 체인처럼 굴면 목에서
  통과한 코드가 실체인에서 깨진다. 인덱서용 이벤트 픽스처는 `-158` 의 몫이다.

### 5-4. `admin-tx.module.ts`

`ChainModule` 과 같은 `useFactory` 분기다. `AppModule` 에 **넣지 않는다** — 부를 쪽이
아직 없고, `-177` 이 자기 모듈에서 import 하는 것이 맞다.

대신 배선을 `admin-tx.module.spec.ts` 가 증명한다(체인 불필요, `Test.createTestingModule`):

- `CHAIN_ADAPTER=mock` → `MockAdminTxAdapter` 가 주입된다
- `CHAIN_ADAPTER=rpc` + 값 완비 → `RpcAdminTxAdapter` 가 주입된다
- `CHAIN_ADAPTER=rpc` + 키 누락 → **부팅이 실패한다**

---

## 6. 검증 절차

```powershell
pnpm --filter be test        # 단위 — 셀렉터 고정, 에러 매핑, 목 어댑터, 모듈 배선
pnpm depcruise               # 새 어댑터가 경계 규칙에 걸리지 않는지
```

PR 직전 1회: `pnpm lint`, `pnpm typecheck`.

### 이번 티켓에서 못 하는 것

**실체인 전송 검증을 못 한다.** `PredictionMarket` 이 아직 없다(`contracts/` 에
`DemoEmitter`·`Ping` 뿐). 배포는 `-159`, 실체인 대조는 `-160` 의 완료 기준이다.

조용히 넘기지 않기 위해 **명시적으로 이월**한다. `-153` PR 본문에 이 공백을 적고,
`-151`(ABI 대조 테스트)·`-160`(실체인 검증)에 티켓 코멘트를 남긴다.

선택적 수동 확인 — 로컬 노드를 띄우고 존재하지 않는 주소로 `settle` 을 쏘면
에러 매핑이 `CHAIN_UNREACHABLE` 과 `REVERTED` 를 제대로 갈라 내는지 눈으로 볼 수 있다.

---

## 7. 열어둔 판단

| 항목 | 지금 가정 | 판단 시점·기준 |
|---|---|---|
| `createEvent` 인자 타입 폭 | `bytes32, uint64, uint8, uint256, uint256` | `-151` 확정 시. 셀렉터 고정 테스트가 변경을 잡는다 |
| `eventId` 타입 | `uint256` (컨트랙트가 배정, 생성 로그에 실림) | `-151`. `bytes32` 라면 포트 시그니처가 `string` 으로 바뀐다 |
| `settle` 의 결과 표현 | `winningOption: uint8` | `-190`. 배당 배열을 받는 모양이면 인자가 늘어난다 |
| `NOT_ADMIN` 분리 | `REVERTED` + detail 로 흡수 | `-151` 이 revert 사유를 정한 뒤 |
| 부팅 시 관리자 권한 대조 | 하지 않음 (파생 주소만 로그) | 실제로 권한 오설정에 데인 뒤에. 지금 넣으면 부팅이 RPC에 묶인다 |
| `CHAIN_MARKET_ADDRESS` 최종 이름 | 이대로 | `-155` 가 정리. 고칠 곳 두 군데 |

### 스토리 포인트

`-153` 에 **2** 가 들어가 있다. 하위 작업 `-207`·`-208`·`-209` 는 비워 둔다(§3 참고).

계획을 다 적고 보면 3에 가깝다 — 포트·두 어댑터·모듈 팩토리·스펙 4개·env·문서에, ABI
시그니처 불확실성까지 얹힌다. 다만 실체인 검증이 `-160` 으로 빠지면서 범위가 줄었고,
포인트를 재조정하면 스프린트 시작 후 총량이 바뀌어 번다운이 위로 튄다.
**2 를 그대로 두고, 실제 소요를 결과 문서에 기록해 다음 추정의 기준으로 쓴다.**

---

## 8. 다음 티켓과의 접점

| 티켓 | 이 티켓과의 관계 |
|---|---|
| `-151` 컨트랙트 스텁·ABI | **`blocks` 아님** — 시그니처를 이쪽이 먼저 선언한다. `-151` PR 이 대조 테스트를 추가해야 한다 |
| `-154` 공유 패키지 | `metadataHash` 계산은 그쪽. 이 포트는 계산된 값을 받기만 한다 |
| `-155` env 스키마 | 이 티켓이 넣은 두 항목을 흡수·정리한다 |
| `-159` 로컬 배포 | 관리자 계정을 컨트랙트 admin 으로 지정해야 rpc 어댑터가 실제로 통과한다 |
| `-160` 실체인 전환 검증 | 여기서 못 한 실전송 검증을 완료 기준으로 갖는다 |
| `-165` 체인 쓰기 경로 ADR | 이 티켓이 만든 두 번째 쓰기 경로를 문서로 확정한다 |
| `-177`·`-191` 관리자 API | 이 포트의 유일한 소비자. `AdminTxModule` 을 import 한다 |

---

## 9. 산출 문서

| 문서 | 경로 |
|---|---|
| 계획 | `docs/plan/backend/S15P21A503-153-admin-tx-client.md` (이 파일) |
| 결과 | `docs/result/backend/S15P21A503-153-admin-tx-client.md` |

포트 시그니처와 `AdminTxFailure` 목록은 결과 문서와 `be/src/clients/README.md` 양쪽에 적어,
관리자 API 담당(C)이 어느 쪽을 열어도 볼 수 있게 한다.

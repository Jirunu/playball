# S15P21A503-756 — PlayerCard 를 인덱서 감시 주소에 추가 (결과)

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-756](https://ssafy.atlassian.net/browse/S15P21A503-756) |
| 브랜치 | `feature/S15P21A503-756-indexer-player-card-address` |
| 계획서 | [`docs/plan/backend/S15P21A503-756-indexer-player-card-address.md`](../../plan/backend/S15P21A503-756-indexer-player-card-address.md) |
| 상위 에픽 | [S15P21A503-698](https://ssafy.atlassian.net/browse/S15P21A503-698) — [DEV-블록체인] 카드 NFT 발행 |

**한 줄 결과**: 인덱서의 감시 주소가 **둘에서 셋으로** 늘었다. `CHAIN_PLAYER_CARD_ADDRESS` 가
env 스키마의 정식 키가 되어 rpc 모드에서 **없으면 부팅이 실패**하고, `WatchedAddress.label` 에
`playerCard` 갈래가 생겼다. **화면 동작은 하나도 바뀌지 않는다** — 로그를 실제로 읽어 쓰는 것은
[-757](https://ssafy.atlassian.net/browse/S15P21A503-757) 이다.

---

## 0. 개념 정리 — 이 문서에 계속 나오는 말

| 말 | 뜻 |
|---|---|
| **인덱서(indexer)** | 체인의 이벤트 로그를 주기적으로(기본 3초) 읽어 DB 에 적재하고 화면용 테이블을 갱신하는 백그라운드 서비스. `be/src/indexer/` |
| **감시 주소(WatchedAddress)** | 인덱서가 로그를 읽어 올 컨트랙트 주소 + 라벨. 이 티켓 전에는 `market`(PredictionMarket) · `token`(PointToken) 둘 |
| **커서(IndexerCursor)** | *"이 주소는 몇 번 블록까지 읽었다"* 를 저장하는 DB 행. id 가 `<chainId>:<소문자 주소>` 라 **주소마다 하나씩** 생긴다 |
| **`eth_getLogs`** | 블록 범위와 주소를 주고 로그를 받아 오는 RPC 호출. 인덱서는 **주소마다 따로** 부른다 → 주소가 늘면 호출도 는다 |
| **`INDEXER_START_BLOCK`** | 커서 행이 아직 없을 때 **처음 읽을 블록**. 행이 한 번 생기면 무시된다 |
| **PlayerCard** | 카드 NFT 컨트랙트(ERC-721). [`ADR-0015`](../../adr/0015-player-card-contract.md) 가 설계를 정했고 [-704](https://ssafy.atlassian.net/browse/S15P21A503-704) 가 Amoy 에 배포했다 |

## 1. 무엇이 문제였나

[-704](https://ssafy.atlassian.net/browse/S15P21A503-704) 가 PlayerCard 를 Amoy dev·prod 에 배포하고
주소까지 서버 `.env` 에 적어 뒀는데, **그 줄이 아무 일도 하지 않았다.**

```text
.env 의 CHAIN_PLAYER_CARD_ADDRESS=0x...
   └─ env.schema.ts 에 키가 없다      → zod 파싱 결과에서 통째로 사라진다
   └─ ChainModule 감시 목록에도 없다  → eth_getLogs 대상이 아니다
   ⇒ 값은 있는데 아무 일도 안 일어난다. 에러도 경고도 없다.
```

`be/.env.example` 이 이 상태를 스스로 *"지금 넣어도 **조용히 무시된다**"* 라고 적어 두고, 해소를
이 티켓 번호로 지목하고 있었다. 이 티켓은 **그 배관만** 잇는다.

## 2. 구조 — 무엇이 어디에 생겼나

### 2-1. 감시 주소가 만들어지는 경로 (바뀐 지점에 ✏️)

```text
 be/.env*
    │  CHAIN_MARKET_ADDRESS · CHAIN_POINT_TOKEN_ADDRESS · CHAIN_PLAYER_CARD_ADDRESS ✏️
    ▼
 env.schema.ts (zod)            ✏️ 키 선언 + rpc 필수 refine + 주소 3자 중복 금지 refine
    ▼
 ConfigService
    ▼
 ChainModule / WATCHED_ADDRESSES ✏️ mock 3개 · rpc 3개 (전에는 각 2개)
    ▼
 IndexerService                  ← 수정 없음. 목록을 그대로 순회하므로 개수에 의존하지 않는다
    │
    ├─ planAddresses()  주소마다 커서 조회 → 이번 틱에 읽을 블록 범위 계산
    └─ tick()           주소마다 eth_getLogs → 정렬 → 한 트랜잭션에 원장·프로젝션·커서 커밋
```

### 2-2. 바뀐 파일

| 구분 | 파일 | 무엇을 |
|---|---|---|
| 코드 | [`be/src/common/config/env.schema.ts`](../../../be/src/common/config/env.schema.ts) | 키 선언 · rpc 필수 · 중복 금지 3자 확장 |
| 코드 | [`be/src/clients/chain/chain.port.ts`](../../../be/src/clients/chain/chain.port.ts) | `label` 유니온에 `'playerCard'` |
| 코드 | [`be/src/clients/chain/chain.module.ts`](../../../be/src/clients/chain/chain.module.ts) | mock·rpc 목록에 세 번째 주소 |
| 테스트 | `env.schema.spec.ts` · `chain.module.spec.ts` | 새 키·새 주소를 직접 검증 |
| 테스트(부수) | `admin-tx.module.spec.ts` · `relayer-tx.module.spec.ts` · `test/reconcile.integration-spec.ts` | rpc 픽스처에 새 키 추가 (§3-5) |
| 문서 | `be/.env.example` · `be/src/clients/README.md` | *"조용히 무시된다"* 문단 교체 |

**인덱서 본체(`indexer.service.ts`)는 한 줄도 바뀌지 않았다.** `planAddresses` 가 `this.watched` 를
`map` 하고 `getEvents` 를 주소마다 `Promise.all` 로 부르므로, 목록에 하나를 더 넣는 것으로 끝난다.

### 2-3. 지금 무엇이 달라지나 — **로그는 여전히 안 들어온다**

이 부분이 오해하기 쉬우므로 먼저 적는다. PlayerCard 가 내는 로그는 둘이고 **둘 다 지금 코드에서 걸러진다.**

| PlayerCard 로그 | 현재 처리 | 왜 |
|---|---|---|
| `Transfer` (ERC-721) | **건너뛴다.** 원장에도 안 넣는다 | ERC-20 `Transfer` 와 `topic0` 가 같아 [-714](https://ssafy.atlassian.net/browse/S15P21A503-714) 가 topic 개수(4개)로 가려내게 해 뒀다. 이게 없으면 NFT 전송이 **포인트 잔액 프로젝션으로 잘못 흘러든다** |
| `CardMinted` | 건너뛴다. 로그도 안 남는다 | `WATCHED_EVENTS` 에 ABI 조각이 없어 `parseLog` 가 `null` → "우리가 안 보는 이벤트" 갈래 |

즉 이 티켓이 실제로 늘린 것은 **틱당 `eth_getLogs` 1회**와 **커서 행 1개**뿐이다.

> **그런데도 이 순서가 맞다.** -757 은 감시 주소 없이는 읽을 로그가 없어 시작할 수 없고,
> 반대로 -757 의 디코딩(ABI 조각 · 핸들러 · `tokenId` 기록)을 여기 합치면 티켓 하나가 두 목적을 갖는다.

## 3. 코드 — 파일별로 무엇을 왜

### 3-1. `env.schema.ts` — 키 선언

기존 두 주소와 **같은 모양**으로 뒀다 (`0x` + 40자 hex, `optional`). `optional` 인 이유는 `mock`
모드에서는 없어도 서버가 떠야 하기 때문이고, rpc 강제는 아래 `refine` 이 맡는다 — 기존 관례 그대로다.

### 3-2. `env.schema.ts` — rpc 필수 (완료 기준 1번)

```ts
.refine((e) => e.CHAIN_ADAPTER !== 'rpc' ||
  (!!e.CHAIN_MARKET_ADDRESS && !!e.CHAIN_POINT_TOKEN_ADDRESS && !!e.CHAIN_PLAYER_CARD_ADDRESS), …)
```

기존 "두 주소 필수" `refine` 에 **합쳤다.** 별도 `refine` 으로 떼지 않은 이유는 셋이 같은 이유로
필요하기 때문이다 — 하나만 빠지면 그 주소의 로그만 안 들어와 **반쪽짜리 화면**이 된다.

> 🔴 **이것은 동작이 바뀌는 변경이다.** `CHAIN_PLAYER_CARD_ADDRESS` 없이 `CHAIN_ADAPTER=rpc` 로
> 띄우던 환경은 **이 브랜치 머지 후 부팅이 실패한다.** *"조용히 무시"* 대신 *"부팅 실패"* 를 고른 것이고,
> 이 저장소가 반복해서 같은 방향을 택해 왔다(`INDEXER_START_BLOCK` · `PINATA_JWT` 등). 배포 전 확인
> 항목은 §6 에 적었다.

### 3-3. `env.schema.ts` — 주소 중복 금지를 3자로 (완료 기준 4번이 걸리는 곳)

커서 id 가 `chainId:주소` 라서 **어느 두 주소가 같으면 커서 행이 서로를 덮어쓴다.** 한쪽 로그가
조용히 사라지는데 에러는 없다. 기존에 `market ≠ token` 검사가 있던 이유가 그것이고, 주소가 셋이 되면
검사할 쌍도 셋이다(`market-token` · `market-playerCard` · `token-playerCard`).

쌍을 세 줄로 나열하는 대신 **있는 주소를 모아 중복 유무만 본다.**

```ts
const addresses = [e.CHAIN_MARKET_ADDRESS, e.CHAIN_POINT_TOKEN_ADDRESS, e.CHAIN_PLAYER_CARD_ADDRESS]
  .filter((address): address is string => !!address)
  .map((address) => address.toLowerCase());
return new Set(addresses).size === addresses.length;
```

- **왜 집합인가**: 네 번째 주소가 생기면 쌍은 여섯이 된다. 나열식은 그때 빠뜨리기 쉽다.
- **왜 `toLowerCase()` 인가**: 커서 id 가 소문자로 정규화되므로, 체크섬 표기만 다른 같은 주소는
  검증을 통과하면서 **커서는 여전히 충돌한다.** 기존 검사가 하던 것을 그대로 유지했다.
- **왜 `filter` 인가**: `mock` 모드에서는 셋 다 없을 수 있다. 없는 값은 비교 대상이 아니다.

### 3-4. `chain.port.ts` · `chain.module.ts`

`label` 유니온을 `'market' | 'token' | 'playerCard'` 로 넓혔다(완료 기준 2번). **닫힌 유니온을
넓혔는데 기존 소비자가 안 깨지는 이유**는, `label` 을 읽는 코드가
[`bets.service.ts:168`](../../../be/src/modules/bets/bets.service.ts) 과
[`betting-events.service.ts:339`](../../../be/src/modules/betting-events/betting-events.service.ts) 둘뿐이고
둘 다 `find((a) => a.label === 'market')` 이라 **모르는 갈래를 그냥 무시**하기 때문이다.
`switch` 나 `Record<label, …>` 였다면 `pnpm typecheck` 가 여기서 걸렸을 것이다 — 걸리지 않았다.

`ChainModule` 은 mock·rpc **양쪽 모두** 세 개로 맞췄다.

| | 전 | 후 |
|---|---|---|
| mock | `mock-market` · `mock-token` | + `mock-player-card` |
| rpc | env 두 주소 | + `CHAIN_PLAYER_CARD_ADDRESS` |

mock 에도 넣은 이유: 로컬 개발은 `CHAIN_ADAPTER=mock` 이라(`be/.env`), 여기에만 빠뜨리면
**로컬에서 NFT 경로가 영영 돌지 않는데 에러도 안 난다.** -757 의 목 기반 스펙이 설 자리도 함께 마련된다.

### 3-5. 손대야 했던 다른 스펙 — 새 키를 필수로 만든 파급

`admin-tx.module.spec.ts` · `relayer-tx.module.spec.ts` · `test/reconcile.integration-spec.ts` 는
rpc 환경을 손으로 조립해 `envSchema.parse` 를 통과시킨다. 새 키가 필수가 되면서 **이 셋이 부팅에
실패**하므로 픽스처에 값을 더했다. 세 파일 모두 **읽기 주소를 쓰지 않는 모듈**인데도 넣어야 하는데,
이는 관리자·릴레이어 키를 서로 안 쓰면서도 넣어 두는 기존 관례와 같은 성질이라 주석으로 이유를 남겼다.

### 3-6. 커서 시작 블록 — **정한 것** (완료 기준 3번)

티켓이 이 자리에서 정하라고 한 항목이다. **`INDEXER_START_BLOCK` 을 그대로 쓴다. 코드도 env 도 늘리지 않는다.**

근거는 세 환경 모두 그 값이 **PlayerCard 배포 블록보다 앞선다**는 것이다 — 시작점으로 써도 로그를 놓치지 않는다.

| 환경 | `INDEXER_START_BLOCK` | PlayerCard 배포 블록 | PlayerCard 배포 전 헛읽는 구간 |
|---|---|---|---|
| Amoy dev | 47882847 | 47882856 | 9 블록 (배치 10 → **1틱**) |
| Amoy prod | 47882880 | 47882890 | 10 블록 (**1틱**) |
| 로컬 hardhat | 1 | 4 | 3 블록 |

배포 스크립트가 `INDEXER_START_BLOCK` 을 *"세 deploymentBlock 중 가장 작은 값"* 으로 찍어 주기
때문에 성립하는 성질이다. 주소별 시작 블록(`WatchedAddress.startBlock` + 새 env)을 만드는 선택지도
검토했지만, **지금 없는 문제를 막으려고 env 키와 분기를 늘리는 것**이라 택하지 않았다
(CLAUDE.md §2-2). 남는 위험과 되돌리는 방법은 §5 에 적었다.

## 4. 검증 결과 — 실제로 돌린 것

| 명령 | 결과 |
|---|---|
| `pnpm exec jest`(대상 4개 스펙) | ✅ 4 suites / **68 tests** 통과 |
| `pnpm --filter be test` (단위 전체) | ✅ 78 suites / **1720 tests** 통과 |
| `pnpm --filter be test:e2e` | ✅ 49 suites / **992 tests** 통과 · 44 skipped (§5 참고) |
| `pnpm typecheck` | ✅ be · fe · contracts · shared 전부 통과 |
| `pnpm lint` | ✅ 통과 |

lint · typecheck 는 MR 직전에 **각각 한 번만** 돌렸다 (CLAUDE.md §5).

**새로 추가한 검증**

| 스펙 | 무엇을 막는가 |
|---|---|
| `env.schema.spec` — 세 주소 각각 "빠지면 거부" | 셋 중 하나만 빠져 반쪽짜리로 뜨는 것 |
| `env.schema.spec` — 중복 쌍 3건 (`market=token` · `market=playerCard` · `token=playerCard`) | 커서 행이 서로를 덮어써 로그가 조용히 사라지는 것 |
| `chain.module.spec` — mock·rpc 모두 주소 셋 | **mock 에만 빠져 로컬에서 NFT 경로가 안 도는 것** |
| `chain.module.spec` — 라벨-주소 짝 (세 자리 전부) | 주소를 뒤바꿔 넣어도 조회는 성공해 버리는 것 |
| `chain.module.spec` — `CHAIN_PLAYER_CARD_ADDRESS` 없으면 부팅 실패 | 새 키가 조용히 무시되던 상태로 되돌아가는 것 |

## 5. 아직 안 끝난 것 · 남은 위험

### 5-1. 실제 Amoy 로그 수집은 검증하지 못했다

로컬은 `CHAIN_ADAPTER=mock` 이고 rpc 로 띄우려면 Amoy 자격이 필요하다. e2e 의
`rpc-chain.integration-spec` 등 3개(44 tests)는 `CHAIN_E2E_*` 미설정으로 **원래부터 skip** 된다 —
이 변경과 무관한 기존 상태다. 여기서 확인한 것은 *"부팅되고, 주소 목록이 셋이고, 기존 둘이 그대로
돈다"* 까지이며, **세 번째 주소로 로그가 실제로 들어오는 것은 읽을 내용이 생기는
[-757](https://ssafy.atlassian.net/browse/S15P21A503-757) 에서 확인해야 한다.**

### 5-2. RPC 소모가 약 40% 증가한다 — 예상된 비용

틱당 `eth_getLogs` 가 2회 → 3회. 티켓과 [ADR-0014](../../adr/0014-nft-image-pin-on-mint.md) 가
알려진 비용으로 인정한 부분이라 최적화하지 않았다(주소를 묶어 한 번에 부르려면 주소별 커서 구조를
갈아엎어야 한다). **Alchemy 무료 티어의 분당 한도를 쓰고 있다면 이 증가분을 함께 봐야 한다.**

### 5-3. 커서 따라잡기 지연 — §3-6 결정의 대가

새 커서는 `INDEXER_START_BLOCK` 에서 출발한다. **이미 한참 돌던 서버**에 이 변경을 얹으면 기존 두
커서는 머리 근처인데 새 커서만 뒤에서 시작해, 그 간격을 배치 10 · 3초로 따라잡아야 한다
(순 접근 속도 = 소모 3.33블록/초 − 생산 1블록/초 = 2.33블록/초 → 하루치 86,400블록이면 **약 10시간**, 대략 늦어진 시간의 40%). 기준점은 **서버 재배포 시점이 아니라 -704 컨트랙트 배포 시점**이다 — 뒤처지는 양은 `(-756 배포 시점) − (-704 배포 시점)` 이다. 둘 다 2026-09-18 이라 같은 날 올리면 수천 블록(따라잡기 수십 분)에 그치지만,
**prod 반영이 늦어질수록 첫 따라잡기가 길어진다.**

- 잃는 것은 **지연뿐이고 로그 누락이 아니다.**
- 급하면 되돌릴 수 있다 — `indexer_cursors` 에 `<chainId>:<소문자 PlayerCard 주소>` 행을
  `lastProcessedBlock = 배포블록 − 1` 로 미리 넣으면 그 구간을 건너뛴다.

### 5-4. 배포 전에 **사람이** 해야 하는 것

🔴 **`CHAIN_ADAPTER=rpc` 인 서버의 `.env` 에 `CHAIN_PLAYER_CARD_ADDRESS` 가 있어야 한다. 없으면
이 브랜치 머지 후 부팅이 실패한다.**

- 값은 `contracts/deployments/80002.<env>.json` 의 `contracts.PlayerCard.address` 에서 읽는다.
  **dev 와 prod 파일을 헷갈리면 안 된다** — 반대쪽 주소도 형식이 멀쩡해 부팅은 성공하고, 한참 뒤에
  *"내 카드가 안 보인다"* 로 드러난다.
- `be/.env.dev` · `be/.env.prod` 는 **git 추적 대상이 아니다**(`.env.example` · `.env.test` 만 커밋된다).
  로컬 작업본의 낡은 주석은 고쳤지만 **배포 서버의 파일은 그 손길이 닿지 않는다.**
- 현재 dev 는 `CHAIN_ADAPTER=mock` 이라 즉시 영향은 prod 쪽이다 (`infra/CI-CD.md` §11).

### 5-5. 문서에 남은 흔적

[`docs/adr/0015-player-card-contract.md`](../../adr/0015-player-card-contract.md) §뒤따르는 결정의
*"세 번째 감시 주소 추가 — BE 파트"* 항목은 **이 티켓이 닫았다.** ADR 본문은 결정 당시의 기록이라
고치지 않았다 — 닫혔다는 표시는 이 결과 문서가 진다.

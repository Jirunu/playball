# S15P21A503-756 — PlayerCard 를 인덱서 감시 주소에 추가 (결과)

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-756](https://ssafy.atlassian.net/browse/S15P21A503-756) |
| 브랜치 | `feature/S15P21A503-756-indexer-player-card-address` |
| 계획서 | [`docs/plan/backend/S15P21A503-756-indexer-player-card-address.md`](../../plan/backend/S15P21A503-756-indexer-player-card-address.md) |
| 상위 에픽 | [S15P21A503-698](https://ssafy.atlassian.net/browse/S15P21A503-698) — [DEV-블록체인] 카드 NFT 발행 |

**한 줄 결과**: 인덱서의 감시 주소가 **둘에서 셋으로** 늘었다. `CHAIN_PLAYER_CARD_ADDRESS` 가
`WATCHED_ADDRESSES` 에 들어가고 `WatchedAddress.label` 에 `playerCard` 갈래가 생겼다.
**화면 동작은 하나도 바뀌지 않는다** — 로그를 실제로 읽어 쓰는 것은
[-757](https://ssafy.atlassian.net/browse/S15P21A503-757) 이다.

> ⚠️ **완료 기준 1번(env 스키마 · rpc 필수 검증)은 이 MR 이 아니라
> [-761](https://ssafy.atlassian.net/browse/S15P21A503-761) 이 먼저 채웠다.** 착수 뒤에 그쪽이
> 머지돼 병합에서 드러났고, 내 중복 구현은 버렸다 — §1 · §3-1.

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

### 🔴 착수 뒤에 절반이 다른 티켓에서 해결됐다 — [-761](https://ssafy.atlassian.net/browse/S15P21A503-761)

이 문서를 처음 쓴 뒤 `develop` 을 병합하면서 드러난 사실이다. **`-761`(NFT 발행 전송)이
같은 env 키를 먼저 필요로 해서, 위 두 줄 중 첫 줄을 이미 없앴다.** 그쪽은 감시 주소가 아니라
**릴레이어의 `mintFor` 대상이자 사용자 서명의 EIP-712 도메인 `verifyingContract`** 로 이 값을 쓴다.

| 티켓 | 한 일 |
|---|---|
| **-761** (먼저 머지됨) | `CHAIN_PLAYER_CARD_ADDRESS` 키 선언 · rpc 필수 `refine` · 나머지 두 주소와 중복 금지 `refine` |
| **-756** (이 티켓) | **감시 주소 목록에 추가** · `label` 유니온 확장 · 커서 시작 블록 결정 · 문서 정리 |

그래서 **완료 기준 1번(env 스키마 · rpc 검증)은 이 MR 이 아니라 `-761` 이 채웠다.** 병합 과정에서
내가 먼저 쓴 중복 구현(키 선언 · 합친 필수 refine · 집합 기반 중복 검사)은 **전부 버리고 `-761`
쪽을 남겼다** — 검증 범위가 같고, 그쪽 주석이 EIP-712 맥락까지 담고 있어 더 많은 것을 설명한다.
자세한 내용은 §3-1.

남은 문제는 두 번째 줄이다. **감시 목록에 없으니 `eth_getLogs` 대상이 아니고, NFT 로그는 여전히
한 줄도 들어오지 않는다.** 이 티켓은 그 배관을 잇는다.

## 2. 구조 — 무엇이 어디에 생겼나

### 2-1. 감시 주소가 만들어지는 경로 (바뀐 지점에 ✏️)

```text
 be/.env*
    │  CHAIN_MARKET_ADDRESS · CHAIN_POINT_TOKEN_ADDRESS · CHAIN_PLAYER_CARD_ADDRESS ✏️
    ▼
 env.schema.ts (zod)            ← 키 선언 + rpc 필수 refine + 중복 금지 refine (**-761 이 이미 해 뒀다**)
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
| 코드 | [`be/src/clients/chain/chain.port.ts`](../../../be/src/clients/chain/chain.port.ts) | `label` 유니온에 `'playerCard'` |
| 코드 | [`be/src/clients/chain/chain.module.ts`](../../../be/src/clients/chain/chain.module.ts) | mock·rpc 목록에 세 번째 주소 |
| 테스트 | `chain.module.spec.ts` | 목록이 셋인지 · 라벨-주소 짝 유지 |
| 문서 | `be/.env.example` · `be/src/clients/README.md` | 낡은 *"조용히 무시된다"* 문단 교체 · `-761`/`-756` 역할 구분 |

`env.schema.ts` 는 **이 MR 이 건드리지 않는다.** `-761` 이 이미 해 뒀다(§1).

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

### 3-1. `env.schema.ts` — **이 MR 은 손대지 않았다**

착수 시점에는 여기에 키가 없어서 내가 직접 넣었지만, `develop` 을 병합해 보니
[-761](https://ssafy.atlassian.net/browse/S15P21A503-761) 이 먼저 같은 일을 해 뒀다(§1).
**중복 구현을 남기지 않고 전부 `-761` 쪽으로 되돌렸다.**

| 내가 썼던 것 | `-761` 이 이미 가진 것 | 판단 |
|---|---|---|
| 키 선언 + 인덱서 관점 주석 | 키 선언 + EIP-712 `verifyingContract` 관점 주석 | **`-761` 채택** — 같은 검증에 설명이 더 많다 |
| 기존 "두 주소 필수" refine 에 합침 | 독립 refine (`rpc 면 PlayerCard 필수`) | **`-761` 채택** — 메시지가 원인을 더 정확히 지목한다 |
| 세 주소를 집합으로 모아 중복 검사 | `playerCard ∉ {market, token}` refine — 기존 `market ≠ token` 과 합쳐 **3쌍 전부** 커버 | **`-761` 채택** — 커버 범위가 같다 |
| 스펙 3건(필수 누락 · 중복 쌍 · 대소문자) | 같은 3건이 이미 있음 | **`-761` 채택** |

그래서 병합 뒤 이 MR 의 `env.schema.ts` · `env.schema.spec.ts` diff 는 **0줄**이다.
`admin-tx.module.spec.ts` · `relayer-tx.module.spec.ts` · `test/reconcile.integration-spec.ts` 도
같은 이유로 되돌렸다 — 새 키를 rpc 픽스처에 넣는 일을 `-761` 이 이미 했다.

> **교훈 하나.** 착수 전에 확인한 것은 `develop` 의 그 시점 상태뿐이었고, **같은 에픽의 다른
> 티켓이 같은 파일을 향해 달리고 있는지는 보지 않았다.** `-761` 과 `-756` 은 둘 다 에픽
> [-698](https://ssafy.atlassian.net/browse/S15P21A503-698) 아래에 있고 같은 env 키를 필요로 한다.
> 병합 시점에 드러나 잃은 것은 없지만, 착수 시점에 열려 있는 형제 티켓을 훑었다면 중복 구현
> 자체를 안 썼을 것이다.

### 3-2. `chain.port.ts` · `chain.module.ts` — **이 MR 의 본체**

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

### 3-3. 커서 시작 블록 — **정한 것** (완료 기준 3번)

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

아래는 **`develop` 병합 이후** 다시 돌린 결과다 (병합 전 수치: 단위 1720 · e2e 992).

| 명령 | 결과 |
|---|---|
| `pnpm --filter be test` (단위 전체) | ✅ 80 suites / **1770 tests** 통과 |
| `pnpm --filter be test:e2e` | ✅ 51 suites / **1009 tests** 통과 · 44 skipped (§5-1) |
| `pnpm typecheck` | ✅ be · fe · contracts · shared 전부 통과 |
| `pnpm lint` | ✅ 통과 |
| `pnpm depcruise` | ✅ 403 modules · 위반 0 |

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

### 5-3. 커서 따라잡기 지연 — §3-3 결정의 대가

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

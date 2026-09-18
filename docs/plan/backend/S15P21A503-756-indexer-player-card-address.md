# S15P21A503-756 — PlayerCard 를 인덱서 감시 주소에 추가

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-756](https://ssafy.atlassian.net/browse/S15P21A503-756) |
| 제목 | [BE] PlayerCard 를 인덱서 감시 주소에 추가 |
| 브랜치 | `feature/S15P21A503-756-indexer-player-card-address` (`develop` 에서 딴다) |
| 담당 | 이정태 |
| 상위 에픽 | [S15P21A503-698](https://ssafy.atlassian.net/browse/S15P21A503-698) — [DEV-블록체인] 카드 NFT 발행 |
| 스토리 포인트 | 미지정 |
| 관련 | [-704](https://ssafy.atlassian.net/browse/S15P21A503-704) 가 이 티켓을 **blocks** (완료됨) · 이 티켓이 [-757](https://ssafy.atlassian.net/browse/S15P21A503-757) 을 **blocks** |

**완료 기준** (티켓 원문)

1. `CHAIN_PLAYER_CARD_ADDRESS` 가 env 스키마에 있고 rpc 모드에서 검증된다
2. `WatchedAddress.label` 유니온에 `playerCard` 가 들어간다 (지금은 `'market' | 'token'` 닫힌 유니온)
3. 새 주소의 인덱서 커서 시작 블록을 어떻게 잡을지 정한다 — 기본이 `INDEXER_START_BLOCK` 이라 배포 블록이 아니다
4. 감시 주소가 셋이 돼도 기존 두 주소의 인덱싱이 그대로 동작한다

**티켓이 이 자리에서 정하라고 한 것**: 완료 기준 3번(커서 시작 블록). → §7 열린 질문 Q1 에 선택지를 적었다. **사용자 확인 전에는 코드를 건드리지 않는다.**

---

## 1. 왜 이 작업이 필요한가

[-704](https://ssafy.atlassian.net/browse/S15P21A503-704) 가 Amoy dev·prod 에 `PlayerCard` 를 배포했고
주소도 이미 `be/.env.dev` · `be/.env.prod` 에 적혀 있다. **그런데 그 줄은 아무 일도 하지 않는다.**

```text
be/.env.dev:51   CHAIN_PLAYER_CARD_ADDRESS=0xE5270b...   ← env.schema.ts 에 키가 없다 → 파싱 결과에서 사라진다
                                                          ← ChainModule 감시 목록에도 없다 → eth_getLogs 대상이 아니다
```

`be/.env.example:137` 이 이 상태를 스스로 적어 뒀다 — *"지금 넣어도 **조용히 무시된다**"*.
그래서 **NFT 로그가 한 줄도 인덱서로 들어오지 않는다.** 다음 티켓
[-757](https://ssafy.atlassian.net/browse/S15P21A503-757)(`Transfer` 로그로 `tokenId` 기록)은
읽을 로그 자체가 없어 시작할 수 없다. 이 티켓은 **그 배관만** 잇는다.

근거 문서: [`docs/adr/0015-player-card-contract.md`](../../adr/0015-player-card-contract.md) §뒤따르는 결정
— *"세 번째 감시 주소 추가 — BE 파트"* · [`docs/adr/0014-nft-image-pin-on-mint.md`](../../adr/0014-nft-image-pin-on-mint.md) §뒤따르는 결정 — *"인덱서 감시 주소 추가 비용"*.

## 2. 현재 상태

### 2-1. 감시 주소가 만들어지는 경로

```text
be/.env*  ──→  env.schema.ts (zod)  ──→  ConfigService  ──→  ChainModule(WATCHED_ADDRESSES)  ──→  IndexerService
               ① 키가 없다                                  ② 목록이 둘뿐이다                    ③ 주소마다 커서 1개
```

| 파일 | 지금 | 티켓이 요구하는 것 |
|---|---|---|
| [`be/src/common/config/env.schema.ts:129-138`](../../../be/src/common/config/env.schema.ts) | `CHAIN_MARKET_ADDRESS` · `CHAIN_POINT_TOKEN_ADDRESS` 둘만 선언 | 세 번째 키 추가 + rpc 검증 |
| [`be/src/clients/chain/chain.port.ts:195-200`](../../../be/src/clients/chain/chain.port.ts) | `label: 'market' \| 'token'` 닫힌 유니온 | `'playerCard'` 추가 |
| [`be/src/clients/chain/chain.module.ts:19-51`](../../../be/src/clients/chain/chain.module.ts) | mock 2개 / rpc 2개 | 3개 |
| [`be/src/indexer/indexer.service.ts:217-266`](../../../be/src/indexer/indexer.service.ts) | 주소 목록을 그대로 순회 — **수정 불필요** | 그대로 |

인덱서는 주소 개수를 하드코딩하지 않는다. `planAddresses` 가 `this.watched` 를 `map` 하고
`getEvents` 를 `Promise.all` 로 주소마다 호출하므로, **목록에 하나를 더 넣는 것만으로 동작한다.**

### 2-2. 세 번째 주소를 넣으면 실제로 무엇이 들어오나 — 지금은 **아무것도 안 들어온다**

`PlayerCard` 가 내는 로그는 둘이고, 둘 다 현재 코드에서 걸러진다.

| 로그 | 지금 코드의 처리 | 어디 |
|---|---|---|
| `Transfer` (ERC-721) | **의도적으로 건너뛴다.** ERC-20 과 `topic0` 가 같아 topic 개수(4개)로 가려내고 원장에도 넣지 않는다 ([-714](https://ssafy.atlassian.net/browse/S15P21A503-714)) | [`rpc-chain.adapter.ts:372-384`](../../../be/src/clients/chain/adapters/rpc-chain.adapter.ts) |
| `CardMinted` | `WATCHED_EVENTS` 에 조각이 없다 → `parseLog` 가 `null` → 미등록 이벤트로 건너뛴다. **경고 로그도 안 난다** | [`rpc-chain.adapter.ts:62-65`](../../../be/src/clients/chain/adapters/rpc-chain.adapter.ts) |

> 🔴 **그래서 이 티켓만으로는 화면이 하나도 안 바뀐다.** 늘어나는 것은 틱당 `eth_getLogs` 1회와
> 커서 행 1개뿐이다. 로그를 **읽어서 쓰는 것은 [-757](https://ssafy.atlassian.net/browse/S15P21A503-757)** 이다.
> 이 순서가 맞다 — 주소 없이는 -757 이 시작할 수 없고, 반대로 -757 의 디코딩을 여기서 함께 하면
> 티켓 하나가 두 목적을 갖는다.

### 2-3. 지금 환경별 값

| 환경 | `INDEXER_START_BLOCK` | PlayerCard 배포 블록 | 차이 |
|---|---|---|---|
| Amoy dev (`80002.dev.json`) | 47882847 | 47882856 | 9 블록 |
| Amoy prod (`80002.prod.json`) | 47882880 | 47882890 | 10 블록 |
| 로컬 hardhat (`31337.json`) | 1 | 4 | 3 블록 |

세 환경 모두 **`INDEXER_START_BLOCK` 이 PlayerCard 배포 블록보다 앞선다** — 시작점으로 써도
로그를 놓치지 않는다. 다만 그 사이 간격을 훑는 시간이 문제이고, 그게 완료 기준 3번이다(§7 Q1).

## 3. 무엇을 할 것인가 — 파일 단위

### 3-1. `be/src/common/config/env.schema.ts`

- `CHAIN_PLAYER_CARD_ADDRESS` 를 기존 두 주소와 **같은 형태**로 선언한다 (`0x` + 40자 hex, `optional`).
- rpc 필수 `refine` 에 넣는다 (완료 기준 1번). 기존 메시지에 합칠지 별도 `refine` 으로 둘지는 §7 Q2.
- **주소 중복 금지 `refine` 을 3자 비교로 넓힌다.** 커서 id 가 `chainId:주소` 라서
  두 주소가 같으면 커서 행이 서로를 덮어쓴다 — 기존 `market ≠ token` 검사가 존재하는 이유가 그것이다.
  주소가 셋이 되면 검사해야 할 쌍도 셋(`market-token` · `market-playerCard` · `token-playerCard`)이다.
  **완료 기준 4번("기존 두 주소의 인덱싱이 그대로 동작한다")이 걸리는 지점이 여기다.**

### 3-2. `be/src/clients/chain/chain.port.ts`

- `WatchedAddress.label` 을 `'market' | 'token' | 'playerCard'` 로 넓힌다 (완료 기준 2번).
- JSDoc 의 `('market' | 'token')` 표기도 함께 고친다.

> 유니온을 넓혀도 기존 소비자는 안 깨진다. `label` 을 보는 코드는
> `bets.service.ts:168` 과 `betting-events.service.ts:339` 두 곳뿐이고 둘 다
> `find((a) => a.label === 'market')` 이라 **추가된 갈래를 무시한다.**

### 3-3. `be/src/clients/chain/chain.module.ts`

- rpc 분기: `CHAIN_PLAYER_CARD_ADDRESS` 를 읽어 `{ label: 'playerCard', address }` 를 목록에 추가.
  기존 두 주소와 같은 방식으로 `!value` 방어를 둔다 (refine 뒤의 두 번째 방어선 — 기존 관례 그대로).
- mock 분기: `MOCK_ADDRESSES` 에 `{ label: 'playerCard', address: 'mock-player-card' }` 추가 → §7 Q3.

### 3-4. 테스트

| 파일 | 하는 일 |
|---|---|
| `be/src/common/config/env.schema.spec.ts` | rpc 에서 새 키가 빠지면 거부 · 주소 중복 3쌍 거부 |
| `be/src/clients/chain/chain.module.spec.ts` | mock/rpc 목록이 셋이 되는지 · 라벨-주소 짝 유지 (기존 2개 단정 케이스를 갱신) |

새 스펙 파일을 만들지 않는다. 두 파일 모두 **같은 종류의 검사가 이미 있는 자리**다.

### 3-5. 문서

| 파일 | 고칠 것 |
|---|---|
| `be/.env.example:133-140` | *"🔴 아직 읽지 않는다 / 조용히 무시된다"* 빨간 문단 제거, 세 주소가 모두 필수임을 명시 |
| `be/.env.example:395-397` | Amoy 절의 *"(아직 무동작 — -756)"* 주석 제거 |
| `be/.env.dev` · `be/.env.prod` | *"넣어도 지금은 조용히 무시된다"* 주석 제거 (⚠️ 두 파일 모두 **git 추적 대상이 아니다** — §7 Q4) |
| `be/src/clients/README.md:254` | rpc 필수 목록에 새 키 반영 (한 줄) |

> `docs/adr/0015` 의 §뒤따르는 결정을 여기서 고치지 않는다. ADR 은 결정 당시의 기록이고,
> 이 티켓이 닫았다는 표시는 **결과 문서**가 진다.

## 4. 검증

| 단계 | 확인 방법 |
|---|---|
| 1. env 스키마 | `pnpm --filter be test env.schema` — rpc 에서 키 누락 거부 · 3쌍 중복 거부 |
| 2. 감시 목록 | `pnpm --filter be test chain.module` — mock·rpc 모두 3개, 라벨-주소 짝 유지 |
| 3. 기존 두 주소 회귀 | `pnpm test` (백엔드 단위 + e2e) — 인덱서·릴레이어·베팅 스펙이 모두 통과 |
| 4. 타입 | `pnpm typecheck` — 닫힌 유니온을 넓혔을 때 `switch`/`Record` 누락이 있으면 여기서 드러난다 |
| 5. 린트 | `pnpm lint` |

4·5 는 **MR 직전에 각각 한 번만** 돌린다 (CLAUDE.md §5).

⚠️ **실제 Amoy 로그 수집은 이 티켓에서 검증하지 않는다.** 로컬은 `CHAIN_ADAPTER=mock` 이고
(`be/.env:26`) rpc 로 돌리려면 Amoy 키가 필요하다. 세 번째 주소로 실제 로그가 들어오는 것을 눈으로
보는 것은 **읽을 내용이 생기는 -757** 의 몫이다. 여기서 확인 가능한 것은 "부팅되고, 커서가 셋 생기고,
기존 둘이 그대로 돈다" 까지다. 이 한계를 결과 문서에 적는다.

## 5. 하지 않을 것

- **`PlayerCard` 이벤트 조각(`CardMinted`·ERC-721 `Transfer`)을 `WATCHED_EVENTS` 에 넣지 않는다.** -757 의 범위다.
- **ERC-721 `Transfer` 건너뛰기 로직을 건드리지 않는다.** 지금 그것이 있어서 세 번째 주소를 넣어도
  포인트 잔액 프로젝션이 오염되지 않는다 — 이 티켓이 기대는 안전장치다.
- **`INDEXER_START_BLOCK` 의 의미나 기본값을 바꾸지 않는다.** 기존 두 주소에 그대로 영향이 간다.
- **`replay`·`reorg` 서비스를 건드리지 않는다.** 새 주소는 원장에 행을 만들지 않으므로 대상이 없다.
- **RPC 사용량 절감(주소 묶어서 한 번에 `eth_getLogs`)을 하지 않는다.** 티켓이 40% 증가를
  **알려진 비용으로 인정**했다. 최적화하면 주소별 커서 구조를 갈아엎어야 한다.
- 관련 없는 주변 코드·주석 정리를 하지 않는다.

## 6. 예상 diff 규모

| 구분 | 파일 | 대략 |
|---|---|---|
| 코드 | 3 (`env.schema.ts` · `chain.port.ts` · `chain.module.ts`) | +30줄 |
| 테스트 | 2 | +30줄 |
| 문서 | 4~5 | +20 / −15줄 |

## 7. 열린 질문 — **사용자 확인 완료 (2026-09-18)**

> 네 건 모두 권장안대로 결정됐다. 아래 각 항목의 **결정** 줄이 확정된 답이다.

### Q1. 새 주소의 커서 시작 블록 (완료 기준 3번 — **티켓이 정하라고 한 것**)

> **결정: A — 그대로 `INDEXER_START_BLOCK` 을 쓴다. 코드·env 추가 없음.**

커서 행이 없으면 `INDEXER_START_BLOCK` 부터 읽는다(`indexer.service.ts:240`). 세 환경 모두 그 값이
PlayerCard 배포 블록보다 **앞서므로 로그를 놓치지는 않는다.** 문제는 **따라잡는 시간**이다.
Amoy 는 `INDEXER_BATCH_BLOCKS=10` · `INDEXER_POLL_MS=3000` 이라 **틱당 10블록 / 3초** —
초당 1블록인 Amoy 기준 생산 속도의 3배지만, 뒤처진 양이 크면 그만큼 걸린다.

| 선택지 | 내용 | 비용 | 위험 |
|---|---|---|---|
| **A. 그대로 둔다 (권장)** | playerCard 도 `INDEXER_START_BLOCK` 부터. 코드·env 추가 **0** | 없음 | 배포 시점이 -704 배포(2026-09-18)에서 멀어질수록 따라잡기가 길어진다. 하루 밀리면 ≈ 86,400블록, 순 접근 속도 2.33블록/초(소모 3.33 − 생산 1)로 **약 10시간** — 대략 **늦어진 시간의 40%**. 그동안 기존 두 커서는 정상이고 NFT 로그만 늦는다 |
| **B. 배포 전에 커서 행을 손으로 심는다** | `indexer_cursors` 에 `80002:<playercard>` 행을 `배포블록−1` 로 INSERT | 코드 0, **환경마다 수동 1회** | 잊으면 A 와 같아진다. 저장소에 강제 장치가 없다 |
| **C. 주소별 시작 블록을 만든다** | `WatchedAddress.startBlock?` + `CHAIN_PLAYER_CARD_START_BLOCK`(optional, 없으면 `INDEXER_START_BLOCK`) | 코드 +15줄, env 키 1개, 스펙 1개 | 시작 블록 규칙이 둘로 갈린다. 네 번째 주소가 생기면 이 구조가 이득이 된다 |

**A 를 권장한다.** -704 배포가 **오늘(2026-09-18)** 이라 현재 간격이 한 자릿수 블록이고,
A 의 유일한 손해인 "따라잡는 시간" 이 지금은 사실상 0 이다. 지금 없는 문제를 막으려고
env 키와 분기를 늘리는 것은 CLAUDE.md §2-2(예상에 근거한 것은 넣지 않는다)에 어긋난다.

> ⚠️ **A 를 고르면 prod 반영이 늦어질수록 첫 따라잡기가 길어진다.** 그 경우에도 손실은 지연뿐이고
> 로그 누락은 아니다. 지연이 곤란해지면 그때 B(행 하나 INSERT)로 해결할 수 있다 — 되돌릴 수 없는
> 선택이 아니다. 이 점을 결과 문서에 적는다.

### Q2. rpc 에서 새 키를 **필수**로 할 것인가

> **결정: 필수. 기존 두 주소와 같은 취급 — 값이 없으면 rpc 부팅이 실패한다.**

완료 기준 1번의 *"rpc 모드에서 검증된다"* 를 **기존 두 주소와 같은 필수**로 읽었다. 그러면:

- ✅ `.env.dev` · `.env.prod` 는 이미 값이 있어 영향 없다.
- 🔴 **`CHAIN_PLAYER_CARD_ADDRESS` 없이 `CHAIN_ADAPTER=rpc` 로 띄우던 환경은 부팅이 실패한다.**
  저장소 안에서는 `be/.env` 의 주석 처리된 "실제" 묶음(`be/.env:18-21`)이 해당한다.
  "조용히 무시" 대신 "부팅 실패"를 고르는 것이고, 이 저장소의 기존 선택과 같은 방향이다.

필수가 맞는지, 아니면 **있으면 감시하고 없으면 뺀다**(하위호환)로 갈지 확인이 필요하다.
후자는 `.env.example:137` 이 지적한 *"넣었는데 왜 안 되지"* 를 다시 만든다 — 그래서 **필수를 권장한다.**

### Q3. mock 목록에도 세 번째 주소를 넣을 것인가

> **결정: 넣는다. `mock-player-card` — `chain.module.spec.ts` 의 "가짜 주소 둘" 단정을 갱신한다.**

- **넣는다(권장)**: mock·rpc 의 주소 개수가 같아져 로컬에서도 커서가 셋 생긴다. -757 의 목 기반 스펙이
  `mock-player-card` 로 이벤트를 심을 수 있다. `chain.module.spec.ts:92` 의 *"가짜 주소 **둘**"* 단정을 고쳐야 한다.
- **안 넣는다**: 로컬(`CHAIN_ADAPTER=mock`)에서는 NFT 경로가 영영 안 도는데 **에러도 안 난다** —
  이 저장소가 반복해서 사고로 기록한 모양이다.

### Q4. `be/.env.dev` · `be/.env.prod` 를 고칠 것인가

> **결정: 로컬 작업본의 낡은 주석을 함께 고친다. 두 파일은 git 추적 대상이 아니라 커밋에는 들어가지 않는다.**

두 파일은 **git 추적 대상이 아니다**(`git ls-files be/ | grep env` → `.env.example` · `.env.test` 만 나온다).
로컬 작업본을 고쳐도 커밋에 들어가지 않고, 배포 서버의 파일은 별개다. 그래서:

- 내가 고칠 수 있는 것: `be/.env.example`(커밋됨)의 빨간 주석.
- 사람이 해야 하는 것: **배포 서버의 `.env` 에서 *"조용히 무시된다"* 주석 제거 + 값 확인.**
  Q2 를 필수로 가면 **값이 없는 rpc 환경은 이 MR 머지 후 부팅이 실패**하므로, 배포 전에 반드시 확인해야 한다.

로컬의 두 파일도 함께 고칠지(커밋에는 안 들어감), 손대지 말지 확인이 필요하다.

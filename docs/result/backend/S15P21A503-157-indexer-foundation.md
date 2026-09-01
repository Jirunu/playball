# [S15P21A503-157] 인덱서 기반 구축 결과

| | |
|---|---|
| **티켓** | [S15P21A503-157](https://ssafy.atlassian.net/browse/S15P21A503-157) — `[BE] 인덱서 기반 구축` |
| **브랜치** | `feature/S15P21A503-157-indexer-foundation` |
| **계획서** | [`docs/plan/backend/S15P21A503-157-indexer-foundation.md`](../../plan/backend/S15P21A503-157-indexer-foundation.md) |
| **담당** | 이예준 |

**한 줄 결과** — 주소 하나만 보던 인덱서를 **주소마다 커서 하나**로 넓혔다. 한 틱이 두 커서를
각자의 범위로 조회하고 **같은 트랜잭션에서 함께 전진**시킨다. 이벤트 9종이 원장에 적재되는
것을 통합 테스트로 확인했다.

---

## 0. 개념 정리

### 인덱서 · 원장 · 프로젝션 · 커서

체인에는 "무슨 일이 있었나" 가 **로그**로 남는다. 그걸 읽어 DB에 옮겨 적는 컴포넌트가
**인덱서**다.

```
체인 로그  →  chain_events (원장, append-only)  →  프로젝션 테이블 (조회용)
                     ↑
              indexer_cursors — "어디까지 읽었나"
```

- **원장(`chain_events`)** — 체인에서 본 것을 그대로 쌓는다. `UPDATE`·`DELETE` 를 하지 않는다.
- **프로젝션** — 화면에 보여주기 좋게 미리 계산해 둔 표. 버리고 원장에서 다시 만들 수 있다.
- **커서(`indexer_cursors`)** — 폴링은 "지난번에 어디까지 읽었나" 를 기억해야 이어받을 수 있다.

### 확정 블록 (`CHAIN_CONFIRMATIONS`)

체인은 최근 블록이 **되돌려질 수 있다**(리오그). 그래서 인덱서는 체인 머리보다 몇 블록 뒤에서
따라간다. 되돌림 처리를 구현하지 않는 대가다([ADR-0002](../../adr/0002-indexer-single-writer.md)).

```
safeHead = latest − CHAIN_CONFIRMATIONS
```

### 왜 주소가 둘인가

읽어야 하는 로그가 두 컨트랙트에 나뉘어 있다.

| 컨트랙트 | 로그 | 없으면 |
|---|---|---|
| `PredictionMarket` | 이벤트 생성 · 베팅 확정/거절 · 정산 · 취소 · 수령 · 환불 · 인출 (8종) | 화면에 이벤트가 하나도 안 보인다 |
| `PointToken` | `Transfer` — 민팅은 `from=0x0`, 소각은 `to=0x0` | **표시 잔액이 영원히 0이다** |

---

## 1. 구조 — 무엇이 어디에 생겼나

```text
be/src/clients/chain/
├── chain.port.ts                    수정  getEvents 에 addresses · WatchedAddress · WATCHED_ADDRESSES 토큰
├── watched-events.ts                신규  이벤트 이름 9종 + ABI 조각
├── chain.module.ts                  수정  주소 두 개를 토큰으로 내보낸다
└── adapters/
    ├── rpc-chain.adapter.ts         수정  다중 주소 · 조각 없는 이벤트 부팅 경고
    ├── rpc-chain.adapter.spec.ts    수정  데모 대조 → ERC20 Transfer 표준 검증
    ├── mock-chain.adapter.ts        수정  주소 필터
    └── mock-chain.adapter.spec.ts   수정  주소 필터 5케이스 추가

be/src/indexer/indexer.service.ts    수정  커서 둘 · 범위 둘 · 병합 (§2-1)
be/src/clients/chain/admin-tx.module.spec.ts  수정  주소 변수 이름 변경 반영
be/src/common/config/env.schema.ts   수정  주소 변수 정리 (§2-4)
be/.env.example                      수정  같음
docs/ARCHITECTURE.md                 수정  환경변수 표 · 디렉터리 지도 · 불변식 1개 추가
be/test/indexer.integration-spec.ts  수정  주차 해제 — 12건 (§3-1)
be/test/rpc-chain.integration-spec.ts  삭제  대상 컨트랙트 소멸 (§4-2)
```

### 1-1. 데이터 흐름

```
tick() 한 번
  │
  ├─ safeHead = latest − CHAIN_CONFIRMATIONS
  │
  ├─ planAddresses()          커서 두 행을 한 번의 findMany 로 읽어
  │   ├ market: 커서 120 → 범위 121..safeHead
  │   └ token : 커서  80 → 범위  81..safeHead      ← 범위가 다르다
  │
  ├─ getEvents(범위, [주소])  주소마다 따로 조회 (Promise.all)
  ├─ 병합 후 (블록, logIndex) 오름차순 정렬
  │
  └─ $transaction {
        원장 적재 (중복은 skipDuplicates 로 걸러짐)
        핸들러 실행 (지금은 0개)
        커서 market 전진 · 커서 token 전진      ← 둘이 같은 트랜잭션
     }
```

---

## 2. 코드 — 무엇을 왜 그렇게 했나

### 2-1. 커서는 둘, 트랜잭션은 하나 ← 이 티켓의 핵심

티켓은 "두 고정 주소의 **커서 분리**" 를 요구한다. 그런데 커서를 나누는 가장 단순한 구현 —
인덱서 인스턴스를 둘로 만드는 것 — 은 **트랜잭션도 둘로 만든다.** 거기서
[ADR-0002](../../adr/0002-indexer-single-writer.md)와 충돌한다.

그 ADR과 `ARCHITECTURE.md` 의 첫 번째 불변식이 **"원장 기록·통계 갱신·커서 전진이 같이
커밋된다"** 를 요구한다. 깨지면 "커서만 앞서고 통계가 빈 상태가 생기는데 재실행으로 복구되지
않는다". 실제 증상은 정산(마켓)과 잔액(토큰)이 다른 시점에 반영되어 **화면이 서로 어긋나는
것**이다.

걸린 지점은 "인스턴스 2개" 였다. 그런데 **커서가 둘인 것과 트랜잭션이 둘인 것은 다른 문제다.**
한 틱이 두 커서를 읽고 한 트랜잭션 안에서 둘을 함께 전진시키면 양쪽 요구를 모두 만족한다.

커서를 나누는 실익은 **두 컨트랙트의 배포 블록이 다르다**는 것이다. 커서 하나면 더 이른 배포
블록부터 양쪽을 훑어야 하고, 나중에 컨트랙트가 하나 더 붙으면 그것도 처음부터 다시 훑는다.

구현에서 나온 부산물 — 커서를 `findMany` 한 번으로 읽고 `AddressPlan` 배열로 만든다.
주소마다 `findUnique` 를 부르면 주소가 늘 때마다 쿼리가 늘어난다.

```ts
interface AddressPlan {
  watched: WatchedAddress;
  cursorKey: string;
  from: bigint;
  to: bigint | null;   // null = 이번 틱에 처리할 것이 없다
}
```

`to: null` 을 두어 "이 주소는 이미 safeHead 에 닿아 있다" 를 표현했다. 그 주소는 조회도
커서 갱신도 건너뛴다 — 안 그러면 같은 값으로 매 틱 `upsert` 를 부른다.

### 2-2. 감시 주소를 어댑터가 아니라 DI 토큰으로 넘긴다

```ts
export const WATCHED_ADDRESSES = Symbol('WATCHED_ADDRESSES');
export interface WatchedAddress { label: 'market' | 'token'; address: string; }
```

**어댑터는 "주어진 주소의 로그를 가져오는 것" 만 알고, 어느 주소를 볼지는 설정이 정한다.**
어댑터 안에 주소를 넣으면 커서를 주소별로 나눌 수 없다 — 두 커서가 서로 다른 블록에 있을 때
범위를 따로 요청해야 하기 때문이다. 그래서 포트 시그니처도 바뀌었다.

```ts
getEvents(fromBlock, toBlock, addresses: readonly string[]): Promise<NormalizedChainEvent[]>
```

처음에 이 토큰과 인터페이스를 `chain.module.ts` 에 뒀다가 **`chain.port.ts` 로 옮겼다.**
인덱서가 모듈 파일을 import 할 이유가 없고, `CHAIN_PORT` 가 이미 포트 파일에 있어 같은 자리가
맞다. `label` 을 둔 이유는 로그 메시지다 — `커서 전진 [market 120→170, token 80→130]` 처럼
사람이 읽을 수 있어야 한다.

### 2-3. 이름과 ABI 조각을 분리했다 ← 판단이 필요했던 지점

`watched-events.ts` 는 **이름 9종**과 **ABI 조각**을 따로 둔다. 이유가 있다.

**이름만으로는 로그를 파싱할 수 없다.** 파라미터 타입과 `indexed` 여부까지 맞아야
`topic0`(= `keccak256(시그니처)`)이 일치하고, **어긋난 조각은 로그를 조용히 건너뛴다.**

착수 시점에는 컨트랙트 ABI 가 미확정이라 **이름만 정하고 조각은 아는 것(`Transfer`)만
채울** 계획이었다. 9종을 추정으로 채우면 9개를 다 틀릴 수 있고, 틀린 조각은 rpc 경로가 로그를
조용히 버리게 만들기 때문이다.

**작업 중 Phase 0 합의 가이드 D1 이 공유되어 8종 시그니처가 확정됐다.** 추정했던 이름 8종이
D1 과 **정확히 일치**해서 조각을 그대로 채웠다.

침묵을 막는 장치는 남겨 뒀다 — 부팅 때 조각 없는 이벤트를 세어 경고한다. 지금은 0건이지만,
나중에 이름이 늘고 조각이 안 따라오면 그때 울린다.

**topic0 을 고정값으로 잠갔다.** 배포 산출물이 아직 없어 대조할 대상이 없으므로,
`-153` 이 관리자 함수 셀렉터를 리터럴로 박은 것과 같은 방식을 썼다. 인자 타입이 하나만 달라도
값이 바뀐다.

```
EventCreated  0xe14b7e83…    BetPlaced   0xbfcd8f4e…    BetRejected  0x53c50020…
EventSettled  0x6b978324…    Cancelled   0xdc3cb569…    Claimed      0x4ec90e96…
Refunded      0x7ca5472b…    Withdrawn   0x92ccf450…    Transfer     0xddf252ad…
```

`indexed` 배치도 함께 잠갔다. **topic0 이 맞아도 indexed 배치가 틀리면 디코딩 값이 어긋난다** —
조각이 아예 없는 것보다 찾기 어려운 실패다. `eventId` 로 이벤트별 필터, 지갑 주소로 내 이력
필터가 가능한지를 테스트가 확인한다.

### 2-4. 주소 환경변수를 정리했다 (`-155` 에서 이월)

| 변수 | 처리 |
|---|---|
| `CHAIN_CONTRACT_ADDRESS` | **제거.** 삭제된 데모 컨트랙트를 가리키는 잔재였다 |
| `CHAIN_MARKET_ADDRESS` | 유지 — 인덱서도 이 값을 읽게 됐다 |
| `CHAIN_POINT_TOKEN_ADDRESS` | **신규.** `rpc` 일 때 필수 |

refine 을 하나 더 넣었다 — **두 주소가 같으면 부팅이 실패한다.** 커서 id 가
`${chainId}:${address}` 라서 같은 주소면 두 행이 같은 id 가 되어 **서로를 덮어쓴다.**
`-155` 에서 관리자 키와 릴레이어 키에 같은 검사를 넣은 것과 같은 성질이다.

기존 refine 도 쪼갰다. `CHAIN_RPC_URL` · 주소 2종 · 관리자 키를 한 메시지에 묶어 두면
무엇이 빠졌는지 안 보인다.

### 2-5. 목 어댑터가 주소를 걸러낸다

한 줄 추가지만 없으면 이 티켓을 시험할 수 없다.

```ts
const wanted = new Set(addresses.map((a) => a.toLowerCase()));
```

실제 체인의 `eth_getLogs` 는 `address` 필터를 받는다. 목이 그걸 무시하면 **"커서를 주소별로
나눈다" 는 성질을 목에서 시험할 수 없다.** 대소문자를 눌러 비교한다 — 같은 주소를 체크섬
표기로 쓰는 곳과 소문자로 쓰는 곳이 섞여 있다.

rpc 어댑터에는 반대 방향의 가드를 넣었다.

```ts
if (addresses.length === 0) return [];
```

빈 목록으로 `eth_getLogs` 를 부르면 **주소 필터가 없는 조회가 되어 체인 전체 로그가 온다.**
호출자의 실수가 조용히 "전체 조회" 로 넓어지지 않게 끊는다.

---

## 3. 검증 결과

```powershell
pnpm --filter be test        # 6 suites / 46 passed
pnpm --filter be test:e2e    # 3 suites / 12 passed, 8 todo
pnpm --filter @app/shared test  # 32 passed (회귀 없음)
pnpm typecheck               # be · fe · contracts · packages/shared 전부 통과
pnpm lint                    # 통과
pnpm depcruise               # no violations (72 modules / 186 deps)
```

### 3-1. 통합 테스트가 지키는 것

주차돼 있던 `it.todo` 3개를 12건으로 되살렸다. 무엇을 잡는지가 숫자보다 중요하다.

| 테스트 | 지키는 불변식 |
|---|---|
| 원장 적재와 커서 전진이 함께 일어난다 | 한 트랜잭션 |
| **커서가 주소마다 하나씩 생긴다** | 체크리스트 ① |
| **두 주소의 커서가 독립적으로 전진한다** | 한쪽만 되돌려도 다른 쪽은 그대로 |
| 확정 블록 수만큼 뒤에서 따라간다 | `safeHead` 밖은 적재되지 않는다 |
| **원장은 append-only — 재처리해도 건수가 늘지 않는다** | 체크리스트 ②③ |
| 같은 블록 안에서는 `logIndex` 오름차순 | 순서 보존 — replay 결과가 폴러와 같아야 한다 |
| **이벤트 전 종류가 원장에 적재된다** | **완료 기준** |
| 이벤트가 없어도 커서는 전진하고, 할 일이 없으면 그대로다 | 빈 구간 통과 · 불필요한 upsert 없음 |

### 3-2. 구현 중 부딪힌 것 — 목 어댑터의 블록 0

처음 통합 테스트가 5건 실패했다. 원인은 목 어댑터의 성질이었다.

`MockChainAdapter.emit()` 은 **호출 시점의 높이**에 이벤트를 기록한다. 새 어댑터의 높이는 0이고,
커서 0 은 "블록 0 까지 처리했다" 는 뜻이라 첫 조회 범위가 `from = 1` 이다.
**즉 블록 0 에 심은 이벤트는 영원히 읽히지 않는다.**

버그가 아니라 커서 규약의 결과다. `beforeEach` 에서 한 칸 전진시켜 이후 `emit` 이 모두 블록 1에
들어가게 하고, 그 이유를 주석으로 남겼다.

---

## 4. 아직 안 끝난 것 · 남은 위험

### 4-1. 완료 기준 대비

| 체크리스트 | 상태 |
|---|---|
| PointToken·PredictionMarket 두 고정 주소의 커서 분리 | ✅ 커서 둘 + 트랜잭션 하나 |
| 원장 append-only | ✅ 이미 만족하던 것을 테스트로 고정 |
| 재처리 멱등 | ✅ 같음 |
| **목 어댑터로 이벤트 전 종류가 원장에 적재된다** | ✅ 9종 (마켓 8 + 토큰 1) |

### 4-2. 삭제한 파일 — 기법은 이관했다

`be/test/rpc-chain.integration-spec.ts` 를 지웠다. `DemoEmitter` 를 상대로 하는 테스트인데 그
컨트랙트가 코드베이스에서 사라져 돌릴 수 없고, 남겨 두면 `CHAIN_TESTS=off` 없이 실행할 때마다
실패한다.

**지우기 전에 `-160`(실체인 전환 검증)에 코멘트로 검증 기법을 옮겨 적었다** — 명시적 옵트아웃
방식, 체인 존재 확인, 테스트가 스스로 상황을 만드는 방법, uint256 최대값·다중 `logIndex`·순서
확인이라는 필수 4항목. 원본은 git 이력에 남는다.

### 4-3. 남은 위험

| 위험 | 내용 |
|---|---|
| **배포 ABI 와 대조하지 않았다** | topic0 을 고정값으로 잠갔지만 그 값의 출처는 합의 가이드 D1 이라는 **문서**다. 컨트랙트가 실제로 그 시그니처로 배포됐는지는 `-159` 배포 후 `-160` 이 대조해야 한다 |
| **프로젝션 핸들러가 0개다** | `HANDLERS` 는 의도적으로 비어 있다. 이벤트는 원장에만 쌓이고 건너뛰어진다. 화면에 보이는 것은 아무것도 없다 |
| **`resetProjections` 가 no-op** | 비울 프로젝션이 없다. 첫 핸들러 티켓이 채워야 하고, **빠뜨리면 replay 가 "재구축했다" 고 거짓말한다** |
| **실체인 검증을 못 했다** | 컨트랙트가 배포돼 있지 않다. `-159` 배포 → `-160` 검증. 특히 **두 커서가 실제 RPC 지연 아래에서도 한 트랜잭션에 머무는지**는 확인되지 않았다 |
| **배포 블록에서 시작하지 않는다** | 커서를 나눈 실익이 "각자 자기 배포 블록에서 출발" 인데, 초기값은 여전히 0이다. 배포 산출물의 `deploymentBlock` 을 읽어 커서 초기값을 넣는 일은 `-159` 와 맞물린다 |

### 4-4. 실제 소요

SP 5(2~3일)로 잡혀 있었다. 착수 전에 "체크리스트 셋 중 둘은 이미 만족" 을 확인한 것이 컸다 —
실질 작업은 커서 분리 하나와 그 증명이었다. 티켓을 쪼개지 않고 커밋만 나눈 판단은 맞았다고
본다. 포트 시그니처를 안 바꾸면 커서를 못 나누고, 커서를 안 나누면 테스트할 것이 없어서
중간 커밋이 컴파일되지 않는다.

예상 밖이었던 것은 둘이다 — 토큰을 모듈 파일에 뒀다가 포트로 옮긴 것(§2-2), 목 어댑터의
블록 0 성질(§3-2).

# [S15P21A503-157] 인덱서 기반 구축 작업 계획

| | |
|---|---|
| **티켓** | [S15P21A503-157](https://ssafy.atlassian.net/browse/S15P21A503-157) — `[BE] 인덱서 기반 구축` |
| **브랜치** | `feature/S15P21A503-157-indexer-foundation` |
| **담당** | 이예준 |
| **상위 에픽** | [S15P21A503-2](https://ssafy.atlassian.net/browse/S15P21A503-2) `[DEV] 개발 관련 기본 세팅 준비` |
| **우선순위 · SP** | High · **5** (§7 Q4) |

**완료 기준** (티켓 본문) — 체인 로그 폴링·커서 관리·원장 적재의 공통 골격을 만든다.
체크리스트: ① PointToken과 PredictionMarket 두 고정 주소의 커서 분리 ② 원장 append-only
③ 재처리 멱등. **완료 기준: 목 어댑터로 이벤트 전 종류가 원장에 적재된다.**

---

## 2. 왜 이 작업이 필요한가

### 2-1. 골격은 이미 있다 — 이 티켓은 "만들기" 가 아니라 "두 주소로 넓히기" 다

이걸 먼저 분명히 해야 범위가 잡힌다. `indexer.service.ts` 의 `tick()` 은 이미 한 트랜잭션 ·
재진입 방지 · 멱등 삽입 · `logIndex` 정렬 · 확정 블록 추종을 **전부 갖고 있다.**
워킹 스켈레톤 시절에 만들어져 데모 이벤트로 검증까지 됐다.

체크리스트 셋 중 **둘(원장 append-only · 재처리 멱등)은 이미 만족한다**(§3-1).
남은 것은 하나다 — **주소가 하나뿐이다.**

### 2-2. 통로가 하나라서 두 컨트랙트를 못 읽는다

읽어야 하는 로그가 두 컨트랙트에 나뉘어 있다.

| 컨트랙트 | 로그 | 없으면 |
|---|---|---|
| `PredictionMarket` | 이벤트 생성 · 베팅 확정/거절 · 정산 · 취소 · 수령 · 환불 · 인출 | 화면에 이벤트가 하나도 안 보인다 |
| `PointToken` | `Transfer` (민팅·소각 포함) | **표시 잔액이 영원히 0이다** |

지금은 `CHAIN_CONTRACT_ADDRESS` 하나만 보고, 그 값은 삭제된 데모 컨트랙트를 가리킨다.

### 2-3. 남겨진 인계 표시가 이 티켓을 지목한다

`be/test/indexer.integration-spec.ts` 가 `it.todo` 세 개로 주차돼 있고 파일 머리에 이렇게 적혀
있다.

> 인계 대상: 인덱서 프로젝션 담당 (1주차 "인덱서: 로그 파싱 + 프로젝션")

`-152` 가 데모 프로젝션을 없애면서 검증 대상이 사라져 주차된 것이다. 그중 **원장·커서·멱등에
관한 단정은 프로젝션 없이도 되살릴 수 있고**, 그게 정확히 이 티켓의 체크리스트다.

### 2-4. `-155` 가 주소 정리를 여기로 미뤘다

`-155`(환경변수)가 `CHAIN_POINT_TOKEN_ADDRESS` 추가와 `CHAIN_CONTRACT_ADDRESS` 정리를
**"커서 구조 변경을 동반하므로 `-157` 의 몫"** 이라고 명시하고 넘겼다.

---

## 3. 현재 상태

### 3-1. 이미 되어 있는 것 — 건드리지 않는다

| 성질 | 어디서 | 어떻게 |
|---|---|---|
| **원장 append-only** | `insertIfAbsent()` | `chainEvent.createMany` 만 쓴다. 코드 어디에도 `chainEvent` 의 `update`·`delete` 가 없다 |
| **재처리 멱등** | 스키마 + `insertIfAbsent()` | `@@unique([chainId, txHash, logIndex])` + `skipDuplicates`. **`count === 0` 이면 핸들러를 다시 부르지 않는다** — 이 한 줄이 멱등의 핵심이다 |
| 한 트랜잭션 | `tick()` | 원장 적재 · 핸들러 · 커서 전진이 `$transaction` 하나 안에 있다 |
| 순서 보존 | `sortByBlockAndLogIndex()` | 블록 → `logIndex` 오름차순 |
| 확정 블록 추종 | `tick()` | `safeHead = latest − CHAIN_CONFIRMATIONS` |
| 재진입 방지 | `running` 플래그 | 느린 RPC 에서 틱이 겹쳐도 커서가 경합하지 않는다 |
| 실패 시 커서 미전진 | `safeTick()` | 롤백되고 다음 틱이 같은 구간을 재시도 |
| 트랜잭션 타임아웃 | `tick()` | 60초 (기본 5초로는 이벤트가 몰릴 때 터진다) |

**체크리스트 ②③ 은 이미 만족한다.** 이 티켓에서 할 일은 그것을 **깨지 않은 채 주소를 늘리고,
테스트로 증명**하는 것이다.

### 3-2. 안 되어 있는 것

| 문제 | 현재 코드 |
|---|---|
| **주소가 하나** | `cursorKey` 를 생성자에서 한 번 계산한다 — `${chainId}:${address}` |
| **포트에 주소 인자가 없다** | `ChainPort.getEvents(fromBlock, toBlock)`. 어댑터가 주소를 내부에 갖는다 |
| rpc 어댑터가 데모만 본다 | `WATCHED_EVENTS = ['event DemoCommitted(...)']` 하나 |
| 목 어댑터가 주소를 무시한다 | `getEvents` 가 블록 범위만 필터한다 — `address` 로 걸러내지 않는다 |
| 이벤트 목록이 없다 | 저장소 어디에도 8종의 이름이 없다 |
| `HANDLERS` 가 비어 있다 | `-152` 가 데모 핸들러를 지웠다. 정상 상태다 |
| 통합 테스트가 주차됨 | `it.todo` 3개 + 주석 처리된 원본 |

### 3-3. 이벤트 목록이 확정 전이다

`-151`(컨트랙트 스텁·ABI)이 "이벤트 8종" 을 말하는데 이름이 저장소에 없다. `-158`(목 픽스처)도
"이벤트 8종의 정상·거절·취소 시나리오" 를 말한다.

`-153`·`-154` 에서 함수 시그니처와 EIP-712 도메인을 **이쪽이 먼저 선언하고 `-151` 이 맞추는**
방식을 두 번 썼다. 세 번째로 같은 방식을 쓴다 (§4-4).

### 3-4. 커서를 나누면 트랜잭션도 나뉘는가 ← 결정 필요

티켓은 "두 고정 주소의 **커서 분리**" 를 요구한다. 그런데 커서를 나누는 가장 단순한 구현은
인덱서 인스턴스를 둘로 만드는 것이고, **그러면 트랜잭션도 둘이 된다.**

거기서 [ADR-0002](../../adr/0002-indexer-single-writer.md)와 충돌한다. 그 ADR과
[`ARCHITECTURE.md`](../../ARCHITECTURE.md)의 첫 번째 불변식이 **"원장 기록·통계 갱신·커서 전진이
같이 커밋된다"** 를 요구하고, 깨지면 "커서만 앞서고 통계가 빈 상태가 생기는데 재실행으로
복구되지 않는다" 고 적고 있다.

정산(마켓)과 잔액(토큰)이 다른 트랜잭션에서 커밋되면 화면이 서로 어긋난 상태를 보게 된다.
§4-1에서 둘을 함께 만족시키는 안을 제시한다.

---

## 4. 무엇을 할 것인가

### 4-1. 커서는 둘, 트랜잭션은 하나 ← 이 티켓의 핵심 설계

§3-4가 걸린 지점은 **"인스턴스 2개"** 다. 인스턴스가 둘이면 트랜잭션도 둘이 되어 정산과 잔액이
따로 커밋된다. 하지만 **커서가 둘인 것과 트랜잭션이 둘인 것은 다른 문제다.**

```
tick() 한 번:
  ├ 커서 A(Market) 읽기 → 범위 A 계산 → getEvents(범위 A, [Market])
  ├ 커서 B(Token)  읽기 → 범위 B 계산 → getEvents(범위 B, [Token])
  └ $transaction {
        원장 적재 (양쪽 이벤트를 블록·logIndex 순으로 병합)
        핸들러 실행
        커서 A 전진 · 커서 B 전진      ← 둘이 같은 트랜잭션에서 움직인다
    }
```

이러면 티켓의 "커서 분리" 도, ADR-0002 의 원자성 불변식도 모두 만족한다.

**커서를 나누는 실익** — 두 컨트랙트의 배포 블록이 다르다. 커서 하나면 더 이른 배포 블록부터
양쪽을 훑어야 하고, 나중에 컨트랙트가 하나 더 붙으면 그 컨트랙트도 처음부터 다시 훑는다.
커서를 나누면 각자 자기 배포 블록에서 시작한다.

**`IndexerCursor` 스키마는 그대로다.** `id` 가 `String` 이라 행이 둘로 늘어나기만 한다.

### 4-2. 포트에 주소를 넘긴다

커서가 둘이면 범위도 둘이므로, 어댑터가 주소를 내부에 갖고 있으면 표현할 수 없다.

```ts
// chain.port.ts
export interface ChainPort {
  getLatestBlockNumber(): Promise<bigint>;
  getEvents(
    fromBlock: bigint,
    toBlock: bigint,
    addresses: readonly string[],   // ← 추가
  ): Promise<NormalizedChainEvent[]>;
}
```

`NormalizedChainEvent.address` 가 이미 있으므로 반환값은 바꿀 필요가 없다.

> 대안 — 어댑터가 두 주소를 다 보고 인덱서가 `event.address` 로 그룹핑 — 은 **범위가 하나일 때만
> 성립한다.** 커서가 서로 다른 블록에 있으면 한 번의 호출로 두 범위를 요청할 수 없다.

### 4-3. 주소 환경변수 정리 (`-155` 에서 이월)

| 변수 | 처리 |
|---|---|
| `CHAIN_MARKET_ADDRESS` | 유지 (`-153` 이 추가) — 인덱서도 이 값을 읽게 된다 |
| `CHAIN_POINT_TOKEN_ADDRESS` | **신규.** `rpc` 일 때 필수 |
| `CHAIN_CONTRACT_ADDRESS` | **제거.** 데모 컨트랙트를 가리키는 잔재다 |

제거 대상이 세 곳에서 읽힌다 — `chain.module.ts`(어댑터 주소) · `indexer.service.ts`(커서 키) ·
`test/rpc-chain.integration-spec.ts`. 셋 다 이 티켓에서 손댄다.

`rpc-chain.integration-spec.ts` 는 **DemoEmitter 를 상대로 하는 테스트**다. 대상 컨트랙트가
사라졌으므로 통합 테스트 자체가 무의미해진다 — §6 참고.

### 4-4. 이벤트 카탈로그를 선언한다

```ts
// clients/chain/watched-events.ts (신규)
export const MARKET_EVENTS = [
  'EventCreated', 'BetPlaced', 'BetRejected', 'EventSettled',
  'EventCancelled', 'Claimed', 'Refunded', 'Withdrawn',
] as const;
export const TOKEN_EVENTS = ['Transfer'] as const;
```

**`packages/shared` 에 넣지 않는다.** FE 는 온체인 이벤트 이름을 쓰지 않는다 —
"부를 쪽이 없는 것을 공유 자산으로 만들지 않는다" 는 `-154` 의 기준을 그대로 적용한다.

> **구현 중 갱신 (2026-09-01).** 착수 시점에는 `-151` 확정 전이라 이름만 추정으로 두고 ABI
> 조각은 비워 둘 계획이었다. 작업 중 **Phase 0 합의 가이드 D1** 이 공유되어 이벤트 8종의
> 시그니처가 확정됐다. **추정한 이름 8종이 D1 과 정확히 일치**했고, 조각을 전부 채웠다.
> topic0 을 고정값으로 잠그는 테스트도 함께 넣었다 — `-153` 이 관리자 함수 셀렉터를 잠근 것과
> 같은 방식이다.

### 4-5. 목 어댑터가 주소를 인식하게 한다

지금 `getEvents` 는 `address` 를 무시한다. 두 주소를 시험하려면 걸러내야 한다.
`MockChainAdapter` 의 "결정적 배열 재생기" 성격은 유지한다 — 필터 한 줄이 늘어날 뿐이다.

**시나리오 픽스처는 만들지 않는다.** 정상·거절·취소 시나리오는 `-158` 의 몫이다.
여기서는 완료 기준("이벤트 전 종류가 원장에 적재된다")을 증명할 **종류별 한 건씩**만 넣는다.
그 경계를 §6에 못 박는다.

### 4-6. 주차된 통합 테스트를 되살린다

프로젝션 없이 검증 가능한 것만 되살린다.

| 되살림 | 계속 `todo` |
|---|---|
| 원장 적재 · 커서 전진이 함께 일어난다 | 프로젝션 갱신 단정 |
| 확정 블록 수만큼 뒤에서 따라간다 | |
| 같은 이벤트를 두 번 흘려도 원장이 늘지 않는다 | 같은 이벤트로 프로젝션이 변하지 않는다 |
| **두 주소의 커서가 독립적으로 전진한다** (신규) | |
| **이벤트 전 종류가 원장에 적재된다** (신규 · 완료 기준) | |

### 4-7. 고칠 파일

```text
be/src/clients/chain/chain.port.ts              수정  getEvents 에 addresses 추가
be/src/clients/chain/watched-events.ts           신규  이벤트 카탈로그 (§4-4)
be/src/clients/chain/adapters/rpc-chain.adapter.ts   수정  다중 주소 · 이벤트 조각 교체
be/src/clients/chain/adapters/mock-chain.adapter.ts  수정  주소 필터
be/src/clients/chain/adapters/rpc-chain.adapter.spec.ts  수정  DemoCommitted 대조 제거
be/src/clients/chain/chain.module.ts             수정  주소 두 개 주입
be/src/indexer/indexer.service.ts                수정  커서 둘 · 범위 둘 · 병합 (§4-1)
be/src/common/config/env.schema.ts               수정  주소 변수 정리 (§4-3)
be/.env.example                                  수정  같음
docs/ARCHITECTURE.md                             수정  환경변수 표 · 디렉터리 지도
be/test/indexer.integration-spec.ts              수정  주차 해제 (§4-6)
be/test/rpc-chain.integration-spec.ts            삭제  대상 컨트랙트 소멸 (§6)
```

---

## 5. 검증

| 단계 | 확인 방법 |
|---|---|
| 두 주소의 이벤트가 모두 원장에 들어간다 | 통합 테스트 — Market 8종 + Token 1종을 흘려 `chain_events` 9건 |
| **커서가 둘로 분리된다** | `indexer_cursors` 행이 2개, id 가 `${chainId}:${market}` / `${chainId}:${token}` |
| 커서가 독립적으로 전진한다 | 한쪽 커서만 되돌리고 틱 → 그쪽만 재처리, 다른 쪽 커서는 그대로 |
| **원장이 append-only** | 되돌린 커서로 재처리 → `chain_events` 건수가 **늘지 않는다** |
| 멱등 — 핸들러가 다시 안 불린다 | 스파이 핸들러를 등록해 재처리 시 호출 0회 확인 |
| 한 트랜잭션 | 커서 전진 도중 실패를 주입 → 원장도 커서도 롤백 |
| 확정 블록 추종 | `safeHead = latest − CHAIN_CONFIRMATIONS` 밖의 이벤트는 적재되지 않는다 |
| 순서 보존 | 같은 블록의 `logIndex` 역순 입력 → 원장 조회가 오름차순 |
| `replay` 가 안 깨진다 | `pnpm --filter be test:e2e` 의 replay 통합 테스트 |
| 워크스페이스 무손상 | MR 직전 1회 루트 `pnpm lint`, `pnpm typecheck`, `pnpm depcruise` |

> 통합 테스트는 `db-test`(5443)를 쓴다. `pnpm infra:up` 이 선행되어야 한다.

---

## 6. 하지 않을 것

- **프로젝션 핸들러를 만들지 않는다.** `HANDLERS` 는 비어 있는 채로 둔다. 각 핸들러는
  `-175`(민팅) · `-178`(이벤트 생성) · `-189`(베팅 확정/거절) · `-194`(정산) · `-197`(마일리지)의
  몫이다. 이 티켓은 **골격과 원장까지**다.
- **시나리오 픽스처를 만들지 않는다.** 정상·거절·취소 조합은 `-158`. 여기서는 종류별 한 건씩만
  넣어 완료 기준을 증명한다.
- **릴레이어를 만들지 않는다.** 나가는 길은 `-186`. 이 티켓은 들어오는 길만이다.
- **실체인(rpc) 검증을 하지 않는다.** 컨트랙트가 배포돼 있지 않다. `-159` 배포 → `-160` 검증.
  rpc 어댑터는 코드만 맞춰 두고 목으로 검증한다.
- **`resetProjections` 를 채우지 않는다.** 비울 프로젝션이 없다. 첫 핸들러 티켓이 채운다.
- **`packages/shared` 에 이벤트 이름을 넣지 않는다** (§4-4).
- **리오그 롤백을 구현하지 않는다.** ADR-0002 가 `CHAIN_CONFIRMATIONS` 로 갈음하기로 이미 정했다.

---

## 7. 열린 질문 — 없음

착수 전 네 건이 사용자 확인으로 닫혔다.

| 질문 | 결정 |
|---|---|
| 커서를 나눌까 | **나눈다.** 커서 둘 + 트랜잭션 하나 (§4-1). 티켓 문구를 따르면서 ADR-0002 의 원자성 불변식도 지킨다 |
| `getEvents` 시그니처 | **`addresses` 인자를 추가한다** (§4-2). 소비자가 인덱서 하나뿐인 지금이 가장 싼 시점이다 |
| `rpc-chain.integration-spec.ts` | **`-160` 에 검증 기법을 코멘트로 옮겨 적고 나서 삭제한다.** 순서를 지킨다 — 지우고 나면 무엇이 있었는지 알 수 없다 |
| SP 5 분할 | **티켓은 쪼개지 않고 커밋만 나눈다.** 셋이 서로를 필요로 해 중간 커밋이 컴파일되지 않는다. 추적성은 하위 작업 키로 확보한다 (`-153`·`-154` 방식) |

### 커밋 조각 (예정)

| 하위 작업 | 내용 |
|---|---|
| [`-224`](https://ssafy.atlassian.net/browse/S15P21A503-224) | 포트·어댑터 다중 주소화 + 이벤트 카탈로그 |
| [`-225`](https://ssafy.atlassian.net/browse/S15P21A503-225) | `tick()` 커서 분리 |
| [`-226`](https://ssafy.atlassian.net/browse/S15P21A503-226) | env 주소 정리 + 통합 테스트 주차 해제 + 데모 실체인 테스트 삭제 |

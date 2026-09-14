# [S15P21A503-158] 목 체인 어댑터 이벤트 픽스처 — 계획서

| | |
|---|---|
| **티켓** | [S15P21A503-158](https://ssafy.atlassian.net/browse/S15P21A503-158) — `[BE] 목 체인 어댑터 이벤트 픽스처 작성` |
| **브랜치** | `feature/S15P21A503-158-mock-chain-fixtures` (from `develop`) |
| **담당** | 이예준 · SP 3 |
| **완료 기준** | 이벤트 8종의 **정상·거절·취소 시나리오**를 모두 재생할 수 있고, 정규화 규약(uint 는 10진 문자열, 주소는 hex)을 따른다 |

---

## 1. 왜 이 작업이 필요한가

### 1-1. 핸들러 6종이 전부 여기서 막혀 있다

`-178`(이벤트 생성) · `-175`(민팅) · `-189`(베팅 확정·거절) · `-186`(배치 릴레이어) ·
`-187`(마감 잡) · `-188`(운송 복구)가 모두 "체인에서 이런 이벤트가 온다" 를 전제로 한다.
**그 이벤트를 만들 방법이 지금 없다.**

`-151` 이 컨트랙트를 커밋했지만 **스텁이라 모든 함수가 revert 한다.** 실제 로그를 뽑을 수
없으므로 **목이 유일한 검증 수단**이다.

### 1-2. 지금 저장소에 실제 이벤트 모양이 하나도 없다

통합 스펙 두 개가 목을 쓰지만 내용물이 이렇다.

```ts
chain.emit({ …, eventName, args: { sample: '1' } });   // indexer.integration-spec.ts:87
chain.emit({ …, eventName: 'DemoCommitted', … });      // replay.integration-spec.ts:91
txHash: '0xtx-a'                                        // 66자 해시가 아니다
```

**이것으로 충분한 테스트다** — 그 둘은 배관(순서 보존·멱등성·커서 전진)을 시험하고,
배관은 `args` 를 들여다보지 않는다. 문제는 **그 밖에 아무것도 없다는 것**이다.

### 1-3. 진짜 위험은 "목에서만 맞는 모양"

`-160`(실체인 검증)에서 어댑터를 바꿔 끼웠을 때 핸들러가 깨지면, 그건 핸들러 6종을 다시
쓰는 일이 된다. **픽스처가 실제 로그와 다르면 그 사고가 예약된다.**

`chain.port.ts` 가 정규화 규약을 주석으로 적어 두었지만 **강제하는 장치가 없다.**

---

## 2. 현재 상태

| | |
|---|---|
| `MockChainAdapter` | "결정적 배열 재생기". `emit()` 이 `NormalizedChainEvent` 를 **이미 디코딩된 채로** 받는다 |
| ABI 조각 | `watched-events.ts` 에 8+1종 확정. `-151` 의 커밋된 ABI 와 대조 테스트까지 있다 |
| `RpcChainAdapter` | `Interface.parseLog` → `toJsonSafeArgs` 로 정규화. **이것이 진짜 모양의 정의다** |
| `packages/test-vectors` | **README 뿐.** 코드도 `package.json` 도 없다 |
| `HANDLERS` | 비어 있다. 첫 핸들러가 아직 없다 |

`-159` 가 방금 머지되어 `contracts/deployments/31337.json` 에 실제 주소와
`deploymentBlock`(PointToken 2 · PredictionMarket 3)이 생겼다.

---

## 3. 핵심 설계 결정 — 충실도를 어떻게 보장하나

이 티켓의 값은 "픽스처를 만든다" 가 아니라 **"그 픽스처가 진짜와 같다는 것을 증명한다"** 에
있다. 세 가지를 놓고 골랐다.

| | A. 손으로 쓴 리터럴 | B. 목이 raw log 를 디코딩 | **C. 빌더 + 적합성 테스트** |
|---|---|---|---|
| 방식 | `NormalizedChainEvent` 를 직접 적는다 | 픽스처가 `topics`/`data`, 목이 `Interface` 로 파싱 | 빌더가 `NormalizedChainEvent` 를 만들고, **테스트가 왕복 검증** |
| 충실도 | ❌ 어긋나도 아무도 모른다 | ✅ | ✅ |
| 목의 역할 | 재생기 유지 | **재생기 이상이 된다** | 재생기 유지 |
| 비용 | 최소 | 목 구조 변경 | 빌더 + 테스트 1개 |

**B 를 택하지 않는 이유**는 목 어댑터 첫 줄에 이미 적혀 있다.

> "결정적 배열 재생기" 이상이 되면 안 된다. **목이 미래 체인처럼 굴면, 목에서 통과한 코드가
> 실제 체인에서 깨진다.**

목이 디코딩을 하기 시작하면 목 자신에 버그가 생길 수 있고, 그 버그는 실체인에서 재현되지
않는다.

### 3-1. C 가 어떻게 증명하나

빌더가 만든 `NormalizedChainEvent` 를 **거꾸로 raw log 로 인코딩**한 뒤,
`RpcChainAdapter` 가 쓰는 것과 **같은 정규화 경로**로 다시 디코딩해 원본과 비교한다.

```
빌더 → NormalizedChainEvent
          ↓ Interface.encodeEventLog (watched-events.ts 의 조각으로)
       raw log { topics, data }
          ↓ Interface.parseLog → toJsonSafeArgs   ← RpcChainAdapter 와 동일
       NormalizedChainEvent′
       
       assert(원본 === NormalizedChainEvent′)
```

**어긋나면 테스트가 깨진다.** 목은 여전히 배열을 되돌려 줄 뿐이고, 그 배열의 내용물만
진짜가 된다.

이걸 하려면 `toJsonSafeArgs` 를 `rpc-chain.adapter.ts` 에서 **export** 해야 한다.
어댑터 밖으로 로직을 옮기지 않고 노출만 한다 — 두 벌이 되면 증명이 무의미해진다.

---

## 4. 무엇을 할 것인가

| 파일 | 내용 |
|---|---|
| `be/test/fixtures/chain-events.ts` | **신규.** 이벤트 9종(마켓 8 + Transfer) 빌더 |
| `be/test/fixtures/scenarios.ts` | **신규.** 정상·거절·취소 시나리오 조립 |
| `be/test/fixtures/chain-events.spec.ts` | **신규.** §3-1 왕복 적합성 테스트 |
| `be/src/clients/chain/adapters/rpc-chain.adapter.ts` | `toJsonSafeArgs` export (한 줄) |

### 4-1. 시나리오 셋 — 완료 기준의 "정상·거절·취소"

낱개 이벤트 9개로는 핸들러를 시험할 수 없다. **한 이벤트의 생애**가 필요하다.

```
정상   EventCreated → BetPlaced × N → EventSettled → Claimed
       (+ PointToken Transfer — 민팅 from=0x0 / 소각 to=0x0)
거절   EventCreated → BetPlaced → BetRejected(사유 코드별)
취소   EventCreated → BetPlaced → EventCancelled → Refunded
```

`Withdrawn`(포인트 인출)은 이벤트 생애 밖이라 별도로 둔다 — `Transfer(to=0x0)` 와 짝이다.

### 4-2. 값의 내부 정합성을 지킨다

`EventSettled(eventId, winningOptionIndex, totalPool, winnerPool, rake)` 의 숫자가 서로
안 맞으면, 핸들러 테스트가 **말이 안 되는 값**을 검증하게 된다.

- `totalPool` = 그 이벤트의 `BetPlaced.amount` 합
- `winnerPool` = 승리 선택지에 걸린 금액 합
- `rake` = 수수료 5%

> **정산 산식 자체는 여기서 정의하지 않는다.** `packages/test-vectors` 의 README 가
> "정산 산식이 확정되면 `payout/*.json` 부터 채운다" 로 그 자리를 잡아 두었고,
> 산식 검증은 `-194`(이정태 님 `-192` 에 막혀 있음) 소관이다.
> 여기서는 **합이 맞는 숫자**만 쓴다.

### 4-3. 거절 사유는 `@app/shared` 에서 가져온다

`BetRejected.reason` 은 uint8 이고 `REJECT_REASONS` 1~9 와 대응한다. 픽스처가 숫자를 직접
적지 않고 공유 패키지의 상수를 쓴다 — 양쪽이 갈라지지 않게.

### 4-4. 위치 — `be/` 에 둔다 (`packages/test-vectors` 아님)

CLAUDE.md 가 "컨트랙트·백엔드 **공용** 픽스처는 `packages/test-vectors` 에 둔다" 고 하지만,
**이 픽스처는 공용이 아니다.**

- 컨트랙트는 이벤트를 **발생시키는** 쪽이라 이 픽스처를 소비할 이유가 없다
- `test-vectors` 의 README 가 스스로 용도를 "정산 산식 벡터" 로 한정하고 있다
- `-231` 에서 확인했듯 새 워크스페이스 패키지를 소비 가능하게 만드는 비용이 작지 않다
  (`exports` 맵 · 빌드 순서 · 소비자 선언)

나중에 컨트랙트 테스트가 같은 이벤트 모양을 필요로 하면 그때 옮긴다.

---

## 5. 검증

| # | 단계 | 확인 방법 |
|---|---|---|
| ① | **왕복 적합성** | 9종 각각 인코딩→디코딩 후 원본과 일치 (§3-1). **이 티켓의 실제 증거** |
| ② | 정규화 규약 | uint 가 10진 문자열, 주소가 0x+40hex, bytes32 가 0x+64hex |
| ③ | 일부러 깨뜨려 본다 | 빌더가 `amount` 를 `number` 로 내도록 바꾸면 ①이 실패하는지 |
| ④ | 시나리오가 목에서 재생된다 | 세 시나리오를 `MockChainAdapter` 에 흘려 원장에 순서대로 쌓이는지 |
| ⑤ | 기존 회귀 | `pnpm test` · `pnpm depcruise` |
| ⑥ | MR 직전 1회 | `pnpm lint` · `pnpm typecheck` |

③이 없으면 ①이 "원래 통과했을 테스트" 인지 알 수 없다.

---

## 6. 하지 않을 것

- ❌ **핸들러를 구현하지 않는다** — `HANDLERS` 는 비운 채로 둔다. 각 핸들러 티켓 소관
- ❌ **`MockChainAdapter` 를 고치지 않는다** — 재생기로 유지 (§3)
- ❌ **기존 통합 스펙을 마이그레이션하지 않는다** — 배관 시험이라 지금 가짜 `args` 로 충분하다.
  바꾸면 관계없는 diff만 커진다
- ❌ **`packages/test-vectors` 를 건드리지 않는다** (§4-4)
- ❌ **정산 산식을 정의하지 않는다** (§4-2)
- ❌ **실제 배포 주소를 픽스처에 박지 않는다** — `-159` 가 `31337.json` 을 냈지만 로컬 체인은
  휘발성이고 주소가 재배포마다 바뀔 수 있다. 픽스처는 고정된 더미 주소를 쓴다

---

## 7. 확인 완료된 것 (착수 전 논의 결과)

### 7-1. `replay.integration-spec.ts` 는 손대지 않는다

착수 전에 "`DemoCommitted` 잔재가 남아 있으니 이름을 바꿀까" 를 물었는데, **내 지적이
부정확했다.** 확인해 보니 정리되지 않은 게 아니라 **정리한 뒤 근거를 적어 둔 상태**였다.

```text
replay.integration-spec.ts   211줄
  1~24줄     살아 있음 — 헤더 주석 + it.todo() 6개
  25~211줄   /* ── 이하 DemoCommitted 기준 원본. 핸들러가 생기면 되살린다. ──
```

`DemoCommitted` 는 세 곳에 나오는데 **전부 주석**이다 — 3행(헤더의 역사 설명)과
91·169·196행(주석 블록 내부). `indexer.integration-spec.ts` 에는 **0건**이고 이미 실제
이벤트 이름 5종을 쓴다.

**바꾸면 오히려 나빠진다.** 헤더가 "워킹 스켈레톤(`DemoCommitted` → `demo_items`)을 검증
대상으로 쓰고 있었는데 `-152` 에서 제거되면서 볼 대상이 사라졌다" 로 **보류 이유를
설명**하는데, 안쪽 이름만 바꾸면 그 설명과 어긋난다. 주석 블록은 역사 스냅샷이고, 이미
없어진 `demo_items` 프로젝션에 의존하므로 되살릴 때 어차피 다시 쓰인다.

### 7-2. 커서 초기값 시드는 `-160` 으로 넘겼다

`-159` 가 머지되어 `deploymentBlock` 이 생겼고, 전에 분석에서 지적한 "커서가 0부터 시작해
Sepolia 기준 15시간" 문제가 해결 가능해졌다. **`-160`(실체인 전환 검증, 이정태 님)에
코멘트로 넘겼다** — `deploymentBlock` 을 읽는 주체가 그 티켓이고, 목 픽스처와는 무관하다.

순서 보존 전제(배포 블록 차이는 안전 / 운영 중 주소 추가는 replay 필요)도 함께 적어
두었다.

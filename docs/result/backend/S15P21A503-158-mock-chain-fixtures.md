# [S15P21A503-158] 목 체인 어댑터 이벤트 픽스처 — 결과

| | |
|---|---|
| **티켓** | [S15P21A503-158](https://ssafy.atlassian.net/browse/S15P21A503-158) — `[BE] 목 체인 어댑터 이벤트 픽스처 작성` |
| **브랜치** | `feature/S15P21A503-158-mock-chain-fixtures` |
| **계획서** | [`docs/plan/backend/S15P21A503-158-mock-chain-fixtures.md`](../../plan/backend/S15P21A503-158-mock-chain-fixtures.md) |
| **담당** | 이예준 |

**한 줄 결과** — 이벤트 9종 빌더와 시나리오 5종을 만들고, **그 픽스처가 실제 체인 로그와
같은 모양임을 왕복 인코딩으로 증명**했다. 증명이 약했던 곳을 하나 발견해 고쳤다.

---

## §0. 이 티켓이 왜 필요했나

핸들러 6종(`-178` · `-175` · `-189` · `-186` · `-187` · `-188`)이 모두 "체인에서 이런
이벤트가 온다" 를 전제로 하는데, **그 이벤트를 만들 방법이 없었다.**

`-151` 이 컨트랙트를 커밋했지만 **스텁이라 모든 함수가 revert** 한다. 실제 로그를 뽑을 수
없으므로 목이 유일한 검증 수단이다. 그런데 저장소에 있던 것은 이 정도였다.

```ts
chain.emit({ …, eventName, args: { sample: '1' } });   // indexer.integration-spec.ts
txHash: '0xtx-a'                                        // 66자 해시가 아니다
```

그 스펙들은 배관(순서 보존·멱등성·커서)을 시험하므로 **가짜 `args` 로 충분하다.** 문제는
그 밖에 아무것도 없었다는 것이다.

---

## §1. 구조 — 무엇이 어디에 생겼나

```text
be/test/fixtures/chain-events.ts                    신규  이벤트 9종 빌더
be/test/fixtures/scenarios.ts                       신규  시나리오 5종
be/test/fixtures/chain-events.integration-spec.ts   신규  적합성 증명 (47건)
be/src/clients/chain/adapters/rpc-chain.adapter.ts  수정  toJsonSafeArgs export (한 줄)
```

### 1-1. 왜 `be/test/` 인가 (`packages/test-vectors` 아님)

CLAUDE.md 가 "컨트랙트·백엔드 **공용** 픽스처는 `packages/test-vectors` 에 둔다" 고 하지만
**이 픽스처는 공용이 아니다.**

- 컨트랙트는 이벤트를 **발생시키는** 쪽이라 소비할 이유가 없다
- `test-vectors` 의 README 가 스스로 용도를 "정산 산식 벡터" 로 한정한다
- `-231` 에서 확인했듯 새 워크스페이스 패키지를 소비 가능하게 만드는 비용이 작지 않다

부수 효과로 `be/tsconfig.build.json` 이 `test` 를 제외하므로 **`dist` 에 테스트 코드가
실리지 않는다.**

### 1-2. 파일이 `*.integration-spec.ts` 인 이유

`be` 의 jest 설정이 둘이다.

| 러너 | rootDir | testRegex |
|---|---|---|
| 단위 (`pnpm --filter be test`) | **`src`** | `.*\.spec\.ts$` |
| e2e (`test:e2e`) | `test` | `.(e2e\|integration)-spec.ts$` |

**`be/test/fixtures/x.spec.ts` 는 어느 러너도 실행하지 않는다** — 단위는 `test/` 를 훑지
않고, e2e 는 이름이 안 맞는다. 그래서 `integration-spec` 으로 이름을 맞췄다.
DB 는 쓰지 않는다.

---

## §2. 코드 — 무엇을 왜 그렇게 했나

### 2-1. 핵심은 "만든다" 가 아니라 "같다는 것을 증명한다"

픽스처를 손으로 적으면 `RpcChainAdapter` 가 실제로 내는 모양과 어긋나도 **아무도 모른다.**
그 어긋남은 `-160`(실체인 전환)에서야 드러나고, 그때는 핸들러 6종을 다시 쓰는 일이 된다.

세 안을 놓고 골랐다.

| | A. 손으로 쓴 리터럴 | B. 목이 raw log 디코딩 | **C. 빌더 + 적합성 테스트** |
|---|---|---|---|
| 충실도 | ❌ | ✅ | ✅ |
| 목의 역할 | 재생기 유지 | **재생기 이상이 됨** | 재생기 유지 |

**B 를 안 쓴 근거는 목 어댑터 첫 줄에 이미 있었다.**

> "결정적 배열 재생기" 이상이 되면 안 된다. **목이 미래 체인처럼 굴면, 목에서 통과한 코드가
> 실제 체인에서 깨진다.**

목이 디코딩을 하면 목 자신에 버그가 생길 수 있고, 그 버그는 실체인에서 재현되지 않는다.

### 2-2. 왕복 증명

```text
픽스처 → NormalizedChainEvent
           ↓ Interface.encodeEventLog   (watched-events.ts 의 조각으로)
         raw log { topics, data }
           ↓ parseLog → toJsonSafeArgs   ← RpcChainAdapter 와 **같은 함수**
         NormalizedChainEvent′
         
         원본 args === NormalizedChainEvent′
```

`toJsonSafeArgs` 를 **export 만** 했다. 정규화 로직을 테스트가 따로 구현하면 두 벌이 나란히
틀릴 수 있어 증명이 무의미해진다.

### 2-3. 픽스처는 어댑터를 import 하지 않는다

`chain-events.ts` 가 어댑터를 물면, 나중에 `src/indexer/**` 의 핸들러 스펙이 이 픽스처를 쓸 때
depcruise 의 **`ports-only-no-adapter-import`**(`src/indexer` → `src/clients/*/adapters` 금지)에
**전이적으로** 걸린다. 어댑터 의존은 적합성 스펙 한 곳에만 뒀다.

### 2-4. 시나리오는 낱개가 아니라 생애다

핸들러는 앞선 이벤트가 만든 프로젝션 위에서 동작한다. `Claimed` 핸들러는 `EventSettled` 가
정한 수령액을 전제한다.

| 시나리오 | 흐름 |
|---|---|
| `normalScenario` | 생성 → 베팅×2 → 정산 → 수령 |
| `rejectedScenario` | 생성 → 베팅 + 거절 (**같은 txHash**, logIndex 만 다름) |
| `cancelledScenario` | 생성 → 베팅×2 → 취소 → 환불×2 |
| `mintScenario` | `Transfer(from=0x0)` — 토큰 주소만 |
| `withdrawScenario` | `Withdrawn`(마켓) + `Transfer(to=0x0)`(토큰) **짝** |

거절이 같은 트랜잭션에 담기는 것이 중요하다 — **배치는 한 건이 실패해도 되돌리지
않는다**(§4-5). 픽스처가 이걸 표현하지 않으면 "배치 중 일부 실패" 를 시험할 수 없다.

### 2-5. 금액은 합이 맞는다 (산식은 정의하지 않는다)

`EventSettled` 의 `totalPool`·`winnerPool`·`rake` 가 서로 안 맞으면 핸들러 테스트가 **말이
안 되는 값**을 검증하게 된다.

```
BET_A 300 (선택지 0) + BET_B 700 (선택지 1) = totalPool 1000
rake = 1000 × 5 / 100 = 50
수령 = 1000 − 50 = 950   (승자 1명)
취소 시 환불 합 = 1000    (수수료가 끼지 않는다 — S15P21A503-190)
```

**정산 산식 자체는 정의하지 않았다.** `packages/test-vectors` 의 payout 벡터와 `-194` 소관이다.

### 2-6. 거절 사유는 번호를 손으로 적지 않는다

`betRejected({ reason: 'INSUFFICIENT_BALANCE' })` 로 **코드**를 받아 `@app/shared` 의
`REJECT_REASONS` 표에서 번호를 찾는다. 표가 한 벌이므로 갈라지지 않는다.

---

## §3. 검증 결과

### 3-1. 증명이 약한 곳을 하나 발견했다 — 이게 이번 검증의 핵심

계획서 §5 ③ 대로 **일부러 깨뜨려** 적합성 테스트가 실제로 잡는지 확인했다.

**위반 ① 정수를 `number` 로 낸다** → ✅ 8건 실패. 잡았다.

**위반 ② 주소를 소문자로 낸다** → ❌ **잡지 못했다. 47건 그대로 통과.**

원인은 픽스처 주소였다. `BETTOR_A = addr('1')` 은 `0x1111…1111` 이고,
**EIP-55 체크섬은 a~f 글자의 대소문자만 바꾸므로 숫자뿐인 주소는 체크섬과 소문자가 같은
문자열**이다. 구분이 원리적으로 불가능했다.

```
0x1111111111111111111111111111111111111111   체크섬 == 소문자  (구분 불가)
0xDDdDddDdDdddDDddDDddDDDDdDdDDdDDdDDDDDDd   체크섬 != 소문자  (구분 가능)
```

**고친 것 둘**

1. 베팅자 주소를 `addr('d')` · `addr('e')` 로 바꿨다 (글자 포함)
2. **"픽스처 주소에 대문자가 있다" 단언을 추가**했다 — 이 구멍이 다시 생기면 거기서 걸린다

고친 뒤 위반 ②를 다시 심으니 **왕복 단언 2건이 실패**했다.

> 이 발견이 없었다면 "주소 대소문자를 증명한다" 고 결과 문서에 적었을 것이고, **그것은
> 거짓이었다.** 깨뜨려 보는 단계가 없으면 초록불이 무엇을 지키는지 알 수 없다.

### 3-2. 드러난 핸들러 인계 사항 둘

픽스처가 실제 모양을 강제하면서 **핸들러가 알아야 할 것**이 두 개 나왔다.

| | 체인이 주는 것 | DB 가 요구하는 것 | 핸들러가 할 일 |
|---|---|---|---|
| 주소 | **체크섬** (`0xDDdD…`) | 소문자 (`users.walletAddress`) | `toLowerCase()` |
| `optionIndex` | **문자열** `"0"` (ethers 는 uint8 도 bigint) | `Int` | `Number()` |

둘 다 안 하면 조용히 어긋난다 — 조회가 0건이 되거나 타입이 안 맞는다.

### 3-3. 전체

```powershell
pnpm --filter be test:e2e   # 62 passed · 8 todo (픽스처 스펙 47건 포함)
pnpm --filter be test       # 88 passed
pnpm --filter @app/shared test  # 50 passed
pnpm depcruise              # no violations (84 modules / 222 deps)
pnpm lint                   # 통과 (prettier 6건은 --fix 로 정리, 포맷만 변경)
pnpm typecheck              # 4개 워크스페이스 전부
```

검증 항목별로는 계획서 §5 를 그대로 따랐다 — ① 왕복 적합성 ② 정규화 규약
③ **일부러 깨뜨리기** ④ 목에서 재생 ⑤ 회귀 ⑥ lint·typecheck.

④는 `MockChainAdapter` 에 시나리오를 흘려 순서·주소 필터·블록 번호를 확인했다
(DB 가 필요 없어 같은 스펙에서 처리).

---

## §4. 아직 안 끝난 것 · 남은 위험

### 4-1. 실체인과 대조한 것이 아니다

**증명한 것은 "픽스처가 우리 ABI 조각과 정규화 함수를 통과한 결과와 같다" 까지다.**
그 조각이 컨트랙트와 같다는 것은 `rpc-chain.adapter.spec.ts` 가 커밋된 ABI 와 대조해
따로 지키고 있고, **실제로 배포된 컨트랙트가 그 ABI 대로 로그를 내는지는 `-160` 소관**이다.

세 겹이 모두 있어야 사슬이 닫힌다.

```
픽스처 ↔ ABI 조각 + 정규화   ← 이 티켓
ABI 조각 ↔ 커밋된 ABI        ← S15P21A503-151 대조 (기존)
커밋된 ABI ↔ 배포된 컨트랙트  ← S15P21A503-160 (미착수)
```

### 4-2. 남은 위험

| 위험 | 내용 |
|---|---|
| **핸들러가 픽스처를 안 쓸 수 있다** | 강제하는 장치가 없다. 각 핸들러 티켓이 자기 픽스처를 새로 적으면 이 증명 밖으로 나간다. 빌더를 쓰기 쉽게 만들어 두는 것 외에 막을 방법이 없다 |
| **`optionCount` 와 실제 선택지 수가 따로다** | `eventCreated({ optionCount: 2 })` 는 숫자만 적고, 라벨은 `pending_event_metadata` 에 있다. 둘이 어긋난 픽스처를 만들 수 있다 — 그 조합이 필요해지는 핸들러 티켓에서 다뤄야 한다 |
| **한 블록에 하나씩 올리는 재생만 시험했다** | 같은 블록에 여러 이벤트가 오는 경우는 `rejectedScenario` 의 txHash·logIndex 로만 표현했고, 목에 흘리는 테스트는 블록을 하나씩 올렸다. 블록 내 다중 로그 재생은 기존 `indexer.integration-spec.ts` 가 이미 시험한다 |

### 4-3. 실행하지 못한 검증

**실제 체인에서 나온 로그로 대조하지 않았다.** 컨트랙트가 스텁이라 불가능하다 —
그것이 이 티켓이 존재하는 이유이기도 하다. `-160` 에서 닫힌다.

### 4-4. 착수 전 논의로 정리된 것

- **`replay.integration-spec.ts` 는 손대지 않았다.** `DemoCommitted` 잔재를 치울지 물었는데,
  확인해 보니 211줄 중 25줄만 살아 있고 나머지는 "핸들러가 생기면 되살린다" 는 주석 블록이었다.
  헤더가 보류 이유를 설명하고 있어 **안쪽 이름만 바꾸면 그 설명과 어긋난다.** 내 원래 지적이
  부정확했다
- **커서 초기값 시드는 `-160` 에 넘겼다.** `-159` 가 `deploymentBlock` 을 냈고, 목 픽스처와는
  무관하다

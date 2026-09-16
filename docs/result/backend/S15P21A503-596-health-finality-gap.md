# S15P21A503-596 결과 · `/health` 에 체인 머리와 `safeHead` 의 격차 노출

| | |
|---|---|
| **티켓** | [S15P21A503-596](https://ssafy.atlassian.net/browse/S15P21A503-596) |
| **브랜치** | `feature/S15P21A503-596-health-finality-gap` |
| **계획서** | [`docs/plan/backend/S15P21A503-596-health-finality-gap.md`](../../plan/backend/S15P21A503-596-health-finality-gap.md) |
| **한 줄 결과** | `finalityLag` 을 더했다. 그리고 **태그가 멈춘 틱이 아무 흔적도 안 남기던 사각지대**를 함께 닫았다 |

---

## §0 이 문서에 계속 나오는 것

- **`latest`** — 체인의 지금 머리 블록.
- **`finalized` 태그** — *"이 아래는 절대 안 뒤집힌다"* 를 노드가 보증하는 경계.
  S15P21A503-509 이후 인덱서의 `safeHead` 가 이 값이다.
- **커서(`lastProcessedBlock`)** — 인덱서가 어디까지 읽었는지.
- 셋의 관계:

```
chainHead ──finalityLag──> safeHead ──lag──> lastProcessedBlock
  (latest)                 (finalized)
```

---

## §1 무엇이 안 보였나

태그가 멈추면 인덱싱 전체가 멈춘다. **그런데 커서가 그 멈춘 경계를 따라잡아 `lag` 이 0 이
된다.**

```
lag = safeHead − lastProcessedBlock
```

`lag = 0` 은 *"인덱서가 체인을 완전히 따라잡았다"* 는 **가장 건강한 숫자**다. 태그가 한
시간 멈춰 있어도 같은 0 이 나온다. **정지와 최상이 구분되지 않는다.**

S15P21A503-369 가 Amoy 공개 노드에서 **태그가 한 블록에 한 시간 넘게 멈춰 격차가 10시간까지
벌어지는 것**을 실측했다. 그동안 에러는 나지 않는다.

`indexer.service.ts` 의 주석이 이미 결론을 적어 두었다 — *"정체를 보려면 `safeHead` 를
체인 머리와 직접 견줘야 한다."* 이 티켓이 그 문장을 코드로 옮긴 것이다.

---

## §2 구조

```
be/src/common/observability/indexer-status.store.ts
  + lastChainHead 필드 · recordChainHead(latest) · 스냅샷 노출
be/src/common/health/health.controller.ts
  + finalityLag 계산 (chainHead − safeHead)
be/src/common/health/health.response.dto.ts
  + chainHead · finalityLag
be/src/indexer/indexer.service.ts
  + recordChainHead(latest) 한 줄 — 🔴 모든 early return 앞

스펙
├── indexer-status.store.spec.ts   + 5건
├── health.controller.spec.ts      + 6건
├── indexer.service.spec.ts        ★ 신규 4건
└── test/health.e2e-spec.ts        타입·엄격 비교에 두 필드 반영
```

**`/health` 에서 RPC 를 새로 부르지 않는다.** 틱이 이미 읽어 둔 값을 보관소에서 꺼낸다.

---

## §3 코드 — 왜 이렇게 놓았나

### 3-1. 티켓의 설계 힌트가 맞았다

```ts
// indexer.service.ts — tick()
const [latest, finalizedHead] = await Promise.all([
  this.chain.getLatestBlockNumber(),
  this.finality.getFinalizedHead(this.chainId),
]);
```

`latest` 는 이미 손에 있었고 폴백 계산에만 쓰였다. 보관소에 함께 적는 것으로 끝난다.

🔴 **`/health` 는 `@SkipThrottle` 이라 모니터가 주기적으로 두드린다.** 거기서 RPC 를
부르면 그 호출량이 그대로 노드로 가 **608 에서 다룬 레이트리밋을 스스로 유발한다.**

### 3-2. 🔴 티켓에 없던 사각지대 — `UNKNOWN` 틱은 아무것도 안 남겼다

```ts
if (finalizedHead.kind === 'UNKNOWN') return;   // ← 여기서 나간다
…
this.status?.recordSuccess(safeHead);           // 여기까지 못 온다
```

스케줄러는 **예외일 때만** 실패를 센다(`catch → recordFailure()`). `UNKNOWN` 은 예외가
아니라 정상 반환이다. **그래서 성공도 실패도 안 남았다.**

**진단이 틀린 방향을 가리킨다.** `lastTickAt` 이 낡으면 DTO 설명은 *"폴링 루프 자체가 죽은
것"* 이라고 말한다. 그런데 루프는 멀쩡하고 태그만 못 읽는 상태에서도 같은 증상이 나온다 —
프로세스를 재시작하러 가는데 문제는 노드에 있다.

**그리고 이 구간이 바로 격차가 가장 벌어지는 구간이다.** 정작 봐야 할 때 숫자가 없었다.

### 3-3. 그래서 기록을 모든 early return 앞에 둔다

```ts
const [latest, finalizedHead] = await Promise.all([...]);
this.status?.recordChainHead(latest);        // ← 여기
if (finalizedHead.kind === 'UNKNOWN') return;
```

### 3-4. 🔴 `recordSuccess` 가 아니라 별도 메서드인 이유

| `recordSuccess` 로 기록하면 | |
|---|---|
| `consecutiveFailures` 가 0 이 된다 | *"계속 실패 중인가"* 의 답이 틀린다 |
| `lastSafeHead` 가 덮인다 | **멈춘 경계가 지워져 격차가 0 으로 보인다** — 정반대 결과 |

**머리를 읽은 것은 틱의 성공이 아니다.** 그래서 `recordChainHead` 는 `lastChainHead` 와
`lastTickAt` 만 건드린다.

`lastTickAt` 은 갱신한다 — 그 값의 정의가 *"성공·실패를 가리지 않고 틱이 돈 시각"* 이고,
머리를 정상 조회했다면 **폴링 루프는 명백히 살아 있다.** §3-2 의 오진을 막는 것이 이
한 줄이다.

### 3-5. 이름을 `finalityLag` 으로 가른 이유

| 이름 | 뜻 | 크면 |
|---|---|---|
| `finalityLag` | `chainHead − safeHead` | **노드·제공자 문제** |
| `lag` | `safeHead − lastProcessedBlock` | **인덱서 문제** |

**기존 `lag` 의 이름도 계산도 안 바꿨다** — 모니터가 이미 그 키를 보고 있을 수 있다.

`null` 규칙과 음수 눕힘은 기존 `lag` 의 판단을 그대로 따랐다. 둘을 **다른 시점에**
기록하므로(머리는 매 틱, `safeHead` 는 성공한 틱만) 순간적 역전이 보일 수 있다.

---

## §4 검증 결과

| # | 확인한 것 | 결과 |
|---|---|---|
| ① 🔴 **완료 기준 그 자체** | 태그 1250 정지 · 머리 3850 · 커서 1250 | ✅ **`lag`=0 인데 `finalityLag`=2600** |
| ② 🔴 **변이 — 기록을 `UNKNOWN` 아래로** | §3-3 을 되돌린다 | ✅ `lastChainHead`가 **`null`** · `lastTickAt` 도 `null` |
| ③ 🔴 **변이 — `recordSuccess` 로 기록** | §3-4 를 어긴다 | ✅ `consecutiveFailures` **2 → 0** · `lastSafeHead` 덮임 |
| ④ `null` 규칙 | 틱 전 · 머리만 앎 · `safeHead` 만 앎 | ✅ 셋 다 `null` |
| ⑤ 역전 | `safeHead > chainHead` | ✅ 0 |
| ⑥ 기존 `lag` 불변 | 기존 health 단위 10건 | ✅ **한 건도 안 고치고** 통과 |
| ⑦ 🔴 **RPC 를 새로 안 부른다** | 컨트롤러 생성자 인자 수 | ✅ 2개(prisma·status) — 체인을 부를 방법 자체가 없다 |
| ⑧ e2e 배선 | `health.e2e-spec.ts` | ✅ **3 passed** (타입·`toEqual` 에 두 필드 반영) |
| ⑨ 회귀 (단위) | `pnpm --filter be test` | ✅ **67 suites / 1,364 passed** |
| ⑩ 경계 | `pnpm depcruise` | ✅ 위반 0 (348 modules) |
| ⑪ 린트·타입체크 | MR 직전 1회 | ✅ |

### 🔴 ①이 완료 기준이고 ②③이 그것을 지킨다

①은 *"두 숫자가 갈린다"* 를 보인다. **`lag` 이 0 인 채로 `finalityLag` 만 2,600 이 되는
것**이 이 티켓의 전부다.

②③은 **설계 판단의 회귀 그물**이다. 기록을 한 줄 아래로 내리거나 `recordSuccess` 를 쓰면
코드는 돌아가고 ①도 통과하는데 — **태그가 멈춘 구간에서만 조용히 틀린다.** 변이가 그것을
값으로 잡는다.

### ⑧을 계획에 넣은 것이 맞았다

`health.e2e-spec.ts` 가 `toEqual({...})` 로 응답을 **통째로** 비교한다. 필드를 더하면
반드시 깨지는데, 단위 스펙만 돌렸으면 MR 직전에야 알았을 것이다.

---

## §5 아직 안 한 것 / 남은 위험

- ⚠️ **브랜치 base 가 최신 `develop` 이 아니다.** 로컬이 13커밋 뒤처져 있고 다른 작업의
  미커밋 변경 때문에 당길 수 없었다. 596 영역(`health`·`observability`·`indexer`)은 그
  13커밋과 **겹치지 않음을 확인**했고 병합도 깨끗하다. 필요하면 MR 전에 리베이스한다.
- ⚠️ **e2e 전체 초록을 못 보여 준다** — `develop` 이 이미 깨져 있다(640 결과 문서 §7).
  `health.e2e-spec.ts` 단독 3/3 과 단위 1,364 로 갈음했다. 숨기지 않고 적는다.
- **임계 판단·경보는 없다.** 컨트롤러 주석이 *"숫자를 싣는 것까지가 여기의 몫이고, 임계
  판단은 그 숫자를 보는 쪽이 한다"* 로 못 박았다. `/health/live`·`/health/ready` 분리는
  그 주석이 지목한 별도 티켓이다.
- **`UNKNOWN` 을 실패로 세지 않았다.** 실패가 아니기 때문이다. 다만 그 결과
  `consecutiveFailures` 로는 *"태그를 며칠째 못 읽는다"* 를 셀 수 없다 — 그것을 세려면
  별도 카운터가 필요하고, 이 티켓의 범위를 넘는다. **`finalityLag` 이 계속 커지는 것으로
  같은 상황이 보인다.**
- **`finalityLag` 이 `number` 다.** 격차가 `Number.MAX_SAFE_INTEGER` 를 넘을 일은 없지만
  (블록 수다), 기존 `lag` 과 같은 형태를 따른 것이지 별도 판단은 아니다.

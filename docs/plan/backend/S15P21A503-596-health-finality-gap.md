# S15P21A503-596 · `/health` 에 체인 머리와 `safeHead` 의 격차 노출

| | |
|---|---|
| **티켓** | [S15P21A503-596](https://ssafy.atlassian.net/browse/S15P21A503-596) |
| **제목** | [BE] health 에 체인 머리와 safeHead 의 격차 노출 |
| **브랜치** | `feature/S15P21A503-596-health-finality-gap` |
| **담당** | 이예준 · SP 2 · Medium · `BE` · 에픽 [440](https://ssafy.atlassian.net/browse/S15P21A503-440) |
| **링크** | `relates to` [369](https://ssafy.atlassian.net/browse/S15P21A503-369) |
| **완료 기준** | `/health` 응답으로 체인 머리와 `safeHead` 의 격차를 알 수 있고, 태그 정체를 `lag` 과 구분해 볼 수 있다 |

---

## 1. 왜 지금 지표로는 안 보이나

S15P21A503-509 이후 `safeHead` 는 **`finalized` 태그**다. 태그가 멈추면 인덱싱 전체가
멈추는데, **커서가 그 멈춘 경계를 따라잡아 `lag` 이 0 이 된다.**

```
lag = safeHead − lastProcessedBlock      ← 지금 있는 것
```

태그가 한 시간 멈춰도 커서는 그 경계까지 처리를 끝내므로 `lag = 0` 이다. **가장 건강한
숫자와 완전히 정지한 상태가 같은 값으로 보인다.**

369 가 Amoy 공개 노드에서 **태그가 한 블록에 한 시간 넘게 멈춰 격차가 10시간까지**
벌어지는 것을 실측했다. 그동안 에러는 나지 않는다.

`indexer.service.ts` 의 주석이 이미 그 결론을 적어 두었다.

> 태그가 멈추면 `safeHead` 도 멈추고 **화면 반영 전체가 그만큼 늦는다.** 에러는 나지
> 않는다 — 커서가 멈춘 경계를 따라잡아 `/health` 의 `lag` 은 **0** 이 된다. 정체를 보려면
> `safeHead` 를 체인 머리와 직접 견줘야 한다.

---

## 2. 설계 힌트가 맞는지 확인했다

티켓은 *"`/health` 에서 RPC 를 새로 부르지 않는다. 인덱서 틱이 이미 `latest` 를 읽는다"*
고 했다. **맞다.**

```ts
// indexer.service.ts:139 — tick()
const [latest, finalizedHead] = await Promise.all([
  this.chain.getLatestBlockNumber(),
  this.finality.getFinalizedHead(this.chainId),
]);
```

`latest` 는 이미 손에 있고 지금은 폴백 계산에만 쓰인다. `IndexerStatusStore` 에 함께
기록하면 `/health` 가 **RPC 를 한 번도 더 부르지 않고** 격차를 답할 수 있다.

🔴 **`/health` 는 `@SkipThrottle` 이라 모니터가 주기적으로 두드린다.** 여기서 RPC 를
부르면 그 호출량이 그대로 노드로 간다 — 608 에서 다룬 레이트리밋을 스스로 유발한다.

---

## 3. 🔴 착수 전 조사에서 찾은 것 — 티켓에 없던 사각지대

**태그가 `UNKNOWN` 인 틱은 아무것도 기록하지 않는다.**

```ts
// indexer.service.ts — tick()
if (finalizedHead.kind === 'UNKNOWN') return;   // ← 여기서 그냥 나간다
…
this.status?.recordSuccess(safeHead);           // 여기까지 못 온다
```

그리고 스케줄러는 **예외일 때만** 실패를 센다.

```ts
try { await this.indexer.tick(); }
catch (error) { this.status.recordFailure(); … }
```

`UNKNOWN` 은 예외가 아니라 정상 반환이다. 그래서 **성공도 실패도 안 남는다** —
`lastTickAt` 이 갱신되지 않고 `consecutiveFailures` 도 안 는다.

### 그 결과 진단이 틀린 방향을 가리킨다

`lastTickAt` 이 낡으면 DTO 설명은 *"폴링 루프 자체가 죽은 것"* 이라고 말한다. 그런데
**루프는 멀쩡하고 태그만 못 읽고 있는 상태**에서도 `lastTickAt` 이 멈춰 같은 증상이 나온다.
보는 사람이 프로세스를 재시작하러 가는데 문제는 노드에 있다.

### 그래서 기록 시점을 앞으로 당긴다

`latest` 는 `Promise.all` 이 성공한 시점에 **이미 알고 있다.** 그 자리에서 머리(`lastChainHead`)와
틱 시각(`lastTickAt`)을 함께 기록하면:
1. 태그가 멈춘 구간에서도 격차(`finalityLag`)가 계속 벌어지는 것이 보인다.
2. 루프가 살아 있다는 증거(`lastTickAt`)가 갱신되어 "프로세스 정지" 로 오진되지 않는다.

⚠️ **`recordSuccess` 로 기록하면 안 된다.** 그 함수는 `consecutiveFailures` 를 0 으로
되돌리고 `lastSafeHead` 도 갱신한다. `UNKNOWN` 틱을 성공으로 세면 *"계속 실패 중인가"* 라는 질문의 답이 망가지고
`safeHead` 가 엉뚱한 값으로 덮어써진다. **머리와 틱 시각만 갱신하는 별도 메서드(`recordChainHead`)** 를 둔다.

---

## 4. 현재 상태

```
be/src/common/observability/indexer-status.store.ts
  IndexerStatusSnapshot { lastSafeHead, lastTickAt, consecutiveFailures }
  recordSuccess(safeHead) · recordFailure() · snapshot()

be/src/common/health/health.controller.ts
  lag = max(0, safeHead − lastProcessedBlock)   // 둘 중 하나라도 null 이면 null
be/src/common/health/health.response.dto.ts
  IndexerHealthDto { lastProcessedBlock, safeHead, lag, lastTickAt, consecutiveFailures }

be/src/indexer/indexer.service.ts
  :139 const [latest, finalizedHead] = await Promise.all([...])
  :151 if (finalizedHead.kind === 'UNKNOWN') return;
  :166 · :201 this.status?.recordSuccess(safeHead)
be/src/indexer/indexer.scheduler.ts
  :69 catch → this.status.recordFailure()

be/test/health.e2e-spec.ts
  :40 HealthBody indexer 타입 및 :107 toEqual({ ... }) 엄격 비교
```

`status` 는 `@Optional()` 로 주입된다(`this.status?.`). 그 모양을 유지한다.

---

## 5. 무엇을 할 것인가

### 5-1. 변경 대상 파일

| 파일 | 성격 | 변경 내용 |
|---|---|---|
| `be/src/common/observability/indexer-status.store.ts` | 수정 | `lastChainHead` 필드 추가, `recordChainHead(latest)` 구현, 스냅샷 노출 |
| `be/src/common/health/health.controller.ts` | 수정 | `chainHead` (BIGINT 문자열) 및 `finalityLag` (number) 계산 및 응답에 포함 |
| `be/src/common/health/health.response.dto.ts` | 수정 | `chainHead: string \| null`, `finalityLag: number \| null` 필드 및 Swagger 데코레이터 추가 |
| `be/src/indexer/indexer.service.ts` | 수정 | `Promise.all` 직후 `this.status?.recordChainHead(latest)` 호출 (UNKNOWN 검사 앞) |
| `be/src/common/observability/indexer-status.store.spec.ts` | 수정 | `recordChainHead` 호출 시 `lastChainHead` 및 `lastTickAt` 갱신, `consecutiveFailures` 불변 검증 |
| `be/src/common/health/health.controller.spec.ts` | 수정 | `chainHead`, `finalityLag` 계산 및 null 규칙, 음수 눕힘 단위 테스트 추가 |
| `be/src/indexer/indexer.service.spec.ts` | 신규 | `UNKNOWN` 태그 응답 시에도 `recordChainHead` 가 호출되고 조기 반환됨을 검증하는 단위 테스트 |
| `be/test/health.e2e-spec.ts` | 수정 | 응답 타입 정의 및 `toEqual({ ... })` 에 `chainHead`, `finalityLag` 필드 반영 |

---

### 5-2. 이름 — `finalityLag`

기존 `lag` 과 **뜻이 다른 두 격차**가 생긴다. 헷갈리면 지표가 무용지물이라 이름으로
가른다.

```
chainHead ──── finalityLag ────> safeHead ──── lag ────> lastProcessedBlock
  (latest)   태그가 얼마나 뒤        (finalized)   인덱서가 얼마나 뒤
```

| 이름 | 타입 | 뜻 | 크면 |
|---|---|---|---|
| `chainHead` | `string \| null` | 인덱서가 관측한 최신 체인 머리 (BIGINT 문자열) | — |
| `finalityLag` | `number \| null` | `chainHead − safeHead` (블록 수 차이) | **노드/태그 문제** — 제공자를 봐야 한다 |
| `lag` | `number \| null` | `safeHead − lastProcessedBlock` | **인덱서 문제** — 우리 쪽이 밀린다 |

⚠️ **기존 `lag` 의 이름과 뜻은 바꾸지 않는다.** 모니터가 이미 그 키를 보고 있을 수 있다.

---

### 5-3. `null` 규칙을 그대로 따른다

`health.controller.ts` 의 기존 판단이 근거다.

> 🔴 **모르면 null 이다.** 둘 중 하나라도 없으면 격차를 계산할 수 없고, 그때 0 을 쓰면
> *"모른다"* 와 *"따라잡았다"* 가 같은 값이 되어 정지를 건강으로 읽는다.

`finalityLag` 도 같다 — `chainHead` 나 `safeHead` 가 `null` 이면 `null`.

```ts
const finalityLag =
  snapshot.lastChainHead !== null && snapshot.lastSafeHead !== null
    ? Math.max(0, Number(snapshot.lastChainHead - snapshot.lastSafeHead))
    : null;
```

**음수는 0 으로 눕힌다.** `finalized` 가 `latest` 를 앞설 수는 없지만, 둘을 **다른 시점**에
기록하므로(머리는 매 틱, `safeHead` 는 성공한 틱만) 순간적으로 역전이 보일 수 있다.
기존 `lag` 이 같은 이유로 `Math.max(0, …)` 를 쓴다.

---

### 5-4. `recordChainHead` 를 어디에 두며 무엇을 갱신하나

```ts
const [latest, finalizedHead] = await Promise.all([...]);
this.status?.recordChainHead(latest);        // ← 여기. 모든 early return 앞이다
if (finalizedHead.kind === 'UNKNOWN') return;
```

🔴 **`UNKNOWN` 검사보다 위여야 한다.** 그 아래로 내리면 §3 의 사각지대가 그대로 남는다 —
**태그가 멈춘 바로 그 구간에서 격차가 안 보인다.**

`recordChainHead` 구현 규칙:
```ts
recordChainHead(chainHead: bigint): void {
  this.lastChainHead = chainHead;
  this.lastTickAt = new Date(); // 🔴 틱이 살아 돌았다는 증거를 갱신한다 (§3 오진 방지)
}
```

- `lastTickAt` 의 정의는 *"성공·실패를 가리지 않고 틱이 돈 시각"* 이다. 틱이 돌아 체인 머리를
  정상 조회했다면 루프는 명백히 살아 있으므로 `lastTickAt` 을 갱신한다. 그래야 태그만 멈췄을 때
  "루프 자체가 죽었다" 는 엉뚱한 장애로 오진되지 않는다.
- 🔴 **`consecutiveFailures` 는 건드리지 않는다.** 머리를 읽은 것만으로 틱의 성공은 아니며,
  진짜 실패 연쇄를 중간에서 끊어버리면 안 된다.
- `lastSafeHead` 도 건드리지 않는다. 멈춘 이전 safeHead 가 유지되어야 `finalityLag` 가 계속 증가한다.

---

## 6. 검증

| 단계 | 확인 방법 | 대상 파일 |
|---|---|---|
| ① 🔴 **태그 정체가 보이는가** | 머리는 전진하고 `safeHead` 는 멈춘 상태를 만들어 `finalityLag` 이 커지는지. **`lag` 은 0 인 채로** — 두 숫자가 갈리는 것이 이 티켓의 전부다 | `health.controller.spec.ts` |
| ② 🔴 **`UNKNOWN` 틱에서도 기록되는가** | `getFinalizedHead` 가 `UNKNOWN` 을 주는 틱 뒤 `lastChainHead` 와 `lastTickAt` 이 갱신됐는지 (§3) | `indexer.service.spec.ts` (신규) |
| ③ 🔴 **`UNKNOWN` 이 성공으로 세지지 않는가** | 같은 틱 뒤 `consecutiveFailures` 가 **안 줄고** `lastSafeHead` 도 안 변하는지 | `indexer.service.spec.ts` (신규) |
| ④ `null` 규칙 | 틱 전 · `safeHead` 만 아는 경우 → `finalityLag` 이 `null` | `health.controller.spec.ts` |
| ⑤ 역전 | `safeHead > chainHead` 를 심어 0 으로 눕는지 | `health.controller.spec.ts` |
| ⑥ 기존 `lag` 불변 | 기존 health 단위 스펙 10건이 **한 건도 안 바뀌고** 통과 | `health.controller.spec.ts` |
| ⑦ 🔴 **RPC 를 새로 안 부른다** | `/health` 호출에서 체인 포트가 불리지 않음을 단정 | `health.controller.spec.ts` |
| ⑧ 🔴 **e2e 응답 및 배선 일치** | `/api/v1/health` e2e 3건이 신규 필드(`chainHead`, `finalityLag`)를 포함해 통과하는지 | `test/health.e2e-spec.ts` |
| ⑨ 회귀 | `pnpm --filter be test` — 건수 불변(+신규) | 전체 |
| ⑩ 린트·타입체크·경계 | MR 직전 1회 + `depcruise` | 전체 |

**①이 완료 기준 그 자체다.** 나머지는 그 숫자가 믿을 만한지를 받친다.

⚠️ **e2e 는 전체 초록을 못 보여 준다** — `develop` 이 이미 깨져 있다(640 결과 문서 §7,
사용자가 별도로 처리 중). 단위와 대상 스펙(`health.e2e-spec.ts`) 단독 실행으로 갈음하고 결과 문서에 적는다.

---

## 7. 하지 않을 것

- **`/health` 에서 RPC 호출** — §2. 모니터가 두드리는 자리다
- **기존 `lag` 의 이름·계산 변경** — 보는 쪽이 이미 있을 수 있다
- **임계 판단·5xx 전환** — 컨트롤러 주석이 *"숫자를 싣는 것까지가 여기의 몫"* 으로 못
  박았고, `/health/live`·`/health/ready` 분리는 별도 티켓이라고 적혀 있다
- **`recordSuccess` 의 의미 확장** — §3 의 ⚠️
- **`UNKNOWN` 을 실패로 세기** — 실패가 아니다. 카운터의 뜻이 바뀌면 457 이 만든 지표가
  흐려진다. 이 티켓은 **머리를 기록**하는 데까지다
- **경보·알림** — 숫자를 노출할 뿐이다

---

## 8. 열린 질문

없다. 이름(`finalityLag`)과 기록 시점(§5-4)은 근거를 들어 §5 에서 정했고, 값이 갈리는
선택지가 없다.

⚠️ 다만 **브랜치 base 가 최신 `develop` 이 아니다.** 로컬이 13커밋 뒤처져 있고 다른
작업(649)의 미커밋 변경 때문에 당길 수 없었다. 596 이 건드리는 영역(`health`·
`observability`·`indexer`)은 그 13커밋과 **겹치지 않음을 확인**했으므로 진행하고, MR 전에
리베이스가 필요하면 그때 맞춘다.

---

## 9. 커밋 계획

`claude-work-rule` §7 에 따라 사용자 허락을 받은 후 커밋을 수행한다.

- **커밋 메시지**: `feat: [S15P21A503-596] health 에 체인 머리와 finalityLag 지표 노출`
- **`git add` 대상 파일 목록**:
  - `be/src/common/observability/indexer-status.store.ts`
  - `be/src/common/observability/indexer-status.store.spec.ts`
  - `be/src/common/health/health.controller.ts`
  - `be/src/common/health/health.controller.spec.ts`
  - `be/src/common/health/health.response.dto.ts`
  - `be/src/indexer/indexer.service.ts`
  - `be/src/indexer/indexer.service.spec.ts`
  - `be/test/health.e2e-spec.ts`
  - `docs/plan/backend/S15P21A503-596-health-finality-gap.md`

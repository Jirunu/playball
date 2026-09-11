# S15P21A503-457 결과 — health 에 인덱서 커서 지연과 실패 카운터 노출

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-457](https://ssafy.atlassian.net/browse/S15P21A503-457) |
| 브랜치 | `feature/S15P21A503-457-health-indexer-lag` (base `develop` = `ba75afd`) |
| 계획서 | [`docs/plan/backend/S15P21A503-457-health-indexer-lag.md`](../../plan/backend/S15P21A503-457-health-indexer-lag.md) |
| 상위 에픽 | [S15P21A503-440](https://ssafy.atlassian.net/browse/S15P21A503-440) |
| 해소 | `IDX-04` |

**한 줄 결과**
> 인덱서가 멈춰도 `GET /health` 는 200 을 답하고 있었다. 이제 **얼마나 뒤처졌고 몇 번 연속 실패했는지**가 숫자로 나온다.

---

## 0. 개념 정리

| 용어 | 뜻 |
|---|---|
| **인덱서 커서** | 체인의 어느 블록까지 읽었는지 기록한 값. 감시 주소마다 따로 있다. |
| **safeHead** | 인덱서가 *"여기까지는 뒤집히지 않는다"* 고 보는 블록. `finalized` 태그를 주는 노드면 그 값, 아니면 `최신 − CHAIN_CONFIRMATIONS`. |
| **lag(지연)** | `safeHead − 커서`. 인덱서가 체인에 얼마나 뒤처졌는가. |
| **틱(tick)** | 인덱서의 1회 폴링. 기본 3초마다 돈다. |

---

## 1. 무엇이 문제였나 — 조용히 죽는다

오늘 고친 **446** 이 이 티켓의 근거다. 인출 버튼 더블클릭으로 인덱서 커서가 영구 정지하는 결함이었는데, **그것이 실제로 터졌다면 아무도 몰랐을 것이다.**

```text
tick() 이 예외를 던진다
  └─ IndexerScheduler.safeTick 이 잡는다      ← 잡는 것 자체는 옳다
       └─ logger.error 만 남긴다              ← 세지 않는다
            └─ 그 로그를 아무도 보지 않는다
                 └─ GET /health 는 { db: 'ok' }  ← 인덱서가 죽어도 200
```

커서가 서면 **충전 확정·베팅 확정·정산·수령이 전부 멈추는데** 밖에서는 서버가 건강해 보인다.

> 예외를 삼키는 것은 옳다 — 던지면 폴링 루프가 죽어 인덱서가 영영 멈춘다. 문제는 **삼킨 뒤 아무 흔적도 남기지 않은 것**이다.

같은 모양이 이 감사에 여럿이다.

```text
446 ✅ 인출 논스 중복 → P2002 → 커서 정지        (오늘 고침)
456    getLogs 상한 거절 → 매 틱 같은 범위 재시도 → 정지
455    타임아웃 없음 → 노드 하나가 틱을 5분 점유
475    payoutAmount 오버플로 → 롤백 → 정지        (조건부)
```

**이 티켓은 위 넷과 성격이 다르다.** 넷은 각각의 원인을 없애고, 이것은 **원인을 모르는 정지까지 드러낸다.**

---

## 2. 구조 — 무엇이 어디에 생겼나

```text
be/src/common/observability/          ← 신규 폴더
├── indexer-status.store.ts           ← 메모리 보관소 (쓰기: indexer / 읽기: health)
├── observability.module.ts           ← 🔴 인스턴스를 하나로 묶는 유일한 장치
└── indexer-status.store.spec.ts

be/src/indexer/
├── indexer.service.ts                ← recordSuccess 2곳 (@Optional 주입)
├── indexer.scheduler.ts              ← recordFailure 1곳
└── indexer.scheduler.spec.ts         ← +2

be/src/common/health/
├── health.controller.ts              ← 가장 뒤처진 커서 조회 + 스냅샷 조립
├── health.response.dto.ts            ← IndexerHealthDto
└── health.controller.spec.ts         ← 신규 (+8)

be/test/health.e2e-spec.ts            ← 신규 (+3)
be/test/app.e2e-spec.ts               ← 봉투 단정 2건 갱신 (§5-1)
```

### 2-1. 세 조각이 만나는 방식

```text
IndexerService.tick()  ──write──►  IndexerStatusStore  ◄──read──  HealthController
        │                          (프로세스 메모리)                     │
        │                                                              │
   indexer → common                                            common → common
      (정방향)                                                    (같은 층)
```

**의존이 전부 정방향이다.** 이것이 계획서 Q1 에서 A·B 를 버리고 C 를 고른 이유다.

| 버린 안 | 왜 |
|---|---|
| `indexer_cursors` 에 컬럼 추가 | 마이그레이션이 필요하고, 🔴 **DB 가 죽으면 실패를 못 센다** — 정작 세야 할 상황이다 |
| health 가 `IndexerScheduler` 를 주입 | **층이 뒤집힌다** — `common` 은 모두가 쓰는 바닥인데 그것이 `indexer` 를 알게 된다 |

---

## 3. 코드

### 3-1. 🔴 `ObservabilityModule` 이 없으면 조용히 실패한다

이 모듈은 얇지만 **없으면 안 된다.**

```ts
@Module({
  providers: [IndexerStatusStore],
  exports: [IndexerStatusStore],
})
export class ObservabilityModule {}
```

`IndexerModule` 과 `AppModule` 이 각자 `providers` 에 스토어를 넣으면 NestJS 가 **서로 다른 인스턴스를 만든다.** 그러면 인덱서가 아무리 기록해도 헬스체크는 영원히 `null` 만 답하는데 **오류도 로그도 나지 않는다** — 이 티켓이 없애려는 *"조용한 실패"* 를 관측 코드가 똑같이 저지르는 셈이다.

그래서 `be/test/health.e2e-spec.ts` 를 뒀다. **유닛 목으로는 이 배선을 확인할 수 없다** — 목은 언제나 같은 객체를 돌려준다.

### 3-2. `IndexerService` 에 `@Optional()` 주입

```ts
@Optional() private readonly status?: IndexerStatusStore,
```

이 서비스를 손으로 조립하는 통합 스펙이 여럿이다(`mint-confirm` · `settle` 등). 필수로 두면 **관측 지표 하나를 붙이려고 도메인 스펙 여럿을 건드려야** 한다. 없으면 기록만 건너뛰고 인덱싱은 그대로 돈다.

### 3-3. `recordSuccess` 가 두 곳인 이유

```ts
if (pending.length === 0) {
  this.status?.recordSuccess(safeHead);   // ① 할 일 없음
  return;
}
…
await this.prisma.$transaction(…);
this.status?.recordSuccess(safeHead);     // ② 커밋 뒤
```

**②는 커밋 뒤여야 한다** — 트랜잭션이 되감기면 커서가 안 움직였으므로 성공이 아니다.

**①이 없으면 조용한 체인에서 `lastTickAt` 이 얼어붙는다.** 폴링 루프는 멀쩡히 도는데 밖에서는 *"마지막 틱이 한참 전"* 으로 보여 **없는 장애를 만든다.**

> ⚠️ **계획서의 근거를 하나 정정한다.** 계획서 §4 변이 C 는 이 경로가 *"`safeHead` 갱신"* 을 지킨다고 적었는데, 실제로는 아니다. 유휴란 곧 `커서 ≥ safeHead` 이고 머리가 앞서 나갔다면 유휴가 아니므로, **이 분기에서 `safeHead` 는 직전 값과 같다.** 이 분기가 실제로 지키는 것은 **`lastTickAt` 의 신선도**(와 실패 연쇄 리셋)다. 테스트도 그 성질로 썼다.

**틱을 건너뛴 경우**(`finalizedHead` 가 `UNKNOWN`, `safeHead <= 0`)는 성공도 실패도 아니라 아무것도 기록하지 않는다. *"판정하지 못한 것은 실패가 아니다"* 는 이 저장소가 여러 곳에서 지켜 온 규칙이다.

### 3-4. `recordFailure` 는 `safeHead` 를 지우지 않는다

```ts
recordFailure(): void {
  this.lastTickAt = new Date();
  this.consecutiveFailures += 1;
  // lastSafeHead 는 그대로 둔다
}
```

실패했다고 *"체인 머리를 모른다"* 가 되는 것은 아니다. 지우면 **정지가 길어질수록 `lag` 이 `null` 이 되어 가장 필요한 순간에 숫자가 사라진다** — 인덱서가 멈춘 채 시간이 갈수록 헬스체크가 더 조용해지는 셈이다.

### 3-5. 🔴 모르는 것을 0 으로 답하지 않는다

```ts
const lag =
  snapshot.lastSafeHead !== null && slowest !== null
    ? Math.max(0, Number(snapshot.lastSafeHead - slowest.lastProcessedBlock))
    : null;
```

틱이 한 번도 안 돌았으면 체인 머리를 모른다. 그때 `lag: 0` 을 주면 *"모른다"* 와 *"따라잡았다"* 가 같은 값이 되어 **정지를 건강으로 읽는다.** 부팅 직후가 정확히 그 상태이고, 그 순간이 첫 경보를 놓치기 가장 쉬운 때다.

`Math.max(0, …)` 은 반대 방향을 위한 것이다 — 체인을 바꿔 커서를 되감으면 커서가 머리보다 앞설 수 있고, 음수 지연은 뜻이 없다.

### 3-6. 가장 뒤처진 커서를 본다

```ts
const slowest = await this.prisma.indexerCursor.findFirst({
  orderBy: { lastProcessedBlock: 'asc' },
  select: { lastProcessedBlock: true },
});
```

감시 주소마다 커서가 따로 있어, 아무 하나를 고르거나 평균을 내면 **한쪽만 멈춘 상황이 가려진다.** 하나라도 밀리면 그것이 병목이다.

이 조회가 **DB 연결 확인도 겸한다** — 예전의 `SELECT 1` 이 하던 일을 실제로 쓰는 질의가 대신한다.

### 3-7. 지연이 커도 200 이다

`GET /health` 는 로드밸런서가 부르는 자리다. 인덱서 지연으로 5xx 를 내면 **API 는 멀쩡한데 인스턴스가 로테이션에서 빠진다** — 인덱서 문제 하나로 사용자 요청까지 못 받게 된다.

숫자를 싣는 것까지가 서버의 몫이고 임계 판단은 보는 쪽이 한다. 임계 경보가 필요해지면 `/health/live` 와 `/health/ready` 를 가르는 것이 정석이고, 그건 별도 티켓이다. 이 판단을 DTO 설명과 컨트롤러 JSDoc 양쪽에 적어 뒀다.

---

## 4. 검증 결과

### 4-1. 결함을 먼저 드러냈다

구현 전에 e2e 를 붙여 `indexer` 항목이 아예 없음을 확인했다.

```
● 🔴 인덱서 지표를 응답에 싣고, 틱 전에는 전부 null 이다 (S15P21A503-457)
    Expected: {"consecutiveFailures": 0, "lag": null, …}
    Received: undefined
Tests: 2 failed
```

### 4-2. 완료 기준

> *"커서를 인위적으로 뒤로 돌린 뒤 health 가 그 격차를 보고하는지 e2e 로 확인한다"*

틱 1회 → 커서를 10 블록 뒤로 → `lag === 10`. **통과.**

### 4-3. 변이 실측 3건

| # | 되돌린 것 | 결과 |
|---|---|---|
| A | `safeTick` 의 `recordFailure` 제거 | 단위 **1 failed / 21** — `틱이 실패하면 연속 실패로 센다` 만 |
| B | `lag` 의 `: null` 을 `: 0` 으로 | 단위 **2 failed / 8** · e2e **1 failed / 2** — *"모르면 null"* 계열만 |
| C | 유휴 분기의 `recordSuccess` 제거 | e2e **1 failed / 3** — `할 일이 없는 틱도 마지막 틱 시각을 갱신한다` 만 |

셋 다 의도한 테스트만 죽였다. 원복 후 전체 통과 확인.

### 4-4. 테스트

| 대상 | 결과 |
|---|---|
| `packages/shared` | **58 passed** |
| `be` 단위 | **1067 passed** (56 suites) — +18 |
| `be` e2e·통합 | **753 passed** · 29 skipped · 6 todo — +3 |

### 4-5. 정적 검사

| 명령 | 결과 |
|---|---|
| `pnpm lint` | **0** — prettier 1건이 나 `eslint --fix` 로 정리했다 |
| `pnpm typecheck` | **0** (shared · contracts · be · fe) |
| `pnpm depcruise` | **violations 0** (308 modules / 1,268 deps) |

**`depcruise` 를 계획서 검증 목록에 미리 넣어 뒀고 그대로 돌렸다.** 새 폴더와 `indexer → common` 의존이 생겨 경계가 실제로 바뀌었기 때문이다. (446 에서 계획과 달리 돌려야 했던 것을 반영한 것이다.)

---

## 5. 도중에 겪은 것

### 5-1. `app.e2e-spec.ts` 의 봉투 단정 2건이 깨졌다

```ts
expect(res.body).toEqual({ success: true, data: { db: 'ok' } });
```

health 응답을 넓혔으니 **당연히 깨진다.** 역방향 잠금이 아니라 **옛 계약에 맞던 정상 테스트**다.

두 단정의 의도는 각각 *"봉투에 담겨 나온다"* 와 *"성공 봉투를 넓히지 않았다(requestId 없음)"* 로, **`data` 안의 내용이 아니다.** 그래서 의도를 지키는 쪽으로 고쳤다 —

- 첫 번째: `toEqual` → `toMatchObject`
- 두 번째: **최상위 키 집합**을 단정(`['data','success']`)한 뒤 `toMatchObject`

이렇게 두면 앞으로 어느 엔드포인트가 본문을 넓혀도 이 파일이 깨지지 않으면서, *"봉투가 넓어졌는가"* 는 여전히 잡힌다.

### 5-2. 목 체인이 0 블록에서 시작한다

e2e 첫 시도에서 틱을 돌려도 `safeHead` 가 `null` 이었다. `MockChainAdapter.height` 가 `0n` 이고 `CHAIN_CONFIRMATIONS=5` 라 `safeHead = -5 <= 0` 으로 틱이 즉시 돌아간 것이다. 테스트에서 `advanceBlocks(100)` 을 먼저 부르게 하고 그 이유를 주석에 남겼다.

### 5-3. `health.controller.spec.ts` 는 신규였다

계획서 §3-5 파일 목록은 이 파일을 `MODIFY` 로 적었는데 **원래 없었다.** 새로 만들었다.

---

## 6. 아직 안 끝난 것 / 남은 위험

### 6-1. 🟡 프로세스가 여러 개면 각자의 숫자를 답한다

스토어가 프로세스 메모리라, 인스턴스를 여러 개 띄우면 **로드밸런서가 어느 인스턴스에 물었느냐에 따라 답이 다르다.** 지금은 단일 인스턴스라 문제가 없고, 스케일 아웃 시점에는 이 값을 메트릭으로 내보내는 편이 맞다(그때는 스토어가 그 출처가 된다).

`lastProcessedBlock` 만은 DB 에서 읽으므로 어느 인스턴스에 물어도 같다.

### 6-2. 🟡 임계 판단·알림은 없다

숫자를 노출하는 것까지가 이 티켓이다. *"lag 이 몇이면 이상인가"* 는 체인과 배포 환경에 따라 다르고, 지금 정하면 근거 없는 상수가 된다. 누군가 그 숫자를 **주기적으로 보는 장치**가 붙어야 이 티켓이 값을 한다 — 그게 없으면 관측 수단만 생기고 관측은 여전히 안 된다.

### 6-3. 🔵 릴레이어·민팅 확정 스케줄러는 세지 않는다

티켓 범위가 인덱서다. 같은 스토어를 확장하면 되지만, 지금 넣으면 **쓰는 코드 없는 값**이 생긴다(423 의 *"값을 늘리려면 그 값을 쓰는 코드를 함께 넣어라"*).

### 6-4. 🔵 공개 엔드포인트다

`@Public()` 이라 인증 없이 누구나 본다. 담기는 것은 공개 체인의 블록 번호와 정수 카운터뿐이라 비밀이 아니다. 다만 **483(레이트리밋)이 붙기 전까지 이 엔드포인트도 무제한**이다 — 이 티켓이 만든 조건은 아니지만 적어 둔다.

### 6-5. 남은 정지 요인

```
446 ✅ 인출 논스 중복 → P2002
457 ✅ 정지를 관측할 수단        ← 여기
456    getLogs 상한 거절 (Medium)
455    타임아웃 없음 (Medium)
```

**이제 456·455 가 터져도 보인다.** 고치는 순서보다 보이는 것이 먼저였던 이유다.

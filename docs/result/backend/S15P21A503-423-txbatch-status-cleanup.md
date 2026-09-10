# [S15P21A503-423] tx_batches 의 도달 불가 상태값 정리 — 결과 문서

| 항목 | 내용 |
|---|---|
| **티켓** | [S15P21A503-423](https://ssafy.atlassian.net/browse/S15P21A503-423) — `[BE] tx_batches 의 도달 불가 상태값 정리` |
| **브랜치** | `chore/S15P21A503-423-txbatch-status-cleanup` (기준 `0e8b7c8`) |
| **계획서** | [`docs/plan/backend/S15P21A503-423-txbatch-status-cleanup.md`](../../plan/backend/S15P21A503-423-txbatch-status-cleanup.md) |
| **담당** | 이예준 · SP 2 · 우선순위 Low · 레이블 `BE` |
| **에픽** | [S15P21A503-2](https://ssafy.atlassian.net/browse/S15P21A503-2) `[DEV] 개발 관련 기본 세팅 준비` |

> **한 줄 결과** — `TX_BATCH_STATUSES` 에서 **쓰는 코드가 한 줄도 없던** `MINED`·`CONFIRMED` 를 제거해
> 선언을 구현에 맞췄다. **런타임 동작은 0줄도 바뀌지 않았다.** 대신 "성공 경로의 종착은 `SUBMITTED` 다" 를
> 주석·테스트·스키마 세 곳에 못 박아, 도달 불가 상태를 기다리다 멈추는 사고가 다시 나지 않게 했다.

---

## §0 개념 정리 — 이 문서에 계속 나오는 세 단어

처음 보는 사람을 위해 먼저 잡고 간다.

| 용어 | 뜻 |
|---|---|
| **릴레이어**(`be/src/relayer/`) | 사용자의 베팅을 모아 **배치 트랜잭션 하나로 묶어 체인에 보내는** 백엔드 컴포넌트. `tx_batches` 테이블이 그 배치의 운송장이다. |
| **인덱서**(`be/src/indexer/`) | 체인 로그(`BetPlaced` 등)를 읽어 **DB에 온체인 사실을 기록하는** 유일한 주체. 저장소 규칙 2가 "온체인 유래 데이터 쓰기는 `indexer/` 안에서만" 으로 못 박고 있다. |
| **`tx_batches.status`** | 배치의 운송 상태. **릴레이어 내부용이고 화면에 나가지 않는다.** 사용자에게 보이는 것은 개별 베팅 건의 `bets.status` 다. |

두 컴포넌트의 경계가 이 티켓의 핵심이다. **"트랜잭션을 보냈다"(릴레이어)** 와
**"체인에서 확정됐다"(인덱서)** 는 서로 다른 사실이고, 서로 다른 테이블에 적힌다.

---

## §1 무엇이 어긋나 있었나

`packages/shared/src/statuses.ts` 는 배치 운송 상태를 이렇게 선언하고 있었다.

```ts
/**
 * 전이: BUILDING → SUBMITTED → MINED → CONFIRMED, 어느 단계에서든 → FAILED
 */
export const TX_BATCH_STATUSES = [
  'BUILDING', 'SUBMITTED', 'MINED', 'CONFIRMED', 'FAILED',
] as const;
```

**그런데 `MINED` 와 `CONFIRMED` 를 쓰는 코드는 저장소 전체에 없었다.**
`tx_batches.status` 에 값을 쓰는 곳은 릴레이어 안의 딱 네 군데다.

| 위치 | 쓰는 값 | 언제 |
|---|---|---|
| `relayer.service.ts` `create` | `BUILDING` | 배치 편성 시작 |
| `relayer.service.ts:586` `update` | **`SUBMITTED`** | 트랜잭션 브로드캐스트 성공 |
| `relayer.service.ts:144` `updateMany` | `FAILED` | 서버 기동 시 미완료 `BUILDING` 배치 해체 |
| `relayer.service.ts:258` `failBatchAndRestoreBets` | `FAILED` | 180초 이상 stale 한 배치 복구 |

`recoverStaleSubmittedBatches` 는 180초 넘게 `SUBMITTED` 인 배치의 영수증을 조회하지만,
**영수증이 `null`(멤풀 유실)이거나 `status === 0`(revert)일 때만** 개입한다.
**성공 영수증(`status === 1`)에는 아무것도 하지 않는다.**

### 이 괴리가 실제로 사람을 붙잡았다

[S15P21A503-368](https://ssafy.atlassian.net/browse/S15P21A503-368) 의 Amoy 왕복 검증에서,
배치는 이미 온체인에서 성공했고 개별 베팅 건도 `bets.status = CONFIRMED` 로 정상 확정됐는데
`tx_batches.status` 만 `SUBMITTED` 에 머물러 있었다. 선언 주석의 `→ CONFIRMED` 전이를 믿고
**절대 도달할 수 없는 조건을 기다리는 대기 루프**를 돌렸다. 코드는 멀쩡했고, 잘못된 것은 선언이었다.

### 실측 — 도달 불가 값은 어느 DB에도 0건이다

세 DB를 전수 확인했다. `status` 는 CHECK 제약 없는 `VarChar(20)` 이라, 목록에서 값을 빼도
마이그레이션이 필요 없고 기존 데이터가 깨지지 않는다는 것을 데이터로 확인한 것이다.

| DB | 컨테이너 | `BUILDING` | `SUBMITTED` | `FAILED` | `MINED` | `CONFIRMED` |
|---|---|---|---|---|---|---|
| `app` (로컬 개발) | `infra-db-1` (5442) | 0 | 0 | 0 | **0** | **0** |
| `app_test` (테스트) | `infra-db-test-1` (5443) | 0 | 0 | 0 | **0** | **0** |
| `app_amoy` (Amoy) | `infra-db-1` (5442) | 0 | **2** | 0 | **0** | **0** |

> 📌 **계획서 §1-3 정정** — 계획서는 `app_test` 도 `infra-db-1` 에서 조회한 것처럼 적었으나,
> 테스트 DB는 별도 컨테이너 `infra-db-test-1`(포트 5443, 롤 `test`)에 있다. 값(0건)은 같고
> 결론도 바뀌지 않지만, 재현하려는 사람이 `database "app_test" does not exist` 를 만나게 되므로 적어 둔다.

`app_amoy` 의 `SUBMITTED` 2건은 368에서 **실제로 블록 47,114,951 에 채굴된** 배치다.
채굴된 배치가 `SUBMITTED` 로 남아 있는 것 자체가 이 티켓이 지적하는 현상의 살아 있는 증거다.

---

## §2 구조 — 무엇이 어디에 바뀌었나

동작 코드는 한 줄도 건드리지 않았다. 바뀐 것은 **선언 · 테스트 · 스키마 주석** 셋뿐이다.

```
packages/shared/src/
  statuses.ts        선언에서 MINED·CONFIRMED 제거 + 전이 주석 재작성   (+20 -8)
  statuses.spec.ts   불필요해진 예외 제거 + 3종 회귀 방지 단정 추가      (+15 -2)
be/prisma/
  schema.prisma      영구 NULL 컬럼 3개에 이유 주석                     (+9  -0)
```

세 곳이 각각 다른 시점의 독자를 막는다.

| 파일 | 누구를 막나 |
|---|---|
| `statuses.ts` | 선언을 **읽고** 전이를 믿으려는 사람 (368에서 걸린 경로) |
| `statuses.spec.ts` | 구현 없이 선언에 값을 **다시 넣으려는** 사람 (CI가 잡는다) |
| `schema.prisma` | 항상 NULL 인 컬럼을 보고 **버그로 오해**하거나 지우려는 사람 |

---

## §3 코드 — 파일별로 무엇을 왜 그렇게 썼나

### 3-1. `packages/shared/src/statuses.ts`

목록을 세 값으로 줄이고, 주석을 "전이 도식" 이 아니라 **"왜 여기서 끝나는가" 설명**으로 다시 썼다.

```ts
/**
 * 배치 운송. 릴레이어 내부 상태이고 화면에 나가지 않는다.
 *
 * 전이: BUILDING → SUBMITTED, 어느 단계에서든 → FAILED
 * FAILED 배치의 정상 건은 새 배치로 재편성된다(원장 줄의 batchId 갱신).
 *
 * ## 🔴 `SUBMITTED` 가 성공 경로의 **종착**이다
 *
 * 배치가 온체인에서 성공해도 이 값은 더 나아가지 않는다. 릴레이어가 상태를 쓰는 곳은
 * 넷뿐이고(`relayer.service.ts` 의 `create`→BUILDING, 586행→SUBMITTED, 144·258행→FAILED),
 * `recoverStaleSubmittedBatches` 는 영수증이 없거나 revert 일 때만 개입한다 —
 * **성공 영수증에는 아무것도 하지 않는다.**
 *
 * 그래서 `SUBMITTED` 는 *"체인에 보냈다"* 까지만 뜻한다. 채굴됐는지 아직 인플라이트인지는
 * 이 컬럼으로 구분되지 않는다.
 *
 * **배치 상태로 전송 성공을 판정하지 마라.** 확정 신호는 인덱서가 `BetPlaced` 를 보고
 * 올리는 `bets.CONFIRMED` 다. S15P21A503-368 에서 `tx_batches` 가 `CONFIRMED` 가 되기를
 * 기다리다 도달 불가능한 조건에 걸렸다 — 그때는 이 목록에 `MINED`·`CONFIRMED` 가
 * **쓰는 코드 없이** 선언돼 있었다(S15P21A503-423 이 제거).
 *
 * ⚠️ **이 목록에 값을 늘리려면 그 값을 실제로 쓰는 코드를 함께 넣어라.** 선언만 늘리면
 * 다음 사람이 또 도달 불가능한 상태를 기다린다.
 */
export const TX_BATCH_STATUSES = ['BUILDING', 'SUBMITTED', 'FAILED'] as const;
```

주석을 길게 쓴 이유: **짧은 전이 도식이 바로 사고의 원인이었다.**
`BUILDING → SUBMITTED → MINED → CONFIRMED` 는 한 줄이라 읽기 쉽고, 그래서 아무도 의심하지 않았다.
이번에는 "여기서 끝난다"는 사실과 **그 근거가 되는 코드 위치**를 함께 적어, 다음 사람이
주석만 보고도 `relayer.service.ts` 를 열어 확인할 수 있게 했다.

`as const` 배열이 한 줄로 접힌 것은 원소가 셋으로 줄어 prettier 규칙에 걸렸기 때문이다.

### 3-2. `packages/shared/src/statuses.spec.ts`

**(a) 불필요해진 예외를 지웠다.** 기존 단정은 `CONFIRMED` 와 `FAILED` 를 건너뛰었는데,
`CONFIRMED` 예외의 유일한 존재 이유는 **그 단어가 두 목록에 우연히 겹쳤다**는 것뿐이었다.
목록에서 빠지면서 그 비교 자체가 타입 오류(겹치지 않는 타입 비교)가 되므로 함께 정리했다.

```ts
  it('베팅 건에 운송 중간 상태가 없다', () => {
    // 편성·제출은 tx_batches 의 상태다. bets 는 batchId 조인으로 파생한다.
    //
    // `FAILED` 만 건너뛴다 — 운송 실패와 베팅 거절은 뜻이 다르지만 두 목록에 같은 이름이
    // 있어도 무방하다. `CONFIRMED` 예외는 S15P21A503-423 이 그 값을 운송 목록에서
    // 빼면서 필요 없어졌다(쓰는 코드가 없었다).
    for (const transport of TX_BATCH_STATUSES) {
      if (transport === 'FAILED') continue;
      expect(BET_STATUSES).not.toContain(transport);
    }
  });
```

**(b) 회귀 방지선을 새로 깔았다.** 이 티켓이 고친 것은 결국 "선언만 늘어난 상태" 이므로,
같은 일이 다시 일어나면 CI가 잡아야 한다.

```ts
describe('tx_batches 상태는 릴레이어가 실제로 다루는 3종뿐이다', () => {
  it('BUILDING · SUBMITTED · FAILED 셋이다', () => {
    // 도달 불가 상태 방어 — 성공 경로의 종착은 SUBMITTED 다 (S15P21A503-423).
    // 예전 목록에는 쓰는 코드 없이 MINED·CONFIRMED 가 선언돼 있었고,
    // 368 검증에서 도달 불가능한 조건을 기다리는 사고로 이어졌다.
    expect(TX_BATCH_STATUSES).toEqual(['BUILDING', 'SUBMITTED', 'FAILED']);
  });
});
```

같은 파일의 `BET_STATUSES` 가 이미
`expect(BET_STATUSES).toEqual(['QUEUED', 'CONFIRMED', 'REJECTED']);` 로 같은 형태의 선례를 두고 있어,
새 패턴을 들여온 것이 아니라 **기존 패턴을 한 목록에 더 적용한 것**이다.

> 이 단정은 값을 늘리는 것 자체를 금지하지 않는다. 늘리려는 사람은 이 테스트도 함께 고치게 되고,
> 그 순간 "쓰는 코드도 같이 넣어라" 는 주석을 읽게 된다. 막는 게 아니라 **한 번 멈춰 세우는** 장치다.

### 3-3. `be/prisma/schema.prisma`

`blockNumber` · `minedAt` · `confirmedAt` 세 컬럼은 스키마 선언 외에 읽는 곳도 쓰는 곳도 없다.
**컬럼을 지우지 않고 남긴 이유**를 적었다 — 티켓 완료 기준이 요구한 항목이다.

```prisma
model TxBatch {
  …
  txHash      String?   @unique @db.VarChar(66)
  // 🔴 아래 셋은 **아무도 쓰지 않아 항상 NULL 이다** (S15P21A503-423 에서 전수 확인).
  //
  // 배치 상태가 성공 경로에서 SUBMITTED 에 머물기 때문이다 — 릴레이어는 영수증이 없거나
  // revert 일 때만 개입하고, 성공 영수증에는 아무것도 하지 않는다. 채굴·확정을 기록하려면
  // 릴레이어가 성공 영수증까지 폴링해야 하는데, 그러면 온체인 유래 데이터 쓰기가
  // indexer/ 밖으로 넓어지고(규칙 2) 확정 판정이 bets.CONFIRMED 와 이중화된다.
  //
  // 그래서 채우지 않기로 했다. 컬럼은 nullable 이라 비용이 없고, 배치 단위 관측성이
  // 필요해지면 스키마 변경 없이 채울 수 있게 남겨 둔다.
  blockNumber BigInt?
  …
  minedAt     DateTime? @db.Timestamptz(3)
  confirmedAt DateTime? @db.Timestamptz(3)
```

주석만 바뀌었으므로 **마이그레이션은 생성하지 않았다.**

---

## §4 왜 이 방향인가 — 선택하지 않은 길

계획서 §3의 세 후보 중 **A(선언을 구현에 맞춘다)** 를 채택했다.

| 후보 | 내용 | 채택하지 않은 이유 |
|---|---|---|
| **B** | 릴레이어가 성공 영수증을 폴링해 `MINED`·`CONFIRMED` 를 채운다 | 🔴 **규칙 2 위배.** 영수증의 채굴 여부·블록 번호는 명백한 온체인 데이터다. 릴레이어가 이를 쓰기 시작하면 확정 판정 책임이 인덱서와 둘로 갈라지고, 둘이 어긋날 때 정본이 무엇인지 알 수 없게 된다. 이미 성공한 배치까지 매 틱 RPC 조회하는 비용도 따라온다. |
| **C** | A + 컬럼 셋을 DROP 하는 마이그레이션 | 티켓 완료 기준이 *"미사용으로 남기는 컬럼이 있으면 이유를 스키마 주석에 적는다"* 로 **컬럼 보존을 전제**하고 있다. nullable 이라 보존 비용도 없다. |

`bets.status = CONFIRMED` 가 온체인 확정의 정본이고 그것을 쓰는 주체가 인덱서 하나뿐이라는
구조는 368에서 실물로 검증됐다. A는 그 구조를 건드리지 않고 선언만 사실에 맞춘다.

---

## §5 검증 결과

계획서 §5의 네 단계를 모두 실행했다.

| # | 단계 | 명령 | 결과 |
|---|---|---|---|
| 1 | shared 단위 테스트 | `pnpm --filter @app/shared test` | ✅ **51 passed** (신규 3종 단정 포함) |
| 2 | 전체 회귀 | `pnpm test` | ✅ shared **51** · be 단위 **784** · 통합/e2e **685 passed** (29 skipped, 6 todo) |
| 3 | DB 무결성 | `SELECT status, count(*) FROM tx_batches GROUP BY status;` × 3 DB | ✅ `app` 0건 · `app_test` 0건 · `app_amoy` `SUBMITTED` 2건. **`MINED`·`CONFIRMED` 0건** |
| 4 | 정적 검사 | `pnpm lint` · `pnpm typecheck` · `pnpm depcruise` | ✅ 전부 0. depcruise `no dependency violations (266 modules, 1100 dependencies)` |

빌드 산출물도 확인했다. `be` 는 `packages/shared` 를 **`dist/` 를 통해** 가져오므로,
`pnpm build` 후 `dist/*/statuses.d.ts` 의 선언이 `readonly ["BUILDING", "SUBMITTED", "FAILED"]`
로 바뀐 것을 확인했다. `dist` 에 남아 있는 `MINED` 문자열 2건은 **새로 쓴 JSDoc 본문의 산문**이고
선언이 아니다.

### 동작 변경이 없다는 근거

- 제거한 두 값을 **읽거나 쓰는 코드가 애초에 없었다** (§1 표의 네 군데가 전부).
- `status` 컬럼에 CHECK 제약이 없어 **마이그레이션이 필요 없다**.
- 어느 DB에도 그 값을 가진 행이 **0건**이라 기존 데이터가 무효화되지 않는다.
- 784 + 685건의 백엔드 테스트가 변경 전과 동일하게 통과한다.

---

## §6 아직 안 끝난 것 / 남은 위험

| 항목 | 상태 |
|---|---|
| **완료 기준 "선언과 구현이 일치한다"** | ✅ 충족 |
| **완료 기준 "미사용 컬럼의 이유를 스키마 주석에 명시"** | ✅ 충족 (`blockNumber`·`minedAt`·`confirmedAt`) |
| **배치 단위 관측성** | ⚠️ **없는 채로 남는다.** "이 배치가 몇 번 블록에 들어갔나" 를 DB만 보고 답할 수 없다. 지금은 `txHash` 로 익스플로러를 조회해야 한다. 필요해지면 **인덱서가** 채우는 방식으로 설계해야 한다(릴레이어가 아니다 — 규칙 2). |
| **`SUBMITTED` 의 모호함** | ⚠️ 이 값은 "채굴됨" 과 "아직 인플라이트" 를 구분하지 못한다. 이번 티켓은 그 사실을 **문서화만** 했고 해소하지 않았다. 운영 중 배치가 멈춘 것처럼 보이면 `bets.status` 와 `txHash` 를 함께 봐야 한다. |
| **다른 파트 영향** | 없음. `tx_batches.status` 는 API 응답에 나가지 않아 FE 계약이 바뀌지 않는다. |

### 이 티켓의 범위 밖으로 두는 것

- `MINED`·`CONFIRMED` 전이 로직 구현 (후보 B) — 규칙 2 위배
- 컬럼 DROP 마이그레이션 (후보 C) — 완료 기준이 보존을 전제
- `SUBMITTED` 명칭 변경 — 의미가 틀리지 않았고, 기존 데이터 마이그레이션을 유발한다
- `bets.CONFIRMED` 경로 변경 — 368에서 실물 검증을 마친 정상 동작이다

# S15P21A503-586 결과 — 잔액 대사(reconciliation) 도구 추가

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-586](https://ssafy.atlassian.net/browse/S15P21A503-586) |
| 제목 | [BE] 잔액 대사(reconciliation) 도구 추가 |
| 브랜치 | `feature/S15P21A503-586-balance-reconcile-tool` (base `develop` = `7d31282`) |
| 계획서 | [`docs/plan/backend/S15P21A503-586-balance-reconcile-tool.md`](../../plan/backend/S15P21A503-586-balance-reconcile-tool.md) |
| 담당 | 이예준 |
| 상위 에픽 | [S15P21A503-440](https://ssafy.atlassian.net/browse/S15P21A503-440) |
| SP · 우선순위 | 3 · Medium |

**한 줄 결과** — `pnpm reconcile` 로 사용자별 I3·I4·I5·I7 을 대조해 차이를 보고하는 CLI 를 만들었다. **고치지 않는다 — 쓰기 경로가 아예 없다.** 판정식을 운영 코드에 두고 테스트 픽스처가 그것을 쓰게 해서, **기존 통합 스펙 856건이 곧 이 도구의 회귀 테스트**가 됐다.

---

## 0. 개념 정리

| 말 | 뜻 |
|---|---|
| **I3** | `softBalance = Σ CHARGE.softGranted` — Soft 총액은 미확정 충전들의 합이다 |
| **I4** | `softReserved = Σ QUEUED bets.reservedSoft` |
| **I5** | `hardReserved = Σ QUEUED bets.reservedHard + Σ 미결 WITHDRAW.reservedHard` — **베팅과 인출이 한 칸을 나눠 쓴다** |
| **I7** | `hardBalance = balanceOf(지갑)` — **정지 상태에서만** 성립한다 |
| **정지 상태** | 예약 두 칸 0 · 미확정 충전 없음 · 수령 대기 없음 (`ledger.ts` 의 `isQuiescent`) |

---

## 1. 왜 필요했나

ADR-0011 이 *"잔액 복구는 replay 가 아니라 대사의 몫"* 이라고 정했다. `replay` 를 돌려도 **잔액 4칸과 예약 2칸은 시작 시점 그대로다.**

그런데 대사를 하는 도구가 없었다. 조각 둘이 흩어져 있었다.

| 있던 것 | 어디 | 한계 |
|---|---|---|
| I7 대사 | `charge-recovery.service.ts` §③ (359) | **I7 뿐.** `private` 이고 60초 폴링 안이라 사람이 부를 수 없다 |
| I3·I4·I5 판정식 | `be/test/fixtures/invariants.ts` (363) | **테스트 전용.** `expect()` 를 부르므로 운영에서 손이 닿지 않는다 |

**사고가 났을 때 쓸 수 있는 것이 없었다.**

---

## 2. 구조 — 무엇이 어디에 생겼나

```text
be/src/reconcile/
  reconcile.report.ts        판정식 + 보고서 타입. reconcileUser() 가 정본
  reconcile.service.ts       여러 사용자 훑기 · 집계 · 사람이 읽는 출력
  reconcile.module.ts        독립 모듈 (PrismaModule + ChainModule + Config)
  reconcile.cli.ts           pnpm reconcile 진입점
  reconcile.service.spec.ts  I7 조회 게이트 단위 3건
be/test/
  reconcile.integration-spec.ts   일부러 어긋낸 계정 검출 12건
  fixtures/invariants.ts          판정식을 새 서비스에서 가져다 쓰도록 변경
be/package.json · package.json    reconcile 스크립트
```

### 2-1. 🔴 `src/balance/` 에 둘 수 없었다

`be/.dependency-cruiser.cjs` 의 규칙이 막는다.

```js
name: 'balance-must-stay-leaf',
from: { path: '^src/balance/' },
to:   { path: '^src/(modules|indexer|relayer|clients)/' },
```

I7 은 `ChainPort`(= `src/clients/`)가 필요하다. 거기 뒀으면 `pnpm depcruise` 가 깨졌을 것이다.

**선례는 `src/reorg/` 다.** S15P21A503-431 이 재조직 감지를 충전 모듈에서 최상위로 들어 올렸고, 그 모듈도 `balance/ledger` 와 `clients` 를 함께 쓴다. 대사도 충전(I3) · 베팅과 인출(I4·I5) · 체인(I7)을 가로지른다.

---

## 3. 코드 — 왜 그렇게 썼나

### 3-1. 판정식을 운영 코드로 옮기고, 픽스처가 그것을 쓴다

```ts
// be/test/fixtures/invariants.ts
const report = await reconcileUser(prisma, userId, chain);
const described = report.mismatches.map(
  (m) => `${m.check}(${CHECK_LABEL[m.check]}): DB ${m.actual} ≠ 기대 ${m.expected} [${m.detail}]`,
);
expect(described).toEqual([]);
```

**사본을 만들지 않은 것이 요점이다.** 픽스처 머리말이 원래 그렇게 적어 뒀다 — *"두 벌이 되면 갈라지고, 갈라진 쪽은 아무것도 지키지 못한다."*

부수 효과가 크다. **픽스처를 쓰는 기존 통합 스펙 856건이 그대로 이 도구의 회귀 테스트가 된다.** 판정식이 틀어지면 대사 스펙 12건이 아니라 856건이 운다.

실패 메시지를 객체 덤프가 아니라 문장으로 만든 것도 그래서다 — 856건 중 하나가 울었을 때 **무엇이 얼마나 어긋났는지**가 첫 줄에 보여야 한다.

남은 넷(I1·I2·I8·I9)은 픽스처에 남겼다. *"값의 대조"* 가 아니라 **범위 검사**라 성질이 다르고, I1·I2 는 DB CHECK 제약이 이미 막는다.

### 3-2. 🔴 I7 만 게이트가 다르다

| 기준 | 진행 중일 때 |
|---|---|
| I3 · I4 · I5 | **판정한다** — 진행 중에도 성립해야 하는 항등식이다 |
| I7 | **판정하지 않고 `SKIPPED` 로 남긴다** |

근거는 관측이다. S15P21A503-371 §5-A-1 2행에서 민팅이 채굴됐지만 확정 전이라 `hardBalance 1,000` 과 `balanceOf 51,000` 이 갈렸고, **차이 50,000 이 진행 중인 충전액과 정확히 같았다.** 그때 판정했으면 정상 운영을 사고로 적었을 것이다.

**진행 중이면 `balanceOf` 를 부르지도 않는다.** 판정하지 않을 값을 위해 RPC 를 쓰는 것은 낭비이고, 371 §5-A-4 에서 본 대로 무료 티어는 그 낭비를 타임아웃으로 갚는다.

🔴 **`SKIPPED` 를 통과로 적지 않는다.** 371 §8-2 가 지목한 *"건너뛴 것과 통과한 것이 구분되지 않는다"* 를 여기서 반복하지 않으려고, 보고서에 건너뛴 이유까지 남긴다.

```text
I7  [SKIPPED] 정지 상태가 아니다 — 진행 중인 흐름이 있으면 두 값이 다른 것이 정상이다
              (softReserved=0 hardReserved=1000)
```

### 3-3. 목 어댑터에서는 I7 을 보지 않는다

`MockChainAdapter.balanceOf` 는 우리가 심은 값을 돌려준다. 대조해도 아무것도 말해 주지 않는데 **통과로 적으면 보고서가 거짓 확신을 준다.** 그래서 `CHAIN_ADAPTER !== 'rpc'` 면 포트를 넘기지 않고, 출력 머리말에 그 사실을 밝힌다.

```text
잔액 대사 — CHAIN_ADAPTER=mock (I7 은 목 어댑터라 건너뜁니다)
```

### 3-4. 고치지 않는다 — 쓰기 경로가 없다

티켓이 명시했고 359 도 같은 결정을 적어 뒀다. **플래그도 만들지 않았다** — 있으면 언젠가 쓰인다.

### 3-5. CLI 종료 코드를 셋으로 나눴다

| 코드 | 뜻 |
|---|---|
| 0 | 어긋난 것이 없다 |
| 1 | **불일치를 찾았다** |
| 2 | 대사 자체가 실패했다 (인자 오류 · DB · 설정) |

🔴 1 과 2 를 뭉개면 *"불일치 없음"* 과 *"검사를 못 했음"* 이 같은 신호가 된다. 후자를 전자로 읽으면 사고를 놓친다.

같은 이유로 **상한에 걸리면 그 사실을 출력한다** — 못 본 사용자가 정상으로 읽히면 안 된다(469 에서 쓴 `limit + 1` 방식).

---

## 4. 검증 결과

### 4-1. 일부러 어긋낸 계정 — 네 기준 각각

티켓이 요구한 항목이다. **한 계정에 하나씩만** 깨뜨렸다 — 여러 개를 섞으면 *"뭔가 걸렸다"* 만 알 수 있고 어느 기준이 잡았는지 모른다.

| 기준 | 어긋낸 방법 | 검출 |
|---|---|---|
| I3 | 충전 줄 500, 잔액은 1,000 주장 | ✅ `DB 1000 / 기대 500` |
| I4 | 대기 베팅 없는데 Soft 예약 300 | ✅ `DB 300 / 기대 0` |
| I5 | 인출 예약 400 뿐인데 `hardReserved` 700 | ✅ `DB 700 / 기대 400` |
| I7 | 체인 10,000, DB 7,000 | ✅ `DB 7000 / 기대 10000` |

그리고 그 반대편도 봤다.

| 상황 | 결과 |
|---|---|
| 어긋남 없음 | ✅ 보고 0건 · 건너뜀 0건 |
| 진행 중(예약 있음) | ✅ I7 이 **`SKIPPED`** — 통과로도 불일치로도 잡히지 않는다 |
| 체인 포트 없음 | ✅ `SKIPPED` |
| **대사 후 DB 불변** | ✅ 네 칸 전부 대사 전과 동일 |

**총 12건 통과** (`test/reconcile.integration-spec.ts`) + 단위 3건 (`src/reconcile/reconcile.service.spec.ts`).

### 4-2. 변이 실측 두 건 — 둘 다 예측대로

**변이 1** — I3 비교를 `!==` → `===` 로 뒤집었다.

```text
● I3 — softBalance 가 CHARGE 합과 다르면 잡는다   Expected length: 1 / Received: 0
● I4 …  Received array: [{check: "I3", actual: 1000n, expected: 1000n}, …]
```

🔴 **I3 케이스는 0건이 되고, 정상이던 계정들에 허위 I3 이 붙었다** — 서로 반대 방향이다. 경계가 실제로 비교를 하고 있다는 증거다.

**변이 2** — I5 의 인출 합산 항(`+ withdrawHardSum`)을 지웠다.

```text
● I5 — hardReserved 가 베팅+인출 합과 다르면 잡는다   Expected: 400n / Received: 0n
```

이 변이를 넣은 이유는 **I5 가 베팅과 인출이 한 칸을 나눠 쓰는 유일한 불변식**이기 때문이다. 인출 항을 빠뜨린 구현은 **베팅만 있는 계정으로는 전부 통과한다** — 그래서 인출만 예약한 계정을 케이스로 먼저 설계했다. 369·371 에서 *"계획이 겨냥한 변이가 닿지 않는 곳에 있었다"* 를 두 번 겪은 뒤의 습관이다.

### 4-3. CLI 를 실제로 돌렸다

```text
$ pnpm reconcile --limit=5            # 로컬 개발 DB (비어 있음)
잔액 대사 — CHAIN_ADAPTER=mock (I7 은 목 어댑터라 건너뜁니다)
요약: 사용자 0명 검사 · 불일치 0명 · 건너뜀 0건
종료 코드 0
```

불일치가 있을 때의 경로도 확인했다. 테스트 DB 에 `softBalance 1000` 인데 충전 줄이 없는 계정을 임시로 넣고 돌린 뒤 지웠다.

```text
userId=1986 wallet=0xc110…0000 (정지 상태)
  I3  DB 1000  기대 0  차이 +1000  (CHARGE 줄 0건의 softGranted 합)
      softBalance = Σ CHARGE.softGranted
  I7  [SKIPPED] 체인 포트가 주어지지 않았다 (mock 어댑터이거나 조회 대상이 아니다)
요약: 사용자 1명 검사 · 불일치 1명 · I3 1건 · 건너뜀 1건
종료 코드 1
```

인자 오류(`--limit=0`)는 **종료 코드 2**였다. 임시 행은 지웠고 0건임을 확인했다.

### 4-4. 회귀와 정적 검사

| 명령 | 결과 |
|---|---|
| `pnpm --filter be exec jest` (단위) | ✅ **61 suites · 1,277 tests passed** |
| `pnpm --filter be test:e2e` (통합·e2e) | ✅ **45 suites passed** / 50 (5 skipped) · **856 passed** · 44 skipped · 3 todo |
| `pnpm depcruise` | ✅ `no dependency violations found (339 modules, 1427 dependencies cruised)` |
| `pnpm typecheck` | ✅ |
| `pnpm lint` | ✅ (1회 재실행 — 아래) |

**856건이 새 판정식 위에서 그대로 통과한 것이 §3-1 의 증거다.**

`pnpm lint` 첫 실행에서 prettier 8건이 걸렸다. **이번 티켓이 추가·수정한 파일에만** prettier 를 돌리고(저장소 전체 `format` 을 쓰지 않았다) 다시 실행해 통과했다. 로직 변경은 없고, 포맷 후 대사 스펙 12건과 단위 3건을 다시 돌려 확인했다.

### 4-5. 🔴 회귀에서 만난 것 — 내 변경이 아니었다

전체 e2e 첫 실행에서 **23건이 실패했다.** 원인은 이 티켓과 무관했다.

```text
ZodError: CLOSE_MARGIN_SECONDS 는 RELAYER_EXPIRY_MARGIN_SECONDS 보다 커야 합니다
  at charge-recovery.integration-spec.ts:145  validate: (c) => envSchema.parse(c)
```

S15P21A503-371 의 Amoy 인수 실행 뒤 `be/.env` 에 `RELAYER_EXPIRY_MARGIN_SECONDS=20`(Amoy 값)이 남아 있었고, `.env.test` 의 `CLOSE_MARGIN_SECONDS=15` 와 만나 `15 > 20` 이 거짓이 됐다.

**`charge-recovery` · `reorg` 두 통합 스펙이 `testConfigModule` 을 쓰지 않는다** — 원시 `ConfigModule.forRoot({ validate })` 라 S15P21A503-424 가 막은 `be/.env` 누출 경로가 그대로 열려 있다. 424 가 놓친 자리다.

`RELAYER_EXPIRY_MARGIN_SECONDS=10` 을 프로세스 환경으로 주고 돌리니 **23건이 전부 통과**했다. 이 티켓에서 고치지 않았다 — 테스트 인프라 변경이고 424 의 범위다. §6-3 에 남긴다.

---

## 5. 완료 기준 대조

| 완료 기준 | 결과 |
|---|---|
| 사용자별로 네 기준을 대조해 차이를 보고하는 도구 | ✅ `pnpm reconcile` — I3·I4·I5·I7 |
| **자동 수정은 하지 않는다** | ✅ 쓰기 경로 없음 · 대사 전후 DB 동일을 테스트로 고정 |
| 일부러 어긋낸 계정으로 검출 확인 (통합 테스트) | ✅ 네 기준 각각 + 반대편 4케이스, 12건 |

**못 채운 완료 기준은 없다.**

---

## 6. 하지 않은 것 · 남은 위험

### 6-1. 하지 않은 것

- **자동 수정.** 플래그도 두지 않았다.
- **359 의 `reconcileBalances` 를 건드리지 않았다.** 주기·범위·출력이 달라 합치지 않았다(계획서 Q2). **판정식은 이쪽이 정본**이고, 359 를 그 위로 옮기는 것은 별건이다 — 옮기면 폴링 동작이 바뀐다.
- **HTTP 엔드포인트.** CLI 만 만들었다(Q1) — 권한·레이트리밋·응답 크기를 함께 설계해야 해서 이 티켓의 범위를 넘는다.
- **I1·I2·I6·I8·I9.** 티켓이 넷을 지목했고, 나머지는 성질이 다르다(Q3).
- **`AppModule` 에 얹지 않았다.** 아무도 부르지 않는 프로바이더가 늘 뿐이다.

### 6-2. 남은 위험

| # | 내용 |
|---|---|
| 1 | **I7 을 실 RPC 로는 이 티켓에서 돌려 보지 않았다.** 통합 스펙은 목 어댑터에 `setBalance` 로 값을 심어 판정식을 본다. 실 체인 대사 자체는 S15P21A503-371 이 검증했지만, **이 CLI 로** 실 체인을 훑은 적은 없다 |
| 2 | **전 사용자 훑기의 RPC 비용을 실측하지 않았다.** 정지 상태인 사용자만 조회하므로 상한은 걸려 있지만, 사용자가 많고 대부분 정지 상태이면 371 §5-A-4 의 타임아웃에 걸릴 수 있다 |
| 3 | **판정식이 한 곳이 된 대가** — `reconcile.report.ts` 를 잘못 고치면 **통합 스펙 856건이 함께 운다.** 그것이 이 설계의 의도지만, 고치는 사람은 그 파급을 알고 있어야 한다 |
| 4 | **대사는 사람이 불러야 한다.** 상시 감시는 359 의 폴링이 I7 만 한다 — I3·I4·I5 를 주기적으로 보는 장치는 여전히 없다 |

### 6-3. 보고만 — 이 티켓에서 고치지 않았다

🔴 **`charge-recovery.integration-spec.ts` · `reorg.integration-spec.ts` 가 `be/.env` 를 읽는다** (§4-5). S15P21A503-424 가 `testConfigModule` 로 막은 경로인데 이 둘이 전환되지 않았다. 개발자의 로컬 설정에 따라 **23건이 실패하고, 증상은 "테스트가 깨졌다" 로만 보여 코드 회귀로 오진하기 쉽다.**

고치는 것은 한 줄씩이지만 테스트 인프라 변경이라 424 의 몫으로 남긴다. 별도 티켓이 필요하다.

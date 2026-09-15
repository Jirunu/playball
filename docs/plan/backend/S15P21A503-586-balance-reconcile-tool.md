# S15P21A503-586 계획 — 잔액 대사(reconciliation) 도구 추가

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-586](https://ssafy.atlassian.net/browse/S15P21A503-586) |
| 제목 | [BE] 잔액 대사(reconciliation) 도구 추가 |
| 브랜치 | `feature/S15P21A503-586-balance-reconcile-tool` (base `develop` = `7d31282`) |
| 담당 | 이예준 |
| 상위 에픽 | [S15P21A503-440](https://ssafy.atlassian.net/browse/S15P21A503-440) [DEV-BE] 백엔드 전수 감사 결함 수정 |
| SP · 우선순위 | 3 · Medium |
| 링크 | relates [476](https://ssafy.atlassian.net/browse/S15P21A503-476) |

**완료 기준 (티켓 원문)**
> 사용자별로 네 기준을 대조해 차이를 보고하는 도구가 있다. **자동 수정은 하지 않는다** — 고칠지는 사람이 판단한다. 일부러 어긋낸 계정을 만들어 실제로 검출되는지 통합 테스트로 확인한다.

---

## 1. 왜 필요한가

ADR-0011 이 *"잔액 복구는 replay 가 아니라 대사의 몫"* 이라고 정했다. `replay` 를 돌려도 **잔액 4칸과 예약 2칸은 시작 시점 그대로다** — 그 문서가 그렇게 못박았고, `resetProjections` 가 그 여섯 칸을 건드리지 않는다.

그런데 **대사를 하는 도구가 없다.** 지금 잔액이 어긋나면 손으로 SQL 을 짜서 확인하고 손으로 고쳐야 한다.

---

## 2. 착수 전 조사 — 두 조각은 이미 있다

### 2-1. I7 은 운영 코드에 있다 (359) — 그러나 그것뿐이다

`charge-recovery.service.ts` §③ `reconcileBalances` 가 **I7 하나만** 본다.

| 있는 것 | 없는 것 |
|---|---|
| I7 (`hardBalance = balanceOf`) | **I3 · I4 · I5** |
| 정지 상태 게이트 · 후보 좁히기 | 사람이 부를 수 있는 진입점 — `private` 이고 60초 폴링 안에 있다 |
| 불일치 경고 로그 | 보고서 형태의 출력 |

S15P21A503-371 이 그 I7 경로를 실 Amoy 에서 검증했다. **이 티켓은 나머지 셋을 더하고, 사람이 부를 수 있게 만드는 것이다.**

### 2-2. I3·I4·I5 의 판정식은 테스트 픽스처에 있다

`be/test/fixtures/invariants.ts` 가 이미 정확히 구현해 뒀다.

```ts
// I3
user.softBalance === Σ(CHARGE 줄의 softGranted)
// I4
user.softReserved === Σ(QUEUED bets 의 reservedSoft)
// I5
user.hardReserved === Σ(QUEUED bets 의 reservedHard)
                    + Σ(REQUESTED·BURNED WITHDRAW 줄의 reservedHard)
```

🔴 **그런데 이것은 테스트 전용이다.** `expect()` 를 부르므로 운영 코드에서 쓸 수 없고, 운영에 문제가 생겼을 때 손이 닿지 않는 자리에 있다.

**그래서 판정식을 옮기는 것이 아니라, 운영 쪽에 만들고 픽스처가 그것을 쓰게 한다** — 두 벌이 되면 갈라지고, 갈라진 쪽은 아무것도 지키지 못한다(픽스처 머리말이 같은 말을 한다).

### 2-3. 🔴 `src/balance/` 에는 둘 수 없다

`be/.dependency-cruiser.cjs` 의 `balance-must-stay-leaf` 가 막는다.

```js
name: 'balance-must-stay-leaf',
from: { path: '^src/balance/' },
to:   { path: '^src/(modules|indexer|relayer|clients)/' },
```

I7 은 `ChainPort`(= `src/clients/`)가 필요하므로 **`src/balance/` 에 두면 `pnpm depcruise` 가 깨진다.**

**선례는 `src/reorg/` 다.** S15P21A503-431 이 재조직 감지를 충전 모듈에서 최상위로 들어 올렸다 — 같은 이유(도메인 횡단)이고, 그 모듈은 `balance/ledger` 와 `clients` 를 함께 쓴다. 대사도 충전(I3) · 베팅/인출(I4·I5) · 체인(I7)을 가로지른다.

→ **`src/reconcile/`** 로 만든다.

### 2-4. CLI 선례도 있다

`pnpm replay` → `src/indexer/replay/replay.cli.ts`. 독립 `ApplicationContext` 로 뜨고, 실패를 종료 코드로 알린다. 그대로 따른다.

---

## 3. 무엇을 만들 것인가

| 구분 | 파일 | 내용 |
|---|---|---|
| `NEW` | `be/src/reconcile/reconcile.service.ts` | 사용자별 네 기준 대조 → 보고서 반환. **수정하지 않는다** |
| `NEW` | `be/src/reconcile/reconcile.module.ts` | 독립 모듈 (`PrismaModule` + `ChainModule` + Config) |
| `NEW` | `be/src/reconcile/reconcile.cli.ts` | `pnpm reconcile` 진입점 |
| `NEW` | `be/src/reconcile/reconcile.service.spec.ts` | 판정 로직 단위 |
| `NEW` | `be/test/reconcile.integration-spec.ts` | **일부러 어긋낸 계정**으로 검출 확인 |
| `MODIFY` | `be/package.json` · 루트 `package.json` | `reconcile` 스크립트 |
| `MODIFY` | `be/test/fixtures/invariants.ts` | 판정식을 새 서비스에서 가져다 쓰게 — 두 벌을 만들지 않는다 |
| `NEW` | 계획서 · 결과 문서 | |

### 3-1. 무엇을 보고하나

사용자 한 명당 네 줄. **차이가 있거나 특이사항이 있는 항목만** 출력한다 — 전부 찍으면 운영에서 못 읽는다.
CLI 는 전체 실행 외에 특정 사용자 대상(`--userId=<id>`)과 조회 상한(`--limit=<n>`)을 지원한다.

```text
# 실행: pnpm reconcile
userId=42 wallet=0xab…cd
  I3 soft      DB 1,000   기대 500     차이 +500    (CHARGE softGranted 합 500)
  I5 hardRes   DB 300     기대 0       차이 +300    (bets 0 + withdrawals 0)
  I7 hard      [SKIPPED] 진행 중인 흐름 있음 (정지 상태 아님 — hardReserved: 300)

userId=77 wallet=0xcd…ef (정지 상태)
  I7 hard      DB 7,000   기대 5,000   차이 +2,000  (onChain balanceOf 5,000)

요약: 사용자 128명 검사 중 2명 불일치 · I3 1건 · I5 1건 · I7 1건 · (I7 스킵 1건)
```

- **CLI 종료 코드**:
  - 불일치 0건 (모두 정상): `exitCode = 0`
  - 불일치 1건 이상 감지: `exitCode = 1` (CI 및 운영 자동화가 이상을 감지할 수 있도록)
  - 시스템/RPC 예외 오류: `exitCode = 2`

### 3-2. 🔴 I7 은 다르게 다룬다 — 정지 상태가 아니면 **판정하지 않는다**

359 가 내린 판단을 그대로 따른다 — *"오경보는 무경보만큼 나쁘다."* 진행 중인 흐름이 있으면 `hardBalance ≠ balanceOf` 가 **정상**이다(371 §5-A-1 2행에서 실물로 확인했다).
따라서 진행 중인 사용자는 **RPC `balanceOf` 호출 자체를 건너뛰어 부하를 막고, `SKIPPED` 로 표시**한다.

| 상태 | I3 · I4 · I5 | I7 |
|---|---|---|
| 정지 상태 | 판정 | **판정 (`balanceOf` 호출 및 대조)** |
| 진행 중 | **판정** — 언제나 성립해야 한다 | **판정 안 함 (`balanceOf` 미호출, `SKIPPED` 표시)** |

I3·I4·I5 는 진행 중에도 성립해야 하는 항등식이라 게이트가 필요 없다. **그 차이를 보고서에 드러낸다** — `SKIPPED` 를 통과로 적으면 371 에서 지적한 *"건너뛴 것과 통과한 것이 구분되지 않는다"* 를 여기서 반복한다.

### 3-3. 자동 수정은 하지 않는다

티켓이 명시했고 359 도 같은 결정을 적어 뒀다 — *"어긋났다는 것은 원인을 모른다는 뜻이다. 원인 없이 체인에 맞추면 인덱서가 놓친 이벤트가 나중에 도착해 두 번 반영된다."*

**그래서 서비스에 쓰기 경로를 아예 두지 않는다.** 플래그도 만들지 않는다 — 있으면 언젠가 쓰인다.

### 3-4. 픽스처를 새 서비스 위에 얹는다

`invariants.ts` 가 판정식을 **다시 구현하지 않고** 새 서비스의 순수 함수 또는 메서드를 부르게 한다.

```ts
export interface UserReconcileReport {
  userId: bigint;
  walletAddress: string;
  isQuiescent: boolean;
  mismatches: ReconcileMismatch[];
  skipped: string[];
}

// invariants.ts 내부
const report = await reconcileUser(prisma, userId, chain);
expect(report.mismatches).toEqual([]);
```

이러면 판정식이 한 곳이고, **픽스처를 쓰는 기존 스펙 839건이 곧 이 도구의 회귀 테스트가 된다.**

⚠️ 픽스처는 `expect` 로 즉시 실패해야 하고 도구는 보고만 한다 — **판정과 표현을 나누는 것**이 이 설계의 핵심이다.

---

## 4. 함정과 대응

| # | 함정 | 근거 | 대응 |
|---|---|---|---|
| 1 | **`src/balance/` 에 두면 depcruise 가 깨진다** | `balance-must-stay-leaf` | `src/reconcile/` 로 (§2-3) |
| 2 | **`clients/*/adapters` 직접 import 금지** | `ports-only-no-adapter-import` | `CHAIN_PORT` 토큰만 쓴다 |
| 3 | **전 사용자 훑으면 RPC 가 사용자 수만큼 든다** | 371 §5-A-4 — Alchemy 무료 티어가 30~60초에 한 번 타임아웃 | I7 은 **정지 상태인 사용자만** `balanceOf` 를 조회한다(진행 중인 사용자는 RPC 호출 없이 `SKIPPED`). 조회 실패는 건별로 삼키고 `UNKNOWN` 으로 적는다 |
| 4 | **`CHAIN_ADAPTER=mock` 이면 I7 이 의미 없다** | `MockChainAdapter.balanceOf` 는 우리가 넣은 값을 돌려준다 | 보고서 머리말에 어댑터 종류를 찍는다. mock 이면 I7 을 **`SKIPPED (mock)`** 로 |
| 5 | **픽스처를 고치면 839건이 전부 영향을 받는다** | `invariants.ts` 는 거의 모든 통합 스펙이 쓴다 | 판정식을 **그대로** 옮긴다. 조건 하나라도 바꾸면 그 변화가 839건에 퍼진다 — 옮긴 뒤 전체 회귀로 확인한다 |
| 6 | **BigInt 합계 오버플로** | `MAX_BIGINT` 가드가 다른 곳에 있다(475·469) | 대사는 **읽고 비교만** 하므로 DB 에 쓰지 않는다. 출력만 문자열로 |
| 7 | **사용자가 많으면 한 번에 다 못 본다** | — | `--limit` 과 `--userId` 를 인자로 받는다. 기본 배치 상한을 두고 **잘렸으면 잘렸다고 요약에 출력한다**(469 에서 쓴 방식) |

---

## 5. 검증

| # | 단계 | 확인 방법 |
|---|---|---|
| 1 | **일부러 어긋낸 계정을 검출한다** | I3·I4·I5·I7 **각각** 한 건씩 어긋낸 계정을 만들고 그 항목만 보고되는지 |
| 2 | **정상 계정은 보고되지 않는다** | 어긋남 0 인 계정이 요약에만 잡히고 상세에 안 나오는지 |
| 3 | **I7 게이트** | 진행 중(예약 있음) 계정의 I7 이 `SKIPPED` 이고 **통과로 표시되지 않는지** (RPC 도 나가지 않는지) |
| 4 | **자동 수정을 하지 않는다** | 대사 전후 DB 값이 **완전히 같은지** (모든 칸 비교) |
| 5 | **변이 1** | I3 비교를 뒤집어 1번의 I3 케이스와 정상 케이스가 **서로 반대로** 실패하는지 |
| 6 | **변이 2** | I5 의 인출 합산 항(`+ Σ WITHDRAW.reservedHard`)을 지워 **인출만 예약한 계정**이 잡히는지 — 베팅 예약만 보는 구현도 통과하지 않게 |
| 7 | **픽스처 회귀** | 통합·e2e 전체 (839건) — 판정식이 그대로 옮겨졌는지의 증거 |
| 8 | 정적 검사 | `pnpm lint` · `pnpm typecheck` · **`pnpm depcruise`** 각각 1회 |

**6번을 넣는 이유**: I5 는 베팅과 인출이 **한 칸을 나눠 쓰는** 유일한 불변식이다. 인출 항을 빠뜨린 구현은 베팅만 있는 계정으로는 전부 통과한다 — 369·371 에서 겪은 *"변이가 닿지 않는 곳에 있었다"* 를 피하려고 케이스를 먼저 설계한다.

**8번의 depcruise 는 형식이 아니다** — §2-3 때문에 이 티켓에서 실제로 깨질 수 있는 검사다.

---

## 6. 하지 않을 것

- **자동 수정을 만들지 않는다.** 플래그도 두지 않는다 (§3-3).
- **359 의 `reconcileBalances` 를 건드리지 않는다.** 그것은 주기적 경보이고 이 도구는 사람이 부르는 조사 수단이라 목적이 다르다. 통합은 별건으로 남긴다 — §7 Q2.
- **판정식을 새로 만들지 않는다.** 픽스처의 것을 그대로 옮긴다 (함정 5).
- **HTTP 엔드포인트를 만들지 않는다** — §7 Q1.
- **I1·I2·I6·I8·I9 를 넣지 않는다.** 티켓이 네 기준을 지목했다. 다만 픽스처가 그것들도 보므로 **공용화 범위는 Q3 에서 정한다.**

---

## 7. 열린 질문 및 결정 사항

### Q1. CLI 만 만들까, 관리자 엔드포인트도 만들까 → **결정: CLI 도구로 구현한다**

- **근거**: `pnpm replay` 선례가 있고, 대사는 **사고가 났을 때 운영자가 호출하는 점검 도구**다. HTTP 엔드포인트로 열면 권한 인증, 레이트리밋, 대량 데이터 스트리밍 등을 추가 설계해야 해 티켓의 초점이 흐려진다.
- `pnpm reconcile` CLI 진입점을 제공하고, 불일치 발견 시 종료 코드 1을 반환해 모니터링/배치에서도 연동 가능하게 한다.

### Q2. 359 의 `reconcileBalances` 와 합칠까 → **결정: 이번에는 합치지 않는다**

- **근거**: 359 는 *"백그라운드에서 정지 상태 사용자를 조금씩 돌며 경보"* 이고, 이 도구는 *"현재 DB 전체를 훑어 상세 보고서 출력"* 이다. 실행 주기·범위·출력 목적이 전혀 다르다.
- 판정 로직만 `ReconcileService` 로 정본화하고, 359 의 통합 여부는 별도 후속 과제로 넘긴다.

### Q3. 픽스처를 어디까지 새 서비스로 옮길까 → **결정: 티켓의 네 기준(I3·I4·I5·I7)만 위임한다**

- `invariants.ts` 는 I1~I5 · I8 · I9 를 전수 검사한다.
- 티켓이 요구하는 네 기준(I3·I4·I5·I7)은 대조식(`reconcileUser`)으로 위임하고, 범위 검사(I1·I2·I8·I9)는 기존 픽스처에 그대로 남긴다.
- 이렇게 분리해야 기존 839개 테스트에 미치는 사이드이펙트를 완전히 차단할 수 있다.

---

## 8. 커밋 계획

`codex-work-rule` 에 따라 결과 문서 작성 후 개별 지정하여 커밋 허락을 받는다.

- **브랜치**: `feature/S15P21A503-586-balance-reconcile-tool`
- **커밋 메시지**: `feat: [S15P21A503-586] 잔액 대사(reconciliation) 도구 추가`
- **스테이징 명령어**:
  ```bash
  git add docs/plan/backend/S15P21A503-586-balance-reconcile-tool.md
  git add be/src/reconcile/reconcile.service.ts
  git add be/src/reconcile/reconcile.module.ts
  git add be/src/reconcile/reconcile.cli.ts
  git add be/src/reconcile/reconcile.service.spec.ts
  git add be/test/reconcile.integration-spec.ts
  git add be/test/fixtures/invariants.ts
  git add be/package.json
  git add package.json
  git add docs/result/backend/S15P21A503-586-balance-reconcile-tool.md
  git commit -m "feat: [S15P21A503-586] 잔액 대사(reconciliation) 도구 추가"
  ```


# S15P21A503-458 결과 — SOFT_CLAWBACK 을 공용 거절 사유 카탈로그에 추가

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-458](https://ssafy.atlassian.net/browse/S15P21A503-458) `[BE] SOFT_CLAWBACK 을 공용 거절 사유 카탈로그에 추가` |
| 브랜치 | `feature/S15P21A503-458-server-reject-reasons` (base `develop` = `c6cdf9f`) |
| 계획서 | [S15P21A503-458-server-reject-reasons.md](../../plan/backend/S15P21A503-458-server-reject-reasons.md) |
| 상위 에픽 | [S15P21A503-440](https://ssafy.atlassian.net/browse/S15P21A503-440) |

**한 줄 결과**
> 서버가 발행하는 거절 사유가 공용 카탈로그에 자리를 얻어 **사용자가 맞는 설명을 본다.** 온체인 번호표와는 **표를 나누고 문구 맵만 합쳤다.** 그 김에 운영자용 표식이 API 로 새어 나가던 것을 막았다.

---

## 0. 개념 정리 — `bets.failReason` 에는 두 축이 산다

이 문서의 판단이 전부 여기서 나온다.

| 축 | 붙는 상태 | 보는 사람 | 예 |
|---|---|---|---|
| **① 거절 사유** | `REJECTED` (종결) | **사용자** — 화면에 문구로 뜬다 | 온체인 코드 9종 · `SOFT_CLAWBACK` · `DEADLINE_EXPIRED` |
| ② 운영 표식 | `QUEUED` (비종결) | **운영자** — SQL 로 찾는다 | `STRANDED_MANUAL_REVIEW:` · `REORG_MANUAL_REVIEW:` |

**이 티켓은 ①이다.**

---

## 1. 무엇이 문제였나

### 1-1. 사용자가 **거짓 설명**을 봤다

`ledger.ts` 의 `clawbackSoft` 가 충전 실패를 정리하며 그 포인트로 잡아 둔 베팅을 거절한다.

```ts
data: { status: REJECTED, failReason: 'SOFT_CLAWBACK' }
```

FE 는 이렇게 옮긴다.

```ts
const known = REJECT_REASON_MESSAGES[code ?? '']
const reason = known ?? '온체인 반영에 실패했습니다'
```

`SOFT_CLAWBACK` 이 맵에 없으니 폴백으로 떨어져 **"온체인 반영에 실패했습니다"** 가 떴다.

🔴 **체인은 이 일에 관여한 적이 없다.** 서버가 충전 실패를 정리하다 걷어 간 것이다. 사용자는 원인을 체인 탓으로 오해하고 *"충전을 다시 하면 된다"* 는 실제 해법에 도달하지 못한다.

**왜 지금인가**: 티켓이 적어 두었다 — *"Soft 경로가 라이브가 되면서 실제 사용자에게 나가기 시작했다."*

### 1-2. 🟠 운영 표식이 API 로 나갔다

```ts
// 전
rejectReason: row.status === CONFIRMED ? null : row.failReason,
```

**DTO 문서는 다른 말을 했다** — *"`betStatus` 가 `REJECTED` 일 때만 채워진다."* 코드는 `CONFIRMED` 가 **아니기만** 하면 채웠다. `QUEUED` 포함이다.

450·431 이전에는 `QUEUED` 행의 `failReason` 이 항상 `null` 이라 드러나지 않았지만 이제 아니다.

```
QUEUED 베팅 + failReason = 'STRANDED_MANUAL_REVIEW:batch=90'
  → API 응답 rejectReason = 'STRANDED_MANUAL_REVIEW:batch=90'
```

✅ **화면에는 안 떴다** — FE 가 `betStatus === 'REJECTED'` 일 때만 그린다. 그래서 🔴 가 아니라 🟠 다. 하지만 **내부 표식 이름과 배치 id 가 클라이언트로 나갔고**, DTO 계약이 거짓이었으며, 다음에 누가 `QUEUED` 에도 사유를 그리기로 하면 그날 화면에 뜬다.

> 🔴 **450 이 이 증상을 도달 가능하게 만들었다. 내가 만든 것이라 여기서 함께 잡았다.**

---

## 2. 구조 — 표는 둘, 맵은 하나

```
packages/shared/src/reject-reasons.ts
 ├── REJECT_REASONS          9종 · { reason, code, message }   ← 온체인 번호표 (그대로)
 ├── SERVER_REJECT_REASONS   1종 · {         code, message }   ⬅ 신규. 번호가 없다
 └── REJECT_REASON_MESSAGES  둘을 합친 화면 문구 맵            ⬅ 여기서만 합친다
```

| 파일 | 변경 |
|---|---|
| `packages/shared/src/reject-reasons.ts` | `SERVER_REJECT_REASONS` · `ServerRejectReasonCode` · 맵 병합 |
| `packages/shared/src/index.ts` | export 둘 |
| `be/src/balance/ledger.ts` | 리터럴 → 공유 상수 |
| `be/src/modules/claims/claims.service.ts` | `REJECTED` 일 때만 채운다 |
| `be/src/modules/claims/dto/my-claims.response.dto.ts` | 설명 보강 |
| `packages/shared/src/reject-reasons.spec.ts` | +5 |
| `be/test/claim.e2e-spec.ts` | +2 |

**DB 변경 없음. 마이그레이션 없음. FE 한 줄도 안 바꿨다.** API 응답은 **좁아졌다**(§3-3).

---

## 3. 코드 — 무엇을 왜 그렇게 썼나

### 3-1. 🔴 표를 합치지 않은 이유

가장 쉬운 구현은 `REJECT_REASONS` 에 `{ reason: 0, code: 'SOFT_CLAWBACK' }` 를 끼워 넣는 것이다. **하면 안 된다.**

```ts
/**
 * ## 위 표와 나눈 이유는 번호가 없기 때문이다
 *
 * {@link REJECT_REASONS} 는 컨트랙트가 `uint8` 로 방출하는 값의 대응표라 **번호가 정체성**
 * 이다. … 억지로 번호를 주면 `rejectReasonFromNumber` 가 **없는 온체인 사유를 있는 것처럼**
 * 돌려주고, 컨트랙트가 나중에 그 번호를 쓰기 시작하면 조용히 틀린다.
 */
export const SERVER_REJECT_REASONS = [...] as const;
```

티켓의 *"온체인 사유 번호표와 섞이지 않게 구분한다"* 가 이것이다.

그리고 카탈로그 JSDoc 에 **넣지 말아야 할 것**을 명시했다 — 운영자용 표식(`*_MANUAL_REVIEW:`)은 `REJECTED` 가 아닌 행에 붙고 배치 id 를 달고 있으므로 **화면 문구로 번역되는 이 표에 들어오면 안 된다.**

### 3-2. 맵만 합친 이유

FE 는 맵 하나만 본다. 조회처를 나누면 소비자가 두 번 찾아야 하고 한쪽을 빠뜨리기 쉽다.

```ts
export const REJECT_REASON_MESSAGES = Object.fromEntries([
  ...REJECT_REASONS.map((r) => [r.code, r.message]),
  ...SERVER_REJECT_REASONS.map((r) => [r.code, r.message]),
]) as Record<RejectReasonCode | ServerRejectReasonCode, string>;
```

**번호표의 순수성은 표 쪽에서 지키고, 합치는 것은 여기서만 한다.** 그래서 **FE 는 한 줄도 안 바뀐다.**

### 3-3. 🟠 운영 표식 비노출

```ts
// 🔴 **`REJECTED` 일 때만 채운다** (S15P21A503-458). …
// 지금은 `QUEUED` 에도 **운영자용 표식**이 붙는다 —
// `STRANDED_MANUAL_REVIEW:batch=90`(S15P21A503-450) · `REORG_MANUAL_REVIEW:`(S15P21A503-431).
rejectReason: row.status === REJECTED ? row.failReason : null,
```

**DTO 문서가 원래 말하던 것으로 코드를 맞췄다.** 문서를 코드에 맞추는 방향이 아니다 — 문서가 옳았다.

### 3-4. 리터럴 대신 공유 상수

```ts
/**
 * 리터럴을 쓰지 않는다 — 이 값은 **화면 문구로 번역되는 코드**이고, 카탈로그와 한 글자라도
 * 어긋나면 사용자가 *"온체인 반영에 실패했습니다"* 라는 **거짓 설명**을 본다(FE 폴백).
 */
const SOFT_CLAWBACK = SERVER_REJECT_REASONS[0].code;
```

오타가 런타임 오작동이 아니라 **컴파일 에러**가 된다.

### 3-5. 문구를 *"충전"* 으로 지목한 근거

`clawbackSoft` 호출자를 전수 확인했다 — `charge-mint.worker.ts` · `charge-recovery.service.ts` **둘 다 충전 실패 경로**다. 그래서 *"충전이 완료되지 않아 참가가 취소되었습니다"* 가 정확하다.

⚠️ 세 번째 호출자가 생기면 이 문구가 좁아진다. **상수 JSDoc 에 그 근거와 경고를 적었다.**

FE 가 뒤에 *"묶여 있던 포인트는 다시 쓸 수 있습니다"* 를 붙이므로 문장이 이어진다.

---

## 4. 검증 결과

### 4-1. 테스트

| 대상 | 결과 |
|---|---|
| `packages/shared` | **56 passed** — +5 |
| `be` 단위 | **970 passed** |
| `be` e2e·통합 | **717 passed** · 29 skipped · 6 todo — +2 |

신규 7건:

| 테스트 | 잠그는 것 |
|---|---|
| 🔴 `SOFT_CLAWBACK` 이 문구로 옮겨진다 | 맵에 있고 *"온체인"* 이 안 들어간다 |
| 🔴 온체인 번호표와 섞이지 않는다 | `REJECT_REASONS` 9개 전부 `reason` 보유 · 서버 표는 `reason` 없음 |
| 🔴 운영자용 표식은 카탈로그에 없다 | 맵 키 중 `MANUAL_REVIEW` 포함 0건 |
| 두 표의 코드가 안 겹친다 | 병합에서 조용히 덮이지 않는다 |
| `failReason` 폭(255) | 서버 표도 컬럼에 들어간다 |
| 🔴 (e2e) 서버 발행 사유도 그대로 내려준다 | `REJECTED` + `SOFT_CLAWBACK` → 코드 그대로 |
| 🔴 (e2e) `QUEUED` 행의 운영자용 표식은 응답에 안 실린다 | `STRANDED_MANUAL_REVIEW:batch=90` → `rejectReason === null` |

### 4-2. 변이 실측 2건

| 되돌린 것 | 결과 |
|---|---|
| 문구 맵에서 서버 표 병합 제거 | shared **1 failed / 19** — `SOFT_CLAWBACK` 문구만 |
| `status === REJECTED` → `status !== CONFIRMED` | e2e **1 failed / 44** — 표식 비노출만 |

둘 다 원복 후 전체 통과 확인.

### 4-3. 정적 검사

| 명령 | 결과 |
|---|---|
| `pnpm lint` | 0 (shared · be) |
| `pnpm typecheck` | 0 (shared · contracts · be · fe) |
| `pnpm depcruise` | violations 0 (280 modules / 1,167 deps) |

**역방향 잠금은 없었다.** `rejectReason` 을 단정하던 기존 테스트는 `DEADLINE_EXPIRED`(REJECTED) 하나뿐이라 영향이 없었다.

---

## 5. 계획서에서 달라진 것

**없다.** Q1(표식 비노출 포함) · Q2(문구) · Q3(같은 파일) 결정 그대로다.

### 5-1. 🔴 계획서의 전제 하나가 처음부터 틀렸었다 — 범위 확대 제안 철회

450 을 끝내며 *"접두사가 세 파일에 흩어졌으니 458 을 통합으로 넓히자(SP 2→3)"* 고 제안했는데, 티켓을 다시 읽고 **철회했다**(계획서 §0). 두 축이 다르고, ②를 사용자 문구 표에 넣는 것은 티켓이 요구한 *"섞이지 않게 구분한다"* 와 정반대다. **SP 2 그대로 끝냈다.**

---

## 6. 작업 중 겪은 것 — 다음 사람을 위해

### 6-1. ⚠️ `@app/shared` 를 고치면 **빌드해야 한다**

BE 는 `packages/shared/dist` 를 본다. 소스만 고치고 테스트를 돌리면 새 export 가 런타임에 `undefined` 다.

```
TypeError: Cannot read properties of undefined (reading '0')
  at ledger.ts:90  const SOFT_CLAWBACK = SERVER_REJECT_REASONS[0].code;
```

`pnpm --filter @app/shared build` 를 먼저 돌린다. (`pnpm test` 는 알아서 하지만 개별 jest 실행은 아니다.)

### 6-2. ⚠️ e2e 전체가 무너지면 **DB 부터 본다**

작업 중 e2e 34개 스위트가 한꺼번에 실패했다. 원인은 **Docker 미기동**이었다 — 테스트 DB(5443)가 안 떠 있었다.

판별이 빨랐던 이유는 **clean 트리에서 같은 테스트를 돌려 본 것**이다. 거기서도 실패하면 내 변경이 아니다. 실패 지점이 전부 `beforeEach` 의 DB 접근인 것도 신호였다.

```powershell
try { (New-Object Net.Sockets.TcpClient).Connect("127.0.0.1",5443); "OPEN" } catch { "CLOSED" }
pnpm infra:up
```

### 6-3. ⚠️ 브랜치가 다른 터미널에서 바뀔 수 있다

이 작업 중 다른 터미널이 `feature/S15P21A503-514-error-code-split` 로 전환해, **458 변경을 514 브랜치 위에서 편집했다.** 커밋 전에 발견해 `git stash` → 브랜치 전환 → `pop` 으로 충돌 없이 옮겼고 514 에는 아무것도 남기지 않았다.

**교훈: 편집 직전에도 `git branch --show-current` 를 본다.** 브랜치를 만든 시점의 기억을 믿지 않는다.

그 과정에서 `pnpm generate` 를 두 스키마로 번갈아 돌렸다 — 514 작업 재개 시 한 번 다시 돌려야 한다.

---

## 7. 아직 안 끝난 것 / 남은 위험

### 7-1. 🔵 `DEADLINE_EXPIRED` 는 릴레이어 리터럴이다

`relayer.service.ts` 가 문자열로 쓰는데 **우연히 온체인 코드 2번과 같아** 표시가 되고 의미도 같다(만료). 지금 문제는 없다. 상수화는 **[470]** `릴레이어의 상수 리터럴을 공유 패키지로 이동` 의 몫이다.

### 7-2. 🔵 `UNKNOWN_REASON_<n>` 은 카탈로그에 못 넣는다

인덱서가 모르는 온체인 번호를 만나면 동적 문자열을 만든다. 표에 넣을 수 없고, FE 폴백(*"온체인 반영에 실패했습니다"*)이 담당한다 — **그 경로는 실제로 온체인 사유라 문구가 맞다.**

### 7-3. 🔵 접두사가 여전히 세 파일에 있다

| 파일 | 무엇 |
|---|---|
| `packages/shared/reject-reasons.ts` | **사용자용** 거절 사유 (이 티켓이 온전하게 만들었다) |
| `reorg/reorg-reason.ts` | 운영 표식 `REORG_*` (431) |
| `relayer/relayer.service.ts` | 운영 표식 `STRANDED_MANUAL_REVIEW:` (450) |

**축이 다르므로 합치는 것이 자동으로 옳지는 않다.** 다만 *"베팅에서 사람이 봐야 하는 줄"* 을 찾으려면 지금 SQL 을 두 번 써야 한다(`REORG_MANUAL_REVIEW:%` · `STRANDED_MANUAL_REVIEW:%`). **운영 표식 쪽을 한곳에 모으는 것은 별도 판단**이고, 넣을 자리는 사용자 문구 표가 아니다.

### 7-4. 손대지 않은 것

| 항목 | 왜 |
|---|---|
| FE | 맵 하나만 보므로 변경 불필요 |
| `charge-fail-reason.ts` | `point_transactions` 전용, 자체 카탈로그 보유 |
| `tx_batches.failReason` 값들 | 사용자에게 안 나간다 |

---

## 8. 이 티켓이 남기는 것

```
458 ✅  사용자에게 보이는 거절 사유를 온전하게 (SOFT_CLAWBACK + 운영 표식 비노출)
470     릴레이어 리터럴(DEADLINE_EXPIRED 등)을 공유 패키지로
──────  아래는 축이 다른 별개 (운영 표식) ──────
        STRANDED_MANUAL_REVIEW: (450) · REORG_MANUAL_REVIEW: (431)
```

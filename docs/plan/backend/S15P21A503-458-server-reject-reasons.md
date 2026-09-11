# S15P21A503-458 — SOFT_CLAWBACK 을 공용 거절 사유 카탈로그에 추가

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-458](https://ssafy.atlassian.net/browse/S15P21A503-458) |
| 제목 | `[BE] SOFT_CLAWBACK 을 공용 거절 사유 카탈로그에 추가` |
| 브랜치 | `feature/S15P21A503-458-server-reject-reasons` (base `develop` = `c6cdf9f`) |
| 담당 | 이예준 |
| 상위 에픽 | [S15P21A503-440](https://ssafy.atlassian.net/browse/S15P21A503-440) |
| SP | 2 · 우선순위 High |

**완료 기준 (티켓 원문)**

> 서버 발행 거절 사유가 공용 카탈로그에 자리를 갖고, FE 가 `SOFT_CLAWBACK` 을 사람이 읽는 문구로 표시할 수 있다. **온체인 사유 번호표와 섞이지 않게 구분한다.**

---

## 0. 🔴 먼저 — 제가 직전에 제안한 범위 확대는 틀렸습니다

450 을 끝내며 *"베팅 `failReason` 접두사가 세 파일에 흩어졌으니 458 의 범위를 통합으로 넓히자(SP 2→3)"* 고 제안했다. **티켓을 다시 읽으니 그 제안이 잘못됐다.**

`bets.failReason` 에는 **성격이 다른 두 축**이 들어 있고, 티켓은 그중 하나만 다룬다.

| 축 | 붙는 상태 | 보는 사람 | 예 |
|---|---|---|---|
| **① 거절 사유** | `REJECTED` (종결) | **사용자** — 화면에 문구로 뜬다 | 온체인 코드 9종 · `SOFT_CLAWBACK` · `DEADLINE_EXPIRED` |
| ② 운영 표식 | `QUEUED` (비종결) | **운영자** — SQL 로 찾는다 | `STRANDED_MANUAL_REVIEW:` · `REORG_MANUAL_REVIEW:` |

**458 은 ①이다.** ②를 같은 카탈로그에 넣으면 *"사용자에게 보여 줄 문구 표"* 에 사용자에게 보여 주면 안 되는 값이 들어간다 — 티켓이 *"섞이지 않게 구분한다"* 고 한 것과 정반대 방향이다.

> 범위를 넓히지 않는다. **SP 2 그대로 간다.** 다만 두 축이 같은 컬럼을 쓰기 때문에 생긴 **경계 결함 하나**를 함께 잡는다(§1-3) — 그것이 티켓의 *"섞이지 않게 구분한다"* 의 실질이다.

---

## 1. 왜 이 작업이 필요한가

### 1-1. `SOFT_CLAWBACK` 이 카탈로그에 없어 **사용자가 틀린 설명을 본다**

`ledger.ts` 의 `clawbackSoft` 가 베팅을 거절한다.

```ts
await tx.bet.update({
  where: { id: victim.id },
  data: { status: REJECTED, failReason: 'SOFT_CLAWBACK' },
});
```

충전이 실패해 미확정(Soft) 포인트를 회수해야 하는데 그 포인트가 이미 베팅에 예약돼 있으면, **가장 최근 예약부터 통째로 걷는다.** 사용자 입장에서는 *"충전이 안 됐고, 그 돈으로 걸었던 참가가 취소됐다"* 이다.

그런데 FE 가 이렇게 옮긴다.

```ts
// fe/src/features/bets/components/MyBetsPage.tsx
const known = REJECT_REASON_MESSAGES[code ?? '']
const reason = known ?? '온체인 반영에 실패했습니다'
```

`SOFT_CLAWBACK` 이 `REJECT_REASON_MESSAGES` 에 없으므로 폴백으로 떨어져 **"온체인 반영에 실패했습니다"** 가 뜬다.

🔴 **거짓이다.** 체인은 이 일에 관여한 적이 없다 — 서버가 충전 실패를 정리하다 걷어 간 것이다. 사용자는 원인을 체인 탓으로 오해하고, *"충전을 다시 하면 된다"* 는 실제 해법에 도달하지 못한다.

### 1-2. 왜 지금인가

티켓이 적어 두었다 — *"Soft 경로가 라이브가 되면서 실제 사용자에게 나가기 시작했다."* `-355` 의 예약 모델이 들어오면서 `clawbackSoft` 가 실제로 도는 경로가 됐다.

### 1-3. 🟠 두 축이 같은 컬럼을 써서 **운영 표식이 API 로 나간다**

`claims.service.ts` 가 내 참가 내역을 만든다.

```ts
// 만료와 온체인 거절이 같은 REJECTED 라, 둘을 구분하는 것은 이 값뿐이다.
rejectReason: row.status === CONFIRMED ? null : row.failReason,
```

**DTO 문서와 코드가 어긋난다.**

> `my-claims.response.dto.ts:214` — *"거절 사유 코드. **`betStatus` 가 `REJECTED` 일 때만 채워진다.**"*

코드는 `CONFIRMED` 가 **아니기만** 하면 채운다 — `QUEUED` 도 포함이다. 450·431 이전에는 `QUEUED` 행의 `failReason` 이 항상 `null` 이라 문제가 드러나지 않았지만, **이제 아니다.**

```
QUEUED 베팅 + failReason = 'STRANDED_MANUAL_REVIEW:batch=90'
  → API 응답 rejectReason = 'STRANDED_MANUAL_REVIEW:batch=90'
```

**내부 표식 이름과 배치 id 가 클라이언트로 나간다.**

✅ **화면에는 안 뜬다** — `MyBetsPage` 가 `betStatus === 'REJECTED'` 일 때만 그린다. 그래서 🔴 가 아니라 🟠 다. 하지만 응답 페이로드에는 실려 나가고, DTO 계약이 거짓이며, **다음에 누가 `QUEUED` 에도 사유를 그리기로 하면 그날 화면에 뜬다.**

> 🔴 **450 이 이 증상을 도달 가능하게 만들었다.** 내가 만든 것이므로 여기서 함께 잡는다.

---

## 2. 현재 상태

### 2-1. 공용 카탈로그는 **온체인 번호표**다

`packages/shared/src/reject-reasons.ts` 머리말이 성격을 못 박았다.

> 번호(`reason`)가 온체인 값이다. 컨트랙트는 `uint8` 로 방출한다.

`REJECT_REASONS` 9종은 전부 `{ reason: number, code, message }` 다. **번호 없는 사유가 들어갈 자리가 없다** — 티켓이 *"그 카탈로그는 온체인 사유 번호표라 서버 사유가 들어갈 자리가 없고"* 라고 쓴 것이 이 뜻이다.

파생물 셋이 있다.

| 이름 | 무엇 |
|---|---|
| `RejectReasonCode` | 코드 유니온 타입 |
| `REJECT_REASON_MESSAGES` | 코드 → 화면 문구 맵. **FE 가 이것 하나만 본다** |
| `rejectReasonFromNumber(n)` | 온체인 번호 → 코드. 인덱서가 쓴다 |

### 2-2. `bets.failReason` 에 실제로 들어가는 값 전수

| 쓰는 곳 | 값 | 그때 `status` | 축 |
|---|---|---|---|
| `indexer/handlers/bet.ts:235` | 온체인 코드 9종 | `REJECTED` | ① |
| 같은 곳 (모르는 번호) | `UNKNOWN_REASON_<n>` | `REJECTED` | ① (동적, 카탈로그 불가) |
| `relayer.service.ts` 만료 | `DEADLINE_EXPIRED` | `REJECTED` | ① |
| **`ledger.ts` `clawbackSoft`** | **`SOFT_CLAWBACK`** | `REJECTED` | **① — 카탈로그에 없다** |
| `relayer.service.ts` 회수 (450) | `STRANDED_MANUAL_REVIEW:…` | `QUEUED` | ② |
| `reorg.service.ts` (431) | `REORG_MANUAL_REVIEW:…` | 안 건드림 → `QUEUED` 가능 | ② |

**① 중 카탈로그에 없는 것은 `SOFT_CLAWBACK` 하나다.**

> `DEADLINE_EXPIRED` 는 릴레이어가 리터럴로 쓰는데 **우연히 온체인 코드 2번과 같은 문자열**이라 표시가 된다. 의미도 같아서(만료) 문제가 아니다 — 그 리터럴을 공유 상수로 바꾸는 것은 **[470]** 의 몫이다.

### 2-3. `SERVER_REBOOT_RECOVERED` 등은 대상이 아니다

`HELD_BATCH_NEVER_SENT` · `ONCHAIN_TX_REVERTED` · `TX_DROPPED_FROM_MEMPOOL` · `SERVER_REBOOT_RECOVERED` 는 전부 **`tx_batches.failReason`** 이다. 사용자에게 나가지 않는다.

---

## 3. 무엇을 할 것인가

### 3-1. 같은 파일에 **두 번째 표**를 만든다 (합치지 않는다)

`packages/shared/src/reject-reasons.ts`

```ts
/**
 * **서버가 발행하는** 거절 사유 (S15P21A503-458).
 *
 * 위 {@link REJECT_REASONS} 와 **표를 나눈 이유는 번호가 없기 때문이다.** 저쪽은 컨트랙트가
 * `uint8` 로 방출하는 값의 대응표라 번호가 정체성이고, 이쪽은 체인이 관여하지 않은 일이라
 * 붙일 번호가 없다. 억지로 번호를 주면 **없는 온체인 사유를 있는 것처럼** 만든다.
 *
 * 🔴 **여기 들어갈 자격은 "사용자에게 보여 줄 거절 사유" 하나다.** `bets.failReason` 에는
 * 운영자용 표식(`STRANDED_MANUAL_REVIEW:`·`REORG_MANUAL_REVIEW:`)도 들어가는데 그것들은
 * **`REJECTED` 가 아닌 행**에 붙고 사람이 SQL 로 찾는 값이다. 여기 넣지 마라.
 */
export const SERVER_REJECT_REASONS = [
  {
    code: 'SOFT_CLAWBACK',
    message: '충전이 완료되지 않아 참가가 취소되었습니다',
  },
] as const;

export type ServerRejectReasonCode = (typeof SERVER_REJECT_REASONS)[number]['code'];
```

**문구를 고르는 근거**: 사용자가 알아야 하는 것은 ⓐ 원인이 체인이 아니라 **충전**이고 ⓑ 참가가 **취소**됐다는 것이다. FE 가 뒤에 *"묶여 있던 포인트는 다시 쓸 수 있습니다"* 를 붙이므로 그 문장과 이어져야 한다.

### 3-2. 화면 문구 맵만 합친다

FE 는 맵 하나만 본다. **거기서만 합친다.**

```ts
export const REJECT_REASON_MESSAGES = Object.fromEntries([
  ...REJECT_REASONS.map((r) => [r.code, r.message]),
  // 서버 발행 사유도 같은 맵에서 찾게 한다 — 화면은 "왜 거절됐나" 하나만 물으므로
  // 조회처를 둘로 나누면 FE 가 두 번 찾아야 하고 한쪽을 빠뜨리기 쉽다.
  // **표는 나뉘어 있고 맵만 합쳐진다** — 번호표의 순수성은 그대로다.
  ...SERVER_REJECT_REASONS.map((r) => [r.code, r.message]),
]) as Record<RejectReasonCode | ServerRejectReasonCode, string>;
```

**FE 는 한 줄도 안 바뀐다.** `REJECT_REASON_MESSAGES[code]` 가 이제 `SOFT_CLAWBACK` 을 찾는다.

### 3-3. 🟠 운영 표식이 `rejectReason` 으로 나가지 않게 막는다

```ts
// 🔴 `REJECTED` 일 때만 채운다 (S15P21A503-458).
//
// 예전에는 `CONFIRMED` 가 아니기만 하면 채웠다. `QUEUED` 행의 `failReason` 이 항상
// `null` 이던 시절에는 같은 결과였지만, 지금은 `QUEUED` 에도 **운영자용 표식**이 붙는다
// (`STRANDED_MANUAL_REVIEW:` — S15P21A503-450, `REORG_MANUAL_REVIEW:` — S15P21A503-431).
// 그것들은 사용자에게 보여 줄 값이 아니고 배치 id 까지 달고 있다.
rejectReason: row.status === REJECTED ? row.failReason : null,
```

**DTO 문서가 원래 말하던 것으로 코드를 맞춘다.** 문서를 코드에 맞추는 방향이 아니다 — 문서가 옳다.

### 3-4. DTO 설명에 서버 사유를 적는다

지금 *"`@app/shared` 의 `REJECT_REASONS` 코드값"* 이라고만 돼 있다. `SERVER_REJECT_REASONS` 도 온다는 것과, **운영 표식은 안 온다**는 것을 적는다.

### 3-5. 파일 목록

| 파일 | 구분 | 변경 |
|---|---|---|
| `packages/shared/src/reject-reasons.ts` | MODIFY | `SERVER_REJECT_REASONS` · `ServerRejectReasonCode` · 문구 맵 병합 |
| `packages/shared/src/index.ts` | MODIFY | 새 export 둘 |
| `be/src/balance/ledger.ts` | MODIFY | 리터럴 `'SOFT_CLAWBACK'` → 공유 상수 |
| `be/src/modules/claims/claims.service.ts` | MODIFY | `REJECTED` 일 때만 채운다 |
| `be/src/modules/claims/dto/my-claims.response.dto.ts` | MODIFY | 설명 보강 |
| `packages/shared/src/reject-reasons.spec.ts` | NEW 또는 MODIFY | 표 분리·맵 병합 잠금 |
| `be/src/modules/claims/claims.service.spec.ts` | MODIFY | `QUEUED` 표식 비노출 테스트 |
| `docs/plan\|result/backend/S15P21A503-458-*.md` | NEW | 계획서 · 결과 문서 |

**DB 변경 없음. 마이그레이션 없음.** API 응답은 **좁아진다**(§4-4).

**커밋 메시지**

```text
feat: [S15P21A503-458] 서버 발행 거절 사유 카탈로그 추가와 운영 표식 비노출
```

---

## 4. 검증

| # | 단계 | 확인 방법 |
|---|---|---|
| 1 | 🔴 `SOFT_CLAWBACK` 이 문구로 옮겨진다 | shared 단위: `REJECT_REASON_MESSAGES['SOFT_CLAWBACK']` 가 정의돼 있고 *"온체인"* 이라는 말이 없다 |
| 2 | 두 표가 섞이지 않았다 | shared 단위: `REJECT_REASONS` 는 9개 그대로 · 전부 `reason` 번호를 갖는다 · `SERVER_REJECT_REASONS` 에는 `reason` 이 없다 |
| 3 | 운영 표식이 카탈로그에 없다 | shared 단위: `MANUAL_REVIEW` 를 포함하는 코드가 두 표 어디에도 없다 |
| 4 | 🟠 `QUEUED` 표식이 응답에 안 실린다 | be 단위: `status QUEUED` + `failReason 'STRANDED_MANUAL_REVIEW:batch=9'` → `rejectReason === null` |
| 5 | `REJECTED` 는 그대로 나온다 | be 단위: `REJECTED` + `SOFT_CLAWBACK` → 그대로 |
| 6 | `CONFIRMED` 는 여전히 `null` | be 단위: 기존 동작 유지 |
| 7 | `ledger.ts` 가 같은 값을 쓴다 | typecheck — 상수로 바꾸면 오타가 컴파일 에러가 된다 |
| 8 | **변이 1** | 문구 맵에서 서버 표 병합 제거 → 1번만 깨지는가 |
| 9 | **변이 2** | `status === REJECTED` → `status !== CONFIRMED` 되돌리기 → 4번만 깨지는가 |
| 10 | 회귀 | `pnpm test` |
| 11 | 정적 | `pnpm lint` · `pnpm typecheck` · `pnpm depcruise` 각 1회 |

**역방향 잠금 예상**: `claims.service.spec.ts` 에 *"`QUEUED` 인데 `failReason` 이 있으면 그대로 내려준다"* 류 단정이 있으면 깨진다. 있으면 **뒤집는 것이 옳다** — DTO 문서가 처음부터 `REJECTED` 만이라고 했다.

**실행하지 못할 검증**: 없다. 체인이 필요 없다.

---

## 5. 하지 않을 것

- ❌ **운영 표식(`*_MANUAL_REVIEW:`)을 카탈로그로 합치기** — §0. 축이 다르다. 그것들을 한곳에 모으는 일이 필요하다면 **별도 티켓**이고, 넣을 자리는 사용자 문구 표가 아니다
- ❌ **`DEADLINE_EXPIRED` 리터럴을 공유 상수로** — **[470]** `릴레이어의 상수 리터럴을 공유 패키지로 이동`
- ❌ **`UNKNOWN_REASON_<n>` 카탈로그화** — 동적 문자열이라 표에 못 넣는다. FE 폴백이 담당하고, 그 폴백은 **온체인 사유일 때만 도달하므로** 문구가 맞다
- ❌ **`tx_batches.failReason` 값들** — 사용자에게 안 나간다 (§2-3)
- ❌ **FE 수정** — 맵 하나만 보므로 **한 줄도 안 바뀐다**. FE 는 다른 파트의 영역이다
- ❌ **`charge-fail-reason.ts` 통합** — 그쪽은 `point_transactions` 전용이고 이미 자체 카탈로그가 있다

---

## 6. 함정과 대응

### 함정 1 — 🔴 표를 합치면 티켓 요구를 어긴다

가장 쉬운 구현은 `REJECT_REASONS` 에 `{ reason: 0, code: 'SOFT_CLAWBACK' }` 를 끼워 넣는 것이다. **하면 안 된다.**

- `reason` 번호는 **컨트랙트가 방출하는 값**이다. `0` 을 주면 `rejectReasonFromNumber(0)` 이 `SOFT_CLAWBACK` 을 돌려주는데, 컨트랙트가 `0` 을 쓰기 시작하면 조용히 틀린다
- 티켓이 *"온체인 사유 번호표와 섞이지 않게 구분한다"* 고 명시했다

**대응**: 표를 둘로 두고 **문구 맵에서만** 합친다(§3-1·§3-2). 검증 2번이 이것을 잠근다.

### 함정 2 — 🟠 `REJECT_REASON_MESSAGES` 의 타입이 넓어진다

지금 `Record<RejectReasonCode, string>` 이다. 합치면 `Record<RejectReasonCode | ServerRejectReasonCode, string>` 이 된다.

FE 는 이미 `as Record<string, string | undefined>` 로 캐스팅해 읽으므로 **영향이 없다.** BE 에서 이 맵을 쓰는 곳이 있는지 확인하고, 있으면 타입이 넓어져 깨지는지 본다.

### 함정 3 — `ledger.ts` 가 `@app/shared` 를 import 해도 되는가

`balance/ledger.ts` 는 **leaf** 다 — `.dependency-cruiser.cjs` 의 `balance-must-stay-leaf` 가 `modules/`·`indexer/`·`relayer/` 를 못 부르게 막는다.

**`@app/shared` 는 그 규칙의 대상이 아니다.** 같은 파일이 이미 `import { ... } from '@app/shared'` 를 쓴다(감사 RLY-08 이 *"`ledger.ts` 는 이미 `@app/shared` 를 쓴다"* 고 적었다). `pnpm depcruise` 로 확인한다.

### 함정 4 — 문구에 *"충전"* 을 쓰는 것이 맞는가

**호출자를 전수 확인했다 — 둘 다 충전 실패 경로다.**

| 호출자 | 언제 |
|---|---|
| `charge-mint.worker.ts:460` | 민팅 전송이 확실히 실패해 원장 줄을 `FAILED` 로 내릴 때 |
| `charge-recovery.service.ts:366` | 복구가 그 충전을 실패로 확정할 때 |

둘 다 `point-transactions` 의 충전 경로다. **`"충전이 완료되지 않아 참가가 취소되었습니다"` 로 간다.**

⚠️ 세 번째 호출자가 생기면 이 문구가 좁아진다. 상수 JSDoc 에 *"충전 경로에서만 불린다"* 를 근거로 적어 다음 사람이 알게 한다.

### 함정 5 — 응답이 좁아지는 것이 FE 를 깨뜨리는가

`QUEUED` 건의 `rejectReason` 이 값에서 `null` 로 바뀐다. FE 는 `optionalString` 으로 파싱하고 `REJECTED` 일 때만 그리므로 **안전하다.** 그래도 FE 계약 문서를 건드리는 변경이라 MR 본문에 명시한다.

### 함정 6 — 다른 브랜치와 겹치는가

로컬에 `feature/S15P21A503-514-error-code-split` 가 같은 커밋에 서 있다(다른 터미널 작업). 514 는 **오류 코드**(`common/errors/codes.ts`) 쪽으로 보이고 이 티켓은 **거절 사유**(`packages/shared/reject-reasons.ts`)라 파일이 겹치지 않는다. MR 직전 `origin/develop` 기준으로 재확인한다.

---

## 7. 열린 질문

### Q1 🟡 §1-3(운영 표식 비노출)을 이 티켓에 넣는 것에 동의하시는지

티켓 제목은 카탈로그 추가만 말한다. 다만 —

- 티켓 완료 기준의 *"온체인 사유 번호표와 섞이지 않게 구분한다"* 의 **실질**이 이것이다
- 같은 필드·같은 DTO·같은 FE 소비자다
- **450 이 만든 위험이고 내가 만든 것이다**
- 코드 한 줄 + 테스트 한 건이다

> **권고: 넣는다.** 빼면 *"거절 사유를 표시 가능하게 만들었는데 그 필드에 거절이 아닌 값이 들어온다"* 로 끝난다.

### Q2 🟡 문구를 *"충전이 완료되지 않아 참가가 취소되었습니다"* 로

§6-함정4 대로 호출자를 먼저 확인한다. 충전 경로 하나면 이 문구, 여럿이면 *"미확정 포인트가 회수되어 참가가 취소되었습니다"*.

> **권고: 확인 후 결정.** FE 가 뒤에 *"묶여 있던 포인트는 다시 쓸 수 있습니다"* 를 붙이므로 그 문장과 이어지는지도 함께 본다.

### Q3 🔵 `SERVER_REJECT_REASONS` 를 같은 파일에 둘지 새 파일로 뺄지

> **권고: 같은 파일.** 둘 다 *"베팅이 왜 거절됐나"* 라는 한 질문의 답이고, 파일을 나누면 문구 맵이 어느 쪽에 사는지가 애매해진다. **표를 나누는 것으로 구분은 충분하다.**

---

## 8. 이 티켓이 남기는 것

```
458 ⬅   사용자에게 보이는 거절 사유를 온전하게 (SOFT_CLAWBACK + 운영 표식 비노출)
470     릴레이어 리터럴(DEADLINE_EXPIRED 등)을 공유 패키지로
──────  아래는 축이 다른 별개다 (운영 표식) ──────
        STRANDED_MANUAL_REVIEW: (450) · REORG_MANUAL_REVIEW: (431) ·
        charge-fail-reason.ts 의 접두사들 — 한곳에 모을지는 별도 판단
```

# S15P21A503-470 · 릴레이어의 상수 리터럴을 공유 패키지로 이동

| | |
|---|---|
| **티켓** | [S15P21A503-470](https://ssafy.atlassian.net/browse/S15P21A503-470) |
| **브랜치** | `refactor/S15P21A503-470-relayer-shared-status-constants` (base `develop` = `9421b5d`) |
| **담당** | 이예준 · SP 3 · Low · `BE` · 에픽 [440](https://ssafy.atlassian.net/browse/S15P21A503-440) |
| **완료 기준** | 도메인 의미가 있는 리터럴이 `packages/shared` 로 옮겨지고 릴레이어가 그것을 참조한다. 값이 바뀌지 않았음을 기존 테스트가 보장한다. **지역적으로만 의미 있는 값은 옮기지 않는다** |
| **출처** | 감사 CMN-11 |

---

## 1. 🔴 티켓 제목이 감사를 잘못 옮겼다 — **옮길 것이 없다. 가져다 쓸 것이 있다**

제목은 *"릴레이어의 상수 리터럴을 공유 패키지로 **이동**"* 이다. 이 표현대로 읽으면
`relayer.service.ts` 의 값들을 `packages/shared` 에 **새로 만드는** 작업이 된다.

감사 CMN-11 의 실제 내용은 반대다.

> `relayer.service.ts` 가 `@app/shared` 를 전혀 쓰지 않고 **상태 리터럴** 20개를 직접 적는다.
> **수정 방향** `import { BET_STATUSES, BETTING_EVENT_STATUSES, TX_BATCH_STATUSES } from '@app/shared'`
> 후 `settle.ts:16-18` 과 같은 파일 상단 상수 방식(`const SUBMITTED = TX_BATCH_STATUSES[1];`)을
> 그대로 따른다. **저장소에 이미 정착한 패턴이다.**

즉 **세 상수 배열은 이미 `packages/shared` 에 있다.** 이 파일만 그것을 안 쓰고 `'QUEUED'`
같은 문자열을 손으로 적고 있다. 할 일은 *이동*이 아니라 **참조**다. `packages/shared` 에는
**아무것도 추가하지 않는다.**

### 왜 이 구분이 중요한가

감사가 든 근거가 그 방향에서만 성립한다.

> 이 파일은 `TX_BATCH_STATUSES` 의 **유일한 소비자**다 — S15P21A503-423 이 그 목록에서
> `MINED`·`CONFIRMED` 를 지우는데, 리터럴을 쓰는 이 파일은 그 변경에 **컴파일러가 아무
> 반응을 하지 않는다.**

**타입이 지켜 주지 못하는 것이 문제**이지 값이 흩어진 것이 문제가 아니다. 423 은 이미
머지됐고(`TX_BATCH_STATUSES = ['BUILDING','SUBMITTED','FAILED']`), 그때 목록을 지운 근거를
확인할 방법이 **타입이 아니라 grep 뿐이었던 이유**가 이 결함이다.

---

## 2. 현재 상태 — 리터럴은 20개가 아니라 **27개**로 늘었다

감사 이후 코드가 자랐다. 실측:

| 리터럴 | 건수 | 출처 상수 |
|---|---|---|
| `'QUEUED'` | 11 | `BET_STATUSES[0]` |
| `'SUBMITTED'` | 4 | `TX_BATCH_STATUSES[1]` |
| `'OPEN'` | 3 | `BETTING_EVENT_STATUSES[0]` |
| `'FAILED'` | 3 | `TX_BATCH_STATUSES[2]` |
| `'BUILDING'` | 3 | `TX_BATCH_STATUSES[0]` |
| `'CLOSED'` | 2 | `BETTING_EVENT_STATUSES[1]` |
| `'REJECTED'` | 1 | `BET_STATUSES[2]` |
| **합계** | **27** | |

`relayer.service.ts` 의 import 목록에 `@app/shared` 가 **한 줄도 없다** (주석에서만 언급).

### 명명 상수 6개는 성격이 다르다

파일 상단에 이미 이름이 붙은 값들이 있다. **이것들은 옮기지 않는다** — 완료 기준의
*"지역적으로만 의미 있는 값은 옮기지 않는다"* 에 해당한다.

| 상수 | 값 | 왜 남기나 |
|---|---|---|
| `EXPIRE_SCAN_LIMIT` · `RECEIPT_SCAN_LIMIT` · `STRANDED_SCAN_LIMIT` | 20 | 한 틱에 훑는 상한. 릴레이어 튜닝값이고 FE 도 다른 모듈도 안 본다 |
| `STRANDED_AFTER_MS` | 600_000 | 같음 |
| `UNBIND_ON` | Set | 릴레이어 정책 그 자체 |
| `STRANDED_MANUAL_REVIEW` | `'STRANDED_MANUAL_REVIEW:'` | §5 참조 |

---

## 3. 무엇을 할 것인가

```ts
import { BET_STATUSES, BETTING_EVENT_STATUSES, TX_BATCH_STATUSES } from '@app/shared';

const QUEUED = BET_STATUSES[0];
const REJECTED = BET_STATUSES[2];
const OPEN = BETTING_EVENT_STATUSES[0];
const CLOSED = BETTING_EVENT_STATUSES[1];
const BUILDING = TX_BATCH_STATUSES[0];
const SUBMITTED = TX_BATCH_STATUSES[1];
const FAILED = TX_BATCH_STATUSES[2];
```

`settle.ts:16-18` · `withdrawals.service.ts:59-61` 이 이미 쓰는 관용구 그대로다. 27곳을
치환한다.

**값은 한 글자도 바뀌지 않는다.** 바뀌는 것은 *"오타·목록 변경을 컴파일러가 잡는가"* 뿐이다.

---

## 4. 검증

| 단계 | 확인 방법 |
|---|---|
| ① 값 불변 | `pnpm --filter be test` · `test:e2e` — **건수가 그대로여야 한다.** 값이 하나라도 달라지면 릴레이어 스펙이 깨진다 |
| ② 남은 리터럴 0 | §2 의 7개 문자열을 재-grep 해 **0건** 확인 |
| ③ 🔴 타입이 실제로 잡는가 | **변이**: `TX_BATCH_STATUSES` 에서 한 항목을 빼면 `pnpm typecheck` 가 **실패해야** 한다. 실패하지 않으면 이 티켓이 아무것도 못 고친 것이다 |
| ④ 린트·타입체크·경계 | MR 직전 1회 + `depcruise` |

**③이 이 티켓의 유일한 실질 검증이다.** ①②는 *"안 깨졌다"* 만 말한다. 이 작업의 목적은
**컴파일러가 반응하게 만드는 것**이므로, 반응하는지를 직접 봐야 한다.

---

## 5. 하지 않을 것 — 그리고 그 이유

### `STRANDED_MANUAL_REVIEW` 를 `packages/shared` 로 옮기지 않는다

조사 중에 **운영자용 표식 접두사가 세 곳에 흩어져 있는 것**을 발견했다.

| 접두사 | 사는 곳 |
|---|---|
| `STRANDED_MANUAL_REVIEW:` | `relayer/relayer.service.ts` (지역 상수) |
| `REORG_MANUAL_REVIEW:` | `reorg/reorg-reason.ts` |
| `MINT_DELAY_MANUAL_REVIEW:` | `modules/point-transactions/charge-fail-reason.ts` |

그리고 `modules/claims/` 두 파일이 앞의 둘을 **주석으로** 참조한다. 묶을 값처럼 보인다.

**그런데 `packages/shared` 는 그 자리가 아니다.** `packages/shared/src/reject-reasons.ts:72`
가 직접 못 박고 있다.

> `bets.failReason` 에는 **운영자용 표식**도 들어간다 — `STRANDED_MANUAL_REVIEW:` ·
> `REORG_MANUAL_REVIEW:`. … **여기 넣지 마라** — 이 표는 화면 문구로 번역되는 표다.

`packages/shared` 는 **FE 와 공유하는 자리**이고 이 표식들은 FE 가 절대 보지 않는다
(`claims.service.ts` 가 걸러 낸다). S15P21A503-466 이 정리한 `be/src/common/README.md` 의
기준으로는 **`be/src/common/` 이 맞는 자리**다.

즉 이 작업은 **이 티켓의 완료 기준(`packages/shared` 로 이동)과 어긋난다.** 범위를 넘으므로
**보고만 한다.** 하려면 별도 판단이 필요하다.

### 스캔 상한·타임아웃도 옮기지 않는다

§2 표의 이유대로 지역값이다. 완료 기준이 명시적으로 제외한다.

---

## 6. 변경 대상 파일

| 파일 경로 | 변경 유형 | 설명 |
|---|---|---|
| `docs/plan/backend/S15P21A503-470-relayer-shared-status-constants.md` | `NEW` | 작업 계획서 (본 문서) |
| `be/src/relayer/relayer.service.ts` | `MODIFY` | 하드코딩 문자열 리터럴 27곳을 `@app/shared` 상수 참조로 치환 |
| `docs/result/backend/S15P21A503-470-relayer-shared-status-constants.md` | `NEW` | 작업 결과 문서 |

---

## 7. 커밋 계획

`git-convention` 및 `codex-work-rule` 에 따라 명시적 커밋을 진행한다.

- **브랜치**: `refactor/S15P21A503-470-relayer-shared-status-constants`
- **커밋 메시지**:
  ```text
  refactor: [S15P21A503-470] 릴레이어 서비스의 하드코딩 상태 리터럴을 @app/shared 상수로 교체
  ```
- **스테이징 계획**:
  ```bash
  git add docs/plan/backend/S15P21A503-470-relayer-shared-status-constants.md
  git add be/src/relayer/relayer.service.ts
  git add docs/result/backend/S15P21A503-470-relayer-shared-status-constants.md
  ```

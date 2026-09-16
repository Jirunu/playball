# S15P21A503-470 결과 · 릴레이어의 상수 리터럴을 공유 패키지로 이동

| | |
|---|---|
| **티켓** | [S15P21A503-470](https://ssafy.atlassian.net/browse/S15P21A503-470) |
| **브랜치** | `refactor/S15P21A503-470-relayer-shared-status-constants` (base `develop` = `a8a4a61`) |
| **계획서** | [`docs/plan/backend/S15P21A503-470-relayer-shared-status-constants.md`](../../plan/backend/S15P21A503-470-relayer-shared-status-constants.md) |
| **한 줄 결과** | 상태 리터럴 **27곳**을 `@app/shared` 참조로 바꿨다. `packages/shared` 에는 **아무것도 추가하지 않았다** — 제목과 달리 *이동*이 아니라 *참조*가 할 일이었다 |

---

## §0 이 티켓의 목적은 "정리" 가 아니라 "컴파일러가 반응하게 하는 것"

값은 한 글자도 바뀌지 않았다. 테스트도 전부 그대로 통과한다. **그래서 무엇이 좋아졌는지가
숫자로 보이지 않는다.** §4 ③ 의 변이 실측이 그 답이다.

---

## §1 🔴 티켓 제목이 감사를 거꾸로 옮겼다

제목은 *"릴레이어의 상수 리터럴을 공유 패키지로 **이동**"* 이다. 그대로 읽으면
`relayer.service.ts` 의 값들을 `packages/shared` 에 **새로 만드는** 작업이 된다.

감사 CMN-11 의 내용은 반대다.

> `relayer.service.ts` 가 `@app/shared` 를 전혀 쓰지 않고 **상태 리터럴** 20개를 직접 적는다.
> **수정 방향** `import { BET_STATUSES, BETTING_EVENT_STATUSES, TX_BATCH_STATUSES } from
> '@app/shared'` 후 `settle.ts:16-18` 과 같은 파일 상단 상수 방식을 그대로 따른다.
> **저장소에 이미 정착한 패턴이다.**

**세 상수 배열은 이미 `packages/shared` 에 있었다.** 이 파일만 안 쓰고 있었다.

### 감사가 든 근거는 "값이 흩어졌다" 가 아니다

> 이 파일은 `TX_BATCH_STATUSES` 의 **유일한 소비자**다 — S15P21A503-423 이 그 목록에서
> `MINED`·`CONFIRMED` 를 지우는데, 리터럴을 쓰는 이 파일은 그 변경에 **컴파일러가 아무
> 반응을 하지 않는다.**

**타입이 지켜 주지 못하는 것**이 문제다. 423 은 이미 머지됐고, 그때 목록을 지운 근거를
확인할 방법이 **타입이 아니라 grep 뿐이었던 이유**가 이 결함이다.

---

## §2 현재 상태 — 리터럴은 20개가 아니라 27개였다

감사 이후 코드가 자랐다. 실측하고 전부 치환했다.

| 리터럴 | 건수 | 바꾼 참조 |
|---|---|---|
| `'QUEUED'` | 11 | `BET_STATUSES[0]` |
| `'SUBMITTED'` | 4 | `TX_BATCH_STATUSES[1]` |
| `'OPEN'` | 3 | `BETTING_EVENT_STATUSES[0]` |
| `'FAILED'` | 3 | `TX_BATCH_STATUSES[2]` |
| `'BUILDING'` | 3 | `TX_BATCH_STATUSES[0]` |
| `'CLOSED'` | 2 | `BETTING_EVENT_STATUSES[1]` |
| `'REJECTED'` | 1 | `BET_STATUSES[2]` |
| **합계** | **27** | |

**27곳 전부 `status:` 자리였다** — `where` 절이거나 `data` 객체다. 로그 문자열이나 주석에
섞인 것은 없었고, 그래서 기계 치환이 안전했다. 치환 후 `status: '` 재-grep 이 **0건**이다.

---

## §3 코드

```ts
import { BET_STATUSES, BETTING_EVENT_STATUSES, TX_BATCH_STATUSES } from '@app/shared';

const QUEUED = BET_STATUSES[0];          // 'QUEUED'
const REJECTED = BET_STATUSES[2];        // 'REJECTED'
const OPEN = BETTING_EVENT_STATUSES[0];  // 'OPEN'
const CLOSED = BETTING_EVENT_STATUSES[1]; // 'CLOSED'
const BUILDING = TX_BATCH_STATUSES[0];   // 'BUILDING'
const SUBMITTED = TX_BATCH_STATUSES[1];  // 'SUBMITTED'
const FAILED = TX_BATCH_STATUSES[2];     // 'FAILED'
```

`indexer/handlers/settle.ts:16-18` · `withdrawals.service.ts:59-61` 이 이미 쓰는 관용구
그대로다. **저장소에 새 패턴을 만들지 않았다.**

---

## §4 검증 결과

| # | 확인한 것 | 결과 |
|---|---|---|
| ① | 값 불변 | ✅ **65 suites / 1,310 tests passed** — `develop`(`a8a4a61`) 기준선과 동일 |
| ② | 남은 리터럴 0 | ✅ `status: '` 재-grep **0건** |
| ③ | 🔴 **타입이 실제로 잡는가** | ✅ **잡는다** — 아래 |
| ④ | e2e | ✅ 통과 |
| ⑤ | 린트·타입체크·경계 | ✅ `pnpm lint` · `pnpm typecheck` · `depcruise` **no violations** (343 modules) |

### 🔴 ③ 변이 — 이것이 이 티켓의 유일한 실질 검증이다

①②는 *"안 깨졌다"* 만 말한다. 이 작업의 목적은 **컴파일러가 반응하게 만드는 것**이므로
반응하는지를 직접 봐야 한다.

`TX_BATCH_STATUSES` 에서 `'SUBMITTED'` 를 빼고 `be` 를 타입체크했다.

```
src/relayer/relayer.service.ts(44,34): error TS2493:
  Tuple type 'readonly ["BUILDING", "FAILED"]' of length '2' has no element at index '2'.
```

**작업 전이었다면 조용히 통과했을 변경이다.** 423 이 실제로 한 일이 바로 이것이었고,
그때는 아무 신호도 없었다.

### ⚠️ 변이를 넣을 때 한 번 헛돌았다

처음에 `packages/shared/src/statuses.ts` 만 고치고 타입체크했더니 **통과했다.** `be` 는
`@app/shared` 를 **`dist` 로** 해석하기 때문이다(`package.json` 의 `types:
./dist/cjs/index.d.ts`). `pnpm --filter @app/shared build` 로 다시 만든 뒤에야 위 오류가
났다.

**이것을 못 보고 넘어갔다면 *"변이를 넣었는데 안 잡힌다"* 는 틀린 결론**을 냈을 것이다.
`dist` 는 추적 대상이 아니라 원복 후 재빌드로 흔적이 남지 않았다.

---

## §5 하지 않은 것 — 그리고 그 이유

### 명명 상수 6개는 그대로 뒀다

완료 기준의 *"지역적으로만 의미 있는 값은 옮기지 않는다"* 에 해당한다.

| 상수 | 왜 남기나 |
|---|---|
| `EXPIRE_SCAN_LIMIT` · `RECEIPT_SCAN_LIMIT` · `STRANDED_SCAN_LIMIT` (각 20) | 한 틱에 훑는 상한. 릴레이어 튜닝값이고 FE 도 다른 모듈도 안 본다 |
| `STRANDED_AFTER_MS` (600,000) | 같음 |
| `UNBIND_ON` | 릴레이어 정책 그 자체 |
| `STRANDED_MANUAL_REVIEW` | 아래 |

### 🔴 `STRANDED_MANUAL_REVIEW` — `packages/shared` 가 그 자리가 아니다

조사 중에 **운영자용 표식 접두사가 세 곳에 흩어져 있는 것**을 발견했다.

| 접두사 | 사는 곳 |
|---|---|
| `STRANDED_MANUAL_REVIEW:` | `relayer/relayer.service.ts` (지역 상수) |
| `REORG_MANUAL_REVIEW:` | `reorg/reorg-reason.ts` |
| `MINT_DELAY_MANUAL_REVIEW:` | `modules/point-transactions/charge-fail-reason.ts` |

`modules/claims/` 두 파일이 앞의 둘을 주석으로 참조한다. 묶을 값처럼 보인다.

**그런데 `packages/shared/src/reject-reasons.ts:72` 가 직접 거부한다.**

> `bets.failReason` 에는 **운영자용 표식**도 들어간다 — `STRANDED_MANUAL_REVIEW:` ·
> `REORG_MANUAL_REVIEW:`. … **여기 넣지 마라** — 이 표는 화면 문구로 번역되는 표다.

`packages/shared` 는 **FE 와 공유하는 자리**이고 이 표식들은 FE 가 절대 보지 않는다
(`claims.service.ts` 가 걸러 낸다). S15P21A503-466 이 정리한 `be/src/common/README.md` 의
기준으로는 **`be/src/common/` 이 맞는 자리**다.

즉 이 작업은 **이 티켓의 완료 기준(`packages/shared` 로 이동)과 정면으로 어긋난다.**
범위를 넘으므로 **보고만 한다.**

---

## §6 남은 위험

- **이 티켓은 값을 바꾸지 않았으므로 런타임 위험이 없다.** 위험은 반대쪽에 있다 — 앞으로
  누가 상태 배열의 **순서**를 바꾸면 `BET_STATUSES[0]` 이 다른 값을 가리킨다. 인덱스 참조의
  구조적 약점이고, 저장소 전체가 이미 이 관용구를 쓰고 있어 여기서 바꾸지 않았다.
- ⚠️ **`relayer.service.ts` 밖의 리터럴은 세지 않았다.** 감사는 *"프로덕션 리터럴 위반
  22건 중 20건이 이 파일"* 이라고 했으므로 **다른 파일에 두어 건이 남아 있다.** 이 티켓의
  범위가 릴레이어라 손대지 않았다.
- **운영자 표식 세 개는 여전히 흩어져 있다** (§5). `be/src/common/` 으로 모으는 것은 별도
  판단이 필요하다.

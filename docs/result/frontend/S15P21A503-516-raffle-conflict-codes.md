# [S15P21A503-516] 응모 투입 409를 원인별 error.code로 구분 — 결과

| 항목 | 내용 |
|---|---|
| **티켓** | [S15P21A503-516](https://ssafy.atlassian.net/browse/S15P21A503-516) `[FE] 응모 투입 409를 원인별 error.code로 구분` |
| **브랜치** | `fix/S15P21A503-516-raffle-conflict-codes` (`develop` `7c67ac6` 기준) |
| **계획서** | [`S15P21A503-516-raffle-conflict-codes.md`](../../plan/frontend/S15P21A503-516-raffle-conflict-codes.md) |
| **담당** | 이현우 |
| **선행** | [S15P21A503-514](https://ssafy.atlassian.net/browse/S15P21A503-514) (BE) · 요청 원본 [S15P21A503-432](https://ssafy.atlassian.net/browse/S15P21A503-432) |

**한 줄 결과**: 응모 투입 409 를 **재조회 없이 `error.code` 로** 가른다. 동시 전송(`RAFFLE_ENTRY_IN_PROGRESS`)
에 나가던 **틀린 안내를 고쳤다** — 그 안내는 사용자를 중복 투입 쪽으로 밀고 있었다.
화면 코드는 38줄 줄었다.

---

## §0. 개념 — 이 문서에 계속 나오는 것

| 말 | 뜻 |
|---|---|
| **투입** | 응모 이벤트에 **마일리지**를 넣어 참가하는 것. `POST /api/v1/raffle-events/{id}/entries` |
| **멱등키 (`requestId`)** | 요청마다 프론트가 만드는 UUID. 같은 키로 다시 보내면 **이중 차감 없이** 앞선 결과가 돌아온다 |
| **409** | HTTP "현재 상태와 충돌". 표준 코드라 뜻이 넓다 — **왜** 충돌인지는 말해 주지 않는다 |
| **`error.code`** | 응답 봉투 안의 원인 식별자. 이번에 백엔드가 여기에 원인을 실어 주기 시작했다 |
| **소거법** | 원인을 직접 알 수 없을 때, 다른 정보를 읽어 후보를 하나씩 지워 추정하는 방식 |

---

## §1. 무엇이 잘못돼 있었나

### 1-1. 서버가 다섯 원인에 코드 하나를 줬다

투입 경로는 409 를 **다섯 가지 이유로** 던지는데 예전에는 전부 `CONFLICT` 였다. 프론트는
구분할 신호가 없어 **소거법**을 썼다.

```text
409 도착 → GET /raffle-events/{id} 재조회 → 단계 판정
  BEFORE_OPEN → 시작 전 안내
  CLOSED      → 마감 안내
  DRAWN       → 추첨 완료 안내
  OPEN        → "남은 원인은 멱등키 충돌뿐" → 그 안내
```

### 1-2. 마지막 줄의 가정이 틀렸다

`OPEN` 인데 409 인 경우가 **둘**이었다.

| 원인 | 단계 | 지금 나가던 안내 | 맞나 |
|---|---|---|---|
| 멱등키가 **다른 내용**에 쓰임 | `OPEN` | "이미 다른 내용으로 처리되었습니다 / 화면을 새로 열고 다시 시도" | ✅ |
| **같은** 요청이 동시에 두 번 | `OPEN` | **같은 문구** | ❌ |

### 1-3. 두 번 틀렸고, 그중 하나는 위험했다

1. **사실이 아니다.** "다른 내용" 이 아니라 같은 내용이다
2. 🔴 **"화면을 새로 열라" 가 새 멱등키를 발급시킨다.** 멱등키는 중복 투입을 막는 장치인데
   새로 받으면 그 보호가 풀린다 — **안내가 사용자를 중복 투입 쪽으로 밀었다**

실제로는 잠시 뒤 **같은 키로** 다시 보내면 앞선 엔트리가 그대로 성공으로 돌아온다.

---

## §2. 구조 — 무엇이 어디에 생겼나

### 2-1. 흐름이 이렇게 바뀌었다

```text
[이전]  409 → GET /raffle-events/{id} 재조회 → 단계로 추정 → 안내 (한 갈래 틀림)
[이후]  409 → error.code → 안내                              (재조회 없음)
```

### 2-2. 파일

| 파일 | 변경 | 역할 |
|---|---|---|
| `model/types.ts` | +21 | 코드 상수 5개 (**정본 아님**) |
| `lib/entryBlock.ts` | +86 | 코드 → 안내 매핑, 신규 안내 2종 |
| `components/RaffleEntryPage.tsx` | **−38** | 소거법 삭제, 매핑 호출로 교체 |
| `adapters/mockRaffleEventsAdapter.ts` | +26/−8 | 목업도 같은 코드를 낸다 |

### 2-3. 코드 소유권 — 응모는 백엔드가 정본이다

`docs/api_convention.md` §9-1 은 **인증 도메인만** 프론트를 정본으로 정한다. 응모는 해당
없으므로 프론트의 `RAFFLE_ENTRY_CONFLICT_CODES` 는 **정본이 아니라 매직 스트링을 막는
사본**이다. 파일 주석에 그 사실을 적어 두었다.

---

## §3. 코드 — 파일별로 무엇을 왜

### 3-1. `model/types.ts` — 코드 상수

백엔드가 내주는 다섯 코드를 그대로 옮겼다. 각 항목에 뜻을 주석으로 달았다.

### 3-2. `lib/entryBlock.ts` — 매핑과 신규 안내

```ts
export function describeEntryConflict(code: string, opensAtText: string): EntryBlock
```

| 코드 | 돌려주는 것 |
|---|---|
| `RAFFLE_NOT_OPENED` · `RAFFLE_CLOSED` · `RAFFLE_ALREADY_DRAWN` | 기존 `describeStageBlock(...)` 재사용 |
| `RAFFLE_REQUEST_ID_REUSED` | 기존 `describeRequestIdConflict()` 그대로 |
| `RAFFLE_ENTRY_IN_PROGRESS` | **`describeEntryInProgress()` 신규** |
| 그 외 | `describeUnknownConflict()` — **던지지 않는다** |

**모르는 코드에 던지지 않는 것이 중요하다.** 백엔드가 원인을 더 갈라도 화면은 일반 안내로
떨어진다 — 사고가 아니라 열화다 (`api_convention` §9-1 이 정한 방향).

**신규 `describeEntryInProgress()`**

```ts
{ tone: 'pending', message: '이미 처리 중인 요청입니다.',
  hint: '잠시 뒤 같은 화면에서 다시 시도해 주세요.', action: 'none' }
```

🔴 **`action: 'none'` 이 이 티켓의 핵심이다.** `'detail'` 로 두면 화면이 다시 열리며 새
멱등키가 발급되어 §1-3 의 문제가 그대로 남는다. 같은 화면에 머물러 같은 키로 다시 보내야 한다.

`tone` 이 `'failed'` 가 아닌 이유는 `entryBlock.ts` 의 기존 규칙이다 — *"빨강은 시스템 오류
전용"*. 이것은 기다리면 풀리는 상태다.

### 3-3. `components/RaffleEntryPage.tsx` — 소거법 삭제

```diff
  if (cause instanceof ApiError && cause.status === 409) {
-   void resolveConflict(event.id).then((block) => { setSubmit({ kind: 'blocked', block }) })
+   setSubmit({ kind: 'blocked', block: describeEntryConflict(cause.code, formatDateTime(event.opensAt)) })
    return
  }
```

`resolveConflict` 함수와 그 설명 주석을 통째로 지웠다(−38줄). 비동기가 사라져 안내가
**즉시** 뜬다.

`opensAtText` 를 화면이 가진 값으로 쓴다. **응모 이벤트는 수정 API 가 없어** 등록 후
`opensAt` 이 바뀌지 않는다(`adminRaffleEventsAdapterPort` 주석: *"수정·삭제가 없다"*).

### 3-4. `adapters/mockRaffleEventsAdapter.ts` — 목업도 같은 코드로

`assertOpen` 세 곳과 멱등키 한 곳을 새 코드로 바꿨다. **문구(`MESSAGES`)는 그대로 두었다** —
서버도 문구를 바꾸지 않았다.

목업이 옛 코드를 내면 화면 분기가 목업에서만 다른 갈래로 떨어져, **연동 전에는 맞는 것처럼
보인다.** 그 함정을 막으려고 함께 고쳤다.

---

## §4. 검증 결과

### 4-1. 정적 검사

| 명령 | 결과 |
|---|---|
| `pnpm --filter fe lint` | ✅ 통과 (oxlint) |
| `pnpm --filter fe typecheck` | ✅ 통과 (`tsc -b`) |

### 4-2. 목업 네 갈래 — 전부 통과

`VITE_RAFFLE_EVENTS_ADAPTER=mock`

| # | 상황 | 결과 |
|---|---|---|
| 1 | 시작 전 이벤트에 투입 | ✅ "아직 응모가 시작되지 않았습니다" + 시작 시각 |
| 2 | 마감된 이벤트에 투입 | ✅ "응모가 마감되었습니다" |
| 3 | 추첨 끝난 이벤트에 투입 | ✅ "이미 추첨이 끝난 이벤트입니다" |
| 4 | 같은 키로 **다른 수량** 재전송 | ✅ "이미 다른 내용으로 처리되었습니다" |

### 4-3. 실서버 두 갈래 — 전부 통과

`VITE_RAFFLE_EVENTS_ADAPTER=http` · `VITE_AUTH_ADAPTER=http` · `CHAIN_ADAPTER=mock`
(응모는 오프체인이라 체인이 필요 없다)

**API 수준에서 먼저 확인한 실제 응답:**

```text
POST /raffle-events/1/entries  →  409  RAFFLE_CLOSED         "응모가 마감된 이벤트입니다."
POST /raffle-events/2/entries  →  409  RAFFLE_ALREADY_DRAWN  "이미 추첨이 끝난 이벤트입니다."
```

시드 이벤트가 마침 두 상태를 갖고 있었다 — 1번은 `closesAt` 이 지났고(파생 `CLOSED`),
2번은 저장 상태가 `DRAWN` 이다. **화면도 두 갈래 모두 맞는 안내를 냈다.**

### 4-4. 확인하지 못한 것

- **`RAFFLE_ENTRY_IN_PROGRESS` 를 실제로 발생시켜 보지 못했다.** 동시 요청 경합이라 목업
  (단일 스레드)에서는 만들 수 없고, 실서버에서도 의도적으로 경합을 일으켜야 한다.
  **매핑과 안내 내용은 코드 추적으로만 확인했다.** 타입체크가 매핑을 검증하고
  `action: 'none'` 은 상수 한 줄이라 위험은 낮지만, 실측이 아니다
- **`RAFFLE_NOT_OPENED` 를 실서버로 보지 못했다.** DB 에 미래에 열리는 이벤트가 없다.
  응모 이벤트는 **수정·삭제 API 가 없어** 검증용으로 만들면 dev DB 에 영구히 남으므로
  만들지 않기로 했다(사용자 판단). **목업으로는 확인했다**(§4-2 1번)
- **재조회가 사라진 것을 Network 탭으로 확인하지 않았다.** 코드에서 `resolveConflict` 가
  제거된 것은 diff 로 확인되고 그 함수가 유일한 호출부였다

---

## §5. 아직 안 끝난 것 / 남은 위험

* **`RaffleResultPage`·`AdminRaffleList` 의 409 는 그대로 상태 코드로 판정한다.** 둘 다 원인이
  하나이거나(결과 조회 `RAFFLE_NOT_DRAWN`) 서버 문구를 그대로 보여줘서(관리자 추첨)
  **지금 맞다.** 코드 기반으로 바꾸면 더 정밀해지지만 고쳐지는 동작이 없어 범위에서 뺐다
* **`api_convention.md` §9-3 이 낡은 채로 남는다.** *"백엔드는 `TOKEN_EXPIRED` 를 보내지
  않는다"* 고 적혀 있으나 `-505` 검증에서 실제로 받았다. **고치지 않기로 했다**(사용자 판단).
  알려진 드리프트다
* **자동 재시도를 넣지 않았다**(사용자 판단). `RAFFLE_ENTRY_IN_PROGRESS` 는 안내만 하고
  사용자가 다시 누른다. 필요해지면 별도 티켓이 맞다
* **`-517`(인증 코드 분리)이 남아 있다.** 같은 `-514` 의 후속이고 파일이 겹치지 않아 병렬
  가능하다
* **자동화 테스트가 없다.** FE 에 테스트 스크립트가 없고(`fe/AGENTS.md`) 팀 합의 없이
  프레임워크를 추가하지 않았다. §4-2·4-3 은 사람이 눈으로 확인한 것이다

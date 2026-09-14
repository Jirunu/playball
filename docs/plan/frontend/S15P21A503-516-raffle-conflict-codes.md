# [S15P21A503-516] 응모 투입 409를 원인별 error.code로 구분 — 계획서

| 항목 | 내용 |
|---|---|
| **티켓** | [S15P21A503-516](https://ssafy.atlassian.net/browse/S15P21A503-516) `[FE] 응모 투입 409를 원인별 error.code로 구분` |
| **브랜치** | `fix/S15P21A503-516-raffle-conflict-codes` (`develop` `7c67ac6` 기준) |
| **담당** | 이현우 |
| **상위 에픽** | [S15P21A503-2](https://ssafy.atlassian.net/browse/S15P21A503-2) `[DEV] 개발 관련 기본 세팅 준비` |
| **선행** | [S15P21A503-514](https://ssafy.atlassian.net/browse/S15P21A503-514) (BE, **머지 완료**) · 요청 원본 [S15P21A503-432](https://ssafy.atlassian.net/browse/S15P21A503-432) |
| **병렬** | [S15P21A503-517](https://ssafy.atlassian.net/browse/S15P21A503-517) — 파일이 겹치지 않는다 (§6) |

**완료 기준**

1. 409 를 `error.code` 로 가른다. 재조회 소거법(`resolveConflict`)을 제거한다
2. `RAFFLE_ENTRY_IN_PROGRESS` 에 "잠시 뒤 다시 시도" 안내를 낸다
3. 모르는 코드는 던지지 않고 일반 안내로 떨어진다
4. 목업 어댑터도 같은 코드를 낸다

---

## 1. 왜 이 작업이 필요한가

### 1-1. 지금 틀린 안내가 나가고 있다

백엔드는 응모 투입 409 를 **다섯 가지 이유로** 던진다. 예전에는 다섯 다 `CONFLICT` 하나였다.
프론트는 코드로 원인을 알 수 없어 **소거법**을 쓴다 (`RaffleEntryPage.tsx:513`).

```text
409 도착 → GET /raffle-events/{id} 재조회
  BEFORE_OPEN → 시작 전 안내
  CLOSED      → 마감 안내
  DRAWN       → 추첨 완료 안내
  OPEN        → "남은 원인은 멱등키 충돌뿐" → 그 안내
```

**마지막 줄이 틀렸다.** `OPEN` 인데 409 인 경우가 **둘**이다.

| 원인 | 단계 | 지금 나가는 안내 |
|---|---|---|
| 멱등키가 다른 내용에 쓰임 | `OPEN` | *"이 요청은 이미 다른 내용으로 처리되었습니다 / 화면을 새로 열고 다시 시도해 주세요"* ✅ |
| **같은 요청이 동시에 두 번 도착** | `OPEN` | **같은 문구** ❌ |

### 1-2. 두 번 틀렸고, 그중 하나는 사용자를 위험한 쪽으로 민다

BE 결과 문서(`-514` §2-3)의 지적을 그대로 옮긴다.

1. **사실이 아니다.** "다른 내용" 이 아니라 **같은 내용**이다
2. 🔴 **"화면을 새로 열라" 는 안내가 새 멱등키를 발급시킨다.** 멱등키는 중복 투입을 막는
   장치인데, 새로 발급받으면 그 보호가 풀린다 — **중복 투입 쪽으로 미는 안내다**

실제로는 **잠시 뒤 같은 키로 다시 보내면 앞선 엔트리가 그대로 성공으로 돌아온다.**

### 1-3. 소거법 자체도 이제 불필요하다

`-514` 가 코드를 갈랐으므로 재조회 한 번(`GET /raffle-events/{id}`)이 통째로 사라진다.

---

## 2. 현재 상태

### 2-1. 백엔드가 내주는 코드 (`-514`, 머지 완료)

| `error.code` | HTTP | 뜻 |
|---|---|---|
| `RAFFLE_NOT_OPENED` | 409 | 아직 시작 전 |
| `RAFFLE_CLOSED` | 409 | 마감됨 |
| `RAFFLE_ALREADY_DRAWN` | 409 | 이미 추첨 끝남 |
| `RAFFLE_REQUEST_ID_REUSED` | 409 | 멱등키가 **다른 내용**에 이미 쓰임 |
| **`RAFFLE_ENTRY_IN_PROGRESS`** | 409 | **같은** 요청이 동시에 두 번 |

**HTTP 상태와 서버 문구는 하나도 바뀌지 않았다.** 그래서 지금 당장 깨지는 것은 없고, 이
작업은 순수하게 안내를 정확하게 만드는 일이다.

### 2-2. 코드 소유권 — 응모는 백엔드가 정본이다

`docs/api_convention.md` §9-1 이 **인증 도메인만** 프론트를 정본으로 정한다. 응모는 해당
없으므로 프론트는 **소비만 한다.** 프론트에 두는 상수는 정본이 아니라 오타 방지용이다.

### 2-3. 응모 feature 의 409 분기는 세 곳인데, 틀린 것은 하나다

| 위치 | 원인 수 | 지금 | 이 티켓에서 |
|---|---|---|---|
| `RaffleEntryPage.tsx:346` 투입 | **5** | 소거법, 한 갈래가 오안내 | **고친다** |
| `RaffleResultPage.tsx:72` 결과 조회 | 1 (`RAFFLE_NOT_DRAWN`) | 409 → `notDrawn`. **맞다** | 건드리지 않는다 |
| `AdminRaffleList.tsx:156` 관리자 추첨 | 2 | 서버 문구를 그대로 보여주고 목록 재조회. **맞다** | 건드리지 않는다 |

---

## 3. 무엇을 할 것인가

### 3-1. `fe/src/features/raffle-events/model/types.ts` — 코드 상수

```ts
export const RAFFLE_ENTRY_CONFLICT_CODES = {
  RAFFLE_NOT_OPENED: 'RAFFLE_NOT_OPENED',
  RAFFLE_CLOSED: 'RAFFLE_CLOSED',
  RAFFLE_ALREADY_DRAWN: 'RAFFLE_ALREADY_DRAWN',
  RAFFLE_REQUEST_ID_REUSED: 'RAFFLE_REQUEST_ID_REUSED',
  RAFFLE_ENTRY_IN_PROGRESS: 'RAFFLE_ENTRY_IN_PROGRESS',
} as const
```

**정본이 아니다**(§2-2). 매직 스트링을 흩뿌리지 않으려는 것뿐이며, 주석에 그 사실을 적는다.

### 3-2. `lib/entryBlock.ts` — 코드 → 안내 매핑

**새 함수 하나와 기존 함수 재사용.**

```ts
export function describeEntryConflict(code: string, opensAtText: string): EntryBlock
```

| 코드 | 돌려줄 것 |
|---|---|
| `RAFFLE_NOT_OPENED` | `describeStageBlock('BEFORE_OPEN', opensAtText)` |
| `RAFFLE_CLOSED` | `describeStageBlock('CLOSED', ...)` |
| `RAFFLE_ALREADY_DRAWN` | `describeStageBlock('DRAWN', ...)` |
| `RAFFLE_REQUEST_ID_REUSED` | `describeRequestIdConflict()` (그대로) |
| `RAFFLE_ENTRY_IN_PROGRESS` | **`describeEntryInProgress()` — 신규** |
| 그 외 | 일반 안내 (던지지 않는다) |

**신규 `describeEntryInProgress()`**

```ts
{
  tone: 'pending',
  message: '이미 처리 중인 요청입니다.',
  hint: '잠시 뒤 같은 화면에서 다시 시도해 주세요.',
  action: 'none',
}
```

🔴 **`action` 을 `'detail'` 로 두지 않는 것이 이 티켓의 핵심이다.** 상세로 보내면 화면이
다시 열리며 **새 멱등키가 발급되고**, 그것이 중복 투입 위험을 만든다(§1-2). 같은 화면에
머물러 같은 키로 다시 보내야 한다.

`tone` 은 `'pending'` 이다 — 실패가 아니라 **기다리면 풀리는 상태**다. `entryBlock.ts` 의
기존 규칙(*"빨강은 시스템 오류 전용"*)을 따른다.

### 3-3. `components/RaffleEntryPage.tsx` — 소거법 제거

```diff
  if (cause instanceof ApiError && cause.status === 409) {
-   // 원인이 넷인데 서버가 코드를 하나(`CONFLICT`)로 준다. 이벤트를 다시 읽어 가른다.
-   void resolveConflict(event.id).then((block) => {
-     setSubmit({ kind: 'blocked', block })
-   })
+   setSubmit({
+     kind: 'blocked',
+     block: describeEntryConflict(cause.code, formatDateTime(event.opensAt)),
+   })
    return
  }
```

`resolveConflict` 함수와 그 30여 줄 주석을 **삭제**한다.

> **재조회를 없애도 되는 근거**: 재조회가 필요했던 이유는 단계를 알아내기 위해서였고, 이제
> 코드가 직접 알려준다. `opensAt` 은 화면이 이미 들고 있는 값으로 충분하다 — **응모 이벤트는
> 수정 API 가 없어**(`adminRaffleEventsAdapterPort` 주석: *"수정·삭제가 없다"*) 등록 후
> `opensAt` 이 바뀌지 않는다.

### 3-4. `adapters/mockRaffleEventsAdapter.ts` — 목업도 같은 코드로

투입 경로의 `throw new ApiError('CONFLICT', 409, ...)` 를 해당 코드로 바꾼다. 문구
(`MESSAGES`)는 그대로 둔다 — 서버도 문구를 바꾸지 않았다.

**`RAFFLE_ENTRY_IN_PROGRESS` 는 목업이 낼 수 없다.** 동시 요청 경합이라 단일 스레드 목업에
재현할 자리가 없다. 시나리오를 새로 만들지 않는다(§5) — 대신 검증에서 다른 방법을 쓴다(§4).

---

## 4. 검증

FE 전용 테스트 스크립트가 없다(`fe/AGENTS.md`). **브라우저에서 직접 확인**한다.

### 4-1. 목업으로 네 갈래 (`VITE_RAFFLE_EVENTS_ADAPTER=mock`)

| # | 상황 | 기대 |
|---|---|---|
| 1 | 시작 전 이벤트에 투입 | "아직 응모가 시작되지 않았습니다" + 시작 시각 |
| 2 | 마감된 이벤트에 투입 | "응모가 마감되었습니다" |
| 3 | 추첨 끝난 이벤트에 투입 | "이미 추첨이 끝난 이벤트입니다" |
| 4 | 같은 키로 **다른 수량** 재전송 | "이미 다른 내용으로 처리되었습니다" |

### 4-2. `RAFFLE_ENTRY_IN_PROGRESS` — 목업으로 못 만든다

DevTools 에서 응답을 가로채 코드만 바꿔 확인한다. 확인할 것 둘:

- 문구가 *"이미 처리 중인 요청입니다 / 잠시 뒤 같은 화면에서 다시 시도"* 로 나오는가
- 🔴 **상세로 보내는 버튼이 없는가** (`action: 'none'`)

### 4-3. 실서버로 한 갈래 (`VITE_RAFFLE_EVENTS_ADAPTER=http`)

`fe/docs/real-server-integration-test.md` §2 절차로 띄운다. 응모는 오프체인이라
`CHAIN_ADAPTER=mock` 으로 끝까지 확인된다(그 문서 §1 표).

마감된 이벤트에 투입해 `RAFFLE_CLOSED` 가 실제로 오고 화면이 맞게 반응하는지 본다.
**재조회 요청이 더 이상 나가지 않는 것**을 Network 탭에서 함께 확인한다.

### 4-4. 정적 검사

MR 직전에 `pnpm --filter fe lint` · `typecheck` 를 **각각 한 번**.

---

## 5. 하지 않을 것

- **`RaffleResultPage`·`AdminRaffleList` 의 409 분기를 건드리지 않는다.** 둘 다 지금 맞다(§2-3).
  코드 기반으로 바꾸면 더 정확해지지만 **고쳐지는 동작이 없다** — 최소 변경 원칙
- **목업에 동시 요청 시나리오를 만들지 않는다.** 단일 스레드에 경합을 흉내 내는 장치를
  들이는 것은 이 티켓이 고치는 문제와 무관하다
- **서버 문구를 화면에 그대로 쓰지 않는다.** 응모 안내는 `message`+`hint`+`action` 3요소라
  문자열 하나로 대체되지 않는다. 지금 구조를 유지한다
- **`client.ts` 에 `RAFFLE_*` 문구를 넣지 않는다.** 응모는 `ERROR_MESSAGES` 를 쓰지 않고
  `entryBlock.ts` 가 안내를 만든다. 넣으면 공용 계층에 쓰이지 않는 도메인 지식이 쌓인다
- **멱등키 발급·보관 로직(`entryRequestId.ts`)을 건드리지 않는다.** 이 티켓은 안내 문구와
  분기만 바꾼다
- `-517`(인증 코드)을 함께 하지 않는다. 별도 티켓이고 파일도 겹치지 않는다

---

## 6. `-517` 과의 병렬 안전성

건드리는 파일이 하나도 겹치지 않는다.

| `-516` (이 티켓) | `-517` (인증) |
|---|---|
| `features/raffle-events/model/types.ts` | `features/auth/model/types.ts` |
| `features/raffle-events/lib/entryBlock.ts` | `app/api/client.ts` |
| `features/raffle-events/components/RaffleEntryPage.tsx` | `features/auth/api/authApi.ts` |
| `features/raffle-events/adapters/mockRaffleEventsAdapter.ts` | |

`client.ts` 를 `-517` 만 건드린다 — 응모는 `ApiError` 타입만 import 하고 `ERROR_MESSAGES` 는
쓰지 않기 때문이다.

---

## 7. 결정된 것 (2026-09-11, 사용자 확인)

1. **자동 재시도를 넣지 않는다.** `RAFFLE_ENTRY_IN_PROGRESS` 는 안내만 하고 사용자가 다시
   누른다. 자동 재시도는 실패 시 개입 지점을 없애고, 이 티켓이 고치는 것은 문구다.
2. **`api_convention.md` §9-3 은 고치지 않는다.** *"백엔드는 `TOKEN_EXPIRED` 를 보내지
   않는다"* 는 서술이 실제와 다르다는 것을 `-505` 검증에서 확인했지만(로그아웃된 토큰으로
   실제 수신), 이 티켓에서도 `-517` 에서도 손대지 않기로 했다. **알려진 드리프트로 남는다.**

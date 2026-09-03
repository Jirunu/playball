# [S15P21A503-235] 반영 대기 중인 이벤트 확인 화면 — 계획서

| | |
|---|---|
| 티켓 | [S15P21A503-235](https://ssafy.atlassian.net/browse/S15P21A503-235) `[FE] 반영 대기 중인 이벤트 확인 화면` |
| 상위 에픽 | [S15P21A503-5](https://ssafy.atlassian.net/browse/S15P21A503-5) `[DEV] 1.1 관리자가 예측 주제를 생성할 수 있다` |
| 브랜치 | `feature/S15P21A503-235-pending-events-view` (`develop` `a57b0ea` 기준) |
| 담당 | 임지영 (FE) |
| 포인트 | 3 · Medium |

**완료 기준 (티켓 원문)**

- 관리자가 대기 중인 생성 건과 경과 시간을 볼 수 있다
- 오래 대기 중인 건이 실패 가능성으로 구분되어 보인다

---

## 1. 왜 이 작업이 필요한가

이벤트 생성은 체인 트랜잭션이다. 백엔드는 `await tx.wait()` 를 부르지 않고 **즉시 응답한다**
(`S15P21A503-153` §4-5). 목록 반영은 인덱서가 로그를 읽어 대기 줄과 결합하는 시점이고,
로컬은 수 초, 테스트넷은 최소 1분이 걸린다.

문제는 그다음이다. **반영이 계속 안 되면 그것은 트랜잭션 실패 신호인데, 지금 관리자가
알아챌 방법이 없다.** "만들었는데 아직 안 올라왔다" 와 "실패했다" 가 화면에서 구분되지 않는다.

생성 응답이 `{ chainId, txHash, nonce }` 뿐이고 `eventId` 가 없다는 점이 겹친다. 관리자가
목록을 아무리 새로고침해도 방금 만든 건이 어느 줄인지 특정할 수 없다.

그리고 실패는 **조용히** 일어난다. 생성 인덱서 핸들러는 이상 상황에 예외를 던지지 않는다 —
던지면 인덱서 트랜잭션이 롤백되고 커서가 안 움직여서 이벤트 하나가 인덱서 전체를 세우기
때문이다(`S15P21A503-178`). 그래서 아래가 전부 서버 로그의 `warn` 한 줄로만 남는다.

```
트랜잭션이 체인에서 실패했다   → 로그가 없어 짝이 안 온다
표시 메타가 바꿔치기됐다        → 해시 불일치로 건너뜀
선택지 개수가 로그와 다르다     → 건너뜀
인덱서가 멈춰 있다              → 아무 일도 일어나지 않는다
```

네 경우 모두 **대기 줄이 짝 없이 남는다.** 이 화면이 그것을 드러낸다.

---

## 2. 현재 상태

### 2-1. 백엔드 — 준비 완료 (착수 조건 해제됨)

티켓 본문의 선행 조건("별도 엔드포인트인지, 목록 응답에 pending 을 섞는지 확정 대기")이
2026-09-03 조은진 님 댓글로 풀렸다. **별도 엔드포인트로 확정**이고 이미 머지돼 있다.

```
GET /api/v1/admin/betting-events/pending?staleMinutes=<1~10080>
→ 200 { success: true, data: { items: StalePendingEvent[] } }
```

`be/src/modules/betting-events/admin-betting-events.controller.ts:115` 와
`betting-events.service.ts:269` 를 직접 읽어 확인한 것:

| 항목 | 확인 결과 |
|---|---|
| 응답 항목 | `metadataHash` · `title` · `category` · `startsAt` · `createdAt` · `chainId` · `txHash` |
| `chainId` · `txHash` | **`null` 일 수 있다.** 대기 줄이 전송보다 먼저 들어가므로, 그 사이 서버가 죽었거나 전송이 실패해 해시를 받지 못한 경우 |
| 정렬 | `createdAt` 오름차순 (오래된 순) |
| 페이지네이션 | **없다.** `{ items }` 뿐 — 정상 운영이면 비어 있어야 하는 목록이라 길어지는 것 자체가 이상 신호라는 판단 |
| 필터 | `createdAt < now - staleMinutes`, 그중 `betting_events` 에 `metadataHash` 짝이 없는 것만 |
| `staleMinutes` | 기본 10, 범위 **1~10080**. 범위 밖은 400 |
| 인가 | `@UseGuards(AdminGuard)` — **관리자 토큰 필요** (401 / 403) |

목록 응답에 pending 을 섞는 안은 백엔드가 접었다. 이유 두 개가 우리 코드와 맞다.

1. `pending_event_metadata` 에 `closesAt`·`minBet`·`maxBet` 컬럼이 없다 (생성 시 체인에만 보내고 저장하지 않는다)
2. 상태 4종에 없는 값을 넣으면 `adminBettingEventsApi.ts` 의 `isStatus` → `parseBettingEvent` 가
   `TypeError` 를 던져 **목록이 통째로 안 뜬다**

### 2-2. 프론트 — 없다

`features/betting-events/` 에 pending 관련 코드가 하나도 없다.

```
adapters/bettingEventsAdapter.ts   getAll · create 만
api/adminBettingEventsApi.ts       목록 · 생성 파서만
model/types.ts                     BettingEvent · BettingEventPage 만
components/                        AdminEventList · AdminEventCreate · 카드 2종
app/routePaths.ts                  adminEvents · adminEventCreate 만
```

인증 배선은 그대로 쓴다 — `app/api/client.ts:65` 가 이미 `Authorization: Bearer` 를 붙이고,
`AdminRouteGuard` 가 로그인 + `role === 'ADMIN'` 을 검사한다.

디자인 토큰은 `-274` 로 `develop` 에 들어와 있다. 이 화면에 필요한 것이 다 있다.

```
--color-pending  --color-pending-bg     반영 대기
--color-failed   --color-failed-bg      실패 가능
--color-n-*      --text-body-sm  --text-metric-sm
```

### 2-3. 다른 사람 작업과의 충돌 — 확인함

에픽 1.1 아래 이현우 님 task 6개를 대조했다.

| 키 | 상태 | 건드리는 파일 | 이 티켓과 |
|---|---|---|---|
| `-276` | ✅ **머지됨** (`a57b0ea`) | `AdminEventList.tsx` · `AdminEventCreate.tsx` · `BettingEventCard.tsx` | 해소됨 |
| `-280` `-281` `-283` | 해야 할 일 | `AdminEventCreate.tsx` | 무관 |
| `-282` | 해야 할 일 | `AdminEventCreate.tsx` · `model/types.ts`(`EVENT_CATEGORIES`) | 🟡 아래 참조 |
| `-284` | 해야 할 일 | 문서 | 🟡 아래 참조 |

계획서를 처음 쓴 시점에는 `-276` 이 진행 중이라 `AdminEventList.tsx` 를 피하도록 설계했다.
그 브랜치가 `a57b0ea` 로 머지되어 **제약이 사라졌다.** 진입 링크를 원래 의도한 자리
(목록 화면 상단)에 둘 수 있다 — §7 열린 질문 1번 참조.

`AdminEventList.tsx` 에서 건드리는 것은 **링크 한 줄뿐**이다. `-276` 이 방금 적용한 토큰을
그대로 따르고 그 외 줄은 손대지 않는다. 남은 `-280`~`-283` 은 모두 `AdminEventCreate.tsx`
전용이라 이 한 줄과 겹치지 않는다.

`-282`(종목 야구 고정)와 어긋나지 않도록 **pending 화면에 `category` 를 표시하지 않는다.**
KBO 한 종목뿐이라 정보량이 0이고, `-282` 가 표기를 바꿀 때 두 화면이 어긋날 자리를 만들지 않는다.

`-284`(생성 흐름 수동 검증 기록)는 순서 문제다 — 아래 §7 열린 질문 3번.

---

## 3. 무엇을 할 것인가

### 3-1. 화면 정책 — 두 완료 기준을 한 화면으로

완료 기준 두 줄이 서로 다른 것을 요구하는데 엔드포인트는 한쪽만 준다.

- "**대기 중인** 생성 건과 경과 시간" → 방금 만든 것까지 보여야 한다
- "**오래** 대기 중인 건이 실패 가능성으로 구분" → 오래된 것만 강조해야 한다

`staleMinutes` 최솟값이 1이라 서버 필터로는 둘을 동시에 못 만든다. 그래서 **조회는 하한값으로
넓게 받고 등급은 화면에서 나눈다.**

```
staleMinutes=1 로 요청  ─→  경과 10분 미만  →  "반영 대기"   (pending 토큰, 노랑)
                            경과 10분 이상  →  "실패 가능"   (failed 토큰, 빨강)
```

10분은 백엔드 기본값 `DEFAULT_STALE_MINUTES = 10` 을 그대로 쓴다. 그 값의 근거가
"인덱서 폴링 주기와 확정 블록 대기(기본 5블록)를 넉넉히 넘긴 값" 이라 프론트가 따로 정할 이유가 없다.

⚠️ **남는 구멍: 생성 후 1분 미만인 건은 어디에도 안 보인다.** 서버가 안 주기 때문이다.
화면에 그 사실을 한 줄로 적는다("생성 후 1분 이내인 건은 아직 나타나지 않습니다"). 완료 기준
첫 줄을 완전히 못 채우는 부분이므로 결과 문서에도 남긴다.

### 3-2. 파일별 작업

**새로 만드는 것**

| 파일 | 내용 |
|---|---|
| `fe/src/features/betting-events/lib/pendingElapsed.ts` | 순수함수. 경과 분 계산 · 등급 판정 · 표시 문자열 |
| `fe/src/features/betting-events/components/AdminPendingEventList.tsx` | `/admin/events/pending` 화면 |

`lib/` 은 `features/auth/lib/` 과 같은 자리다. 아무것도 import 하지 않는 순수함수만 둔다.

```ts
export function elapsedMinutes(createdAt: string, now: Date): number
export function pendingSeverity(minutes: number): 'waiting' | 'suspect'
export function formatElapsed(minutes: number): string   // "3분" · "1시간 20분" · "2일 3시간"
```

**고치는 것**

| 파일 | 변경 |
|---|---|
| `model/types.ts` | `StalePendingEvent` 타입 추가 |
| `api/adminBettingEventsApi.ts` | `parseStalePendingEvents` · `getStalePendingBettingEvents` 추가 |
| `adapters/bettingEventsAdapter.ts` | 인터페이스에 `getStalePending` 추가 |
| `adapters/httpBettingEventsAdapter.ts` | 위임 |
| `adapters/mockBettingEventsAdapter.ts` | 목업 4건 + **같은 파서 경유** |
| `index.ts` | `AdminPendingEventList` · `StalePendingEvent` export |
| `app/routePaths.ts` | `adminEventsPending: '/admin/events/pending'` |
| `app/routes.tsx` | 라우트 한 줄 |
| `components/AdminEventList.tsx` | **진입 링크 한 줄.** `-276` 이 적용한 토큰을 따르고 그 외는 손대지 않는다 |

### 3-3. 응답 타입

```ts
export type StalePendingEvent = {
  /** 대기 줄의 결합 키이자 온체인 커밋 해시. 목록의 이벤트와 대조할 수 있는 유일한 값. */
  metadataHash: string
  title: string
  /** 경기 시작 시각. */
  startsAt: string
  /** 대기 줄이 만들어진 시각. 경과 시간을 이 값으로 잰다. */
  createdAt: string
  chainId: number | null
  txHash: string | null
}
```

`category` 는 **파싱하지 않는다.** 화면에 쓰지 않기로 했고(§2-3), 쓰지 않는 필드를 검증하면
백엔드가 그 필드를 빼는 날 화면이 안 뜬다. 이 판단을 주석으로 남긴다.

`chainId`·`txHash` 는 `null` 을 **생략하지 않는다.** "기록되지 않음" 과 "필드가 없음" 이 화면에서
다르게 보여야 한다 (백엔드 DTO 주석과 같은 이유).

### 3-4. 조회

```ts
// 하한값으로 요청한다. 등급은 화면이 경과 시간으로 나눈다(§3-1).
// 서버 기본값 10 으로 요청하면 완료 기준의 "대기 중인 건" 이 10분간 안 보인다.
const STALE_MINUTES = 1
```

`AbortSignal` 을 받는다 — 조회이므로 (코딩 규칙 9).

### 3-5. 화면 구성

```
반영 대기 중인 이벤트                                        [ 새로고침 ]
체인에 보냈지만 목록에 아직 올라오지 않은 건입니다.
생성 후 1분 이내인 건은 아직 나타나지 않습니다.

+----------------------------------------------------------+
| [실패 가능]  두산 베어스 vs LG 트윈스              2일 3시간 |
| 경기 시작 2026-09-05 18:30                                |
| 0x9f3c...a12b  ·  Sepolia 링크                            |
+----------------------------------------------------------+
| [반영 대기]  삼성 라이온즈 vs KIA 타이거즈               4분 |
| 경기 시작 2026-09-06 18:30                                |
| 0x7a1b...04ce  ·  로컬 체인 (31337)                       |
+----------------------------------------------------------+
| [실패 가능]  롯데 자이언츠 vs 한화 이글스           1시간 12분 |
| 경기 시작 2026-09-07 18:30                                |
| ⚠ 트랜잭션 해시가 기록되지 않았습니다 —                     |
|   전송 전에 서버가 멈췄거나 전송 자체가 실패했습니다.        |
+----------------------------------------------------------+
```

- **빈 상태가 정상이다.** "대기 중인 건이 없습니다. 생성 요청이 모두 목록에 반영되었습니다." —
  경고처럼 보이지 않게 중립 토큰으로 그린다
- 경과 시간은 `text-metric-sm tabular-nums` — 이 화면에서 관리자가 제일 먼저 보는 값이다
- `txHash` 는 앞 6 · 뒤 4 로 축약해 표시한다. 전체 문자열은 `title` 속성에 둔다
- **익스플로러 링크는 `chainId === 11155111`(Sepolia) 에만 붙인다.** 로컬(31337)은 익스플로러가
  없어 링크가 죽는다. 그 경우 "로컬 체인 (31337)" 텍스트만 둔다. 모르는 `chainId` 는 번호만 표시
- `txHash === null` 은 배지가 아니라 **문장으로** 사유를 적는다. 원인이 다르고(전송 자체가 실패)
  관리자가 할 일도 다르다(체인에 물어볼 대상이 없다)
- 새로고침은 **수동 버튼**. 자동 폴링을 넣지 않는다 (§6)
- 로딩·오류 블록은 `AdminEventList` 와 **같은 모양**을 쓴다. `-281` 이 "목록 화면의 오류 블록과
  모양을 맞춘다" 를 지침으로 삼고 있어, 새 모양을 만들면 그쪽 참조 대상이 흔들린다

### 3-6. 목업 데이터

실제 응답 모양을 그대로 흉내 낸다. 네 경우를 다 둔다.

```
① 경과 10분 미만                → "반영 대기" 등급 확인
② 경과 10분 이상 + txHash 있음  → "실패 가능" + Sepolia 링크 확인
③ txHash · chainId 가 null      → 문장 분기 확인
④ chainId 31337                 → 링크 없이 텍스트만 확인
```

`createdAt` 은 고정 문자열이 아니라 **호출 시점 기준 상대값**으로 만든다. 고정하면 며칠 뒤
전부 "실패 가능" 으로 굳어 ① 을 눈으로 확인할 수 없다.

목업도 `parseStalePendingEvents` 를 거친다 (코딩 규칙 3). 우회하면 연동 시점에 검증 안 된 채로 붙는다.

---

## 4. 검증

| 단계 | 확인 방법 |
|---|---|
| 타입 | `pnpm --filter fe typecheck` — MR 직전 1회 |
| 린트 | `pnpm --filter fe lint` — MR 직전 1회 |
| 빌드 | `pnpm fe:build` — 라우팅을 건드리므로 돌린다 (`.claude/CLAUDE.md` 검증 절) |
| 목업 4경우 | `pnpm fe:dev` → `/admin/events/pending` 에서 ①~④ 가 §3-5 대로 그려지는지 |
| 빈 상태 | 목업을 빈 배열로 바꿔 "정상" 문구가 경고처럼 보이지 않는지 |
| 오류 경로 | 목업이 `ApiError` 를 던지게 해 오류 블록 + 오류 번호 + 다시 시도가 목록 화면과 같은 모양인지 |
| 등급 경계 | 경과 9분 / 10분 / 11분에서 배지가 바뀌는지 (순수함수라 값만 바꿔 확인) |
| 반응형 | 375px 에서 축약 해시와 경과 시간이 넘치지 않는지 |
| 인가 | 비관리자 계정으로 접근 시 `AdminRouteGuard` 문구가 뜨는지 |
| 파일 충돌 | `git diff --name-only develop` 에 `AdminEventList.tsx` 가 **없는지** |

FE 전용 테스트 스크립트가 없어 단위 테스트는 두지 않는다 (팀 합의 없이 테스트 프레임워크를
추가하지 않는다). 순수함수 경계 확인은 화면에서 값 바꿔 눈으로 한다.

---

## 5. 커밋 계획 (예정)

```
feat: [S15P21A503-235] 반영 대기 이벤트 조회 어댑터와 경과 시간 판정 추가
feat: [S15P21A503-235] 반영 대기 이벤트 확인 화면과 라우트 추가
docs: [S15P21A503-235] 계획서·결과 문서 추가
```

실제 커밋은 **허락을 받은 뒤** 한다. `git add` 는 경로를 개별 지정한다.

---

## 6. 하지 않을 것

- **`AdminEventList.tsx` 의 링크 한 줄을 넘는 수정** — 목록 화면의 동작·레이아웃은 이 티켓 범위가 아니다
- `category` 표시 — `-282` 와 어긋날 자리를 만들지 않는다
- 자동 폴링 · SSE · WebSocket — 비어 있는 게 정상인 화면이라 주기 조회가 아깝다. 수동 새로고침으로 시작한다
- `staleMinutes` 를 화면에서 조절하는 입력 — 등급을 화면이 나누므로 필요 없다. 요청받지 않은 설정 옵션을 만들지 않는다
- 재시도 · 대기 줄 삭제 액션 — 백엔드에 그런 엔드포인트가 없다. 있다고 가정해 버튼을 두지 않는다
- 목록 화면과의 대조(`metadataHash` 로 짝 찾기) — pending 목록에 있다는 것 자체가 "짝이 없다" 는 뜻이라 대조할 것이 없다
- 로컬 체인(31337)에 익스플로러 링크 — 죽은 링크가 된다
- 페이지네이션 — 백엔드가 의도적으로 두지 않았다
- 테스트 프레임워크 도입

---

## 7. 열린 질문

**1. 이 화면에 어떻게 들어가는가** — ✅ **해결됨 (2026-09-03)**

`-276` 이 `a57b0ea` 로 머지되어 원래 의도한 자리를 쓸 수 있게 됐다. 세 안 중 (b)를 택한다.

- **`AdminEventList.tsx` 상단 헤더에 링크 한 줄**을 둔다 — 기존 "이벤트 생성" 버튼 옆
- `Admin.tsx` 에 관리자 내비게이션을 새로 도입하지 않는다. 화면 3개를 위해 내비 계층을
  만드는 것은 지금 필요한 것보다 크고, 목록 화면의 "이벤트 생성" 버튼과 역할이 겹친다
- 링크는 **보조 스타일**로 둔다. 주 동작은 이벤트 생성이고, 이 화면은 이상 상황을 보러
  가는 곳이다. 평상시 비어 있는 화면으로 시선을 끌 이유가 없다

**2. "실패 가능" 등급 임계 10분을 그대로 쓸 것인가**

백엔드 `DEFAULT_STALE_MINUTES = 10` 을 따르는 것이 §3-1 안이다. 다만 로컬 개발에서는 수 초면
반영되므로 10분이 너무 관대해 "실패 가능" 이 늦게 뜬다. 로컬만 짧게 두는 분기는 만들지 않을
생각인데(환경별 상수가 프론트에 생기면 조용히 어긋난다), 그대로 갈지 확인이 필요하다.

**3. `-284`(생성 흐름 수동 검증 기록)와의 순서**

`-284` 검증 범위에 "만들었는데 목록에 안 뜬다" 경로가 들어가면 이 화면이 검증 대상이 된다.
`-235` 를 `-284` 보다 먼저 끝내거나, `-284` 범위에서 이 화면을 뺀다고 현우님과 합의해야 한다.
**어느 쪽이든 현우님에게 알려야 한다.**

# [S15P21A503-235] 반영 대기 중인 이벤트 확인 화면 — 결과

| | |
|---|---|
| 티켓 | [S15P21A503-235](https://ssafy.atlassian.net/browse/S15P21A503-235) `[FE] 반영 대기 중인 이벤트 확인 화면` |
| 계획서 | [`docs/plan/frontend/S15P21A503-235-pending-events-view.md`](../../plan/frontend/S15P21A503-235-pending-events-view.md) |
| 브랜치 | `feature/S15P21A503-235-pending-events-view` (`develop` `a57b0ea` 기준) |
| 담당 | 임지영 (FE) |

**한 줄 결과** — 관리자가 `/admin/events/pending` 에서 목록에 반영되지 않은 생성 건과 경과
시간을 보고, 10분이 넘은 건을 "실패 가능" 으로 구분해서 볼 수 있다.

---

## 0. 개념 정리 — 이 문서에 계속 나오는 것

처음 보는 사람이 걸릴 지점부터 잡는다.

### 이벤트 생성이 즉시 끝나지 않는다

관리자가 이벤트를 만들면 백엔드는 **체인에 트랜잭션을 던지고 결과를 기다리지 않는다**
(`await tx.wait()` 를 부르지 않기로 `S15P21A503-153` 이 정했다). 기다리면 관리자가 최대
1분씩 화면 앞에서 멈춘다.

```
관리자 생성 요청
  → BE: 표시용 메타를 "대기소" 에 저장 + 체인에 전송  → 즉시 201 응답 { chainId, txHash, nonce }
  → (수 초 ~ 1분 이상)
  → 인덱서: 체인 로그를 읽어 대기소의 메타와 결합  → 그때 목록에 나타난다
```

용어 두 개만 기억하면 된다.

| 용어 | 실체 | 뜻 |
|---|---|---|
| **대기소 / 대기 줄** | `pending_event_metadata` 테이블의 행 | 체인에 보낸 이벤트의 표시용 정보. 결합 전까지 여기만 있다 |
| **결합** | 인덱서가 로그의 `metadataHash` 로 대기 줄을 찾아 `betting_events` 에 넣는 것 | 이게 끝나야 목록에 보인다 |

### 실패가 조용히 일어난다

생성 인덱서 핸들러는 이상 상황에 **예외를 던지지 않는다.** 던지면 인덱서 트랜잭션이 롤백되고
커서가 안 움직여서 **이벤트 하나가 인덱서 전체를 세운다**(`S15P21A503-178`). 그래서 아래가
전부 서버 로그의 `warn` 한 줄로만 남는다.

```
트랜잭션이 체인에서 실패했다   → 로그가 안 와서 결합이 안 된다
표시 메타가 바꿔치기됐다        → 해시 불일치로 건너뛴다
선택지 개수가 로그와 다르다     → 건너뛴다
인덱서가 멈춰 있다              → 아무 일도 일어나지 않는다
```

네 경우 모두 결과가 같다 — **대기 줄이 짝 없이 남는다.** 이 화면이 그것을 드러낸다.
그래서 **정상 운영이면 이 화면은 비어 있어야 한다.**

### 왜 목록 화면으로는 안 되는가

생성 응답에 이벤트 번호(`eventId`)가 없다. 번호는 채굴 시점에 정해지고 API 는 그때까지
기다리지 않기 때문이다. 그래서 관리자가 목록을 아무리 새로고침해도 **방금 만든 건이 어느
줄인지 특정할 수 없다.** "아직 안 올라왔다" 와 "실패했다" 가 목록에서 구분되지 않는다.

---

## 1. 구조 — 무엇이 어디에 생겼는가

```
fe/src/
├─ app/
│  ├─ routePaths.ts                     [수정] adminEventsPending 추가
│  └─ routes.tsx                        [수정] /admin/events/pending 라우트 1줄
└─ features/
   ├─ betting-events/
   │  ├─ model/types.ts                 [수정] StalePendingEvent 타입
   │  ├─ api/adminBettingEventsApi.ts    [수정] 파서 + 조회 함수 + STALE_MINUTES
   │  ├─ adapters/
   │  │  ├─ bettingEventsAdapter.ts     [수정] 인터페이스에 getStalePending
   │  │  ├─ httpBettingEventsAdapter.ts [수정] 위임
   │  │  └─ mockBettingEventsAdapter.ts [수정] 목업 4건
   │  ├─ lib/pendingElapsed.ts          [신규] 순수함수 — 경과 시간·등급
   │  ├─ components/
   │  │  ├─ AdminPendingEventList.tsx   [신규] 화면
   │  │  └─ AdminEventList.tsx          [수정] 진입 링크 1줄
   │  └─ index.ts                       [수정] export 2개
   └─ wallet/
      ├─ model/networks.ts              [수정] describeChain 추가
      └─ index.ts                       [수정] export
```

데이터가 흐르는 방향은 기존 규칙 그대로다. 화면은 `fetch` 를 모른다.

```
AdminPendingEventList
      │  (어댑터 싱글턴만 호출한다)
      ▼
adminBettingEventsAdapter ──env──▶ Http… / Mock…      두 어댑터가 같은 파서를 거친다
      │
      ▼
adminBettingEventsApi  ─── apiRequest ───▶  GET /api/v1/admin/betting-events/pending
      │
      └─ parseStalePendingEvents  (응답 런타임 검증)

AdminPendingEventList ──▶ lib/pendingElapsed   (경과 분 · 등급 · 표시 문자열)
                      ──▶ features/wallet  describeChain  (체인 이름 · 익스플로러 URL)
```

### 화면이 만드는 구분

| 조건 | 배지 | 트랜잭션 줄 |
|---|---|---|
| 경과 10분 미만 | **반영 대기** (`pending` 토큰, 노랑) | 해시 축약 + 체인 |
| 경과 10분 이상 | **실패 가능** (`failed` 토큰, 빨강) | 해시 축약 + 체인 |
| `createdAt` 을 읽을 수 없음 | **실패 가능** | — (경과 시간은 `확인 필요`) |
| `txHash` 가 `null` | 경과 시간에 따름 | **문장으로 사유** — 물어볼 대상이 없다 |
| 체인에 익스플로러 없음(로컬) | — | 링크 대신 `Hardhat Local (익스플로러 없음)` |

---

## 2. 코드 — 무엇을 왜 그렇게 썼는가

### 2-1. `lib/pendingElapsed.ts` — 등급을 화면이 나누는 이유

서버는 `staleMinutes` 보다 오래된 건만 준다. 이 값 하나로는 완료 기준 두 줄을 동시에 못 채운다.

- 기본값 `10` 으로 요청 → 방금 만든 건이 10분간 **어느 화면에도 없다** (목록엔 결합 전이라 없고, 이 목록엔 아직 안 오래돼서 없다)
- 하한 `1` 로 요청 → 정상 대기와 실패 의심이 **한 덩어리로** 온다

그래서 **조회는 `1` 로 넓게 받고 구분은 화면에서 한다.** 임계값은 백엔드
`DEFAULT_STALE_MINUTES = 10` 을 그대로 쓴다. 그쪽 근거가 "인덱서 폴링 주기와 확정 블록
대기를 넉넉히 넘긴 값" 이라 프론트가 따로 정할 이유가 없다.

```ts
export const SUSPECT_MINUTES = 10

export function elapsedMinutes(createdAt: string, now: Date): number | null
export function pendingSeverity(minutes: number | null): 'waiting' | 'suspect'
export function formatElapsed(minutes: number | null): string
```

세 함수가 `null` 을 받아들이는 이유 — **읽을 수 없는 `createdAt` 을 `0` 으로 떨어뜨리지
않는다.** 0 으로 두면 값이 깨진 행이 "방금 만들어진 정상 건" 으로 보인다. `null` 은
`suspect` 로 판정하고 표시는 `확인 필요` 다. 값이 깨진 것 자체가 이상 신호다.

미래 시각(서버·브라우저 시계 차이)은 `0` 으로 맞춘다. 음수 경과 시간을 그릴 이유가 없다.

이 파일은 아무것도 import 하지 않는다.

### 2-2. `api/adminBettingEventsApi.ts`

```ts
const STALE_MINUTES = 1
```

상수를 api 레이어에 둔 이유는 이것이 **조회 조건**이기 때문이다. 판정 임계(10분)는 화면
정책이라 `lib/pendingElapsed.ts` 에 있다. 둘은 다른 결정이다.

`page`·`size` 를 보내지 않는다. 백엔드가 이 목록에 페이지네이션을 두지 않았다 — 비어 있어야
하는 목록이라 길어지는 것 자체가 이상 신호라는 판단이다.

파서는 `chainId` 만 `number` 로, 나머지는 문자열로 검증한다. `chainId`·`txHash` 는
`null` 을 허용하되 **생략하지 않는다** — "기록되지 않음" 과 "필드가 없음" 이 화면에서
다르게 보여야 한다.

**`category` 는 파싱하지 않는다.** 서버는 보내지만 화면에 쓰지 않는다. 종목이 KBO 하나뿐이라
정보량이 없고(`S15P21A503-282` 가 생성 폼의 종목을 야구 고정 표시로 바꾸는 중이다),
**쓰지 않는 필드를 검증하면 서버가 그 필드를 빼는 날 화면이 안 뜬다.**

### 2-3. 어댑터

인터페이스에 조회 조건 파라미터를 두지 않았다.

```ts
getStalePending(signal?: AbortSignal): Promise<StalePendingEvent[]>
```

임계값은 화면 정책이고 서버에는 하한값으로 고정 요청한다. 지금 소비자가 하나뿐인데
파라미터를 열어 두면 쓰이지 않는 유연성이 된다.

목업은 **같은 파서를 거친다.** 우회하면 연동 시점에 검증 안 된 채로 붙는다.

목업의 `createdAt` 은 고정 문자열이 아니라 **호출 시점 기준 상대값**이다. 고정하면 며칠 뒤
네 건이 전부 "실패 가능" 으로 굳어서 "반영 대기" 등급을 눈으로 확인할 수 없다.

### 2-4. `features/wallet` 의 `describeChain`

체인 이름과 익스플로러 URL 은 이미 `features/wallet/model/networks.ts` 의 `KNOWN_CHAINS` 에
있었다. 다만 밖으로 노출된 것은 `targetChain`(지금 연결해야 하는 체인) 하나뿐이었다.

이 화면에는 **기록에 남은 체인**이 필요하다. 개발 중 로컬과 Sepolia 를 오가면 지난 대기 줄에
다른 `chainId` 가 섞이는데 그것도 읽을 수 있어야 한다. 그래서 조회 함수만 추가했다.

```ts
export function describeChain(chainId: number): ChainMeta | null
```

> ⚠️ **계획서에 없던 변경이다.** 계획서는 화면이 `chainId` 를 직접 매핑하는 것으로 적혀
> 있었다. 그렇게 하면 체인 지식이 두 곳에 생겨서, 체인이 늘 때 한쪽만 고치는 사고가 난다.
> 기존 지식을 재사용하는 쪽으로 바꿨고 `features/wallet` 은 다른 사람 영역이 아니다.

### 2-5. `components/AdminPendingEventList.tsx`

**기준 시각을 목록과 한 상태로 묶었다.**

```ts
const [result, setResult] = useState<{ items: StalePendingEvent[]; fetchedAt: Date } | null>(null)
```

경과 시간은 목록과 **같은 조회에서 나온 값**이어야 한다. 렌더마다 `new Date()` 로 재면
새로고침하지 않았는데 숫자가 흐르고, 보이는 값이 어느 시점 기준인지 알 수 없게 된다.
그래서 조회 시점에 고정하고 화면에 `… 기준` 으로 함께 적는다.

**빈 상태를 경고가 아니라 안심 문구로 그렸다.** 이 화면은 비어 있는 것이 정상이다.

```
대기 중인 건이 없습니다.
생성 요청이 모두 목록에 반영되었습니다.
```

점선 테두리(목록 화면의 "조건에 맞는 이벤트가 없습니다")를 쓰지 않고 실선 중립 카드로 뒀다.
점선은 "뭔가 빠졌다" 로 읽힌다.

**로딩·오류 블록은 목록 화면과 같은 모양이다.** `S15P21A503-281`(생성 실패 재시도)이
"목록 화면의 오류 블록과 모양을 맞춘다" 를 지침으로 삼고 있어서, 여기서 새 모양을 만들면
그쪽 참조 대상이 흔들린다.

**자동 폴링을 넣지 않았다.** 비어 있는 것이 정상인 화면에 주기 조회를 걸 이유가 없다.
수동 새로고침 버튼이다.

`txHash === null` 분기를 배지가 아니라 **문장**으로 둔 이유 — 관리자가 할 일이 다르다.
해시가 있으면 체인에 물어 "아직 채굴 중인지 · 체인에서 실패했는지 · 인덱서가 멈춘 것인지"
를 가를 수 있다. 없으면 물어볼 대상 자체가 없다.

익스플로러 링크는 `explorerUrl` 이 있는 체인에만 붙는다. 로컬(31337)은 익스플로러가 없어서
링크를 만들면 죽은 링크가 된다.

### 2-6. 진입 링크 (`AdminEventList.tsx`)

목록 화면 헤더에 **보조 스타일**로 뒀다. 주 동작은 이벤트 생성이고, 이 화면은 생성한 건이
목록에 안 보일 때 찾아가는 자리다. 평상시 비어 있는 화면으로 시선을 끌 이유가 없다.

`Admin.tsx` 에 관리자 내비게이션을 새로 만들지 않았다. 화면 3개를 위해 내비 계층을 세우는
것은 지금 필요한 것보다 크고, 목록의 "이벤트 생성" 버튼과 역할이 겹친다.

좁은 화면에서 경과 시간 블록에 `ml-auto` 를 붙였다. 없으면 제목 길이에 따라 줄이 감길 때
카드마다 이 블록의 좌우 위치가 달라진다 (375px 실측으로 확인하고 고쳤다).

---

## 3. 검증 결과

### 3-1. 명령 (MR 직전 각 1회)

| 명령 | 결과 |
|---|---|
| `pnpm --filter fe typecheck` | ✅ 통과 (`tsc -b`, 출력 없음) |
| `pnpm --filter fe lint` | ✅ 통과 (`oxlint`, 경고 0) |
| `pnpm fe:build` | ✅ 통과 — 279 modules, `index-yGt2c_Bi.js` 350.88 kB (gzip 109.14 kB) |

`fe:build` 를 돌린 이유는 라우팅을 건드렸기 때문이다.

### 3-2. 화면 (목업 어댑터, 관리자 계정 로그인)

`VITE_BETTING_EVENTS_ADAPTER=mock`, `VITE_AUTH_ADAPTER=mock`, `VITE_CHAIN_ID=31337`.

| 확인 항목 | 결과 |
|---|---|
| 4분 경과 | ✅ `반영 대기` 배지 + `4분` |
| 2일 3시간 경과 + `txHash` 있음 | ✅ `실패 가능` + `Sepolia 에서 조회` 링크 |
| `chainId`·`txHash` 가 `null` | ✅ `실패 가능` + "트랜잭션 해시가 기록되지 않았습니다 — …" 문장 |
| `chainId` 31337 (로컬) | ✅ 링크 없이 `Hardhat Local (익스플로러 없음)` |
| 배지 토큰 실측 | ✅ `실패 가능` `#c0332b`/`#f7e7e6`, `반영 대기` `#8a5a00`/`#f1ebe0` |
| 빈 목록 | ✅ "대기 중인 건이 없습니다 / 생성 요청이 모두 목록에 반영되었습니다" |
| 오류 (`INTERNAL_ERROR` + `requestId`) | ✅ 목록 화면과 같은 오류 블록 + 오류 번호 + 다시 시도 |
| 목록 화면 진입 링크 | ✅ `반영 대기 확인` → `/admin/events/pending` |
| 375px | ✅ 축약 해시·경과 시간 넘침 없음 (`ml-auto` 로 정렬 어긋남 수정) |
| 비관리자 접근 | ✅ `AdminRouteGuard` 의 "관리자만 접근할 수 있습니다" |
| 브라우저 콘솔 | ✅ 오류 없음 |

빈 목록과 오류 경로는 목업을 임시로 바꿔 확인한 뒤 **원복했다** (`git diff` 로 확인).

### 3-3. 순수함수 경계 (Vite 가 서빙하는 실제 모듈을 직접 호출)

```
0분전    → elapsed=0     waiting  "1분 미만"
1분전    → elapsed=1     waiting  "1분"
9분전    → elapsed=9     waiting  "9분"        ← 경계 바로 아래
10분전   → elapsed=10    suspect  "10분"       ← 경계
11분전   → elapsed=11    suspect  "11분"
60분전   → elapsed=60    suspect  "1시간"
61분전   → elapsed=61    suspect  "1시간 1분"
1439분전 → elapsed=1439  suspect  "23시간 59분"
1440분전 → elapsed=1440  suspect  "1일"
3060분전 → elapsed=3060  suspect  "2일 3시간"
깨진 값   → elapsed=null  suspect  "확인 필요"
미래(-5분)→ elapsed=0             "1분 미만"
```

FE 전용 테스트 스크립트가 없어 단위 테스트 파일은 두지 않았다 (팀 합의 없이 테스트
프레임워크를 추가하지 않는다).

### 3-4. 실행하지 못한 검증

- **실제 백엔드 연동 (`VITE_BETTING_EVENTS_ADAPTER=http`)** — 안 돌렸다. 파서가 BE
  `StalePendingEventsResponseDto` 를 코드로 대조해 만든 것이지만 실물 응답으로 확인하지
  않았다. 특히 `startsAt`·`createdAt` 의 오프셋 표기(BE 는 `toISOString()` 이라 `Z`)와
  `metadataHash` 대소문자는 실물에서만 드러난다
- **짝 없는 대기 줄을 실제로 만들어 보는 것** — 인덱서를 멈추거나 해시를 어긋나게 해야
  재현되는데 로컬 체인·인덱서를 띄우지 않았다
- **`pnpm test`** — 백엔드 테스트라 이 변경 범위가 아니다

---

## 4. 남은 위험 · 아직 안 끝난 것

### 4-1. 🟡 완료 기준 중 완전히 못 채운 것 — 생성 후 1분 미만

> 완료 기준: "관리자가 **대기 중인** 생성 건과 경과 시간을 볼 수 있다"

`staleMinutes` 하한이 1이라 **생성 후 1분 미만인 건은 서버가 주지 않는다.** 목록에도 없고
(결합 전) 이 화면에도 없다. 화면에 그 사실을 한 줄로 적어 두는 것으로 처리했다.

```
생성 후 1분 이내인 건은 아직 나타나지 않습니다.
```

로컬은 수 초면 결합되므로 이 구간이 실제로 문제되는 것은 테스트넷이다. 완전히 없애려면
백엔드가 `staleMinutes=0` 을 허용해야 한다. **필요해지면 백엔드에 요청할 항목이다.**

### 4-2. 🟡 임계 10분이 로컬에서는 관대하다

로컬은 수 초면 반영되는데 10분이 지나야 "실패 가능" 이 된다. 환경별로 다른 상수를 프론트에
두는 것은 일부러 하지 않았다 — 환경이 바뀔 때 조용히 어긋나는 쪽이 더 나쁘다.
`SUSPECT_MINUTES` 한 곳만 고치면 바뀐다.

### 4-3. `metadataHash` 를 화면에 보여주지 않는다

카드의 `key` 로만 쓴다. 관리자가 이 값으로 할 수 있는 일이 지금 없다 — 대기 줄을 지우거나
재시도하는 API 가 없다. 그런 API 가 생기면 표시와 함께 붙일 자리다.

### 4-4. 🔴 현우님께 알려야 하는 것 — `S15P21A503-284`

`-284`(관리자 생성 흐름 수동 검증 기록)의 검증 범위에 "만들었는데 목록에 안 뜬다" 경로가
들어가면 **이 화면이 검증 대상이 된다.** `-235` 가 먼저 끝났으니 `-284` 범위에 포함할지
현우님이 결정하면 된다. 이 티켓에서 그쪽 문서를 건드리지 않았다.

`-280`~`-283` 은 모두 `AdminEventCreate.tsx` 전용이라 이 변경과 겹치지 않는다.
`AdminEventList.tsx` 에서 건드린 것은 진입 링크 한 줄이다.

### 4-5. 백엔드에 확인이 필요한 것

- `startsAt`·`createdAt` 을 `Z` 로 주는지 오프셋으로 주는지 (파서는 둘 다 받지만 표시는
  `Intl` 이 브라우저 시간대로 바꾼다 — 의도한 동작이다)
- `chainId` 만 있고 `txHash` 가 `null` 인 조합이 실제로 생기는지. 지금 화면은
  `txHash === null` 을 먼저 보고 체인 정보를 버린다. `-271` 기준으로는 둘이 같이 기록되므로
  문제되지 않지만 타입은 독립적으로 허용한다

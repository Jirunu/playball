# [S15P21A503-38] 이벤트 생성 폼과 입력값 검증 — 결과 문서

> 이 문서는 **이 프로젝트를 처음 보는 사람**이 읽을 수 있게 썼습니다.
> §0에서 용어를 잡고 → §1에서 무엇이 어디에 생겼는지 보고 → §2부터 코드를 봅니다.

- **티켓**: [S15P21A503-38](https://ssafy.atlassian.net/browse/S15P21A503-38) — `[FE] 이벤트 생성 폼 화면 구현`
- **브랜치**: `feature/S15P21A503-38-admin-event-create-form`
- **계획 문서**: [plan/frontend/S15P21A503-38-admin-event-create-form.md](../../plan/frontend/S15P21A503-38-admin-event-create-form.md)
- **흡수한 티켓**: [S15P21A503-39](https://ssafy.atlassian.net/browse/S15P21A503-39) 입력값 검증
- **결과**: 파일 6건 수정. **Slice 1-1(이벤트 생성)이 처음으로 실제 동작한다**

---

## §0. 먼저 알아야 할 개념 4개

### 0-1. 이 화면이 만드는 것은 DB 행이 아니라 블록체인 트랜잭션이다

관리자가 `이벤트 생성` 을 누르면 이런 일이 벌어진다.

```
관리자 → 프론트 → 백엔드 → 블록체인
                     │
                     └─ 트랜잭션만 던지고 결과를 기다리지 않는다
                        (기다리면 관리자가 최대 1분 멈춰 있게 된다)

             인덱서가 나중에 체인을 읽어 목록 테이블에 줄을 만든다
```

**프론트는 트랜잭션을 직접 보내지 않는다.** 지갑 서명도 필요 없다. `POST` 한 번이면 끝이고
백엔드가 관리자 키로 대신 보낸다.

### 0-2. 그래서 응답에 이벤트 번호가 없다

```
{ chainId, txHash, nonce }
```

목록 테이블의 번호는 인덱서가 줄을 만들 때 생기므로 `POST` 시점에 아직 없다.
화면이 보여줄 수 있는 것은 **트랜잭션 해시**뿐이다.

**생성 직후 목록에 없는 것이 정상이다.** 로컬은 수 초, 테스트넷은 최소 1분 걸린다.

### 0-3. 시간이 세 개 나온다

| 값 | 뜻 | 순서 |
|---|---|---|
| `closesAt` | 참가 마감 (온체인) | 먼저 |
| `startsAt` | **경기 시작** | 나중 |

베팅은 경기가 시작하기 전에 닫히므로 **`closesAt` 이 `startsAt` 보다 앞**이다.
옛 폼은 `eventDate`(경기 날짜)와 `closeTime` 만 받았고 순서 관계를 검사하지 않았다.

⚠️ `startsAt` 은 **생성 후 변경할 수 없다.** 제목·선택지와 함께 메타데이터 해시에 들어가고,
그 해시가 체인에 커밋돼 인덱서가 나중에 대조한다. 바꾸면 검증에 걸린다.

### 0-4. 정의되지 않은 필드는 400 이다

백엔드는 요청 바디에 모르는 필드가 있으면 **무시하지 않고 거절한다.**
그래서 "일단 보내두고 나중에 정리" 가 통하지 않는다.

---

## §1. 구조 — 무엇이 어디에 생겼나

### 1-1. 파일 지도

```
fe/src/features/prediction-events/
├─ model/types.ts                          [수정]  요청·응답·폼 타입, 카테고리
├─ api/adminPredictionEventsApi.ts         [수정]  매퍼 · 파서 · 생성 호출
├─ adapters/
│  ├─ predictionEventsAdapter.ts           [수정]  포트에 create 추가
│  ├─ httpPredictionEventsAdapter.ts       [수정]
│  └─ mockPredictionEventsAdapter.ts       [수정]
├─ components/AdminEventCreate.tsx         [교체]  골격 17줄 → 폼 + 검증 + 완료 화면
└─ index.ts                                [수정]
```

### 1-2. 값이 흐르는 방향

```
PredictionEventForm          화면 입력 원본값 (teamA · teamB 포함)
        │
        │  toCreateRequest()      ← teamA · teamB 가 여기서 떨어진다
        ↓
CreatePredictionEventRequest  요청 바디 7개 필드
        │
        │  어댑터 (http | mock)
        ↓
CreatePredictionEventResponse  { chainId, txHash, nonce }
        ↑
   parseCreateResult()        ← 목업도 이 파서를 거친다
```

**폼 타입과 요청 타입이 다른 것이 이 티켓의 핵심 구조다.** 화면에는 있지만 서버로 가면 안 되는
값(팀 명)이 있어서, 매퍼가 그 경계 역할을 한다.

### 1-3. 이름은 아직 옛 이름이다

폴더·타입·API 경로가 전부 `prediction-events` 다. 백엔드 리소스명은 `betting-events` 로
확정됐지만 **리네이밍은 [`-233`](https://ssafy.atlassian.net/browse/S15P21A503-233) 범위**라
이 티켓에서는 건드리지 않았다. 두 티켓이 같은 파일을 건드리므로 순서대로 처리한다.

---

## §2. 코드 — 파일별로

### 2-1. `model/types.ts`

**요청 바디를 확정본으로 교체했다.**

```ts
export type CreatePredictionEventRequest = {
  title: string
  category: EventCategory
  labels: string[]     // 배열 순서가 온체인 optionIndex
  startsAt: string     // ISO 8601 (+09:00). 생성 후 변경 불가
  closesAt: string     // startsAt 보다 앞
  minBet: string       // 표시 단위 정수 문자열
  maxBet: string
}
```

**폼 타입은 따로 둔다.**

```ts
export type PredictionEventForm = {
  ...
  teamA: string   // 서버로 보내지 않는다
  teamB: string   // 서버로 보내지 않는다
  startsAtDate: string   // <input type="date"> 원본
  startsAtTime: string   // <input type="time"> 원본
  ...
}
```

날짜와 시각을 **따로 들고 있는 이유**는 `<input type="date">` 와 `<input type="time">` 이
각각 문자열을 주기 때문이다. 합치는 일은 매퍼가 한다.

**`category` 는 `'KBO'` 하나다.**

백엔드가 값 집합을 정한 적이 없다 — 스키마는 `VarChar(50)` 에 CHECK 제약이 없고, 공유
패키지에도 상수가 없으며, `category` 를 다루는 백엔드 코드도 아직 없다. 시드가 쓰는
`'KBO'` 를 따랐다.

옛 폼의 `SPORTS_TAGS`(`SOCCER`·`BASEBALL`…)는 버렸다. **층위가 달라 어긋나도 오류가 나지
않고 목록 필터만 조용히 안 맞는다.**

### 2-2. `api/adminPredictionEventsApi.ts`

#### 시각을 문자열로 잇는다

```ts
function toOffsetIso(date: string, time: string): string {
  return `${date}T${time}:00+09:00`
}
```

**`Date` 를 거쳐 `toISOString()` 하지 않는다.** 그러면 UTC 로 바뀌어 브라우저 타임존에 따라
값이 흔들린다 — 관리자가 넣은 시각과 서버가 받는 시각이 달라지는데 **오류가 나지 않는다.**

`<input type="time">` 은 `"HH:MM"` 을 주므로 초를 붙인다.

#### 매퍼가 경계다

```ts
export function toCreateRequest(form: PredictionEventForm): CreatePredictionEventRequest {
  return { title: form.title.trim(), category: form.category, ... }
}
```

`teamA` · `teamB` 를 **여기서 빼지 않고 화면에서 빼면** 실수하기 쉽다. 매퍼가 반환 객체를
직접 만들기 때문에 **새 필드를 넣지 않는 한 절대 새어 나가지 않는다.**

#### 생성은 `AbortSignal` 을 받지 않는다

조회는 받는다. 생성은 안 받는다 — `POST` 를 중간에 끊어도 **서버 생성이 취소되지 않아,
실제로 만들어진 이벤트를 사용자에게 못 알려주는 상태**가 된다.

### 2-3. `adapters/`

포트에 `create` 를 추가하고 http·mock 양쪽을 구현했다.

목업은 가짜 `txHash` 를 만들되 **같은 파서(`parseCreateResult`)를 거친다.** 우회하면
연동 시점에 검증이 안 된 채로 붙는다.

```ts
// ⚠️ 연동 시점에 지울 임시 코드. 실패 경로를 눈으로 확인하려고 둔다.
if (request.title.startsWith('ERROR')) {
  throw new ApiError('INVALID_REQUEST', 400, '이벤트를 생성하지 못했습니다.')
}
```

### 2-4. `components/AdminEventCreate.tsx`

#### 팀 명 자동 채움 — 손댄 칸은 덮지 않는다

```ts
const isUntouched = labels[index] === '' || labels[index] === previousSuggestion
if (isUntouched) labels[index] = value.trim() ? `${value.trim()} 승` : ''
```

**직전에 제안했던 값과 같을 때만** 덮어쓴다. 관리자가 `"무승부"` 같은 값을 넣어 뒀는데
팀 명을 고치다 날려버리면 안 된다.

#### 금액은 `bigint` 로 비교한다

```ts
BigInt(form.minBet.trim()) > BigInt(form.maxBet.trim())
```

`Number()` 로 바꾸면 큰 수에서 **조용히 값이 틀어진다.** 입력·상태·전송 전부 문자열이고,
비교가 필요한 순간에만 `bigint` 로 올린다.

#### 시각 비교는 문자열로 한다

```ts
const startsAt = `${form.startsAtDate}T${form.startsAtTime}`
const closesAt = `${form.closesAtDate}T${form.closesAtTime}`
if (... && closesAt >= startsAt) { ... }
```

형식이 같으면 **사전순이 곧 시간순**이다. `Date` 를 만들 이유가 없다.
**단 자릿수가 같아야 성립한다** — 아래 연도 자르기가 그것을 지켜준다.

#### `<input type="date">` 는 연도를 네 자리로 막지 않는다

HTML 명세가 275760년까지 허용해서 **`202699-09-09` 가 정상 입력값으로 들어온다.**
`max` 속성을 붙여도 브라우저는 막지 않고 `:invalid` 표시만 한다.

두 겹으로 막았다.

```ts
// 1. 입력 시점에 자른다
const clamped = clampYear(raw)
if (clamped !== raw) event.currentTarget.value = clamped

// 2. 제출 시점에 형식을 확인한다
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/
```

**DOM 값을 직접 되돌리는 줄이 핵심이다.** 이미 `2026-09-09` 인 상태에서 `9` 를 더 치면
자른 값이 직전 상태와 같아져 **React 가 DOM 을 다시 쓰지 않는다.** 그러면 입력창에 여섯
자리가 그대로 남는다.

#### 지난 시각으로는 만들 수 없다

이미 끝난 경기에 베팅을 받을 수 없고, 마감이 지난 이벤트는 만들자마자 닫혀 있다.

```ts
if (startsAtReady && startsAt <= now) errors.startsAtDate = '경기 시작은 현재 시각 이후여야 합니다.'
if (closesAtReady && closesAt <= now) errors.closesAtDate = '참가 마감은 현재 시각 이후여야 합니다.'
```

`now` 를 **인자로 받는다.** 시계를 함수 안에서 읽으면 같은 입력에 결과가 달라져 검증이
재현되지 않는다.

`now` 를 만들 때도 `toISOString()` 을 쓰지 않는다 — UTC 로 바뀌어 **자정 근처에서 날짜가
하루 어긋난다.** 입력값과 같은 형식으로 직접 조립한다.

달력에는 `min={today}` 를 붙여 지난 날짜를 고르기 어렵게 했다. **실제 방어는 검증이 하고
이건 안내다.**

#### 첫 오류 필드로 초점을 옮긴다

```ts
const firstInvalid = FIELD_ORDER.find((key) => nextErrors[key])
if (firstInvalid) {
  requestAnimationFrame(() => document.getElementById(`event-${firstInvalid}`)?.focus())
}
```

`FIELD_ORDER` 는 **화면 배치 순서와 같아야 한다.** 어긋나면 초점이 화면 아래로 건너뛴다
(§3-3 참고 — 실제로 어긋나 있었고 고쳤다).

#### 완료 화면 — 목록으로 보내지 않는다

`txHash` 와 반영 대기 안내를 보여주고, `이벤트 목록으로` · `새 이벤트 만들기` 두 버튼을 둔다.

**폴링하지 않는다.** 응답에 `eventId` 가 없어 목록을 폴링해도 방금 만든 것이 어느 줄인지
특정할 수 없다. 제목으로 맞추면 동명 이벤트에서 깨진다. 대기 상태를 제대로 보여주는 화면은
[`-235`](https://ssafy.atlassian.net/browse/S15P21A503-235) 가 별도로 다룬다.

---

## §3. 검증 결과

### 3-1. 정적 검사

| 명령 | 결과 |
|---|---|
| `pnpm --filter fe typecheck` | 통과 |
| `pnpm --filter fe lint` | 통과 (oxlint) |
| `pnpm fe:build` | 통과 (274.62 kB) |
| `npx prettier --write` | 적용 |

### 3-2. 요청 바디 — 이 티켓의 핵심

매퍼에 폼 값을 직접 넣어 확인했다.

```
입력: teamA='두산 베어스', teamB='LG 트윈스', title='  두산 베어스 vs LG 트윈스  ', minBet=' 100 '

출력: {
  title: "두산 베어스 vs LG 트윈스",     ← 공백 제거됨
  category: "KBO",
  labels: ["두산 베어스 승", "LG 트윈스 승"],
  startsAt: "2026-09-05T18:30:00+09:00",  ← +09:00
  closesAt: "2026-09-05T18:00:00+09:00",
  minBet: "100",
  maxBet: "10000"
}
```

| 확인 | 결과 |
|---|---|
| `teamA` · `teamB` · `defaultBetAmount` 없음 | ✅ |
| 필드가 **정확히 7개** | ✅ |
| `startsAt` · `closesAt` 에 `+09:00` | ✅ |
| 앞뒤 공백 제거 | ✅ |

### 3-3. 검증과 초점 이동 — **버그를 하나 찾아 고쳤다**

`FIELD_ORDER` 는 `startsAt` → `closesAt` 순인데 **폼은 참가 마감을 먼저 보여주고 있었다.**
순서가 어긋나 초점이 화면 아래로 건너뛰었고, 코드 주석("화면 배치 순서와 같다")도 사실과
달랐다.

**폼 순서를 `경기 시작` → `참가 마감` 으로 바꿨다.** 관리자는 경기 시각을 먼저 알고 그에 맞춰
마감을 정하므로 입력 순서로도 자연스럽다.

고친 뒤 초점이 화면 순서대로 내려간다.

| 상태 | 초점이 가는 곳 |
|---|---|
| 빈 폼 | `event-title` |
| 제목 채움 | `event-labels0` |
| 선택지 채움 | `event-startsAtDate` |
| 경기 시작 채움 | `event-closesAtDate` |
| 마감 채움 | `event-minBet` |

검증 규칙도 각각 정확한 문구를 냈다.

| 입력 | 문구 |
|---|---|
| 마감이 경기 시작보다 뒤 | 참가 마감은 경기 시작보다 앞이어야 합니다. |
| 최소 > 최대 | 최대 금액은 최소 금액보다 크거나 같아야 합니다. |
| 빈 폼 | 필수 항목 9개가 모두 표시됨 |

### 3-3-1. 날짜 입력 — **리뷰에서 나온 버그를 고쳤다**

담당자가 화면에서 **연도를 여섯 자리(`202699-09-09`)로 넣어 제출되는 것**을 발견했다.
검증이 "비어 있나"만 보고 있어서 통과했고, 그대로 두면 서버에 그 값이 갔다.

| 확인 | 결과 |
|---|---|
| `202699-09-09` 입력 | 즉시 **`2026-09-09` 로 잘림** |
| 같은 값으로 한 번 더 입력 | 여전히 잘림 (React bailout 경로) |
| `min` · `max` 속성 | `2026-09-01`(오늘) · `9999-12-31` |
| 과거 날짜 제출 | 경기 시작·참가 마감 각각 "현재 시각 이후여야 합니다." |
| 미래 날짜 정상 제출 | 완료 화면으로 이동 |
| 미래 날짜인데 마감 > 경기 시작 | "참가 마감은 경기 시작보다 앞이어야 합니다." |

과거 날짜 차단은 같은 리뷰에서 함께 요청받아 넣었다.

### 3-4. 제출 경로

| 검증 | 결과 |
|---|---|
| 정상 제출 | 완료 화면. `txHash` 66자(`0x` + 64) |
| 완료 화면 문구 | "목록에 바로 보이지 않아도 실패한 것이 아닙니다" 표시 |
| `새 이벤트 만들기` | 폼이 초기화됨 |
| 제목 `ERROR…` | "이벤트를 생성하지 못했습니다." + **입력값 유지** |
| **3연속 제출** | 목업 카운터가 1→2. **생성 1건만** ✅ |

### 3-5. 375px 반응형

가로 스크롤이 없다 (`scrollWidth 375 === clientWidth 375`). 2열 그리드가 1열로 접히고
버튼이 전체 폭으로 늘어난다.

> 초점 이동 검증은 작업 환경 브라우저 창이 `hidden` 이라 `requestAnimationFrame` 이 발화하지
> 않아, `rAF` 을 동기 실행으로 임시 치환해 확인했다. **프로덕션 코드는 그대로다.**
> 직접 `focus()` 호출은 정상 동작함을 별도로 확인했다.

---

## §4. 아직 안 끝난 것과 남은 위험

### 4-1. 실제 백엔드 API 는 아직 없다

`POST /api/v1/admin/prediction-events` 컨트롤러가 아직 구현되지 않았다. 목업 어댑터로만
확인했다. **연동 시점에 필드명이 하나라도 다르면 400 이 난다** — 그때 매퍼 한 곳만 고치면 된다.

`VITE_PREDICTION_EVENTS_ADAPTER=http` 로 바꾸면 실제 호출로 전환된다.

### 4-2. `category` 값 집합이 어디에도 규정돼 있지 않다

`'KBO'` 는 백엔드 시드가 쓰는 값을 따른 것이고, 합의된 enum 이 아니다.
**백엔드가 `BASEBALL` 로 쓰기 시작하면 조용히 어긋난다.** 종목이 늘어나면 상태값처럼
`@app/shared` 에 상수로 두는 것이 안전하다. 백엔드에 알려야 한다.

### 4-3. 목록 조회 계약은 여전히 깨져 있다

이 티켓은 **생성 경로만** 건드렸다. 목록 파서는 아직 `id: number` · `CANCELED` · `openTime` 을
쓰고 있어 **백엔드가 붙는 날 목록이 통째로 안 뜬다.**
[`-233`](https://ssafy.atlassian.net/browse/S15P21A503-233) 이 처리한다.

### 4-4. 목업의 임시 코드

제목이 `ERROR` 로 시작하면 실패하는 장치가 목업에 있다. 실패 경로를 눈으로 확인하는 용도이고
주석으로 표시해 두었다. **연동 시점에 지운다.**

### 4-5. `description` 은 넣지 않았다

백엔드가 선택 필드로 받지만 Slice 1-1 이 "최소 정보"라고 못박았고 보여줄 화면도 정해지지
않았다. 메타데이터 해시에 들어가 나중에 채울 수 없다는 점은 알고 있으나, 지금 만드는 이벤트는
전부 테스트 데이터라 다시 만들면 된다.

---

## §5. 한 줄 요약

관리자가 이벤트를 만드는 화면을 백엔드 확정본에 맞춰 다시 썼다. **화면에는 있지만 서버로
가면 안 되는 값(팀 명)을 매퍼가 걸러내고**, 시각은 `Date` 를 거치지 않고 문자열로 조립해
타임존에 흔들리지 않게 했다. 응답에 이벤트 번호가 없으므로 `txHash` 를 보여주고 **목록 반영이
늦는 것이 실패가 아님을 화면이 먼저 알린다.**

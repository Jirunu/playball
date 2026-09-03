# [S15P21A503-278] 이벤트 생성 API 시각 필드의 UTC 오프셋 필수화 — 결과

| | |
|---|---|
| **티켓** | [S15P21A503-278](https://ssafy.atlassian.net/browse/S15P21A503-278) — `[BE] 이벤트 생성 API 시각 필드의 UTC 오프셋 필수화` |
| **브랜치** | `bugfix/S15P21A503-278-event-time-offset-required` (from `develop` @ `bfc4007`) |
| **계획서** | [`docs/plan/backend/S15P21A503-278-event-time-offset-required.md`](../../plan/backend/S15P21A503-278-event-time-offset-required.md) |
| **상위 에픽** | `S15P21A503-5` `[DEV] 1.1 관리자가 예측 주제를 생성할 수 있다.` |
| **관련** | `S15P21A503-239` (relates to) — 그 작업 중 발견했다 |

**한 줄 결과** — 이벤트 생성 API 의 `startsAt`·`closesAt` 이 **UTC 오프셋 없는 시각 문자열을
받아 서버 시간대로 해석하던 것**을 400 으로 막았다. 조사 중 그 구멍이 예상보다 넓다는 것이
드러났다 — 잘못된 시각이 **오류 없이 201 Created 로 통과하고 있었다.** 완료 기준 4개를 모두
채웠고, 프론트엔드는 한 줄도 바뀌지 않았다.

---

## 0. 개념 정리 — 이 문서를 읽는 데 필요한 것

### 0-1. 시각 문자열은 "완결" 되어 있을 수도, 아닐 수도 있다

```text
'2026-09-05T18:00:00+09:00'   "한국시간으로 18시"   ← 완결. 어디서 읽어도 같은 순간
'2026-09-05T18:00:00'         "18시"               ← 미완결. "어디의 18시?" 가 없다
```

`new Date(문자열)` 은 이것을 **절대 시각(epoch 밀리초) 하나**로 바꿔야 한다. 완결된 문자열은
그대로 계산되지만, 미완결이면 빠진 정보를 채워야 한다. **ECMAScript 명세가 "이 코드가 돌아가는
컴퓨터의 시간대로 채우라" 고 정해 두었다.** 채우는 값이 컴퓨터마다 다르니 결과가 달라진다.

| 입력 | Asia/Seoul 서버 | UTC 서버 | PST 서버 |
|---|---|---|---|
| `2026-09-05T18:00:00+09:00` | `09:00Z` | `09:00Z` | `09:00Z` |
| `2026-09-05T18:00:00` | `09:00Z` | **`18:00Z`** | **`09/06 01:00Z`** |

**개발자 PC 는 Asia/Seoul 이고 CI·배포 컨테이너는 UTC 다.** 같은 요청이 어디서 처리되느냐에
따라 9시간 다른 시각이 저장된다.

### 0-2. 시각이 "비교" 에 쓰이는 곳과 "변환" 되는 곳은 다르다

이 프로젝트에서 시각과 시간대가 얽히는 자리는 **딱 하나**다.

| | 비교 (판정) | **변환 (파싱)** |
|---|---|---|
| 예 | `now > closesAt` | `new Date(request.closesAt)` |
| 시간대가 영향을 주나 | **아니다** — 양쪽 다 절대 시각이다 | **그렇다** |
| 이 티켓의 대상 | ✗ | **✓** |

DB 의 시각 컬럼은 전부 `@db.Timestamptz(3)` 이라 저장·비교는 이미 안전하다
(`be/prisma/schema.prisma` 7행 주석이 그 이유를 적어 두었다). **위험한 곳은 문자열이 절대
시각으로 바뀌는 입구 한 군데뿐이다.**

### 0-3. `@IsISO8601()` 은 오프셋을 요구하지 않는다 — 버그가 아니다

`class-validator` 의 이 데코레이터는 **"ISO 8601 형식이 맞나"** 만 본다. 그런데 **ISO 8601
표준 자체가 오프셋을 선택사항으로 규정**하므로, 오프셋 없는 문자열을 통과시키는 것이 맞다.

`strict: true` 도 소용없다 — 그 옵션은 `2026-02-30` 처럼 달력에 없는 날짜를 거르는 것이지
오프셋과 무관하다. 실제로 확인했다.

```text
'2026-09-05T18:00:00+09:00'   기본: true   strict: true
'2026-09-05T18:00:00'         기본: true   strict: true   ← 오프셋 없어도 통과
'2026-09-05'                  기본: true   strict: true   ← 날짜만 있어도 통과
```

즉 **"오프셋이 항상 붙어 있다" 를 보장하는 코드가 어디에도 없었다.** 붙어 있던 이유는 프론트
담당자가 그렇게 짜기로 한 결정(`S15P21A503-38`)이지 서버의 계약이 아니었다 —
**사람이 지키는 관례**였고, 이 티켓이 그것을 **기계가 지키는 계약**으로 바꿨다.

## 1. 구조 — 무엇이 어디에 생겼나

### 1-1. 바뀐 파일 4개

```text
be/src/modules/betting-events/dto/
└── create-betting-event.request.dto.ts   ← 정규식 상수 1개 + 데코레이터 2줄 + 설명
be/test/
└── admin-create-event.e2e-spec.ts        ← 헬퍼 1개 + 검증 테이블에 행 6개
docs/
└── api_convention.md                     ← 시각 필드 규약 한 줄
```

프론트엔드·DB·마이그레이션·환경변수·의존성 변경은 **없다.**

### 1-2. 왜 대상이 두 필드뿐인가

`grep -rn "IsISO8601\|IsDateString" be/src packages/shared/src` 결과, 백엔드 전체에서 시각을
**문자열로 받는** 곳은 이 DTO 의 `startsAt`·`closesAt` 두 개가 전부였다. 나머지 시각은 전부
DB 가 만들거나(`createdAt`) 서버가 계산한다.

### 1-3. 검증이 도는 위치 — 체인 호출보다 앞이다

```text
요청  →  ValidationPipe  →  서비스        →  해시 계산  →  대기 줄 저장  →  체인 전송
         ↑ 여기서 막는다     new Date()
```

전역 `ValidationPipe`(`be/src/bootstrap.ts`)가 컨트롤러 진입 전에 거른다. 그래서 잘못된
시각이 `new Date()` 에 **도달조차 하지 못한다.** 이 사실이 두 가지를 결정했다.

- 서비스에 `Invalid Date` 방어 코드를 **넣지 않았다** — 일어날 수 없는 상황이다
- 수동 검증에 실체인이 **필요 없었다** — 판정이 체인 호출 전에 끝난다 (§3-4)

## 2. 코드 — 무엇을 왜 그렇게 썼나

### 2-1. `create-betting-event.request.dto.ts` — 정규식 하나

```ts
const UTC_OFFSET_SUFFIX = /(?:Z|[+-]\d{2}:\d{2})$/;
```

읽으면 **"문자열이 `Z` 로 끝나거나 `+09:00` / `-04:00` 같은 모양으로 끝나야 한다"** 다.
`$`(끝)가 핵심이다 — 빼면 문자열 중간 아무 데나 그 모양이 있어도 통과한다.

```ts
@IsISO8601()
@Matches(UTC_OFFSET_SUFFIX, {
  message: 'closesAt must end with a UTC offset (Z or ±HH:MM)',
})
closesAt!: string;
```

**`@IsISO8601()` 을 떼지 않았다.** 정규식은 **끝부분만** 보므로 `abcd+09:00` 같은 것도
통과시킨다. 앞부분의 형식 검증은 여전히 `@IsISO8601()` 몫이다. 둘이 짝이다.

**새 방식을 들이지 않았다.** 같은 파일의 `minBet`·`maxBet` 이 이미
`@Matches(/^[1-9][0-9]*$/, { message })` 를 쓰고 있어 그 선례를 그대로 따랐다. `@Matches` 는
이미 import 되어 있어 import 줄도 안 바뀌었다.

### 2-2. 왜 `Z` 와 `±HH:MM` 만 받나

ECMAScript 명세가 **파싱을 보장하는 형태가 그 둘뿐**이다. 나머지는 명세 밖이라 엔진이 받아
줄지가 구현에 달려 있고, 실제로 갈린다. UTC 서버에서 확인한 결과다.

| 입력 | V8 의 `new Date()` | 받는가 | 이유 |
|---|---|---|---|
| `...+09:00` | `09:00Z` | ✅ | 명세대로. **프론트가 보내는 형태** |
| `...Z` | `18:00Z` | ✅ | 명세대로. **기존 e2e 가 보내는 형태** |
| `...+0900` (콜론 없음) | `09:00Z` | ❌ | V8 은 받지만 명세 밖. 다른 런타임 보장 없음 |
| `...z` (소문자) | `18:00Z` | ❌ | 같은 이유 |
| `...+09` (시간만) | **`Invalid Date`** | ❌ | §2-3 |
| `2026-09-05` (날짜만) | `00:00Z` | ❌ | 관리자가 의도한 마감일 리 없다 |

**통과 2개가 지금 실제로 쓰이는 전부이고, 거절 4개는 아무도 안 보내면서 문제만 만드는
형태다.** 그래서 완료 기준 3(FE 무수정)이 저절로 지켜졌다.

> 소문자 `z` 를 거절하는 것은 팀 결정이다 (계획서 §6-2). 구현 의존 파싱을 남기지 않는다는
> 이 티켓의 취지와 같은 이유다.

### 2-3. 조사 중 드러난 것 — `+09` 는 500 이 아니라 **201 로 성공했다**

계획을 세울 때는 *"`+09` 는 `Invalid Date` 가 되니 어딘가에서 터져 500 이 날 것"* 이라고
적었다. **틀렸다.** 고치기 전에 e2e 를 먼저 돌려 실제 동작을 잡아 보니 **201 Created** 가
나왔다. 500 보다 나쁘다 — 실패가 아니라 성공으로 보인다.

`closesAt` 에 `+09` 를 넣었을 때 실제로 벌어지던 일이다.

```text
new Date('...+09')                →  Invalid Date (내부 값 NaN)
assertConsistent
  NaN <= Date.now()               →  false   ← "마감이 과거" 검사 통과
  NaN >= startsAt.getTime()       →  false   ← "마감이 시작보다 뒤" 검사도 통과
computeMetadataHash               →  정상    ← closesAt 은 해시 재료가 아니다
savePending                       →  정상    ← startsAt 만 쓴다. 대기 줄에 행이 생긴다
adminTx.createEvent({ closesAt })
  CHAIN_ADAPTER=mock (기본값)      →  통과    ← 목은 metadataHash 형식만 본다
                                  →  201 Created ✅ 관리자에게는 성공으로 보인다
  CHAIN_ADAPTER=rpc               →  BigInt(Math.floor(NaN/1000)) 가 RangeError
```

**`NaN` 은 어떤 비교에도 `false` 를 준다.** `<=` 도 `>=` 도 전부 false 라, 막으려고 넣어 둔
검사를 **전부 소리 없이 통과한다.** 로컬·CI 기본값이 `mock` 이므로 이 경로는 끝까지 초록불이었다.

### 2-4. `startsAt` 이 `closesAt` 보다 심각한 이유

`startsAt` 은 온체인 메타데이터 해시의 재료다. `packages/shared/src/metadata-hash.ts` 52행:

```ts
s: Math.floor(meta.startsAt.getTime() / 1000),   // startsAt — 유닉스 초 정수
```

이 해시가 `createEvent(bytes32 metadataHash, ...)` 로 체인에 올라간다. DTO 주석도
*"해시에 들어가 생성 후 변경할 수 없다"* 고 못박아 두었다.

```text
잘못 파싱된 startsAt  →  잘못된 metadataHash  →  체인에 영구 기록  →  수정 불가
```

`closesAt` 은 DB 값이라 최악의 경우 고칠 수 있지만 **`startsAt` 은 못 고친다.** 이벤트를
취소하고 다시 만드는 수밖에 없다.

### 2-5. `admin-create-event.e2e-spec.ts` — 헬퍼 하나와 행 여섯

기존 `it.each` 검증 테이블(400 · `VALIDATION_FAILED` · `details` 의 필드명 · 대기 행이 안
생겼는지까지 확인한다)에 **행만 추가했다.** 새 테스트 블록을 만들지 않았다.

**처음 쓴 픽스처가 잘못돼서 한 번 고쳤다.** 시각을 `'2026-09-05T18:00:00'` 로 하드코딩했더니,
그 값이 `STARTS_AT`(`futureIso(25)`, 실행일 기준 now+25h)보다 뒤라서 **"경기 시작이 마감보다
앞" 이라는 다른 규칙에 먼저 걸렸다.** 오프셋 검증이 도는지 확인할 수 없는 테스트였다.

시각은 그대로 두고 **오프셋 표기만 바꾸는** 헬퍼로 고쳤다.

```ts
/**
 * 같은 시각을 유지한 채 오프셋 표기만 바꾼다 (S15P21A503-278).
 *
 * 시각까지 바꾸면 "마감이 경기 시작보다 앞" 같은 **다른 규칙**에 먼저 걸려, 오프셋 검증이
 * 도는지 확인할 수 없다. `futureIso()` 가 `toISOString()` 이라 항상 `Z` 로 끝난다.
 */
function reoffset(iso: string, suffix: string): string {
  return iso.replace(/Z$/, suffix);
}
```

추가한 6행이다.

```ts
['마감에 오프셋이 없음',   { closesAt: reoffset(CLOSES_AT, '') },      'closesAt'],
['경기 시작에 오프셋이 없음', { startsAt: reoffset(STARTS_AT, '') },     'startsAt'],
['오프셋이 시간만 있음',   { closesAt: reoffset(CLOSES_AT, '+09') },   'closesAt'],
['오프셋에 콜론이 없음',   { closesAt: reoffset(CLOSES_AT, '+0900') }, 'closesAt'],
['오프셋 Z 가 소문자',     { closesAt: reoffset(CLOSES_AT, 'z') },     'closesAt'],
['날짜만 보냄',            { closesAt: CLOSES_AT.slice(0, 10) },       'closesAt'],
```

### 2-6. `docs/api_convention.md` — 요청과 응답을 구분했다

162행이 *"시간 | ISO 8601 UTC (`2026-08-31T09:00:00Z`)"* 라고만 되어 있어 **요청과 응답을
구분하지 않았다.** 문구만 보면 `Z` 만 받아야 할 것 같은데 실제로는 프론트가 `+09:00` 을 보내고
DTO 예시도 `+09:00` 이다.

`Z` 만 강제하면 프론트를 고쳐야 하므로 **코드를 그대로 두고 문서를 실제에 맞췄다** (팀 결정,
계획서 §6-1).

```diff
- | 시간 | ISO 8601 UTC (`2026-08-31T09:00:00Z`) |
+ | 시간 | 응답은 ISO 8601 UTC (`2026-08-31T09:00:00Z`). **요청은 UTC 오프셋이 필수** —
+   `Z` 또는 `±HH:MM`. 오프셋이 없으면 서버가 자기 시간대로 해석해 값이 흔들린다 |
```

## 3. 검증 결과

### 3-1. 고치기 전 — 실제로 어떻게 실패했나 (완료 기준 1의 출발점)

**e2e 행을 먼저 넣고 빨간불을 확인한 뒤 고쳤다.** 이 순서로 해야 "무엇이 문제였는지" 가
추측이 아니라 기록으로 남는다.

```text
Tests: 5 failed, 19 passed, 24 total
  ● 마감에 오프셋이 없음      expected 400 "Bad Request", got 201 "Created"
  ● 오프셋이 시간만 있음      expected 400 "Bad Request", got 201 "Created"
  ● 오프셋에 콜론이 없음      expected 400 "Bad Request", got 201 "Created"
  ● 오프셋 Z 가 소문자        expected 400 "Bad Request", got 201 "Created"
  ● 날짜만 보냄               expected 400 "Bad Request", got 201 "Created"
```

**5건 모두 201 이었다** — 거절이 아니라 성공. §2-3 이 설명하는 그림이다.

> **6번째 행(`경기 시작에 오프셋이 없음`)은 그때도 통과했는데, 이유가 우연이었다.**
> `STARTS_AT` 에서 `Z` 를 떼면 서버(Asia/Seoul)가 로컬로 읽어 **9시간 앞으로 밀리고**, 그 결과
> `closesAt` 보다 앞이 되어 *"startsAt must be later than closesAt"* 으로 400 이 났다.
> 막으려던 것과 다른 이유로 통과한 셈이고, **동시에 이 버그를 가장 잘 보여주는 증거**이기도
> 하다 — 오프셋 하나 없앴다고 시각이 9시간 움직인다.

### 3-2. 고친 뒤 — e2e

```bash
pnpm --filter be exec jest --config ./test/jest-e2e.json admin-create-event
```

```text
Test Suites: 1 passed, 1 total
Tests:       24 passed, 24 total
```

### 3-3. 서버 TZ 무관

오프셋이 다른 시간대 셋으로 돌렸다.

```text
TZ=<시스템>  offsetMin=-540 (+09:00)  → Tests: 24 passed
TZ=UTC       offsetMin=   0 ( 00:00)  → Tests: 24 passed
TZ=EST5EDT   offsetMin= 240 (−04:00)  → Tests: 24 passed
```

> ⚠️ **Windows 에서 `TZ` 에 IANA 이름(`America/New_York`)을 주면 Node 가 조용히 무시하고
> 시스템 시간대를 쓴다.** POSIX 형식(`UTC`·`EST5EDT`·`PST8PDT`)을 써야 실제로 바뀐다.
> `TZ=X node -e "console.log(new Date().getTimezoneOffset())"` 로 확인할 수 있다.
> (S15P21A503-239 에서 확인한 사실)

### 3-4. 완료 기준 2 — 거절 사유가 읽히는가

실제로 서버를 띄우고 오프셋 없는 요청을 보내 응답 본문을 확인했다.

```json
{
  "success": false,
  "error": {
    "code": "VALIDATION_FAILED",
    "message": "입력값이 올바르지 않습니다.",
    "details": [
      { "field": "startsAt",
        "reasons": ["startsAt must end with a UTC offset (Z or ±HH:MM)"] },
      { "field": "closesAt",
        "reasons": ["closesAt must end with a UTC offset (Z or ±HH:MM)"] }
    ],
    "requestId": "7261f220-9f8f-4b29-80a4-ef1291c19f3a"
  }
}
```

**어느 필드가 왜 틀렸는지가 그대로 나온다.** 전역 `ValidationPipe` 의 `exceptionFactory` 가
`constraints` 를 `details` 로 옮겨 주기 때문에 별도 작업이 필요 없었다.

### 3-5. 완료 기준 4 — 브라우저에서 실제로 만들었다

계획서 §1-4 에 적었듯 **이 경로는 FE↔BE 실연동을 한 번도 거친 적이 없었다.**
`S15P21A503-273`(전 구간 연동 검증)이 `VITE_BETTING_EVENTS_ADAPTER=mock` 으로 두고 진행했고,
결과 문서에 *"이벤트 생성·목록 연동은 보지 않았다"* 라고 적혀 있다.

**환경** — `CHAIN_ADAPTER=mock`(기본값). §1-3 의 이유로 실체인이 필요 없다.

```bash
pnpm infra:up   # 이미 떠 있었다
pnpm dev        # BE :3000
pnpm fe:dev     # FE :5173  (fe/.env 가 이미 VITE_BETTING_EVENTS_ADAPTER=http)
```

> **`pnpm seed` 는 돌리지 않았다.** 계획서에는 넣어 뒀지만, 로컬 DB 를 확인하니 `admin`
> (role `ADMIN`) 계정이 이미 있었다. 이 스크립트는 `TRUNCATE ... RESTART IDENTITY CASCADE`
> 로 **users 를 포함한 테이블을 전부 비운다** — 얻을 것 없이 로컬 데이터만 날릴 뻔했다.
> 다음 사람도 **먼저 계정이 있는지 확인**하는 편이 낫다.

**확인한 것**

| # | 단계 | 결과 |
|---|---|---|
| 1 | `admin` 으로 로그인 → `/admin/events/new` | 폼이 열린다 |
| 2 | 정상 값으로 생성 (경기 시작 `2026-09-06 18:30`, 마감 `18:00`) | **201.** "이벤트 생성 요청을 보냈습니다" + 트랜잭션 해시 |
| 3 | 네트워크 탭 | `POST /api/v1/admin/betting-events` → **201 Created** (프리플라이트 204) |
| 4 | 저장된 값 | 아래 |

```text
       title          |       starts_utc       |     starts_kst
----------------------+------------------------+---------------------
 278 브라우저 수동검증 | 2026-09-06 09:30:00+00 | 2026-09-06 18:30:00
```

**폼에 입력한 한국 시각 18:30 이 그대로 저장됐다.** 새 검증이 정상 관리자 흐름을 막지
않는다는 것이 확인됐다 — 이것이 완료 기준 4의 본체다.

폼의 날짜·시각 입력이 `type="date"` 와 `type="time"` 으로 나뉘어 있어서, 프론트가 두 값을
합쳐 `+09:00` 을 직접 붙인다. **그래서 폼에서는 오프셋 없는 문자열을 만들 방법이 없다** —
그 경로는 e2e(§3-2)가 담당한다.

> 검증용으로 만든 대기 행 2건은 확인 후 삭제했다 (`DELETE 2`). 개발 서버도 내렸다.

### 3-6. 무회귀

```text
pnpm --filter be exec jest        →  23 suites / 371 passed
pnpm --filter be test:e2e         →  13 suites / 209 passed (기존 203 + 신규 6)
pnpm depcruise                    →  no dependency violations (149 modules, 480 deps)
pnpm lint                         →  Done
pnpm typecheck                    →  be · fe · contracts · @app/shared 전부 Done
```

`pnpm lint` 가 처음에 prettier 포맷 2건으로 실패해 `eslint --fix` 로 정리했다 (해당 파일만).

### 3-7. 완료 기준 대조

| # | 완료 기준 | 결과 | 근거 |
|---|---|---|---|
| 1 | ES 명세가 파싱을 보장하지 않는 시각 문자열이 전부 400 | ✅ | §3-1 (전) · §3-2 (후). 6종 전부 |
| 2 | 거절 사유를 알 수 있다 | ✅ | §3-4 실제 응답 본문 |
| 3 | FE 수정 없이 기존 요청 통과 | ✅ | §3-2 기존 케이스 · §3-5 브라우저 201 |
| 4 | 브라우저에서 실제로 한 번 만들어 확인 | ✅ | §3-5 |

## 4. 아직 안 끝난 것 / 남은 위험

### 4-1. 실체인 검증은 하지 않았다 — `S15P21A503-271` 과 묶는다

이번 수동 검증은 `CHAIN_ADAPTER=mock` 으로 했다. 이 티켓이 확인할 것(입력 검증)이 체인 호출
**앞**에서 끝나므로 판정에는 충분하지만, **"폼에서 만든 이벤트가 실제 트랜잭션이 되어 인덱서가
결합하는 것"** 은 여전히 아무도 안 봤다.

**`S15P21A503-271`(이벤트 생성 대기 줄에 트랜잭션 해시 기록)이 끝난 뒤 한 번에 보기로 했다**
(팀 결정, 계획서 §6-3). 271 이 트랜잭션 해시를 대기 줄에 남기는 작업이라, 그게 들어간 뒤에야
`폼 → 트랜잭션 → 해시 기록 → 인덱서 결합` 을 **한 흐름으로 끝까지** 확인할 수 있다. 지금
실체인을 띄우면 그 절반만 보고 나중에 또 열어야 한다.

### 4-2. 실패 경로의 브라우저 확인은 생략했다

계획서 §4-2 의 5번(마감을 과거로 넣어 400 확인)은 브라우저에서 하지 않았다. 폼의 날짜·시각
피커가 지난 시각을 막아 그 상태를 만들기 어렵고, **같은 판정을 e2e 가 이미 확인한다**
(`['마감이 과거', ...]` 는 이 티켓 이전부터 있던 케이스다).

### 4-3. `S15P21A503-273` 이 남긴 것 중 이 티켓이 안 건드린 것

- **`SCHEDULED` / `CANCELED` 상태값 불일치** — 273 결과 문서가 *"이벤트 목록이 붙는 날
  터진다"* 고 적어 두었다. `S15P21A503-179`(이벤트 목록 조회) 담당자가 볼 일이다
- **배포 환경 검증 불가** (`fe/Dockerfile` 의 `VITE_CHAIN_ID` 가 31337 고정) — 블록체인
  담당과 Sepolia 전환 순서를 맞춰야 한다
- **논스 재사용 질문** — 273 이 BE 에 물은 것이다. 답: `wallet-challenge.ts` 33~37행이
  그 한계를 의도된 트레이드오프로 명시해 두었고, 두 번째 가입은 `users.walletAddress`
  UNIQUE 가 막는다

### 4-4. 범위 밖이라 건드리지 않은 것

- **`betting-events.service.ts`** — 파싱도 `assertConsistent` 도 그대로다. §1-3 의 이유로
  `Invalid Date` 방어 코드를 넣지 않았다 (일어날 수 없는 상황에 예외 처리를 넣지 않는다)
- **응답에 나가는 시각 형식** — ISO 8601(UTC) 유지
- **`fe/` 전체** — 한 줄도 바뀌지 않았다
- **다른 DTO** — §1-2 대로 시각 문자열을 받는 곳이 여기뿐이다
- **커스텀 validator 데코레이터** — 쓰는 곳이 둘뿐이고 같은 파일에 `@Matches` 선례가 있다

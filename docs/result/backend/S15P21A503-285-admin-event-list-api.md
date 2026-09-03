# S15P21A503-285 — 관리자 이벤트 목록 조회 API (결과)

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-285](https://ssafy.atlassian.net/browse/S15P21A503-285) |
| 브랜치 | `feature/S15P21A503-285-admin-event-list-api` |
| 계획서 | [`docs/plan/backend/S15P21A503-285-admin-event-list-api.md`](../../plan/backend/S15P21A503-285-admin-event-list-api.md) |
| 결과 | `GET /api/v1/admin/betting-events` 를 열었다. 프론트 수정 없이 관리자 목록 화면이 실제 데이터로 동작한다. 상태는 저장값이 아니라 **조회 시점에 판정**해서 내려준다 |

---

## 0. 개념 정리 — 이 문서에 계속 나오는 말

### 화면 마감 (`displayClosesAt`)

마감이 **두 개**다.

```
이벤트 생성 ─── displayClosesAt ─── closesAt ─── startsAt
                 (화면 마감)       (온체인 마감)   (경기 시작)
                       └── CLOSE_MARGIN_SECONDS ──┘
```

`closesAt` 은 컨트랙트가 보는 마감이다. 그런데 베팅은 체인까지 가는 데 시간이 걸린다 —
릴레이어가 여러 건을 모아 배치를 만들고, 전송하고, 블록에 채굴되기까지다(Sepolia 는 블록당 12초).
`closesAt` 직전에 누른 베팅은 도착할 때 이미 마감이 지나 **거절된다.**

그래서 접수를 조금 일찍 끊고, 그 시각을 화면에 보여준다. 여유 구간이 `CLOSE_MARGIN_SECONDS` 다.

**프론트가 이 값을 계산할 수 없다.** 환경마다 다르고(로컬 15초 / Sepolia 60초) 기본값이 없어서
(`env.schema.ts` — 안 정하면 서버가 안 뜬다), 프론트가 자기 상수를 들면 환경이 바뀔 때 에러 없이
조용히 어긋난다. 그래서 서버가 계산해 내려준다.

### 마감 잡 (closing job)과 폴링 간격

요청 없이 서버가 혼자 주기적으로 도는 백그라운드 작업이다. 여기서 말하는 것은
`relayer.service.ts` 의 `closeExpiredEvents()` 이고(S15P21A503-187), 하는 일은
**화면 마감이 지난 `OPEN` 이벤트를 `CLOSED` 로 바꾸는 것**이다.

`relayer.scheduler.ts` 가 `setInterval` 로 돌리며 주기는 `RELAYER_POLL_MS`, 기본 3초다.
"폴링" 은 이벤트를 기다리는 게 아니라 3초에 한 번 깨어나 "지난 거 있나" 확인하는 방식이다.

### 상태 파생 판정 — 이 티켓의 핵심

폴링이 3초 주기라는 것은, **화면 마감이 지나고 최대 3초 동안 DB 의 `status` 가 아직 `OPEN`**
이라는 뜻이다.

```
14:59:45   화면 마감 도달 (실제로는 이제 접수 불가)
14:59:46   ← 목록 조회 → DB status = 'OPEN' → 화면에 "참가 가능"
14:59:47   ← 사용자가 베팅 → 거절됨
14:59:48   마감 잡이 깨어남 → status = 'CLOSED'
```

하필 마감 직전이 사람이 가장 많이 새로고침하는 구간이다. 그래서 **읽는 시점에 한 번 더 판정**해
그 창을 닫는다. DB 는 쓰지 않는다 — 전이의 주인은 계속 마감 잡이다(그 잡은 상태 변경 외에 잔여
베팅 강제 제출까지 한다).

### 프론트 파서

`fe/.../adminBettingEventsApi.ts` 의 `parseBettingEvent` 다. 서버가 보낸 JSON 이 기대한 모양인지
필드마다 손으로 검사한다. TypeScript 는 런타임에 없기 때문이다.

**한 필드라도 어긋나면 `throw` 하고, 목록 전체가 안 뜬다.** 부분 실패가 아니라 전체 실패다.
서버는 200 을 냈으므로 **서버 로그에도 아무것도 안 남는다.** 그래서 이 API 의 응답 계약은
"맞추면 좋은 것" 이 아니라 어기면 조용히 화면이 죽는 것이다.

---

## 1. 구조 — 무엇이 어디에 생겼는가

```
be/src/modules/betting-events/
├── admin-betting-events.controller.ts     [수정] @Get() 추가
├── betting-events.service.ts              [수정] listEvents() · toItem() · 모듈 함수 2개
├── betting-events.service.spec.ts         [수정] listEvents 단위 테스트 16개
└── dto/
    ├── list-betting-events.query.dto.ts   [신규] page · size · status
    └── betting-events-page.response.dto.ts[신규] 항목 · 선택지 · 페이지 DTO

be/test/
└── admin-betting-events-list.e2e-spec.ts  [신규] 19개

docs/api_convention.md                     [수정] §7 "미구현" → "구현됨"
```

**새 컨트롤러 파일을 만들지 않았다.** 관리자 컨트롤러가 이미 있고 클래스에 `AdminGuard` 가
걸려 있어서, 라우트를 더하는 것만으로 인가가 붙는다.

**모듈 파일도 안 건드렸다.** 컨트롤러가 이미 등록돼 있고 `ConfigModule` 은 `isGlobal: true` 다.

### 요청과 응답

```
GET /api/v1/admin/betting-events?page=1&size=20&status=OPEN
Authorization: Bearer <관리자 토큰>
```

| 파라미터 | 규칙 | 위반 시 |
|---|---|---|
| `page` | 정수 1 이상, 기본 1 | 400 `VALIDATION_FAILED` |
| `size` | 정수 1~100, 기본 20 | 400 `VALIDATION_FAILED` |
| `status` | `OPEN`·`CLOSED`·`SETTLED`·`CANCELLED`, 생략 시 전 상태 | 400 `VALIDATION_FAILED` |
| 그 외 이름 | 없음 | 400 — 오타를 조용히 삼키지 않는다 |

```json
{ "success": true,
  "data": {
    "items": [{
      "id": "12", "title": "9/5 두산 vs LG", "description": null, "category": "KBO",
      "options": [{ "optionIndex": 0, "label": "두산 베어스" },
                  { "optionIndex": 1, "label": "LG 트윈스" }],
      "status": "OPEN",
      "startsAt": "2026-09-05T09:30:00.000Z",
      "closesAt": "2026-09-05T09:00:00.000Z",
      "displayClosesAt": "2026-09-05T08:59:45.000Z",
      "minBet": "1000", "maxBet": "100000",
      "createdAt": "2026-09-03T05:12:00.000Z"
    }],
    "page": 1, "size": 20, "totalElements": 137, "totalPages": 7 } }
```

### 데이터가 어디서 오는가

```
관리자 생성 API ──→ pending_event_metadata ──┐
                                            ├─ 인덱서가 metadataHash 로 결합
체인 EventCreated 로그 ──────────────────────┘
                                            ↓
                              betting_events + betting_options
                                            ↓
                                    이 API 가 읽는다
```

**아직 결합되지 않은 대기 줄은 이 목록에 없다.** 이유는 §4 에 적었다.

---

## 2. 코드 — 파일별로 무엇을 왜

### `dto/list-betting-events.query.dto.ts` (신규)

```ts
export const DEFAULT_PAGE = 1;
export const DEFAULT_SIZE = 20;
export const MAX_SIZE = 100;
```

`MAX_SIZE` 가 여기 있는 이유는 `docs/api_convention.md` §7 이 *"최대 100 은 백엔드에 목록 DTO 가
생길 때 들어간다"* 로 명시적으로 미뤄 뒀기 때문이다. 이 파일이 그 자리다. 상한이 없으면
`?size=100000` 한 번에 목록 전체가 딸려 나온다.

검증은 직접 하지 않는다. `@Min` · `@Max` · `@IsIn` 을 붙이면 전역 `ValidationPipe` 가 잡아내고,
실패 응답도 이미 정해진 모양(`VALIDATION_FAILED` + `details` 에 필드별 사유)으로 나간다.

`@Type(() => Number)` 이 필요한 이유 — 쿼리스트링은 전부 문자열로 도착한다. `transform: true` 가
이 데코레이터를 보고 숫자로 바꾼다. 없으면 `"20"` 이 `@IsInt` 에 걸린다.

### `dto/betting-events-page.response.dto.ts` (신규)

필드 이름과 타입이 **프론트 파서의 검사 목록과 1:1** 이다. 이게 이 파일의 존재 이유이자
가장 조심해야 할 곳이다(§0 참조).

특히 `optionIndex` 만 `number` 다. 나머지 경계값(`id` · `minBet` · `maxBet`)은 문자열인데
이것 하나만 숫자인 게 어색해 보이지만, **머지된 프론트 파서가 `typeof !== 'number'` 로 검사한다.**
(티켓 코멘트에는 "233 이 string 으로 바꿨다" 고 적혀 있으나 실제 코드는 `number` 다 —
`CLAUDE.md` §3 대로 저장소를 따랐다.)

페이지 정보를 봉투의 형제 `meta` 가 아니라 `data` 안에 넣는다. `ResponseInterceptor` 가
`{ success, data }` 만 만들기 때문에 형제로 두려면 인터셉터를 고쳐야 하는데, 안쪽에 두면 그럴
필요가 없다(컨벤션 §7 도 같은 결론이다).

### `betting-events.service.ts` (수정)

**`ConfigService` 를 생성자에 추가**했다. `CLOSE_MARGIN_SECONDS` 를 부팅 시 한 번 읽어 필드에
둔다 — 요청마다 읽을 이유가 없고, `relayer.service.ts` 도 같은 방식이다.

`listEvents()` 는 세 가지를 한다.

```ts
const closingThreshold = new Date(Date.now() + this.closeMarginSeconds * 1000);
```

이 임계를 **마감 잡과 같은 식**으로 잡는 것이 중요하다. 잡은 `closesAt <= now + margin` 인 행을
닫는다. 다르게 쓰면 두 곳의 판정이 갈려서, 목록은 `CLOSED` 라는데 잡은 아직 안 닫는 상태가 생긴다.

```ts
const [totalElements, rows] = await Promise.all([
  this.prisma.bettingEvent.count({ where }),
  this.prisma.bettingEvent.findMany({ where, orderBy: { createdAt: 'desc' }, ... }),
]);
```

`count` 와 `findMany` 가 **같은 `where`** 를 쓴다. 다르면 `totalPages` 가 실제 페이지 수와 안 맞는다.
둘은 서로를 기다릴 이유가 없어 `Promise.all` 로 묶었다.

`toItem()` 이 `id` · `minBet` · `maxBet` 을 문자열로 바꾼다. 인터셉터의 bigint 변환에 기대지
않는다 — 기대면 Swagger 문서(DTO 타입)와 실제 응답이 갈라진다. `createEvent` 의 `nonce` 가 같은
이유로 이미 그렇게 돼 있다.

모듈 함수 두 개를 파일 아래쪽(`assertConsistent` 옆)에 뒀다.

```ts
function deriveStatus(stored, closesAt, closingThreshold): BettingEventStatus {
  if (stored === OPEN && closesAt.getTime() <= closingThreshold.getTime()) return CLOSED;
  return stored as BettingEventStatus;
}
```

`SETTLED` · `CANCELLED` 를 건드리지 않는 것이 요점이다. 그 둘은 시각이 아니라 **체인 로그**가
정한 결론이라 마감이 아무리 지나도 뒤집히지 않는다.

```ts
function buildStatusFilter(status, closingThreshold): Prisma.BettingEventWhereInput
```

필터를 저장된 `status` 로만 걸면 **`?status=OPEN` 결과에 `CLOSED` 항목이 섞인다.** 화면 마감은
지났는데 잡이 아직 안 돈 행이다. 표시와 필터가 어긋나면 사용자는 목록을 믿지 못한다.

| `status` | `where` |
|---|---|
| `OPEN` | `status='OPEN' AND closesAt > threshold` |
| `CLOSED` | `status='CLOSED' OR (status='OPEN' AND closesAt <= threshold)` |
| `SETTLED`·`CANCELLED` | `status=<값>` |
| 생략 | `{}` |

### `admin-betting-events.controller.ts` (수정)

`@Get()` 하나. 클래스에 `@UseGuards(AdminGuard)` 가 이미 걸려 있어 인가 코드가 없다.

`@Get('pending')` 과 충돌하지 않는다 — 경로가 다르다.

---

## 3. 검증 결과

전부 실제로 돌렸다.

| 명령 | 결과 |
|---|---|
| `pnpm typecheck` | 통과 (be · fe · contracts · shared) |
| `pnpm lint` | 통과 — 첫 실행에서 prettier 포맷 8건이 나와 `pnpm --filter be lint:fix` 로 정리한 뒤 재통과 |
| `pnpm depcruise` | `no dependency violations found (151 modules, 495 dependencies)` |
| `pnpm test` | **233 passed** / 10 skipped / 6 todo, 14 suites passed |
| `pnpm --filter be test:e2e -- admin-betting-events-list` | **19 passed** |

### 단위 테스트 16개 (`betting-events.service.spec.ts`)

Prisma 는 목이다. 확인한 것은 "어떤 조건으로 물었고, 받은 행을 어떻게 바꿔 내보내는가" 다.

- 화면 마감이 지난 `OPEN` → `CLOSED` / 마감 전이면 `OPEN` 그대로
- 마감이 한참 지난 `SETTLED` · `CANCELLED` 는 그대로
- `displayClosesAt` = `closesAt` − 15초 (정확히)
- `id`(`9007199254740993n` 포함) · 금액이 문자열로 나간다
- `orderBy: { createdAt: 'desc' }`, `page=3, size=20` → `skip: 40`
- 기본값 page 1 · size 20
- `totalElements=137, size=20` → `totalPages=7`, 0건이면 0
- `status` 별 `where` 4종이 파생 기준으로 만들어진다
- 선택지를 `optionIndex` 오름차순으로 요청한다

### e2e 19개 (`admin-betting-events-list.e2e-spec.ts`)

실 DB(`db-test`, 5443)에 프로젝션 행을 직접 넣고 확인했다. 인덱서를 태우지 않은 이유는 이 스펙이
보려는 것이 **읽는 쪽**이라서다 — 태우면 체인 로그까지 짜야 하고 무관한 부품이 늘어난다.

- 토큰 없음 → 401 `UNAUTHORIZED` / 일반 회원 → 403 `FORBIDDEN`
- 봉투 안에 페이지 정보가 함께 온다 (빈 목록이면 `totalPages: 0`)
- **프론트 파서가 검사하는 12개 필드의 타입이 전부 일치한다**
- `closesAt` − `displayClosesAt` = 15,000ms
- 최신순 정렬
- 화면 마감이 지난 `OPEN` 이 `CLOSED` 로 나온다 (스케줄러는 `NODE_ENV=test` 에서 안 뜨므로
  DB 행은 `OPEN` 그대로다 — 파생 판정만이 이걸 `CLOSED` 로 만든다)
- `?status=OPEN` / `?status=CLOSED` 가 파생 기준으로 갈라진다
- 잘못된 쿼리 7종이 400 `VALIDATION_FAILED` (`page=0` · `page=-1` · `size=0` · `size=101` ·
  `size=abc` · `status=SCHEDULED` · `pageSize=20`)

---

## 4. 하지 않은 것과 그 이유

### 체인 반영 대기 건을 목록에 넣지 않았다

관리자가 이벤트를 만들면 체인에 반영될 때까지 목록에 안 보인다. "만들었는데 사라졌다" 로 보이는
구간이 있다는 뜻이고, 실제로 [S15P21A503-235](https://ssafy.atlassian.net/browse/S15P21A503-235)
가 그 화면을 만들려고 대기 중이다.

한 목록에 합치는 것이 **기술적으로 불가능**했다.

| 막힌 것 | 내용 |
|---|---|
| 값이 없다 | `pending_event_metadata` 에 `closesAt` · `minBet` · `maxBet` 컬럼이 없다. 생성 시 체인에 보내기만 하고 저장하지 않는다. 프론트 파서는 셋 다 문자열로 요구한다 |
| 상태를 표현할 값이 없다 | `PENDING` 같은 5번째 값을 넣으면 파서가 `TypeError` 를 던져 **목록 전체가 안 뜬다.** `OPEN` 으로 위장하면 아직 체인에 없는 이벤트가 "참가 가능" 으로 보인다 |
| 보여줄 화면이 없다 | 235 가 `해야 할 일` 이라 대기 건을 그릴 화면 자체가 아직 없다 |

**답은 별도 엔드포인트이고 이미 있다** — `GET /api/v1/admin/betting-events/pending`
(S15P21A503-177). 235 의 설명이 *"별도 엔드포인트인지, 목록 응답에 pending 표시를 함께 내려주는
방식인지 백엔드가 확정해야 한다"* 로 멈춰 있는데, **그 답이 전달되지 않았을 뿐이다.**

### 그 외

- 공개 경로 `GET /betting-events` — S15P21A503-179 다 (`해야 할 일` 로 되돌려 뒀다)
- 마감 잡 수정 — S15P21A503-187 이 머지한 코드이고 이 티켓의 파생은 읽기 전용이다
- `category` 필터 · 베팅 수 · 배당률 — 요청받지 않았거나 다른 티켓(181)이다
- 프론트 파일 — 이 티켓의 목표가 "프론트 수정 없이 붙는 것" 이다

---

## 5. 남은 위험

| 위험 | 내용 |
|---|---|
| **실제 화면으로 확인하지 않았다** | e2e 가 프론트 파서와 같은 조건을 검사하지만, `VITE_BETTING_EVENTS_ADAPTER=http` 로 브라우저를 띄워 본 것은 아니다. 관리자 계정이 필요하고 시드로만 만들 수 있다 |
| **235 전달이 아직 안 됐다** | 코드가 아니라 커뮤니케이션이다. 티켓 코멘트 초안을 아직 올리지 않았다 |
| **응답 계약이 프론트 코드에만 있다** | 계약의 원본이 `parseBettingEvent` 라는 프론트 함수다. 프론트가 그 파일을 고치면 백엔드는 모른다. 공유 타입으로 올리는 것이 근본 해결인데 이 티켓 범위가 아니다 |
| **Fix versions 미지정** | 컨벤션은 개발 태스크에 지정하라고 하지만 팀이 실제로 아무 티켓에도 안 넣고 있어(271 도 비어 있음) 이 티켓만 임의로 넣지 않았다 |

### 완료 기준 대비

| 완료 기준 | 상태 |
|---|---|
| 전 상태 이벤트를 최신순으로 반환 (`page` 1부터 · `size` 기본 20 · 최대 100 초과 시 400) | ✅ |
| 화면 마감이 지난 `OPEN` 을 `CLOSED` 로 판정하고 화면 마감 시각도 내려준다 | ✅ |
| 프론트 수정 없이 관리자 이벤트 목록 화면이 실제 데이터로 동작한다 | ⚠️ 계약 일치는 e2e 로 확인했으나 **브라우저 확인은 못 했다** |

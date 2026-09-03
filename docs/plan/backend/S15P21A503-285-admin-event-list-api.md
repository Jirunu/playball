# S15P21A503-285 — 관리자 이벤트 목록 조회 API

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-285](https://ssafy.atlassian.net/browse/S15P21A503-285) |
| 제목 | [BE] 관리자 이벤트 목록 조회 API 구현 |
| 상위 에픽 | [S15P21A503-5](https://ssafy.atlassian.net/browse/S15P21A503-5) — [DEV] 1.1 관리자가 예측 주제를 생성할 수 있다 |
| 구현 대상 스토리 | [S15P21A503-9](https://ssafy.atlassian.net/browse/S15P21A503-9) — Slice 1.1.3 생성 결과를 확인한다 (`implements`) |
| 브랜치 | `feature/S15P21A503-285-admin-event-list-api` |
| 담당 · SP · 우선순위 | 조은진 · 3 · High |
| 완료 기준 | 전 상태 이벤트를 최신순 페이지네이션으로 반환한다 · 화면 마감이 지난 `OPEN` 을 `CLOSED` 로 판정해 내려준다 · 화면 마감 시각을 함께 내려준다 · 프론트 수정 없이 관리자 목록 화면이 실제 데이터로 동작한다 |

> **이 티켓은 S15P21A503-179 에서 갈라져 나왔다.** 179(공개 목록)는 `해야 할 일` 로 되돌렸고
> `relates to` 로 이어 두었다. 이 티켓이 서비스 메서드를 만들어 두면 179 에 남는 것은
> `@Public()` 라우트 하나다.

---

## 1. 왜 이 작업이 필요한가

### 1-1. 관리자 목록 화면이 404 를 받고 있다

[`AdminEventList.tsx`](../../../fe/src/features/betting-events/components/AdminEventList.tsx) 가
`GET /api/v1/admin/betting-events?page=&size=` 를 부르는데 **백엔드에 그 경로가 없다.**
`VITE_BETTING_EVENTS_ADAPTER=http` 로 띄우면 관리자가 이벤트를 만들어도 목록에서 확인할 수 없다.

이 URL 은 프론트가 임의로 고른 것이 아니라 [S15P21A503-57](https://ssafy.atlassian.net/browse/S15P21A503-57)
설명이 정한 설계다.

> 사용자가 이벤트에 참가하기 위해 조회하는 화면과 관리자용 관리 화면은 **별도의 페이지 및 API로 구성한다.**

그래서 공개 경로 하나로 합치지 않고 관리자 경로를 그대로 구현한다.

### 1-2. 화면 마감을 프론트가 계산할 수 없다

```
이벤트 생성 ─── displayClosesAt ─── closesAt ─── startsAt
                 (화면 마감)       (온체인 마감)   (경기 시작)
```

`closesAt` 직전에 들어온 베팅은 배치가 체인에 도착할 때 이미 마감이 지나 거절된다. 그 여유가
`CLOSE_MARGIN_SECONDS` 인데 **환경마다 다르고**(로컬 15 / Sepolia 60) **기본값이 없다**
(`env.schema.ts` — 안 정하면 서버가 뜨지 않는다). 프론트가 자기 상수를 들면 환경이 바뀔 때
에러 없이 조용히 어긋난다. 그래서 서버가 계산해 내려준다.

### 1-3. 마감 잡의 폴링 간격만큼 상태가 늦는다

`OPEN → CLOSED` 전이는 [S15P21A503-187](https://ssafy.atlassian.net/browse/S15P21A503-187) 이
머지한 `closeExpiredEvents()` 가 하는데, `RELAYER_POLL_MS`(기본 3000ms) 주기로만 돈다.
그 사이 DB 는 여전히 `OPEN` 이라 **이미 참가할 수 없는 이벤트가 "참가 가능" 으로 보인다.**
읽는 시점에 한 번 더 판정해 그 창을 닫는다.

## 2. 현재 상태

**있는 것**

| 것 | 위치 |
|---|---|
| `betting_events` · `betting_options` 프로젝션 | `be/prisma/schema.prisma` (`@@index([createdAt])` 있음) |
| 관리자 컨트롤러 (`POST` · `GET pending`) | `be/src/modules/betting-events/admin-betting-events.controller.ts` |
| 마감 잡 (`OPEN → CLOSED`) | `be/src/relayer/relayer.service.ts` 의 `closeExpiredEvents()` |
| `CLOSE_MARGIN_SECONDS` | `be/src/common/config/env.schema.ts` — 기본값 없는 필수값 |
| 전역 `ValidationPipe`(`whitelist` · `forbidNonWhitelisted` · `transform`) | `be/src/bootstrap.ts` |
| 페이지네이션 규약 | `docs/api_convention.md` §7 |
| 프론트 파서 (머지 완료) | `fe/src/features/betting-events/api/adminBettingEventsApi.ts` |
| 대기 건 조회 (별도) | `GET /admin/betting-events/pending` |

**없는 것**

- 이벤트를 조회하는 엔드포인트. 관리자 컨트롤러에 `POST` 와 `GET pending` 둘뿐이다.
- 페이지네이션 DTO. `api_convention.md` §7 이 *"size 최대 100 은 목록 DTO 가 생길 때 들어간다"* 로 미룬 항목이다.
- 사용자용 목록 화면. FE 라우트가 `/ /login /signup /me /admin /admin/events /admin/events/new` 뿐이다.
  사용자용 카드 컴포넌트(`BettingEventCard.tsx`)는 만들어져 있으나 쓰는 곳이 없다.

**티켓 코멘트와 저장소가 다른 것 — 저장소를 믿는다** (`CLAUDE.md` §3)

| 코멘트가 말한 것 | 저장소의 실제 |
|---|---|
| "S15P21A503-233 이 `optionIndex` 를 **string** 으로 바꿨다" | `parseBettingEvent` 는 `typeof option.optionIndex !== 'number'` 로 검사한다. **number 다.** |
| "봉투 모양·페이지네이션 규격은 아직 아무도 안 정했다" | `docs/api_convention.md` §7 이 확정본으로 흡수했다. 이 계획은 컨벤션 문서를 따른다. |

## 3. 무엇을 할 것인가

### 3-1. 상태 파생

```
표시 상태 = (DB status == 'OPEN' && now >= closesAt − CLOSE_MARGIN_SECONDS) ? 'CLOSED' : DB status
```

- **DB 를 쓰지 않는다.** 전이의 주인은 계속 마감 잡이다(그 잡은 상태 변경 외에 잔여 베팅
  강제 제출까지 한다). 목록은 읽기 전용으로 같은 결론만 앞당긴다.
- `SETTLED` · `CANCELLED` 는 손대지 않는다. 시각이 아니라 체인 로그가 정하는 값이다.

### 3-2. 파일

새 컨트롤러 파일을 만들지 않는다. 기존 관리자 컨트롤러에 라우트 하나를 더한다.

| 파일 | 상태 | 내용 |
|---|---|---|
| `be/src/modules/betting-events/admin-betting-events.controller.ts` | 수정 | `@Get()` 추가. `AdminGuard` 는 클래스에 이미 걸려 있다 |
| `be/src/modules/betting-events/dto/list-betting-events.query.dto.ts` | 신규 | `page` · `size` · `status` |
| `be/src/modules/betting-events/dto/betting-events-page.response.dto.ts` | 신규 | `BettingEventOptionDto` · `BettingEventItemDto` · `BettingEventsPageDto` |
| `be/src/modules/betting-events/betting-events.service.ts` | 수정 | `listEvents()` 추가. `ConfigService` 주입해 `CLOSE_MARGIN_SECONDS` 를 읽는다 |
| `be/src/modules/betting-events/betting-events.service.spec.ts` | 수정 | 파생 판정 · 페이지 계산 · 필터 단위 테스트 |
| `be/test/admin-betting-events-list.e2e-spec.ts` | 신규 | 인가 · `size` 상한 · 응답 모양 |
| `docs/api_convention.md` | 수정 | §7 의 *"📌 아직 구현되지 않았다"* 주석 갱신 |

`betting-events.module.ts` 는 건드리지 않는다 — 컨트롤러가 이미 등록돼 있고 `ConfigModule` 은
`app.module.ts` 에서 `isGlobal: true` 다.

### 3-3. 요청

```
GET /api/v1/admin/betting-events?page=1&size=20&status=OPEN
```

| 파라미터 | 규칙 | 위반 시 |
|---|---|---|
| `page` | 정수, 1 이상, 기본 1 | 400 `VALIDATION_FAILED` |
| `size` | 정수, 1~100, 기본 20 | 400 `VALIDATION_FAILED` |
| `status` | `OPEN` \| `CLOSED` \| `SETTLED` \| `CANCELLED`, 생략 시 전 상태 | 400 `VALIDATION_FAILED` |

정의되지 않은 파라미터(`pageSize` 등)도 400 이다 — `forbidNonWhitelisted: true` 가 오타를 삼키지 않는다.
`sort` 파라미터는 두지 않는다. 정렬은 `createdAt` 내림차순 고정이다(`api_convention.md` §7).

### 3-4. 응답

```json
{ "success": true,
  "data": {
    "items": [{
      "id": "12",
      "title": "9/5 두산 vs LG",
      "description": null,
      "category": "KBO",
      "options": [{ "optionIndex": 0, "label": "두산 베어스" },
                  { "optionIndex": 1, "label": "LG 트윈스" }],
      "status": "OPEN",
      "startsAt": "2026-09-05T09:30:00.000Z",
      "closesAt": "2026-09-05T09:00:00.000Z",
      "displayClosesAt": "2026-09-05T08:59:45.000Z",
      "minBet": "1000",
      "maxBet": "100000",
      "createdAt": "2026-09-03T05:12:00.000Z"
    }],
    "page": 1, "size": 20, "totalElements": 137, "totalPages": 7 } }
```

- 필드 이름·타입은 **프론트 파서(`parseBettingEvent`)의 검사 목록과 1:1** 이다. 하나라도 어긋나면
  `TypeError` 로 **목록 전체가 안 뜬다.** 서버는 200 을 냈으므로 서버 로그에도 아무것도 안 남는다.
- `id` · `minBet` · `maxBet` 은 **DTO 단계에서 문자열로 바꾼다.** 인터셉터의 bigint 변환에 기대면
  Swagger 문서(DTO 타입)와 실제 응답이 갈라진다. `createEvent` 의 `nonce` 가 같은 이유로 그렇게 돼 있다.
- `totalPages` = `Math.ceil(totalElements / size)`. `totalElements` 가 0 이면 **0** 이다
  (1 로 두면 "1페이지 중 1페이지" 라면서 목록이 비어 있는 화면이 나온다).

### 3-5. 상태 필터는 파생 기준으로 건다

필터를 DB `status` 로만 걸면 `status=OPEN` 으로 조회했는데 응답 항목이 `CLOSED` 로 나오는 모순이
생긴다(§1-3 의 창 안에서). 필터도 같은 판정으로 건다.

| `status` | Prisma `where` |
|---|---|
| `OPEN` | `status='OPEN' AND closesAt > now + margin` |
| `CLOSED` | `status='CLOSED' OR (status='OPEN' AND closesAt <= now + margin)` |
| `SETTLED` · `CANCELLED` | `status=<값>` |
| 생략 | 조건 없음 |

`totalElements` 도 같은 `where` 로 센다.

### 3-6. 관리자용과 사용자용의 차이 — 지금은 "문" 뿐이다

179 가 붙으면 이렇게 된다.

```
GET /betting-events          @Public()     ← 179 (아직 없음)
GET /admin/betting-events    AdminGuard    ← 이 티켓
        ↓                          ↓
        └──── listEvents() ────────┘        ← 같은 응답
```

지금 두 화면이 요구하는 데이터가 같아서 응답을 나누지 않는다. 필드를 미리 넣으면 쓰는 곳 없는
필드가 생긴다(`CLAUDE.md` §2-2).

**나중에 넓히는 것은 안전하다** — `parseBettingEvent` 는 자기가 아는 키만 검사하고 그것만으로 새
객체를 만들기 때문에 **모르는 필드는 무시한다.** 프론트가 깨지는 것은 이름 변경·제거일 때뿐이다.

갈라질 것으로 보이는 지점(지금 만들지 않는다):

| 지점 | 관리자 | 사용자 |
|---|---|---|
| 운영 메타 (`txHash` · `chainEventId` · `createdBy`) | 필요해질 수 있음 | 넣을 이유 없음 |
| 체인 반영 대기 건 | 봐야 함 → **별도 엔드포인트** | 보면 안 됨 |
| 로그인 사용자 컨텍스트 ("내가 이미 베팅했는지") | 무의미 | 필요해짐 |

그래서 **서비스 메서드 하나 · 응답 DTO 하나 · 컨트롤러 라우트 둘**로 짠다. 갈라지는 순간
관리자 DTO 만 상속해 넓히면 되고, 그때까지 중복 코드가 없다.

## 4. 검증

| 단계 | 확인 방법 |
|---|---|
| 상태 파생 | 단위 테스트 — `status='OPEN'`, `closesAt = now + margin − 1초` 인 줄이 `CLOSED` 로 나온다 |
| 파생이 SETTLED/CANCELLED 를 안 건드림 | 단위 테스트 — 마감이 한참 지난 `SETTLED` 줄이 그대로 `SETTLED` |
| `displayClosesAt` | 단위 테스트 — `closesAt − CLOSE_MARGIN_SECONDS` 와 정확히 같다 |
| 최신순 | 단위 테스트 — `orderBy: { createdAt: 'desc' }` 로 호출된다 |
| 페이지 계산 | 단위 테스트 — `totalElements=137, size=20` → `totalPages=7`, `skip=(page−1)*size` |
| 필터 정합 | 단위 테스트 — `status=OPEN` 의 `where` 에 `closesAt > now + margin` 이 들어간다 |
| 인가 | e2e — 토큰 없음 401 · 일반 사용자 403 · 관리자 200 |
| `size` 상한 | e2e — `?size=101` → 400 `VALIDATION_FAILED` |
| 미정의 파라미터 | e2e — `?pageSize=20` → 400 |
| 프론트 파서 통과 | e2e 응답 본문의 필드 타입이 `parseBettingEvent` 검사 목록과 일치 |
| 모듈 경계 | `pnpm depcruise` |
| 최종 | MR 직전 `pnpm lint` · `pnpm typecheck` 각 1회, `pnpm test` |

시드(`be/prisma/seed.ts`)가 네 상태를 한 건씩 만들어 두므로 수동 확인에 그대로 쓴다.

## 5. 하지 않을 것

- **공개 경로 `GET /betting-events` 를 만들지 않는다.** S15P21A503-179 다.
- **체인 반영 대기 건을 목록에 넣지 않는다.** `pending_event_metadata` 에 `closesAt` · `minBet` ·
  `maxBet` 이 없어 목록 항목을 만들 수 없고, 상태 4종에 없는 값을 넣으면 프론트 파서가 던져
  **목록 전체가 안 뜬다.** 별도 엔드포인트가 이미 있다 → §7
- **마감 잡을 고치지 않는다.** S15P21A503-187 이 머지한 남의 코드이고 이 티켓의 파생은 읽기 전용이다.
- **상세 조회 · 응모 목록을 만들지 않는다.** S15P21A503-181 · 201 이다.
- **`category` 필터를 넣지 않는다.** 프론트가 보내지 않고 쓸 화면이 없다.
- **베팅 수 · 총 베팅액 · 배당률을 내려주지 않는다.** 배당률 파생은 S15P21A503-181 이다.
- **프론트 파일을 고치지 않는다.** 이 티켓의 목표가 "프론트 수정 없이 붙는 것" 이다.
- **`ResponseInterceptor` 를 고치지 않는다.** 페이지 정보가 `data` 안에 들어가므로 필요 없다.
- **`optionIndex` 를 문자열로 바꾸지 않는다.** 머지된 프론트 파서가 `number` 를 요구한다(§2).

## 6. 결정 사항

| # | 결정 | 근거 |
|---|---|---|
| ① | `id` 는 **`BettingEvent.id`**(DB PK, BigInt → 문자열) | 항상 존재하고 유일하다. `betting_options` · `bets` 가 참조하는 값이다. 체인 번호가 필요한 곳은 서버가 내부에서 `chainEventId` 로 바꾼다. **S15P21A503-181(상세)과 베팅 API 의 `{id}` 도 이 값으로 간다** |
| ② | 관리자 경로를 그대로 구현한다 (프론트 무수정) | S15P21A503-57 이 "별도 페이지 및 API" 로 설계했다 |
| ③ | 상태 필터는 **파생 기준** | 필터와 표시값이 항상 일치한다 (§3-5) |
| ④ | `description` 은 당분간 `null` | 생성 폼에 입력칸이 없다. 프론트 타입이 `string \| null` 이라 깨지지 않는다. 입력칸 추가는 이 티켓 범위가 아니다 |

## 7. 이 티켓 밖에서 처리할 것 — S15P21A503-235

[S15P21A503-235](https://ssafy.atlassian.net/browse/S15P21A503-235)("[FE] 반영 대기 중인 이벤트
확인 화면", 임지영, `해야 할 일`)이 **백엔드 확정을 기다리며 멈춰 있다.** 그 설명이 요구하는 것:

> 백엔드가 대기 중인 건을 조회할 방법을 먼저 확정해야 한다.
> - 별도 엔드포인트인지
> - 목록 응답에 pending 표시를 함께 내려주는 방식인지
>
> 그 형태가 정해진 뒤 착수한다.

**답은 "별도 엔드포인트" 이고 이미 구현돼 있다** — `GET /api/v1/admin/betting-events/pending`
(S15P21A503-177). 전달이 안 됐을 뿐이다. 이 계획의 §5 가 그 근거를 담고 있다.

코드 작업이 아니라 전달 사항이므로 **235 에 코멘트로 남긴다.** 문구는 사용자 확인 후 올린다.

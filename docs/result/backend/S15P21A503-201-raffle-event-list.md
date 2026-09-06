# [S15P21A503-201] 응모 이벤트 목록·상세 조회 API 구현 — 결과

| 항목 | 내용 |
|---|---|
| **티켓** | [S15P21A503-201](https://ssafy.atlassian.net/browse/S15P21A503-201) — `[BE] 응모 이벤트 목록·상세 조회 API 구현` |
| **구현 스토리** | `implements` [S15P21A503-143](https://ssafy.atlassian.net/browse/S15P21A503-143) `Slice 2.1.1` · [S15P21A503-144](https://ssafy.atlassian.net/browse/S15P21A503-144) `Slice 2.2.1` |
| **선행** | [S15P21A503-200](https://ssafy.atlassian.net/browse/S15P21A503-200) 등록 API |
| **브랜치** | `feature/S15P21A503-201-raffle-event-list` |
| **계획서** | [S15P21A503-201-raffle-event-list.md](../../plan/backend/S15P21A503-201-raffle-event-list.md) |
| **결과** | `GET /raffle-events`·`/:id` 신설. 그 과정에서 **저장소에 없던 세 번째 인증 모드(선택적 인증)**를 만들었다. |

---

## 0. 개념 정리

### 이 서버의 인증 모드가 셋이 됐다

전역 `JwtAuthGuard` 가 모든 라우트 앞에 서 있고, 라우트는 붙은 데코레이터로 모드가 갈린다.

| 모드 | 데코레이터 | 토큰을 보는가 | 잘못된 토큰 |
|---|---|---|---|
| 인증 필수 | (없음 — 기본값) | 본다. 없으면 401 | 401 |
| 공개 | `@Public()` | **아예 안 본다** | 무시하고 통과 |
| **선택적 인증** | `@OptionalAuth()` **(신규)** | 있으면 본다 | **401** |

세 번째가 이 티켓에서 생겼다. **공개와 다른 점이 핵심이다** — 공개는 로그인한 사용자가 유효한 토큰을 보내도 `request.user` 가 비어서, *"누구나 보되 로그인한 사람에게는 개인 정보를 얹는다"* 를 만들 수 없다.

### 왜 필요했나

완료 기준이 *"**내** 엔트리"*, *"**내** 마일리지 잔액"* 이라 사용자를 전제하는데, 베팅 이벤트 목록은 `@Public()` 이라 비로그인도 본다. 응모만 로그인을 요구하면 규칙이 갈린다.

**비로그인도 볼 수 있어야 한다(B안)** 로 정해서 장치를 만들었다.

### 파생 상태 — 응모의 `CLOSED` 는 저장되지 않는다

마감 잡을 두지 않기로 해서 `raffle_events.status` 에 실제로 저장되는 값은 `OPEN` 과 `DRAWN` 뿐이다. `CLOSED` 는 **조회할 때마다 `closesAt` 과 현재 시각을 비교해 만들어내는 값**이다.

```
저장:  OPEN ─────────────────────────► DRAWN
                    │
파생:               └── closesAt 지남 → CLOSED 로 보여준다 (DB 는 그대로 OPEN)
```

---

## 1. 무엇이 어디에 생겼나 (구조)

```
be/src/common/auth/
├── optional-auth.decorator.ts           [NEW]    @OptionalAuth() 마커
└── maybe-current-user.decorator.ts      [NEW]    @MaybeCurrentUser() — null 허용

be/src/modules/auth/guards/
├── jwt-auth.guard.ts                    [MODIFY] 토큰 없을 때의 분기 추가
└── jwt-auth.guard.spec.ts               [MODIFY] 선택적 인증 5건 추가

be/src/modules/raffle-events/
├── raffle-events.controller.ts          [NEW]    GET / · GET /:id
├── raffle-events.module.ts              [MODIFY] 컨트롤러 등록
├── raffle-events.service.ts             [MODIFY] listEvents · getEvent · 집계
├── raffle-events.service.spec.ts        [MODIFY] 조회 13건 추가
└── dto/
    ├── list-raffle-events.query.dto.ts        [NEW]
    ├── raffle-event-id.param.dto.ts           [NEW]
    ├── raffle-event-detail.response.dto.ts    [NEW]
    └── raffle-events-page.response.dto.ts     [NEW]

be/test/raffle-event-list.e2e-spec.ts     [NEW]    e2e 15건
```

**마이그레이션이 없다.** 스키마를 한 글자도 건드리지 않았다.

### 엔드포인트

```
GET /api/v1/raffle-events?page&size&status     목록
GET /api/v1/raffle-events/:id                  상세 (같은 모양)
```

응답 항목: `id` · `title` · `status`(파생) · `opensAt` · `closesAt` · `entryPrice` · `prize{}` · `totalEntries` · `myEntries` · `createdAt`
목록에만 추가로: `page` · `size` · `totalElements` · `totalPages` · `myMileageBalance`

---

## 2. 파일별로 무엇을 왜 (코드)

### 2-1. 가드 — 분기를 **토큰이 없을 때 안쪽**에 넣었다

```ts
const hasBearer = typeof header === 'string' && header.startsWith(BEARER_PREFIX);

if (!hasBearer) {
  const isOptional = this.reflector.getAllAndOverride(IS_OPTIONAL_AUTH_KEY, [...]);
  if (isOptional === true) return true;      // ← 익명으로 통과

  throw new AppException(ERROR_CODES.UNAUTHORIZED, ...);
}

request.user = await this.authService.authenticate(header.slice(BEARER_PREFIX.length));
```

**위치가 설계다.** 분기를 바깥(`@Public()` 검사 옆)에 뒀다면 선택적 인증 라우트가 토큰 검증을 통째로 건너뛰어 공개와 같아진다. 토큰이 **없을 때만** 갈라지므로, 토큰이 있으면 그 아래 검증 경로가 평소와 똑같이 돈다.

**잘못된 토큰을 익명으로 삼키지 않는다.** `catch` 로 감싸 익명 처리하면, 세션이 만료된 사용자가 *목록은 보이는데 개인 필드만 비어 있는* 화면을 만난다. **"내 응모 기록이 사라졌다"** 로 읽히지 원인이 드러나지 않는다.

**기존 라우트는 코드가 그대로다.** `@Public()` 판정과 인증 필수 경로에 손대지 않았다 — 새 메타데이터가 붙은 라우트에서만 새 분기가 돈다.

### 2-2. `@MaybeCurrentUser` — 던지지 않는 짝

기존 `@CurrentUser` 는 `request.user` 가 없으면 **예외를 던진다**(개발 실수로 간주). 선택적 인증에서는 비로그인이 정상 상태라 그 계약이 맞지 않아 별도 데코레이터를 뒀다. `request.user ?? null` 이 전부다.

### 2-3. 서비스 — 시각을 **한 번만** 읽는다

```ts
const now = new Date();
const where = buildStatusFilter(query.status, now);
// ... rows.map((row) => toItem(row, now, ...))
```

필터와 매핑이 각자 시계를 읽으면 그 사이 수 ms 에 마감이 지난 이벤트가 **필터에는 `OPEN` 으로 잡혔는데 응답에는 `CLOSED` 로 나가는** 상태가 된다. `?status=OPEN` 을 요청했는데 `CLOSED` 가 섞여 오는 것이다.

**상태 필터도 파생 기준이다.**

```ts
if (status === OPEN)   return { status: OPEN, closesAt: { gt: now } };
if (status === CLOSED) return { status: OPEN, closesAt: { lte: now } };
return { status };
```

베팅 이벤트의 `buildStatusFilter` 와 모양은 같지만 `CLOSED` 분기가 다르다 — 베팅은 저장된 `CLOSED` 도 있어 `OR` 로 묶지만, 응모는 저장값이 `OPEN`·`DRAWN` 뿐이라 **`OR` 이 필요 없다.**

### 2-4. 집계 — `count` 가 아니라 `SUM(quantity)`

`RaffleEntry` 한 줄이 여러 엔트리를 담고, 같은 사람이 같은 이벤트에 여러 번 투입할 수 있다(`UNIQUE(raffleEventId, userId)` 가 **없는 것이 의도**다). **줄 수를 세면 틀린다.**

e2e 가 이 구분을 실물로 잡는다 — 회원이 2·3 두 줄, 관리자가 4 한 줄이면 합계는 **9** 이고 줄 수는 3 이다.

```ts
const grouped = await this.prisma.raffleEntry.groupBy({
  by: ['raffleEventId'],
  where: { raffleEventId: { in: eventIds }, ...(userId && { userId: BigInt(userId) }) },
  _sum: { quantity: true },
});

// 키를 문자열로 바꾼다. BigInt 를 그대로 Map 키로 쓰면 조회가 늘 빗나간다.
return new Map(grouped.map((row) => [row.raffleEventId.toString(), row._sum.quantity ?? 0]));
```

집계 범위를 **현재 페이지의 `eventIds`** 로 좁힌다. 페이지가 20건이어도 쿼리는 한 번이라 N+1 이 없다.

### 2-5. `null` 과 `0` 은 다른 뜻이다

| 값 | 뜻 |
|---|---|
| `myEntries: 3` | 로그인했고 3 엔트리 넣음 |
| `myEntries: 0` | **로그인했고 안 넣음** |
| `myEntries: null` | **비로그인 — 알 수 없음** |

`myMileageBalance` 도 같다. 비로그인을 `0` 으로 뭉개면 화면이 *"잔액 0원"* 이라고 말하게 된다.

---

## 3. 검증 결과

| 명령 | 결과 |
|---|---|
| `pnpm --filter be test` | **27 suites / 489 통과** (신규 18: 가드 5 + 서비스 13) |
| `pnpm --filter be test:e2e` | **19 suites / 299 통과, 실패 0** (신규 15) |
| `pnpm --filter be lint` · `typecheck` | 통과 |
| `pnpm --filter be depcruise` | 178 모듈 / **위반 0** |

### 전역 가드 회귀가 이 티켓의 핵심 검증이다

기존 e2e 284건이 그대로 통과했다. 특히 `auth-guard.e2e-spec.ts` — 인증이 필요한 엔드포인트가 열리지 않았다는 것을 실물로 확인한 셈이다.

### 무엇을 나눠서 보는가

**단위(가드) 5건** — 토큰 없음 → 익명 / 유효 토큰 → 주입 / **잘못된 토큰 → 401** / `Bearer` 아닌 헤더 → 익명 / `@Public()` 과 겹치면 공개가 이김.

**단위(서비스) 13건** — 파생 상태, 필터 구성, 집계 0 채우기, `null` vs `0`, 0건 숏서킷.

**e2e 15건** — 목이 볼 수 없는 것: 선택적 인증이 실물로 도는가, 집계가 진짜 합계인가(9 vs 3), 봉투, 쿼리·경로 파라미터 검증.

**e2e 가 만드는 표본 하나가 중요하다** — `closesAt` 이 지난 `OPEN` 행. 시드에 그런 행이 없고 마감 잡도 없어서, 파생 `CLOSED` 는 이 스펙에서만 확인된다. 저장값이 여전히 `OPEN` 이라는 것도 함께 단언한다.

---

## 4. 아직 안 끝난 것 / 남은 위험

### 4-1. 🔴 `develop` 의 FE typecheck 가 깨져 있다 — 이 티켓과 무관

```
fe/src/features/betting-events/api/publicBettingEventsApi.ts(83,5)
error TS2322: Type '{...}[]' is not assignable to type 'BettingEvent[]'
```

- 이 브랜치는 `fe/` 를 **한 줄도 건드리지 않았다**
- `caa3d75 feat: [S15P21A503-298] 사용자 이벤트 목록 화면 구현` 이 넣은 것이고 `develop` 에서 직접 재현했다

**루트 `pnpm typecheck` 가 워크스페이스 전체를 돌리므로 MR 체크리스트의 "타입체크 통과" 를 지금 상태로는 만족시킬 수 없다.** 다른 파트 영역이라 고치지 않았다. FE 담당자에게 알려야 한다.

### 4-2. 계획서와 어긋난 것 — 마일리지 조회는 숏서킷하지 않았다

계획서 §3-4 는 *"0건이면 집계 쿼리와 **마일리지 조회**를 아예 실행하지 않는다"* 였으나 **마일리지는 그대로 조회한다.**

마일리지는 `eventIds` 와 무관한 사용자 잔액이다. 0건일 때 건너뛰면 **로그인한 사용자가 빈 페이지에서 `myMileageBalance: null` 을 받는데, `null` 은 "비로그인" 이라는 뜻**이라 의미가 깨진다. 숏서킷은 `groupBy` 에만 걸었다(`eventIds.length === 0` 가드).

### 4-3. `@OptionalAuth()` 를 쓰는 라우트가 아직 둘뿐이다

베팅 이벤트 목록은 `@Public()` 그대로 뒀다 — 이 티켓의 범위가 아니다. 다만 **베팅 목록도 "로그인하면 내 베팅을 함께 보여준다" 가 필요해지면 같은 장치를 쓰면 된다.** 그때 `@Public()` → `@OptionalAuth()` 로 바꾸는 것이 그 티켓의 일이다.

### 4-4. 수동 검증을 하지 않았다

Swagger 로 직접 호출해 보지는 않았다. e2e 가 같은 앱(`configureApp`)을 세워 검사하므로 계약 수준은 확인됐지만, 문서 렌더링과 실제 브라우저 흐름은 눈으로 보지 않았다.

### 4-5. 상세에 페이지네이션된 엔트리 목록이 없다

*"누가 응모했는지"* 를 보여주는 화면이 필요해지면 별도 엔드포인트가 필요하다. 완료 기준에 없어서 만들지 않았다.

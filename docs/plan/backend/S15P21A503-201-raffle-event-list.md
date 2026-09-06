# [S15P21A503-201] 응모 이벤트 목록·상세 조회 API 구현 — 계획서

| 항목 | 내용 |
|---|---|
| **티켓** | [S15P21A503-201](https://ssafy.atlassian.net/browse/S15P21A503-201) — `[BE] 응모 이벤트 목록·상세 조회 API 구현` |
| **구현 스토리** | `implements` [S15P21A503-143](https://ssafy.atlassian.net/browse/S15P21A503-143) `Slice 2.1.1` · [S15P21A503-144](https://ssafy.atlassian.net/browse/S15P21A503-144) `Slice 2.2.1` |
| **선행** | [S15P21A503-200](https://ssafy.atlassian.net/browse/S15P21A503-200) 등록 API (완료·머지됨) |
| **브랜치** | `feature/S15P21A503-201-raffle-event-list` (`origin/develop` 기준) |
| **담당** | 이예준 |
| **우선순위** | Medium |
| **스토리 포인트** | **3 → 5** (선택적 인증 장치가 범위에 들어옴, 아래 3-1) |

---

## 완료 기준 (티켓 명시)

1. 최신순 고정
2. 종료 이벤트도 상태와 함께 노출
3. **총 엔트리**와 **내 엔트리**는 집계로 파생
4. **내 마일리지 잔액**을 목록에 동봉

티켓에 확정된 제약:

- 상태는 저장값이 아니라 **조회 시점 파생값** (`closesAt` 지난 `OPEN` → `CLOSED`)
- 상품은 **단수 `prize`** (`-200` 응답과 모양 일치)

**추가 확정 (Q1 → B안)**: 비로그인도 목록·상세를 볼 수 있어야 한다. 사용자 전용 필드는 `null` 로 나간다.

---

## 1. 왜 이 작업이 필요한가 (배경)

`-200` 이 머지되어 응모 이벤트를 만들 수 있게 됐지만 **API 로 되읽을 방법이 없다.** 지금은 DB 를 직접 보거나 e2e 를 돌려야 확인된다.

원래 순서는 `-200 → -202(투입) → -201` 이었으나 `-201` 을 앞으로 당겼다. `-202` 를 먼저 만들면 투입 결과도 대상 이벤트도 눈으로 볼 수 없는 채로 SP 를 더 쌓는다. 당초 `-202` 를 앞세운 근거(*"집계를 검증하려면 엔트리가 있어야 한다"*)는 **`seed.ts` 가 이미 엔트리를 넣고 있어** 약했다.

---

## 2. 현재 상태

### 2-1. 있는 것

`be/src/modules/raffle-events/` 에 모듈·관리자 컨트롤러·서비스·DTO 가 있다. **기존 모듈에 얹는다.**

시드가 두 이벤트를 넣는다.

| | status | closesAt | 엔트리 |
|---|---|---|---|
| 9월 KBO 굿즈 응모 | `OPEN` | +5일 | 4줄 (user01 2줄 포함) |
| 8월 잠실 시즌권 응모 | `DRAWN` | −10일 | 4줄 |

`closesAt` 이 과거인 `OPEN` 행은 없다 — **파생 `CLOSED` 는 e2e 가 직접 만들어 검증한다.**

### 2-2. 따라야 할 패턴

- **목록·페이지네이션** — [betting-events.service.ts](../../../be/src/modules/betting-events/betting-events.service.ts) `listEvents`, [betting-events-page.response.dto.ts](../../../be/src/modules/betting-events/dto/betting-events-page.response.dto.ts), [list-betting-events.query.dto.ts](../../../be/src/modules/betting-events/dto/list-betting-events.query.dto.ts) (`DEFAULT_PAGE=1` · `DEFAULT_SIZE=20` · `MAX_SIZE=100`)
- **상태 파생** — 같은 파일의 `deriveStatus` · `buildStatusFilter`
- **경로 파라미터** — [charge-id.param.dto.ts](../../../be/src/modules/point-transactions/dto/charge-id.param.dto.ts). `BIGINT` 라 `ParseIntPipe` 를 쓰지 않는다

### 2-3. ⚠️ 없는 것 — 선택적 인증

현재 저장소는 라우트가 **완전 공개(`@Public()`) 아니면 완전 인증** 둘뿐이다.

- `JwtAuthGuard` 는 `@Public()` 이면 토큰을 **아예 보지 않고** 통과시킨다 → 로그인한 사용자가 유효한 토큰을 보내도 `request.user` 가 안 채워진다
- [current-user.decorator.ts](../../../be/src/common/auth/current-user.decorator.ts) 의 `@CurrentUser` 는 `request.user` 가 없으면 **예외를 던진다**

B안을 하려면 이 장치를 만들어야 한다. **전역 가드를 건드리는 변경**이라 3-1 에 따로 뗐다.

---

## 3. 무엇을 할 것인가 (변경 상세)

### 3-0. 파일 변경 전체 구조

```text
be/src/
├── common/auth/
│   ├── optional-auth.decorator.ts          [NEW]    @OptionalAuth() 메타데이터 마커
│   └── maybe-current-user.decorator.ts     [NEW]    @MaybeCurrentUser() (null 허용)
├── modules/auth/guards/
│   ├── jwt-auth.guard.ts                   [MODIFY] isOptional 분기 추가
│   └── jwt-auth.guard.spec.ts              [MODIFY] 선택적 인증 단위 테스트 추가
└── modules/raffle-events/
    ├── raffle-events.module.ts             [MODIFY] RaffleEventsController 등록
    ├── raffle-events.controller.ts         [NEW]    GET /, GET /:id
    ├── raffle-events.service.ts            [MODIFY] listEvents(), getEventDetail()
    └── dto/
        ├── list-raffle-events.query.dto.ts     [NEW] page · size · status
        ├── raffle-event-id.param.dto.ts        [NEW] /^[1-9]\d*$/ (BigInt 안전 파라미터)
        ├── raffle-events-page.response.dto.ts  [NEW] 목록 응답 (items, 페이징, myMileageBalance)
        └── raffle-event-detail.response.dto.ts [NEW] 상세/항목 DTO (prize 포함)
```

### 3-1. 선택적 인증 장치 — 전역 가드 및 공용 데코레이터

세 곳을 건드린다. **모두 가산적(additive)이라 기존 라우트의 동작은 바뀌지 않는다.**

**① `be/src/common/auth/optional-auth.decorator.ts` (신규)**
- `@OptionalAuth()` 메타데이터 마커 (`IS_OPTIONAL_AUTH_KEY`). `@Public()` 과 동일한 구조.

**② `be/src/modules/auth/guards/jwt-auth.guard.ts` (분기 추가)**
- `isPublic` 검사 바로 뒤에 `isOptional` 검사를 둔다 (핸들러 레벨 우선).
- `request` 를 꺼낸 뒤 헤더 유무를 검사한다:

```ts
const isOptional = this.reflector.getAllAndOverride<boolean | undefined>(
  IS_OPTIONAL_AUTH_KEY,
  [context.getHandler(), context.getClass()],
);
if (isOptional === true) {
  const header = request.headers.authorization;
  // 헤더가 없으면 익명으로 통과. 있으면 평소대로 검증한다.
  if (typeof header !== 'string' || !header.startsWith(BEARER_PREFIX)) {
    return true;
  }
  request.user = await this.authService.authenticate(
    header.slice(BEARER_PREFIX.length),
  );
  return true;
}
```

**③ `be/src/common/auth/maybe-current-user.decorator.ts` (신규)**
- `request.user ?? null` 반환 (`AuthenticatedUser | null`). 예외를 던지지 않는다.

**D1. 토큰이 있는데 잘못됐으면 401 이다 — 익명으로 떨어뜨리지 않는다.**
만료·위조 토큰을 조용히 익명으로 처리하면 사용자는 목록은 보이는데 `myEntries` 가 `null` 인 상태를 만난다. **"내 응모 기록이 사라졌다"** 로 읽히지 실제 원인(세션 만료)이 드러나지 않는다. 헤더가 **아예 없을 때만** 익명이고, 있으면 평소와 똑같이 검증한다. `catch` 로 삼키지 않는 이유가 이것이다.

### 3-2. 컨트롤러 신설 `raffle-events.controller.ts`

```
GET /api/v1/raffle-events        목록 (Query: ListRaffleEventsQueryDto)
GET /api/v1/raffle-events/:id    상세 (Param: RaffleEventIdParamDto)
```

- 클래스 레벨에 `@OptionalAuth()`, 파라미터에 `@MaybeCurrentUser() user: AuthenticatedUser | null`.
- 상세 조회 시 대상 이벤트가 없으면 `404 NOT_FOUND` (`AppException(ERROR_CODES.NOT_FOUND, HttpStatus.NOT_FOUND, '이벤트를 찾을 수 없습니다.')`) 발생.

### 3-3. 요청/파라미터 DTO

**① 목록 쿼리: `list-raffle-events.query.dto.ts`**
- `page`(≥1, 기본 1) · `size`(1~100, 기본 20) · `status`(선택, `@IsIn(RAFFLE_EVENT_STATUSES)`).
- **상태 판정 기준 시각 단일화**: 서비스 진입 시 `const now = new Date();` 를 단 한 번 생성해 필터(`buildStatusFilter`)와 항목 매핑(`toItem`)에 동일하게 넘긴다 — 수 ms 차이로 인한 경계 상태 불일치를 방지한다.

```
OPEN    → status = OPEN  AND closesAt >  now
CLOSED  → status = OPEN  AND closesAt <= now      ← 저장값에 CLOSED 가 없어 OR 이 필요 없다
DRAWN   → status = DRAWN
```

**② 경로 파라미터: `raffle-event-id.param.dto.ts`**
- `charge-id.param.dto.ts` 패턴 적용. BigInt 정밀도 유실 방지 및 `SyntaxError` 방지:
  ```ts
  @Matches(/^[1-9]\d*$/, { message: 'id는 앞자리 0이 없는 양의 정수여야 합니다.' })
  id!: string;
  ```

### 3-4. 집계 — `SUM(quantity)` 및 최적화

`RaffleEntry` 한 줄이 여러 엔트리를 담고 복수 투입도 허용된다. **줄 수를 세면 틀린다.**

```
totalEntries = SUM(quantity) WHERE raffleEventId IN (현재 페이지 IDs)
myEntries    = SUM(quantity) WHERE raffleEventId IN (현재 페이지 IDs) AND userId = ?
```

- **범위 한정 (`in: eventIds`)**: 전체 테이블이 아니라 현재 페이지의 `eventIds` 로만 한정하여 집계한다.
- **조회 0건 숏서킷**: `rows.length === 0` 이면 집계 쿼리와 마일리지 조회를 아예 실행하지 않고 즉시 빈 결과를 반환한다.
- **BigInt Map 키 주의**: Prisma `groupBy` 결과의 `raffleEventId` 는 `BigInt` 이므로 `Map<string, number>` (키: `id.toString()`) 로 매핑해 참조 비교 오류를 방지한다.
- **단건 상세 조회**: 단건(`GET /:id`)은 `aggregate` 로 가볍게 처리한다.
- **비로그인이면 `myEntries` 는 `null` 이다.** `0` 이 아니다 — `0`(로그인했고 안 넣음)과 `null`(모름)은 화면에서 다르게 보여야 한다.

### 3-5. 내 마일리지 잔액

`users.mileageBalance` 를 목록 응답 `data` 객체 안에 **형제로** 동봉한다(완료 기준 4). 이벤트마다 같은 값이라 항목이 아니라 페이지 수준이다. `BigInt` 라 문자열. **비로그인이면 `null`.**

### 3-6. 응답 DTO

**목록 (`RaffleEventsPageDto`)**
- `items[]` · `page` · `size` · `totalElements` · `totalPages` · `myMileageBalance`(`string | null`)
- `totalPages`: `totalElements === 0 ? 0 : Math.ceil(totalElements / size)` (0건이면 0페이지).

**항목/상세 (`RaffleEventDetailDto` / `RaffleEventItemDto`)**
- `id`(문자열) · `title` · `status`(파생) · `opensAt` · `closesAt` · `entryPrice`(문자열) · `prize { id, rank, name, quantity, description, imageUrl }` · `totalEntries`(number) · `myEntries`(`number | null`) · `createdAt`

**D2. 엔트리 수는 number 다.** `RaffleEntry.quantity` 가 `Int` 라 합계가 `BigInt` 가 아니다. `entryPrice`(`BigInt` → 문자열)와 타입이 갈리지만 근거가 다르니 그게 맞다.

**D3. 상세는 목록 항목과 같은 모양이다.** Slice 2.2.1 이 목록에 없는 필드를 요구하지 않는다. 다르게 만들면 프론트가 타입을 둘로 든다.

---

## 4. 검증 계획

```text
1. [단위-가드] @OptionalAuth 라우트에서 토큰 없음 → 통과·user 없음
                                     유효 토큰 → 통과·user 주입
                                     잘못된 토큰 → 401 (D1)
   - 검증 명령: pnpm --filter be test -- jwt-auth.guard.spec.ts
2. [단위-서비스] 상태 파생 · 필터 구성 · 집계 0 채우기 · 비로그인 null · 존재하지 않는 ID 404
   - 검증 명령: pnpm --filter be test -- raffle-events.service.spec.ts
3. [e2e] 목록·상세·페이지네이션·상태 필터·집계·잔액 동봉
         비로그인 200 + 사용자 필드 null / 만료 토큰 401
         closesAt 지난 OPEN 행을 만들어 파생 CLOSED 확인
         존재하지 않는 id 조회 시 404 NOT_FOUND / 잘못된 id 형식 400 VALIDATION_FAILED
   - 검증 명령: pnpm --filter be test:e2e raffle-event-list
4. [회귀] **기존 인증 e2e 가 그대로 통과하는지가 핵심이다** (전역 가드를 건드렸다)
   - 검증 명령: pnpm --filter be test && pnpm --filter be test:e2e
5. [경계] pnpm --filter be depcruise
6. [정적] MR 직전 각각 한 번만 — pnpm lint / pnpm typecheck
```

---

## 5. 하지 않을 것 (범위 제한)

- **기존 라우트를 선택적 인증으로 바꾸지 않는다** — 베팅 목록은 `@Public()` 그대로 둔다. 이 티켓은 장치를 만들고 응모 조회에만 쓴다
- **투입·추첨·결과** — `-202` · `-203` · `-204`
- **관리자 전용 목록** — 티켓에 없다. 관리자도 같은 조회를 쓴다
- **수정·삭제** — 티켓에 없다
- **상품 다단** — `rank=1` 단수 확정
- **마이그레이션 · `seed.ts` 수정** — 스키마를 건드리지 않는다. 시드는 `-203` 담당 범위다
- **정렬 옵션** — 최신순 고정(완료 기준 1)

---

## 6. 남은 위험

**전역 `JwtAuthGuard` 를 건드린다.** 잘못되면 인증이 필요한 엔드포인트가 열릴 수 있고, 그건 관리자 API 에서 바로 사고다.

완화책 셋:

1. 변경이 **가산적**이다 — 새 메타데이터 키가 붙은 라우트에서만 새 분기가 돈다. `@Public()` 과 기본(인증 필수) 경로는 코드가 그대로다
2. 가드 단위 스펙(`jwt-auth.guard.spec.ts`)이 이미 있어 거기에 케이스를 더한다
3. e2e 284건이 가드를 실물로 검사한다 — `auth-guard.e2e-spec.ts` 가 특히 그렇다. **회귀가 나면 거기서 잡힌다**

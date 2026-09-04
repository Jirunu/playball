# [S15P21A503-200] 응모 이벤트 등록 API 구현 — 계획서

| 항목 | 내용 |
|---|---|
| **티켓** | [S15P21A503-200](https://ssafy.atlassian.net/browse/S15P21A503-200) — `[BE] 응모 이벤트 등록 API 구현` |
| **상위 에픽** | [S15P21A503-98](https://ssafy.atlassian.net/browse/S15P21A503-98) `[DEV] 2.0 관리자가 응모 이벤트를 등록한다.` |
| **구현 스토리** | `implements` [S15P21A503-142](https://ssafy.atlassian.net/browse/S15P21A503-142) `Slice 2.0.1 관리자가 응모 이벤트를 등록한다` |
| **후속** | `blocks` [S15P21A503-202](https://ssafy.atlassian.net/browse/S15P21A503-202) (투입) → -203 (추첨) → -204 (결과) |
| **브랜치** | `feature/S15P21A503-200-raffle-event-create` (`origin/develop` 기준) |
| **담당** | 이예준 |
| **우선순위** | Medium |
| **스토리 포인트** | 3 |

---

## 완료 기준 (티켓 명시)

1. 이벤트와 상품을 **함께** 생성한다
2. 기준 마일리지(`entryPrice`)와 당첨 인원(`RafflePrize.quantity`)을 입력받는다
3. **체인을 거치지 않는다**

---

## 1. 왜 이 작업이 필요한가 (배경)

응모/추첨 Slice 2.x 다섯 작업의 **뿌리**다. `raffle_events` 행이 없으면 조회(-201)·투입(-202)·추첨(-203)·결과(-204)를 만들 수도, 검증할 수도 없다. 그래서 `blocks -202` 를 걸어 뒀다.

배팅 이벤트와 결정적으로 다른 점은 **전면 오프체인**이라는 것이다. 배팅 생성은 체인에 트랜잭션을 던지고 인덱서가 결합할 때까지 기다리는 비동기 흐름이라 응답에 이벤트 번호가 없다. 응모는 그런 것이 없다 — **DB 쓰기 한 번으로 끝나고 응답에 완성된 이벤트를 담을 수 있다.** 대기소(`PendingEventMetadata`)도, 메타데이터 해시도, 장기 잔류 감시도 필요 없다.

---

## 2. 현재 상태

### 2-1. 코드 — 없다

`be/src/modules` 에 `auth` · `betting-events` · `point-transactions` · `users` 뿐이고 **raffle 모듈이 없다.** `be/src` 전체에 raffle 이름을 가진 소스가 0건이다.

### 2-2. 스키마 — 완비돼 있다

`be/prisma/schema.prisma` 에 4종이 이미 있다. 이 티켓은 **마이그레이션이 필요 없다.**

```
RaffleEvent   id · title · opensAt · closesAt · entryPrice(BigInt) · status
              randomValue · formula · drawnAt · createdBy
RafflePrize   id · raffleEventId · rank · name · quantity · description · imageUrl
              @@unique([raffleEventId, rank])
RaffleEntry   (−202 가 쓴다)
RaffleWinner  (−203 이 쓴다)
```

### 2-3. 시드 — 이미 응모 데이터를 넣고 있다

`be/prisma/seed.ts` 가 OPEN 1건 + DRAWN 1건을 상품·엔트리·당첨자와 함께 만든다. 화면·시연이 막히지 않는다.

**그 시드의 주석이 상품 운용 방식을 이미 정해 뒀다:**

```ts
// 프로토타입 운용: 이벤트당 rank=1 한 줄, quantity = 당첨 인원수.
```

즉 **상품은 이벤트당 한 줄(`rank=1`)이고 `quantity` 가 당첨 인원**이다. 스키마가 `rank` 다단을 지원하지만 프로토타입 범위가 아니다. 티켓의 *"당첨 인원을 입력받으며"* 와도 맞는다.

### 2-4. 따라야 할 패턴 — `betting-events`

관리자 전용 생성 API 는 [admin-betting-events.controller.ts](../../../be/src/modules/betting-events/admin-betting-events.controller.ts) 가 기준이다. `@Controller('admin/...')` + `@UseGuards(AdminGuard)` + `@ApiBearerAuth()`.
모듈 구성은 [betting-events.module.ts](../../../be/src/modules/betting-events/betting-events.module.ts) 를 따르되 **`AdminTxModule` 을 import 하지 않는다** — 체인을 안 쓴다.

### 2-5. 마감 판정 — 조회 시점 파생으로 확정됨

`CLOSED` 는 저장하지 않는 파생 전용 값으로 정했다(-201 · -202 · -203 티켓에 반영 완료).
**이 티켓은 `status: 'OPEN'` 만 저장하면 된다.**

---

## 3. 무엇을 할 것인가 (변경 상세)

### 3-1. 새 모듈 `be/src/modules/raffle-events/`

```
raffle-events.module.ts                          imports: [PrismaModule]  ← 체인 없음
admin-raffle-events.controller.ts                POST /api/v1/admin/raffle-events
raffle-events.service.ts                         createEvent()
dto/create-raffle-event.request.dto.ts
dto/create-raffle-event.response.dto.ts
```

`be/src/app.module.ts` 의 `imports` 에 `RaffleEventsModule` 을 더한다.

### 3-2. 요청 DTO

요청과 응답의 대칭성 및 프론트엔드 연동(상품 설명·이미지 렌더링)을 위해 상품 정보를 중첩 객체(`prize`)로 받는다.

```ts
// CreateRafflePrizeRequestDto
name: string;         // @Length(1, 200)
quantity: number;     // @IsInt, @Min(1) -> RafflePrize.quantity
description?: string; // @IsOptional, @Length(1, 1000)
imageUrl?: string;    // @IsOptional, @Length(1, 500)
```

| 필드 | 타입 | 필수 여부 | 검증 |
|---|---|---|---|
| `title` | string | 필수 | `@Length(1, 200)` — `VarChar(200)` |
| `opensAt` | string | 필수 | `@IsISO8601` + UTC 오프셋 접미사 필수 |
| `closesAt` | string | 필수 | 동일 |
| `entryPrice` | string | 필수 | `@Matches(/^[1-9][0-9]*$/)` — BigInt 라 **문자열** |
| `prize` | object | 필수 | `@ValidateNested`, `@Type(() => CreateRafflePrizeRequestDto)` |
| `prize.name` | string | 필수 | `@Length(1, 200)` |
| `prize.quantity` | number | 필수 | `@IsInt` `@Min(1)` → `RafflePrize.quantity` (당첨 인원수) |
| `prize.description` | string | 선택 | `@IsOptional` `@Length(1, 1000)` |
| `prize.imageUrl` | string | 선택 | `@IsOptional` `@Length(1, 500)` |

시각의 UTC 오프셋 필수 규칙은 [create-betting-event.request.dto.ts](../../../be/src/modules/betting-events/dto/create-betting-event.request.dto.ts) 의 `UTC_OFFSET_SUFFIX` 를 그대로 따른다 — 서버 실행 환경 시간대에 따라 해석이 흔들리는 것을 막는다.

`entryPrice` 를 문자열로 받는 이유는 배팅의 `minBet`/`maxBet` 과 같다. BigInt 라 number 로 받으면 조용히 정밀도를 잃는다.

### 3-3. 서비스 — 정합성 검증 + 단일 트랜잭션

필드 간 관계 검증은 배팅과 같이 서비스에 둔다(`assertConsistent`).

- `closesAt` 이 미래여야 한다 (`closesAt > now`) — 만들자마자 마감된 이벤트를 막는다
- `opensAt < closesAt` 이어야 한다
- 검증 실패 시 `AppException(ERROR_CODES.VALIDATION_FAILED, HttpStatus.BAD_REQUEST, '입력값이 올바르지 않습니다.', details)` 발생

생성은 Prisma 의 **관계 중첩 생성(`nested create`)** 을 사용한다. 완료 기준 1번(*"함께 생성"*)을 만족하며, 별도의 `$transaction` 명시 없이 단일 DB 트랜잭션으로 원자성이 보장된다.

```ts
await this.prisma.raffleEvent.create({
  data: {
    title: dto.title,
    opensAt: new Date(dto.opensAt),
    closesAt: new Date(dto.closesAt),
    entryPrice: BigInt(dto.entryPrice),
    status: 'OPEN',
    createdBy: BigInt(user.userId), // AuthenticatedUser.userId -> creator User FK
    prizes: {
      create: {
        rank: 1,
        name: dto.prize.name,
        quantity: dto.prize.quantity,
        description: dto.prize.description,
        imageUrl: dto.prize.imageUrl,
      },
    },
  },
  include: { prizes: true },
});
```

`createdBy` 는 `AuthenticatedUser` 의 `userId`(문자열)를 `BigInt` 로 변환하여 저장하며, DB 외래키 제약조건(`creator User`)을 만족한다.

### 3-4. 응답 DTO

체인을 안 거치므로 **완성된 이벤트를 그대로 돌려준다** — 배팅처럼 `txHash` 접수증을 주지 않는다.

`id`(문자열, BigInt) · `title` · `status` · `opensAt` · `closesAt` · `entryPrice`(문자열) · `prize { id, rank, name, quantity, description, imageUrl }` · `createdAt`

(BigInt 필드는 `ResponseInterceptor` 가 자동으로 문자열로 직렬화하여 내려준다.)

---

## 4. 검증 계획

```text
1. [단위] 정합성 검증과 트랜잭션 구성
   - 검증 명령: pnpm --filter be test -- raffle-events.service.spec.ts
2. [e2e] 관리자 생성 성공 · 비관리자 403 · 비로그인 401 · 잘못된 입력 400
   - 검증 명령: pnpm --filter be test:e2e admin-raffle-event-create
3. [회귀] 백엔드 단위·E2E 전체
   - 검증 명령: pnpm --filter be test && pnpm --filter be test:e2e
4. [경계] 모듈 경계 검사
   - 검증 명령: pnpm --filter be depcruise
5. [정적] MR 직전 각각 한 번만
   - 검증 명령: pnpm lint / pnpm typecheck
```

---

## 5. 하지 않을 것 (범위 제한)

- **조회 API 를 만들지 않는다** — 목록·상세는 -201 이다. 이 티켓은 POST 하나다
- **투입·추첨·결과** — -202 · -203 · -204
- **상품 다단(rank 2 이상)** — 프로토타입은 `rank=1` 고정이다(2-3 근거). 스키마는 지원하지만 지금 쓰지 않는다
- **수정·삭제 API** — 티켓에 없다
- **마이그레이션** — 스키마가 이미 있다. `schema.prisma` 를 건드리지 않는다
- **체인 연동** — 완료 기준이 *"체인을 거치지 않는다"* 이다. `AdminTxModule` 을 import 하지 않는다
- **`@app/shared` 에 상수 추가** — `RAFFLE_EVENT_STATUSES` 가 이미 있다
- **신규 도메인 에러 코드 추가** — `VALIDATION_FAILED`(400), `UNAUTHORIZED`(401), `FORBIDDEN`(403) 등 기존 공통 에러 코드만 사용 (`docs/api_convention.md` §4 준수)

---

## 6. 설계 결정 사항 (확정)

- **D1. `opensAt` 은 입력받는다**
  - 근거: 스키마 컬럼 존재, 시드 데이터 과거/미래 설정, 그리고 후속 티켓(-202 투입 API)의 *"시작 전 투입 차단"* 완료 기준을 충족하기 위해 예약 오픈 시각을 입력받는다.
- **D2. 상품은 1개(`rank=1`)로 고정한다**
  - 근거: 티켓 완료 기준이 *"기준 마일리지(`entryPrice`)와 당첨 인원(`RafflePrize.quantity`)을 입력받는다"* 로 단수 상품을 전제하고 있으며, 시드 가이드라인과도 일치한다.
- **D3. 응답에 생성된 상품 정보를 포함한다**
  - 근거: 이벤트와 상품이 함께 생성되므로, 관리자 화면에서 생성 결과를 즉시 렌더링할 수 있도록 중첩된 상품 정보(`prize`)를 포함하여 응답한다.
- **D4. 상품 부가 정보(`description`, `imageUrl`)는 선택(optional) 필드로 수용한다**
  - 근거: 스키마 `raffle_prizes` 테이블에 이미 컬럼이 존재하며, 프론트엔드 상품 카드/상세 모달 렌더링에 필요하므로 DTO 에서 optional 로 열어둔다.

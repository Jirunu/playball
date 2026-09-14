# [S15P21A503-200] 응모 이벤트 등록 API 구현 — 결과

| 항목 | 내용 |
|---|---|
| **티켓** | [S15P21A503-200](https://ssafy.atlassian.net/browse/S15P21A503-200) — `[BE] 응모 이벤트 등록 API 구현` |
| **상위 에픽** | [S15P21A503-98](https://ssafy.atlassian.net/browse/S15P21A503-98) `[DEV] 2.0 관리자가 응모 이벤트를 등록한다.` |
| **구현 스토리** | `implements` [S15P21A503-142](https://ssafy.atlassian.net/browse/S15P21A503-142) `Slice 2.0.1` |
| **브랜치** | `feature/S15P21A503-200-raffle-event-create` |
| **계획서** | [S15P21A503-200-raffle-event-create.md](../../plan/backend/S15P21A503-200-raffle-event-create.md) |
| **결과** | `POST /api/v1/admin/raffle-events` 신설. 이벤트와 상품을 한 트랜잭션으로 만들고 완성된 자원을 즉시 돌려준다. 응모 도메인의 첫 모듈이다. |

---

## 0. 개념 정리

**응모(raffle)와 베팅(betting)은 다른 도메인이다.** 이름이 둘 다 "이벤트" 라 헷갈리기 쉽다.

| | 베팅 이벤트 | 응모 이벤트 |
|---|---|---|
| 참가 재화 | 포인트(온체인 토큰) | 마일리지(DB 값) |
| 결과 확정 | 스마트컨트랙트 | 서버 추첨 |
| 생성 흐름 | 체인 전송 → 인덱서 결합 | **DB 쓰기 한 번** |

이 차이가 이 티켓의 모양을 거의 다 결정한다. 베팅 생성은 체인에 트랜잭션을 던지고 인덱서가 로그를 읽어 결합할 때까지 기다리는 **비동기**라, 응답에 이벤트 번호가 없고 `txHash` 접수증만 준다. 대기소(`pending_event_metadata`)·메타데이터 해시·장기 잔류 감시가 전부 그 비동기 때문에 존재한다.

**응모는 그 구조가 통째로 필요 없다.** 완료 기준 3번 *"체인을 거치지 않는다"* 가 그 뜻이다.

---

## 1. 무엇이 어디에 생겼나 (구조)

```
be/src/modules/raffle-events/                      ← 새 모듈
├── raffle-events.module.ts                        imports: [PrismaModule]  ← 체인 없음
├── admin-raffle-events.controller.ts              POST /api/v1/admin/raffle-events
├── raffle-events.service.ts                       createEvent()
├── raffle-events.service.spec.ts                  단위 9건
└── dto/
    ├── create-raffle-event.request.dto.ts         CreateRaffleEventRequestDto
    │                                              CreateRafflePrizeRequestDto (중첩)
    └── create-raffle-event.response.dto.ts        CreateRaffleEventResponseDto
                                                   RafflePrizeResponseDto (중첩)

be/src/app.module.ts                               RaffleEventsModule 등록 (2줄)
be/test/admin-raffle-event-create.e2e-spec.ts      e2e 11건
```

**마이그레이션이 없다.** `RaffleEvent`·`RafflePrize`·`RaffleEntry`·`RaffleWinner` 스키마가 이미 있었고 `schema.prisma` 를 한 글자도 건드리지 않았다.

### 요청·응답 모양

```
POST /api/v1/admin/raffle-events        Authorization: Bearer <ADMIN>

{ "title": "9월 KBO 굿즈 응모",
  "opensAt": "2026-09-05T00:00:00+09:00",
  "closesAt": "2026-09-12T00:00:00+09:00",
  "entryPrice": "100",
  "prize": { "name": "KBO 구단 굿즈 세트", "quantity": 3 } }
                                        ↓ 201
{ "success": true,
  "data": { "id": "12", "title": "...", "status": "OPEN",
            "opensAt": "...", "closesAt": "...", "entryPrice": "100",
            "prize": { "id": "4", "rank": 1, "name": "...", "quantity": 3,
                       "description": null, "imageUrl": null },
            "createdAt": "..." } }
```

`entryPrice` 와 두 `id` 는 **문자열**이다. `BigInt` 라 JSON number 로 내보내면 정밀도를 잃는다.

---

## 2. 파일별로 무엇을 왜 (코드)

### 2-1. 요청 DTO — 상품을 중첩 객체로 받는다

`prize` 를 평평하게 펴지 않고(`prizeName`·`prizeQuantity`) 중첩 객체로 받았다. 응답과 모양이 같아지고, 화면이 상품 카드를 그릴 때 그대로 쓸 수 있다.

시각의 UTC 오프셋 필수 규칙은 베팅 DTO 의 `UTC_OFFSET_SUFFIX` 를 그대로 가져왔다.

```ts
const UTC_OFFSET_SUFFIX = /(?:Z|[+-]\d{2}:\d{2})$/;
```

오프셋이 없으면 `new Date('2026-09-12T00:00:00')` 이 서버 시간대에 따라 다른 순간이 된다. 로컬(KST)과 컨테이너(UTC)에서 9시간 어긋나는데 **아무 에러도 나지 않는다.**

**`@IsObject()` 가 필요했던 이유 — e2e 가 잡은 결함**

처음에는 `@ValidateNested()` + `@Type()` 만 붙였다. 그런데 `prize` 를 아예 빼고 보내면 **400 이 아니라 500** 이 났다.

`@ValidateNested` 는 *"값이 있으면 그 안을 검사한다"* 는 뜻이라 값이 없는 경우를 통과시킨다. 검증을 지난 요청이 서비스에서 `request.prize.name` 을 읽다 터진 것이다.

```ts
@IsObject()          // ← 이 줄이 없으면 상품 없는 요청이 500 이 된다
@ValidateNested()
@Type(() => CreateRafflePrizeRequestDto)
prize!: CreateRafflePrizeRequestDto;
```

단위 테스트로는 못 잡는다 — 서비스에 타입이 맞는 객체를 직접 넘기기 때문이다. **`ValidationPipe` 를 실제로 통과시켜 보는 e2e 만이 볼 수 있는 종류의 결함이다.**

### 2-2. 서비스 — 중첩 생성 한 번

```ts
const created = await this.prisma.raffleEvent.create({
  data: { ..., status: OPEN, createdBy: BigInt(userId),
          prizes: { create: { rank: PRIZE_RANK, ... } } },
  include: { prizes: true },
});
```

`$transaction` 을 명시하지 않았다. Prisma 의 관계 중첩 생성은 **하나의 트랜잭션으로 커밋**되므로 그것으로 충분하다. 완료 기준 1번(*"함께 생성"*)이 요구하는 원자성이 여기서 나온다 — 상품 없는 이벤트가 남으면 추첨(-203)이 뽑을 대상을 못 찾는다.

**`status` 는 `OPEN` 만 저장한다.** 마감(`CLOSED`)은 저장하지 않는 파생 전용 값으로 정했다 — 조회 시점에 `closesAt` 을 넘겼는지로 판정한다(-201). 잡으로 상태를 전이시키면 잡이 늦게 도는 구간에 마감된 이벤트가 열려 보인다. 베팅 이벤트가 같은 이유로 같은 방식을 쓴다.

**`rank` 는 1 고정이다.**

```ts
const PRIZE_RANK = 1;
```

스키마가 `@@unique([raffleEventId, rank])` 로 다단(1등·2등)을 지원하지만 프로토타입 범위가 아니다. `seed.ts` 가 이미 *"이벤트당 rank=1 한 줄, quantity = 당첨 인원수"* 로 운용 방식을 정해 뒀고 그것을 따랐다.

### 2-3. 컨트롤러 — 베팅 관리자 컨트롤러와 같은 골격

`@Controller('admin/raffle-events')` + `@UseGuards(AdminGuard)` + `@ApiBearerAuth()`. 전역 `JwtAuthGuard` 가 인증을, `AdminGuard` 가 인가를 맡는다.

### 2-4. 모듈 — `AdminTxModule` 을 import 하지 않는다

```ts
@Module({ imports: [PrismaModule], ... })
```

체인을 안 쓴다는 것이 의존성 그래프에 드러난다. `pnpm depcruise` 가 171 모듈을 훑어 위반 0을 확인했다.

---

## 3. 검증 결과

| 명령 | 결과 |
|---|---|
| `pnpm --filter be test` | **27 suites / 464 통과** (신규 단위 9건 포함) |
| `pnpm --filter be test:e2e` | **18 suites / 284 통과, 실패 0** (신규 e2e 11건 포함) |
| `pnpm --filter be depcruise` | 171 모듈 / **위반 0** |
| `pnpm lint` | `be` · `@app/shared` 통과 |
| `pnpm typecheck` | `be` · `fe` · `contracts` · `@app/shared` 통과 |

### 무엇을 나눠서 보는가

**단위 9건** — Prisma 를 목으로 세우고 *무엇을 어떤 값으로 넘기는가*만 본다. 중첩 생성이 **한 번**만 불리는지(트랜잭션이 하나라는 뜻), `status` 가 `OPEN` 인지, `entryPrice`·`createdBy` 가 `BigInt` 로 변환되는지, 검증 실패 시 **DB 를 부르지 않는지**.

**e2e 11건** — 목이 볼 수 없는 넷을 본다.

- 비로그인 401 · 일반 회원 403 (가드가 실제로 막는가)
- `ValidationPipe` 가 중첩 객체까지 거르는가 (`prize` 누락, `prize.rank` 같은 미정의 필드)
- 응답이 봉투에 담겨 나가는가
- 이벤트와 상품이 **DB 에 함께 남는가** (원자성)

---

## 4. 아직 안 끝난 것 / 남은 위험

**완료 기준 3개는 전부 채웠다.**

### 4-1. 조회 API 가 없어 화면에서 확인할 수 없다

이 티켓은 `POST` 하나다. 목록·상세는 -201 이다. 지금은 만든 이벤트를 **API 로 되읽을 방법이 없다** — DB 를 직접 보거나 e2e 를 돌려야 한다.

### 4-2. 수정·삭제 경로가 없다

잘못 만든 이벤트를 지우는 API 가 없다. 티켓 범위 밖이지만, 시연 중 오타 하나가 나면 DB 를 직접 만져야 한다. 관리자 화면이 붙기 전에 필요해질 수 있다.

### 4-3. 상품 다단은 열어두지 않았다

`rank=1` 고정이다. 1등·2등·3등을 시연 범위에 넣기로 하면 요청 DTO 가 배열이 되고 -203 의 추첨 로직도 등급별로 나뉜다. **지금 결정하면 싼데 나중에 바꾸면 -203 까지 번진다.**

### 4-4. `seed.ts` 주석이 낡았다

```ts
// ⚠️ CLOSED(마감·추첨 전) 이벤트가 없다. 203(추첨 실행)을 개발할 때는
//    OPEN 이벤트를 먼저 마감시킨 뒤 돌려야 한다.
```

마감을 조회 시점 파생으로 정하면서 *"마감시킨다"* 는 동작 자체가 없어졌다 — `closesAt` 이 과거인 `OPEN` 행을 만들면 된다. **이 티켓에서 건드리지 않았다**(범위 밖이고 시드는 -203 담당자가 다시 볼 파일이다). -203 착수 때 함께 고치는 것이 맞다.

### 4-5. 수동 검증을 하지 않았다

실제 서버를 띄워 Swagger 로 호출해 보지는 않았다. e2e 가 같은 앱(`configureApp`)을 세워 검사하므로 계약 수준은 확인됐지만, Swagger 문서가 의도대로 렌더되는지는 눈으로 보지 않았다.

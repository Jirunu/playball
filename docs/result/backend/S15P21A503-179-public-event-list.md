# S15P21A503-179 — 공개 이벤트 목록 조회 API (결과)

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-179](https://ssafy.atlassian.net/browse/S15P21A503-179) |
| 브랜치 | `feature/S15P21A503-179-public-event-list` (develop `a6758b1` 기준) |
| 계획서 | [`docs/plan/backend/S15P21A503-179-public-event-list.md`](../../plan/backend/S15P21A503-179-public-event-list.md) |
| 결과 | `GET /api/v1/betting-events` 를 **로그인 없이** 부를 수 있게 열었다. 응답은 관리자 목록과 완전히 같다 |

> 목록 조회 로직(상태 파생 · 화면 마감 · 페이지네이션)은
> [S15P21A503-285](https://ssafy.atlassian.net/browse/S15P21A503-285)가 만들었다.
> 그 설명은 [285 결과 문서](./S15P21A503-285-admin-event-list-api.md)에 있고 여기서 반복하지 않는다.
> **이 문서는 "문" 에 관한 것이다.**

---

## 0. 개념 정리

### `@Public()` — 기본이 잠금이다

`app.module.ts` 가 `JwtAuthGuard` 를 전역 가드로 등록해 두었다. 그래서 **새로 만드는
엔드포인트는 전부 기본이 "토큰 필요"** 다. 비로그인도 볼 수 있어야 하면 `@Public()` 을 붙여
명시적으로 연다.

방향을 이렇게 잡은 이유는 **깜빡했을 때 어느 쪽으로 실패하느냐** 때문이다.

| 설계 | 데코레이터를 빠뜨리면 |
|---|---|
| 기본 공개 + 필요할 때 잠금 | 인증 없는 엔드포인트가 **조용히 열린 채 배포된다.** 아무도 모른다 |
| **기본 잠금 + 필요할 때 공개** (현재) | 401 로 막혀서 **첫 호출에 바로 드러난다** |

### 붙이면 토큰을 **보지도 않는다**

`@Public()` 은 "인증이 선택" 이 아니라 **"인증과 무관"** 이다. 가드가 `Authorization` 헤더를
아예 읽지 않는다.

이게 중요한 이유는 프론트 때문이다. `fe/src/app/api/client.ts` 는 토큰이 있으면 **모든 요청에
자동으로 싣는다.** 그래서 공개 엔드포인트에도 만료된 토큰이 딸려 올 수 있다. 여기서 토큰을
검사하면 **만료된 토큰을 가진 사람이 목록조차 못 본다** — 로그인이 풀린 것도 모른 채 첫 화면이
비어 있게 된다.

---

## 1. 구조

```
be/src/modules/betting-events/
├── admin-betting-events.controller.ts   AdminGuard   POST · GET · GET pending
├── betting-events.controller.ts  [신규]  @Public()    GET
├── betting-events.module.ts      [수정]  controllers 배열에 추가
└── betting-events.service.ts             listEvents() ← 두 컨트롤러가 공유

be/test/
└── betting-events-list.e2e-spec.ts [신규] 7개

docs/ARCHITECTURE.md               [수정]  엔드포인트 표 2줄
```

```
GET /api/v1/betting-events          @Public()     ← 비로그인 포함 누구나
GET /api/v1/admin/betting-events    AdminGuard    ← 관리자만
        ↓                                  ↓
        └────────── listEvents() ──────────┘       ← 같은 메서드, 같은 응답
```

**서비스와 DTO 를 한 줄도 건드리지 않았다.** 응답이 두 경로에서 같아야 하는 것이 설계이고,
그것을 코드가 아니라 **구조로** 보장한다 — 같은 메서드를 부르므로 갈라질 수가 없다.

### 컨트롤러 파일을 나눈 이유

한 파일에 두면 `@UseGuards(AdminGuard)` 가 걸린 클래스와 `@Public()` 이 걸린 클래스가 섞여서
**어느 라우트가 열려 있는지 읽기 어려워진다.** 관리자 API 는 잘못 열리면 바로 사고라, 파일
이름만 보고도 갈리는 편이 낫다.

---

## 2. 코드

### `betting-events.controller.ts` (신규)

```ts
@ApiTags('betting-events')
@Controller('betting-events')
@Public()
export class BettingEventsController {
  @Get()
  listEvents(@Query() query: ListBettingEventsQueryDto): Promise<BettingEventsPageDto> {
    return this.bettingEventsService.listEvents(query);
  }
}
```

`@Public()` 을 **클래스에** 붙였다. 메서드마다 붙이면 나중에 라우트를 더할 때 빠뜨릴 수 있는데,
이 컨트롤러는 처음부터 "공개 조회 전용" 이라 클래스 단위가 의도를 정확히 적는다.

Swagger 데코레이터에서 401 · 403 을 뺐다. 이 경로에서는 날 수 없는 응답이고, 문서에 적어 두면
프론트가 없는 분기를 만든다.

### `betting-events.module.ts` (수정)

```ts
controllers: [AdminBettingEventsController, BettingEventsController],
```

한 줄이다. **도메인은 하나이고 인가 여부로만 나뉜다** 는 것을 주석으로 남겼다.

### `docs/ARCHITECTURE.md` (수정)

*"현재 열려 있는 엔드포인트"* 표에 두 줄을 넣었다.

- `GET /api/v1/betting-events` — 이번에 연 것
- `GET /api/v1/admin/betting-events` — **285 가 넣고 표를 갱신하지 않아 빠져 있던 것**

표가 스스로 "현재 열려 있는" 목록이라고 말하고 있어서 틀린 상태였다. 내가 만든 누락이라 여기서
함께 정리했다.

---

## 3. 검증 결과

| 명령 | 결과 |
|---|---|
| `pnpm typecheck` | 통과 (be · fe · contracts · shared) |
| `pnpm lint` | 통과 (수정 없이 한 번에) |
| `pnpm depcruise` | `no dependency violations found (154 modules, 517 dependencies)` |
| `pnpm test` | **242 passed** / 10 skipped / 6 todo, 16 suites passed |
| e2e (목록 2종) | **26 passed** — 신규 7 + 285 의 19 |

### 새로 쓴 테스트 7개

**단위 테스트는 한 개도 추가하지 않았다.** `listEvents()` 는 285 가 만든 그대로이고 단위
테스트 16개가 이미 덮는다. 같은 것을 다시 쓰면 중복이다.

이 티켓이 새로 만든 것은 컨트롤러 하나이고, 그것은 e2e 아니면 볼 수 없다.

| 무엇 | 왜 |
|---|---|
| 토큰 없이 200, 목록이 실제로 온다 | **이 티켓의 완료 기준.** `@Public()` 을 빠뜨리면 401 |
| 깨진 `Bearer` 를 달고도 200 | 가드가 헤더를 아예 안 읽는지 — 만료 토큰을 가진 사람이 목록을 못 보는 사고를 막는다 |
| 일반 회원도 200 | 관리자 경로와 달리 403 이 아니라는 것. 인가를 안 건 것이 의도임을 못 박는다 |
| **두 경로의 응답 본문이 같다** | 아래 참조 |
| 화면 마감이 지난 `OPEN` 이 `CLOSED` | 이 경로에서도 같은 코드가 도는지 (배선 확인) |
| `?status=OPEN` 이 참가 가능한 것만 | Slice 1.2.2 가 쓰는 경로 |
| `?size=101` → 400 | 검증이 이 경로에서도 도는지 |

**"두 경로의 응답이 같다" 를 테스트로 박아 둔 이유** — 지금은 같은 메서드를 부르니 갈라질 수
없지만, 나중에 관리자 쪽에 필드를 더하면서 실수로 공유 경로를 건드리면 **공개 목록에 운영
메타가 새어 나간다.** 그때 이 테스트가 깨진다.

---

## 4. 남은 위험

| 위험 | 내용 |
|---|---|
| **소비하는 화면이 아직 없다** | 사용자 목록 페이지가 FE 에 없다(라우트가 `/ /login /signup /me /admin/*` 뿐). 카드 컴포넌트(`BettingEventCard.tsx`)는 티켓 58 로 만들어져 있으나 쓰는 곳이 없다. 이 API 는 **그 화면이 붙을 자리를 먼저 연 것**이다 |
| **브라우저 확인은 못 했다** | e2e 가 프론트 파서와 같은 조건을 검사하지만 실제 화면으로 띄워 보지는 않았다. 붙일 화면이 없어서다 |
| **공개 경로에 페이지네이션 상한 외의 보호가 없다** | 비로그인이라 레이트리밋이 없다. `size` 최대 100 이 유일한 제동이다. 시연 규모에서는 문제가 아니지만, 공개 엔드포인트가 늘어나면 별도로 볼 사항이다 |
| **선택적 인증이 아직 없다** | "로그인했으면 내 베팅도 표시" 가 필요해지면 `@Public()` 만으로는 부족하다. 지금 만들면 쓰는 곳이 없어 만들지 않았다 (`public.decorator.ts` 주석도 같은 판단) |

### 완료 기준 대비

| 완료 기준 | 상태 |
|---|---|
| 전 상태 이벤트를 최신순으로 반환 | ✅ (285) |
| 상태를 타임스탬프에서 파생 | ✅ (285) |
| 화면 마감을 여유 상수로 계산해 함께 내려준다 | ✅ (285) |
| **비로그인도 조회할 수 있다** | ✅ 이 티켓 |

에픽 1.2 에 남은 내 티켓은 [S15P21A503-180](https://ssafy.atlassian.net/browse/S15P21A503-180)
([BE] 이벤트 결과 요약 AI 생성) 하나다.

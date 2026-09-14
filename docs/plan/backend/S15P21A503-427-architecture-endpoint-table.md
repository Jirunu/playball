# [S15P21A503-427] ARCHITECTURE.md 엔드포인트 표 채우기 작업 계획

- **티켓**: [S15P21A503-427](https://ssafy.atlassian.net/browse/S15P21A503-427) — `[BE] ARCHITECTURE.md 엔드포인트 표에 누락된 라우트 채우기`
- **브랜치**: `docs/S15P21A503-427-architecture-endpoint-table`
- **담당**: 조은진
- **상위 에픽**: [S15P21A503-2](https://ssafy.atlassian.net/browse/S15P21A503-2) `[DEV] 개발 관련 기본 세팅 준비`
- **관련**: [S15P21A503-426](https://ssafy.atlassian.net/browse/S15P21A503-426) `relates to` — 완료·머지됨

**완료 기준**

1. 표가 실제 라우트 전체를 담는다
2. 각 행에 공개 / 인증 필요 / 관리자 구분이 적혀 있다 (기존 행 형식 유지)
3. 상세 요청·응답 모양은 Swagger 가 정본이라는 기존 서술은 그대로 둔다

---

## 1. 왜 이 작업이 필요한가

426 이 §1 표(**이름 설계**)를 고쳤다. 이 티켓은 **전수 목록**을 고친다. 둘은 역할이 다르고,
api_convention 이 *"지금 열려 있는 엔드포인트 목록은 `docs/ARCHITECTURE.md` 에 있다"* 며
전수 목록의 책임을 이 문서에 넘겨 두었다.

**그 표가 13행에서 멈춰 있다.** 실제 라우트는 38개다. 넘겨받은 책임을 3분의 1만 이행하고 있다.

문서가 스스로 유지 근거를 적어 두었다:

> 엔드포인트당 한 줄이라 유지비가 거의 없습니다.

**유지비가 낮다고 적어 둔 표가 25행 밀린 것**이라, 고치는 것 자체가 그 주장의 검증이다.

## 2. 현재 상태

### 2-1. 표에 있는 것 — 13행

`GET /health` · `auth/*` **6개** · `GET /users/{userId}` · `GET /betting-events` ·
`admin/betting-events` 3개 · `POST /point-transactions/charges`

> **초안의 숫자가 틀렸다.** 처음에 10행 / 빠진 것 28행이라고 적었으나, 행을 기계적으로
> 다시 세어 **13행 / 빠진 것 25행**으로 정정한다. §2-2 목록에서 `GET /betting-events/{id}`
> 하나가 통째로 누락돼 있던 것도 함께 고쳤다.

### 2-2. 표에 없는 것 — 25행

`be/src/**/*.controller.ts` 의 `@Controller` · `@Get` · `@Post` 를 전수 추출했다 (컨트롤러 16개, 라우트 38개).

| 도메인 | 빠진 라우트 |
|---|---|
| betting-events | `GET /betting-events/{id}` (공개 상세) |
| bets | `GET /bets/quotes` · `POST /bets/intents` · `POST /bets` |
| claims | `POST /claims/intents` · `POST /claims` |
| raffle-events | `GET /raffle-events` · `GET /raffle-events/{id}` · `GET /raffle-events/{id}/result` · `POST /raffle-events/{id}/entries` |
| admin/raffle-events | `POST /admin/raffle-events` · `POST /admin/raffle-events/{id}/draw` |
| admin/betting-events | `POST /{id}/settlement` · `POST /{id}/cancellation` |
| point-transactions | `GET /point-transactions/charges/{id}` · `POST /point-transactions/withdrawals/intents` · `POST /point-transactions/withdrawals` |
| users 하위 | `/balance` · `/mileage-grants` · `/claims` · `/claims/{eventId}` · `/entries` · `/point-transactions` · `/withdrawals` · `/withdrawals/{id}` |

### 2-3. 인증 구분 — 전수 확인 결과

전역 `JwtAuthGuard` 가 모든 라우트 앞에 서 있고, 예외를 데코레이터가 만든다.
**`@ApiBearerAuth()` 는 Swagger 표기일 뿐 가드가 아니다** — `bets` · `claims` · `withdrawals` ·
`raffle-entries` 컨트롤러가 이것만 달고 있어 얼핏 자체 인증이 있어 보이지만, 실제로는 전역 가드에 걸린다.

| 근거 | 값 | 라우트 수 |
|---|---|---|
| `@Public()` | 공개 | 7 |
| `@OptionalAuth()` | 비로그인 200, 로그인 시 개인 필드 추가 | 3 |
| 전역 `JwtAuthGuard` (데코레이터 없음) | 인증 필요 | 12 |
| `@UseGuards(SelfOnlyGuard)` | 인증 필요 + 본인만 | 9 |
| `@UseGuards(AdminGuard)` | 관리자 | 7 |

합 38. `@OptionalAuth` 는 **기존 표에 없던 값**이다 — Q1 참조.

## 3. 무엇을 할 것인가

`docs/ARCHITECTURE.md` 의 "현재 열려 있는 엔드포인트" 표(L173~L189) **한 곳만** 고친다.

- 28행을 추가해 38행으로 만든다
- 각 행의 설명은 **컨트롤러 TSDoc 과 DTO 주석에서 가져온다.** 추측해서 쓰지 않는다
- 기존 10행의 문구는 **건드리지 않는다.** 이미 티켓 번호와 근거가 붙어 있다

## 4. 검증

| 단계 | 확인 방법 |
|---|---|
| 1. 표가 전수인가 | 데코레이터 전수 추출 결과 38개와 표 행 수·경로를 양방향 대조 (누락·유령 행 0) |
| 2. 인증 구분이 맞는가 | 각 행의 값을 컨트롤러의 `@Public` · `@OptionalAuth` · `@UseGuards` 와 대조 |
| 3. 기존 10행이 안 바뀌었는가 | `git diff` 에 기존 행이 나타나지 않아야 한다 |
| 4. Swagger 정본 서술이 남았는가 | 표 아래 *"요청·응답의 상세 모양은 `/api/v1/docs` 가 원본"* 문장 유지 확인 |

**`pnpm lint` · `pnpm typecheck` 는 실행 대상이 아니다** — `.md` 하나만 바뀐다. 결과 문서에 적는다.

## 5. 하지 않을 것

- **ARCHITECTURE.md 의 다른 절을 손대지 않는다.** 시스템 구조도·불변식·환경변수·테스트 3층 등은 범위 밖이다
- **`docs/api_convention.md` 를 다시 손대지 않는다.** 426 에서 끝났다
- **인덱서·릴레이어 내부 잡(job) 을 표에 넣지 않는다.** HTTP 라우트가 아니다
- **없는 엔드포인트를 "곧 생길 것" 으로 적지 않는다.** 표 제목이 "현재 열려 있는" 이다
- **설명을 추측으로 채우지 않는다.** TSDoc 이 없는 라우트는 경로·메서드·인증만 적고 설명을 비운다

## 6. 결정된 것

**Q1. `@OptionalAuth()` 3개(`raffle-events` 조회)를 인증 칸에 어떻게 적을까?** → **A안 (`공개` + 설명)**

인증 칸은 `공개` 로 적고, **설명 칸에** "로그인하면 `myEntries`·`myMileageBalance` 가 채워진다.
단 토큰을 보낸다면 유효해야 한다 — 만료·위조는 익명 처리가 아니라 401" 을 쓴다.
네 번째 값(`공개*`)을 만들지 않는다.

> **판단 근거가 한 번 뒤집혔다.** 계획서 초안은 A를, 이후 검토에서 B(`공개*` + 각주)를 권했다.
> B 의 근거는 *"만료 토큰 사용자가 응모 목록을 열면 로그인 화면으로 튕긴다"* 였는데
> **FE 코드를 확인한 결과 사실이 아니었다.**
>
> - `/raffles` 라우트에는 가드가 없다 (`fe/src/app/routes.tsx` L32 주석에 명시)
> - `client.ts` 는 401 에 리다이렉트를 걸지 않는다. 리다이렉트는 `AuthRouteGuard` 안에만 있다
> - `AuthProvider` 가 앱 시작 시 세션 복원에 실패하면 죽은 토큰을 `clearAccessToken()` 으로
>   지운다. **평범한 만료 시나리오에서는 401 이 애초에 도달하지 않는다**
> - 도달하는 경우(세션 복원 레이스 · 탭 방치 중 만료)에도 결과는 `RaffleListPage` 의
>   인라인 오류 박스이지 화면 이동이 아니다
>
> 실제 사고 위험이 낮은 것으로 확인되어 **기존 3값 형식을 지키는 A안으로 되돌린다.**

**Q2. 38행을 한 표로 둘까, 도메인별로 쪼갤까?** → **A안 (한 표 유지)**

정렬만 `health → auth → users → betting → raffle → point` 도메인 순으로 맞춘다.
쪼개면 **"전수 목록의 단일 지점"** 이 사라진다 — `api_convention.md` §1 이 이 표를 그 이름으로
가리키고 있고, 426 이 각주까지 달아 두었다. 색인을 따로 두는 안도 버렸다: 라우트가 늘 때
고쳐야 할 곳이 둘이 되는데, **이 티켓 자체가 문서 한 곳이 코드를 못 따라가서 생긴 일**이다.

**Q3. `SelfOnlyGuard` 9개를 인증 칸에서 구분할까?** → **A′안 (`**필요**` + 공통 규칙은 표 밖에 한 번)**

기존 `GET /users/{userId}` 행이 선례를 만들어 두었다 — 인증 칸 `**필요**`, 본인 한정은 설명에.
`SelfOnlyGuard` 는 `필요` 의 **부분집합**이라 칸이 틀린 것이 아니라 덜 말할 뿐이다
(Q1 과 달리 거짓이 아니다).

다만 9행에 같은 문장을 반복하지 않는다. **공통 규칙은 표 밖에 한 문단으로 한 번만** 적고,
각 행의 설명은 그 엔드포인트가 무엇을 돌려주는지에 집중한다.
**기존 `GET /users/{userId}` 행의 문구는 건드리지 않는다** (§5 원칙).

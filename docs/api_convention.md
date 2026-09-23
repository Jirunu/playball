# API 컨벤션

이 문서가 **정본**이다. 예전에는 노션에만 있었고 저장소는 그것을 조항 번호로 인용만 했다
(`envelope.ts`, `docs/adr/0004`, `-167`, `-221`, `-230`). 저장소만 읽는 사람이 근거를 볼 수
없어서 옮겨 왔다 (S15P21A503-249).

**조항 번호 §1~§9 는 원문 그대로 유지한다.** 저장소 곳곳이 번호로 인용하고 있어서 번호가
밀리면 그 인용이 전부 거짓이 된다.

> ### 이 문서를 읽는 법
>
> **본문은 지금 코드가 하는 것**이다. 그대로 따르면 된다.
>
> 옮기면서 원문과 달라진 곳에는 아래 블록을 달았다. 원문 문장이 무엇이었고 무엇이
> 대체했는지, 근거가 어디 있는지를 적는다.
>
> > **⟲ 원문 정정** — 원문은 …라고 했다. 지금은 … 이다. 근거: …
>
> 원문을 본문에 남기지 않는 이유가 있다. 합의되지 않은 규약이 본문처럼 보이면 다음
> 사람이 그것을 따라간다 — `codes.ts` 에서 실제로 그 일이 났고 `-168` 이 지워야 했다.

---

## 1. URL 규칙

**Base**: `api/v1` — 경로 방식 버저닝. breaking change 전까지 v1 고정.
(`be/src/bootstrap.ts` 의 `setGlobalPrefix('api/v1')`)

> **⟲ 원문 정정** — 원문은 *"health check만 prefix 제외"* 라고 했다. **예외를 두지 않았다.**
> health 도 `GET /api/v1/health` 다. `setGlobalPrefix` 에 `exclude` 를 걸지 않았다.
> 근거: `be/test/app.e2e-spec.ts` 가 `/api/v1/health` 로 호출한다.

**리소스명**: 복수형 명사 + kebab-case

- `/betting-events`, `/raffle-events`, `/users`, `/point-transactions`, `/mileage-transactions`

**행위는 하위 리소스로 명사화** (동사 URL 금지)

| 유저 플로우 | 엔드포인트 |
|---|---|
| 1.0 충전 | `POST /point-transactions/charges` |
| 1.2 목록 | `GET /betting-events` |
| 1.3 상세 | `GET /betting-events/{id}` |
| 1.3 경기 연결 여부 | `GET /betting-events/{id}/ai-availability` |
| 1.3 사전 정보 ‡ | `GET /betting-events/{id}/pregame-brief` |
| 1.3 질의응답 ‡ | `POST /betting-events/{id}/ai-questions` |
| 1.3 실시간 중계 ‡ | `GET /betting-events/{id}/relay` |
| 1.3 댓글 § | `GET`·`POST /betting-events/{id}/comments` · `DELETE /comments/{commentId}` |
| 1.3 경기 요약 ‡ | `GET /betting-events/{id}/result-summary` |
| 1.4 베팅 | `POST /bets/intents` · `POST /bets` |
| 1.5 확정 | `POST /admin/betting-events/{id}/settlement` |
| 1.5 취소 | `POST /admin/betting-events/{id}/cancellation` |
| 1.7 수령 | `POST /claims/intents` · `POST /claims` |
| 1.8 인출 | `POST /point-transactions/withdrawals/intents` · `POST /point-transactions/withdrawals` |
| 2.3 응모 | `POST /raffle-events/{id}/entries` |
| 2.4 추첨 | `POST /admin/raffle-events/{id}/draw` |
| 2.5 결과 | `GET /raffle-events/{id}/result` |
| 3.1 내 정보 † | `GET /users/{userId}`, `GET /users/{userId}/point-transactions`, `GET /users/{userId}/claims`, `GET /users/{userId}/entries` |
| 3.1 내 정보 수정 | `PATCH /users/{userId}` |
| 3.2 랭킹 ¶ | `GET /rankings` · `GET /rankings/streaks` · `GET /rankings/teams` |

> ¶ **3.2 랭킹도 정본에 없던 기능이다** (S15P21A503-795). 세 경로 모두 **비로그인 200** 이고
> 토큰이 실려 오면 개인 칸(`me` · `myTeam`)이 채워진다 — 목록·상세와 같은 `@OptionalAuth()`
> 배선이다.
>
> **경로가 셋으로 갈린 이유**는 파라미터가 아니라 **행의 의미**가 다르기 때문이다.
>
> | 경로 | 한 줄이 뜻하는 것 | 갖지 않는 것 |
> |---|---|---|
> | `/rankings` | 사람 (지표 3종 × 기간 3종) | — |
> | `/rankings/streaks` | 사람, 단 **기간이 없다** — "현재 연속" 은 자르는 순간 뜻이 사라진다 | `period` |
> | `/rankings/teams` | **구단** | `page` · `size` (구단이 10개뿐) |
>
> `?metric=STREAK` 으로 합치지 않은 것은 그 값만 `period` 를 받지 못해서다. 한 경로가
> 파라미터 조합마다 다른 규칙을 갖는 것보다 경로를 나누는 편이 문서와 검증 모두 짧다.

> § **1.3 댓글은 정본에 없던 기능이다** (S15P21A503-723). `design_priority.md` · 이 문서 ·
> `README.md` 어디에도 댓글·커뮤니티가 없었고, 진행 결정에 따라 이 표에 자리를 만들었다
> (`design_priority.md` §3-4 *"문서 갱신 책임"*).
>
> 목록만 이벤트 하위이고 **삭제는 최상위**다 — 댓글 id 가 전역 유일해서 경로에 `eventId` 를
> 끼워도 검증에 쓰이지 않는 장식이 된다. 베팅·수령이 최상위로 나간 것과 같은 판단이다.
>
> 🔴 **이 목록은 `page`/`size` 를 쓰지 않는다** — §7 의 커서 예외를 함께 읽는다.

> † 3.1 은 **내 정보 화면이 부르는 것**만 적었다. `users/{userId}` 하위는 실제로 15 개이고
> (`/balance` · `/mileage-grants` · `/withdrawals` · `/withdrawals/{id}` · `/claims/{eventId}` ·
> **`PATCH /users/{userId}`**(S15P21A503-621) · **NFT 발행 5종**(`/nft-mints*`)이 더 있다),
> 나머지는 각자 자기 플로우에 속한다 — 인출 이력은 1.8 이다. 전체 목록은 아래 문단대로
> [`docs/ARCHITECTURE.md`](./ARCHITECTURE.md) 가 가진다.

> **⟲ 원문 정정** — 원문은 베팅을 `POST /betting-events/{id}/bets`, 수령을
> `POST /betting-events/{id}/claims` 로 적었다. **둘 다 하위 리소스가 아니라 최상위
> 리소스다.**
>
> 두 흐름은 **서명 문서 발급 → 지갑 서명 → 접수** 2단계이고, 발급 단계가 `{id}` 하위로
> 들어가면 `/betting-events/{id}/bets/intents` 처럼 한 단계 더 깊어진다. 대상은 본문의
> `eventId` 가 지정한다. 베팅이 S15P21A503-185 에서 먼저 이 모양으로 나갔고
> (이 문서가 옮겨진 `-249` 보다 3일 뒤라 그때는 알 수 없었다), 수령(`-196`)이 짝을 맞췄다.
>
> `GET /users/{userId}/claims` 는 원문에 없던 항목이다 — `-196` 이 추가했다.
>
> **`GET /users/{userId}/bets` 는 만들지 않았다.** 원문은 참여 이력을 그 이름으로 적었고 `-205` 의
> 몫으로 두었는데, `-205` 가 **`GET /users/{userId}/claims` 의 상태 필터를 여는 쪽**으로 갔다. 두 축이
> 값 하나로 갈린다.
>
> | | |
> |---|---|
> | `GET /users/{userId}/claims` | 참가 축 — `QUEUED`·`CONFIRMED`·`REJECTED` 전부 |
> | `GET /users/{userId}/claims?status=CONFIRMED` | 수령 축 — `-196` 이 주던 범위 그대로 |
>
> 경로를 새로 내면 `resolveClaimStatus`(수령 판정)를 `bets` 모듈로 가져와야 하는데
> `no-cross-module-import` 가 막고, 프론트도 이미 이 경로를 부르고 있어 고칠 것이 생긴다.
> **하나로 합친 것이 아니라 한 경로가 두 축을 겸한다** — 수령 전용 뷰는 값으로 남는다.
>
> 충전·인출 원장 목록은 `GET /users/{userId}/point-transactions` 다(`-205` 1단계). 인출 전용
> `GET /users/{userId}/withdrawals`(`-199`)와 같은 줄을 돌려주는데, 응답 DTO 가 달라 소비 화면이
> 갈린다 — 의도된 중복이다.

> **⟲ 원문 정정** — 원문은 정산을 `POST /betting-events/{id}/settlement`, 취소를
> `POST /betting-events/{id}/cancellation`, 추첨을 `POST /raffle-events/{id}/draw` 로 적었다.
> **셋 다 `/admin` 아래다.**
>
> 셋 다 관리자 전용이고, 이 문서가 조금 아래에서 **"관리자 API 는 `/admin` 세그먼트로 분리"** 라고
> 못 박는다. 원문 표가 그 조항과 어긋난 채로 옮겨져 **문서가 자기 자신과 모순돼 있었다.**
>
> 근거: [`admin-betting-events.controller.ts`](../be/src/modules/betting-events/admin-betting-events.controller.ts)
> (`@Controller('admin/betting-events')` + `@UseGuards(AdminGuard)`) ·
> [`admin-raffle-events.controller.ts`](../be/src/modules/raffle-events/admin-raffle-events.controller.ts) ·
> S15P21A503-203 · S15P21A503-426.

> **⟲ 원문 정정** — 원문은 응모 결과를 `GET /raffle-events/{id}/draw-result` 로 적고,
> 인출을 `POST /point-transactions/withdrawals` 한 줄로 적었다.
>
> **결과 경로는 `result` 다.** 이름만 다르고 규칙 위반은 아니다 — 둘 다 명사다.
>
> **인출도 2단계다.** `intents` 로 서명 문서를 받아 지갑이 서명하고 접수한다. 같은 2단계인
> 1.4 베팅·1.7 수령은 두 줄을 다 적었는데 인출만 접수 줄만 있어서 **표 안에서 형식이 갈려 있었다.**
>
> 근거: [`raffle-events.controller.ts`](../be/src/modules/raffle-events/raffle-events.controller.ts) (`@Get(':id/result')`) ·
> [`withdrawals.controller.ts`](../be/src/modules/point-transactions/withdrawals.controller.ts)
> (`@Post('intents')` · `@Post()`) · S15P21A503-426.

> ‡ AI 경기 정보 4종은 **전부 구현됐고 Swagger 가 정본이다** — `-182`(사전 정보·질의응답) ·
> `-496`(중계) · `-492`(정산 후 요약). [`docs/ai_api_contract.md`](./ai_api_contract.md) 는
> 프론트가 목 어댑터로 화면을 먼저 만들 수 있게 **구현 전에 계약만 고정해 둔 문서**이고
> (S15P21A503-515), 예고대로 지금은 **결정 근거만 남긴다.** 응답 모양이 둘 사이에서
> 어긋나면 **Swagger 가 맞다.**
>
> **넷 다 로그인을 요구한다** — 경기 상세 화면 자체는 공개인데 AI 영역만 막는 선택이다.
> 그래서 정산 후 요약도 공개인 `GET /betting-events/{id}` 의 필드가 아니라 **별도 경로**로
> 냈다. 근거는 계약 문서 §2 에 있다. 같은 티켓이 상세 응답에는 연결된 경기 정보(`game`)
> 한 칸만 더하고, 그 칸은 공개다 — 비로그인 방문자도 그 값을 받아야 화면이 로그인 유도를
> 그릴 수 있다.

**이 표는 이름 설계이지 구현 현황이 아니다.** 지금 열려 있는 엔드포인트 목록은
[`docs/ARCHITECTURE.md`](./ARCHITECTURE.md) 에 있고, 응답 스키마는 서버를 띄운 뒤
`/docs`(Swagger)가 보여준다.

> **⚠️ 이 컨벤션이 다루지 않는 것 — 인증 엔드포인트**
>
> 실제로 열려 있는 `POST /auth/log-in` · `/auth/sign-up` · `/auth/log-out` ·
> `/auth/wallet-nonce` 는 위 "동사 URL 금지" 와 형태가 다르다. **원문에 인증 관련 조항이
> 아예 없어서**, 이것이 예외인지 위반인지 정할 근거가 없다. 공백이라는 사실만 적어 둔다.
> 정하려면 팀 합의가 먼저다.

**관리자 API**: `/admin` 세그먼트로 분리 (`POST /admin/betting-events`).
권한 경계가 URL 에서 바로 보이고, 가드도 경로 단위로 걸린다.

**필터·정렬·페이징은 쿼리스트링에만.** 경로에 상태를 넣지 않는다.
(`/betting-events?status=OPEN` ⭕ / `/betting-events/open` ❌)

**"내 것" 조회는 `/users/{userId}` 하위로 통일.** 대상이 URL 에 있어야 캐시 키·로그·링크가
성립하고, 나중에 타인·관리자 열람으로 넓힐 자리가 생긴다. **경로 `userId` 는 인가에만 쓰고
조회 대상은 세션이 정한다** — 서비스가 경로 값을 읽기 시작하면 인가 버그가 곧 데이터 유출이 된다.

> **⟲ 원문 정정** — 원문은 *"내 것 조회는 `/me` 하위로 통일. `/users/{id}/bets` 처럼 만들면
> 남의 자원 접근 검증이 매번 필요해진다"* 였다. **S15P21A503-409 가 뒤집었다.**
>
> **`/me` 가 나쁜 관행이라서가 아니다.** 널리 쓰이는 패턴이고, 원문의 논거도 옳았다 —
> `/users/{id}` 는 경로마다 소유권 검사가 필요하고, **그것을 빠뜨리는 것이 실무에서 가장 흔한
> API 취약점이다**(OWASP API Security Top 10 1위). `/me` 는 그 버그를 구조적으로 불가능하게 만든다.
>
> 뒤집은 이유는 하나다 — **타인·관리자 열람의 기반이고, 그 확장은 `/me` 로는 표현할 수 없다.**
> `/me` 를 두고 확장하면 거의 같은 일을 하는 경로가 두 벌이 되어 필터·페이지네이션이 갈라진다.
> 확장 자체는 아직 만들지 않았다.
>
> **잃은 안전은 `SelfOnlyGuard`(`be/src/common/auth/self-only.guard.ts`) 한 파일이 갚는다.**
> 경로마다 흩어놓지 않는 것이 핵심이다 — 흩어놓으면 하나 빠뜨린 것이 곧 취약점이 된다.
> 그 가드가 형식 검사(400)까지 하는 이유는 **NestJS 가 가드를 파이프보다 먼저 돌리기 때문**이다.
> `userId` 를 파라미터 DTO 로 검증하게 두면 `/users/abc/...` 가 파이프에 닿기 전에 403 으로 걸린다.
>
> 대가도 적어 둔다. `users.id` 가 연속된 정수라 **요청 URL·액세스 로그·브라우저 히스토리에
> 사용자 ID 가 남는다.** 존재하지 않는 ID 에도 403 을 주므로 계정 존재 여부는 새지 않지만,
> 자기 ID 로 가입자 수 규모는 짐작된다. UUID 로 바꾸는 것은 별개 결정이다.
>
> **`/me` 하위 경로는 남기지 않았다.** 호환 경로를 두면 가드에 *"userId 가 없으면 통과"* 라는
> 예외 분기가 생기는데, 그 분기가 곧 인가를 건너뛰는 길이다.

## 2. HTTP 메서드·상태 코드

| 코드 | 사용처 |
|---|---|
| 200 | 조회 성공, 상태 변경 성공 |
| 201 | 리소스 생성 (베팅, 응모, 이벤트 생성) |
| 400 | 형식·타입 오류 (DTO 검증 실패) |
| 401 | 미인증 / 토큰 만료 |
| 403 | 권한 없음 (일반 유저의 admin 접근, **경로 `userId` 가 본인이 아닌 조회**) |
| 404 | 존재하지 않는 리소스 |
| 409 | **상태 충돌** — 마감 후 베팅, 중복 베팅, 중복 claim, 이미 추첨됨 |
| 422 | 형식은 맞지만 비즈니스 규칙 위반 — 잔액 부족, 최소/최대 범위 밖, 엔트리 단위 불일치 |
| 429 | 요청이 너무 잦음 |

**409 와 422 의 구분** — 리소스 상태 때문이면 409, 요청 값 자체가 규칙 위반이면 422.

**`PATCH` 는 200 이다** (S15P21A503-621, `PATCH /users/{userId}`). 리소스를 만들지 않으므로
201 이 아니고, **204 를 쓰지 않는다** — `ResponseInterceptor` 가 모든 응답에 봉투를 씌우는
구조라 본문 없는 응답이 §3 계약과 어긋난다. 수정된 리소스를 그대로 돌려준다.

> 🔴 **부분 수정 DTO 는 "받지 않는 것" 이 곧 방어다.** 바꿀 수 없는 필드를 DTO 에 두지
> 않으면 전역 `ValidationPipe` 의 `forbidNonWhitelisted` 가 400 을 낸다 — 서비스에 검사를
> 따로 쓰지 않는다. 그 대신 **그 400 이 나오는 것을 e2e 로 고정한다.** 방어가 전역 설정
> 한 줄에 매달려 있어, 설정이 바뀌면 코드 어디에서도 티가 나지 않는다.

이 표는 `be/src/common/filters/all-exceptions.filter.ts` 의 `STATUS_FALLBACK_CODE` 와
같은 목록이다. 다만 그 표는 **폴백**이다 — 코드는 던지는 쪽이 싣는다(§4).

## 3. 응답 봉투

```
성공: { success: true, data }
실패: { success: false, error: { code, message?, details?, requestId } }
```

- `success` 는 항상 존재하는 판별 필드. **프론트는 이것으로만 분기한다.**
- `message` 는 사람이 읽는 용도. **프론트가 `message` 문자열로 분기하는 것 금지.**
  **`AppException` 이 실은 문구만 나간다** — 상태 코드가 아니라 **예외 종류**로 가른다.
  프레임워크가 만든 예외(라우터 404 의 `Cannot GET ...`)와 일반 `Error` 는 `undefined` 다.
  영문 문구가 화면에 새는 것을 막고, 그 자리에서 프론트가 `code` 로 자기 문구를 고른다.
- `details` 는 필드 단위 검증 오류 등 부가 정보. `AppException` 이 실어 온 것만 나간다.
- `requestId` 는 **모든 에러 응답에** 있다. 사용자가 알려 준 값으로 서버 로그를 찾는다.

> **⟲ 원문 정정** — 원문은 성공 봉투를 `{ success, data, meta? }` 로 두고 *"meta는 목록
> 응답 전용(page, pageSize, total)"* 이라고 했다. **`meta` 는 없다. 만들 수도 없다.**
>
> `ResponseInterceptor` 가 핸들러 반환값을 통째로 `data` 에 넣어 `{ success, data }` 를
> 전역으로 씌우는 구조라, 백엔드가 `data` 의 형제를 내려줄 방법이 없다.
> **목록의 페이지 정보는 `data` 안에 들어간다**(§7).
> 근거: `be/src/common/interceptors/response.interceptor.ts` · `fe/src/app/types.ts` ·
> S15P21A503-233 확정본.

`bigint` 는 인터셉터가 문자열로 직렬화한다. `number` 로 바꾸지 않는다 — uint256 이 조용히
정밀도를 잃는다.

### ⟲ 화면은 `requestId` 를 그리지 않는다 (S15P21A503-821)

**응답 계약은 그대로다.** 위의 `requestId` 줄은 지금도 사실이고, `ApiError.requestId`
(`fe/src/app/api/client.ts`)도 그대로 있다. 바뀐 것은 **프론트가 그 값을 화면에 찍던 것을
멈췄다**는 것뿐이다 (2026-09-21 결정).

*"사용자가 알려 준 값으로 서버 로그를 찾는다"* 는 경로가 **실제로 돌아가지 않았다.**

- 값을 받아 주는 문의 창구·양식이 없다. 사용자는 이 36자를 어디에 쓰는지 모른다
- `AllExceptionsFilter` 가 오류마다 새로 발급하므로 같은 증상을 두 번 겪으면 **번호가
  다르다.** "아까 그 번호" 를 다시 말할 수 없다
- UUID 가 오류 배너에서 두 줄을 먹고 정작 읽어야 할 문구를 밀어냈다 (화면 36곳)

**그럼 이제 어떻게 추적하는가** — `requestId` 는 여전히 응답 본문에 있다.

1. **개발자 도구 → 네트워크 탭** — 실패한 요청의 응답 본문에 `error.requestId` 가 그대로
   있다. 재현 가능한 문제는 이 경로가 화면 표시보다 정확하다(엔드포인트·상태·요청 본문이
   함께 보인다)
2. **서버 로그** — 사용자가 번호를 주지 못하므로 **시각 · 엔드포인트 · 유저**로 좁힌다.
   같은 필터가 `requestId` 를 찾아 주고, 그 뒤로는 종전과 같다
3. 화면에는 `error.code` 로 고른 한국어 문구만 남는다. 어떤 코드였는지는 네트워크 탭에서
   본다

🔴 **대가**: 사용자가 스크린샷 한 장으로 문의하면 **그 요청을 곧바로 특정할 수 없다.**
시각과 화면으로 좁혀 들어가야 한다. 이 비용을 알고 고른 결정이다 — 되돌릴 때는 "번호를
받아 줄 창구" 를 먼저 만든다.

근거: `fe/src/app/api/errorView.ts`(`ErrorView` 에서 `requestId` 제거) ·
`docs/result/frontend/S15P21A503-821-hide-request-id.md`

## 4. 에러 코드

**HTTP 상태에서 역산하지 않고, 예외를 던지는 쪽이 직접 명시한다.** 400 이 전부
`INVALID_REQUEST` 가 되면 프론트가 사유를 구분할 수 없다.

**공통 코드** — 전 트랙이 공유한다.

```
INVALID_REQUEST  VALIDATION_FAILED  UNAUTHORIZED  FORBIDDEN  NOT_FOUND
CONFLICT  UNPROCESSABLE_ENTITY  TOO_MANY_REQUESTS  INTERNAL_ERROR
```

`be/src/common/errors/codes.ts` 의 `ERROR_CODES` 와 `fe/src/app/types.ts` 의
`CommonErrorCode` 가 같은 목록이다. **양쪽을 함께 고친다**(§9).

**작명**: `SCREAMING_SNAKE_CASE`. 한번 배포한 코드는 의미 변경·재사용 금지.

### ⟲ `TOO_MANY_REQUESTS` 는 `details` 에 남은 시간을 싣는다 (S15P21A503-749)

```json
{ "success": false,
  "error": { "code": "TOO_MANY_REQUESTS",
             "message": "요청이 너무 잦습니다. 잠시 후 다시 시도해 주세요.",
             "details": { "retryAfterSec": 60 },
             "requestId": "…" } }
```

`retryAfterSec` 는 **제한이 풀릴 때까지 남은 초**이고 **최소 1** 이다(0 을 내보내면 화면
카운트다운이 "0초 남음" 에서 멈춰 보인다). 전역 가드가 싣는 값이라 **모든 429 에 실린다.**

> 🔴 **`Retry-After` 헤더로 주지 않는다.** 라이브러리가 헤더를 내보내기는 하지만, 교차
> 출처 응답에서 JS 가 읽을 수 있는 헤더는 `Access-Control-Expose-Headers` 에 적힌 것뿐이고
> 거기에 없다 — **브라우저가 못 읽는다.** 봉투에 실으면 `ApiError.details` 로 그대로
> 들어와 프론트 배선이 필요 없다. 둘 다 하지 않는다(어느 쪽이 정본인지 흐려진다).

**근거**: `be/src/common/guards/app-throttler.guard.ts` · 같은 폴더의 `.spec.ts`

> **⟲ 원문 정정** — 원문은 *"트랙별 도메인 접두사"* 규약(A: `WALLET_*` `SIGNATURE_*`
> `NONCE_*` `POINT_*` …, B: `BET_*` `EVENT_*` …, C: `RAFFLE_*` …)을 두고 *"각 트랙은 자기
> 접두사 안에서만 코드를 추가한다"* 고 했다. **이 규약은 폐기됐다. 다시 넣지 않는다.**
>
> 프론트가 먼저 확정해 머지한 이름이 규약과 어긋난다 —
> `USER_LOGIN_ID_DUPLICATED`·`WALLET_ALREADY_BOUND` 는 접두사가 있지만
> `SIGNATURE_INVALID`·`NONCE_EXPIRED` 는 없다. 일관된 접두사 규약이 성립하지 않는다.
> 근거: `be/src/common/errors/codes.ts` 파일 주석 · S15P21A503-168 · S15P21A503-230.

**도메인 코드는 이렇게 정한다.**

- 인증 도메인의 이름은 `fe/src/features/auth/model/types.ts` 의 `AUTH_ERROR_CODES` 가
  원본이다. **백엔드가 거기에 맞춘다.**
- 다른 도메인은 **그 도메인의 첫 티켓이 프론트와 맞춰서** 정한다.
  베팅은 `-185`, 수령은 `-196`, 인출은 `-199`, **응모는 `-514`** 가 정했다.
- 규약을 세우고 싶으면 코드보다 팀 합의가 먼저다.

**한 경로가 같은 상태 코드를 여러 이유로 낸다면 이유마다 코드를 나눈다.** 프론트가
`message` 로 가를 수 없으므로(§3), 코드가 하나면 화면은 원인을 되짚는 우회를 만들게 된다 —
응모 투입이 409 하나에 원인 다섯을 담고 있어 프론트가 이벤트를 재조회하는 소거법을 썼고,
로그인 실패가 미인증과 같은 `UNAUTHORIZED` 라 호출 지점마다 플래그를 켜야 했다
(`-514` 가 둘 다 정리했다).

**아무도 던지지 않는 코드를 미리 넣지 않는다.** `ApiErrorBody` 가 `ERROR_CODES` 로 Swagger
`enum` 을 만들고 전 엔드포인트가 그것을 공유하므로, 오지 않을 코드에 프론트가 분기를
만들게 된다.

**처리하지 못한 5xx 는 `INTERNAL_ERROR` 로 마스킹**하고 스택은 서버 로그로만 남긴다.

`AppException` 으로 던진 5xx 는 예외다 — 직접 쓴 문구와 `details` 가 그대로 나간다
(예: `CHAIN_SEND_FAILED` 502). 마스킹의 대상은 **우리가 예상하지 못한 오류**이지,
의도적으로 골라 실은 값이 아니다. 그 자리에 내부 정보를 담지 않는 것은 던지는 쪽 책임이다.

## 5. 필드 네이밍·타입

| 항목 | 규칙 |
|---|---|
| 필드명 | camelCase |
| 시간 | 응답은 ISO 8601 UTC (`2026-08-31T09:00:00Z`). **요청은 UTC 오프셋이 필수** — `Z` 또는 `±HH:MM` (`2026-09-05T18:00:00+09:00`). 오프셋이 없으면 서버가 자기 시간대로 해석해 값이 흔들린다 (S15P21A503-278) |
| 시간 필드명 | `~At` 접미사 (`closesAt`, `settledAt`, `createdAt`) |
| 불리언 | `is~` / `has~` 접미사 (`isWinner`, `hasClaimed`) |
| 금액·수량·tx hash | **항상 문자열** (bigint 정밀도) |
| 상태값 | 대문자 상수 (`OPEN` `CLOSED` `SETTLED` `CANCELLED`) |
| ID | **문자열.** 접두사 없음 |

> **⟲ 원문 정정** — 원문은 ID 에 *"접두사 권장 (`evt_`, `bet_`)"* 이라고 했다.
> **채택하지 않았다.** ID 는 DB 의 `BIGINT` 이고 응답에서 문자열로 직렬화된다.
> 저장소 어디에도 `evt_`·`bet_` 접두사가 없다.
> 근거: `be/prisma/schema.prisma` · `be/test/auth-login.e2e-spec.ts` 가
> `typeof userId === 'string'` 을 단언한다.

**단위를 필드명에 드러낸다**: `betAmount` 처럼 모호하게 두지 말고 `betAmountPoint`,
`mileageAmount` 처럼 재화 종류를 명시한다. 포인트와 마일리지가 섞이는 것이 이 서비스에서
가장 헷갈리는 지점이다.

`mileageAmount` 는 `GET /users/{userId}/claims` 의 목록 항목과 단건이 실제로 내려주는 필드다
(S15P21A503-407). **적립 기록(`mileage_grants`)을 그대로 옮긴 값이고 서버가 베팅액으로 다시
계산하지 않는다** — 적립률이 바뀌면 재계산값과 과거 기록이 어긋난다. `null` 은 **기록이
없다**는 뜻 하나뿐이다. `isHit` · `payoutAmount` 로 적립 여부를 추측하면 안 된다 — 적립기는
미적중·적중자 0명 분기에서도 기록을 만든다.

`totalPool` · `winnerPool` · `rake` 도 같은 응답의 필드다 (S15P21A503-408). **`EventSettled`
온체인 로그가 실어 온 값의 스냅샷**이고, 화면이 `payoutAmount` 옆에 산정 근거를 그리는
재료다 — 서버가 다시 계산하거나 세 값의 관계를 검산해 보정하지 않는다.

- `null` 은 **정산되지 않았다**는 뜻이다 (정산 전 · 취소). `"0"` 은 정산됐고 실제로 0이다 —
  `payoutAmount` 와 같은 규칙이다
- **`rake` 는 비율이 아니라 금액이다.** `netPool = totalPool - rake` 가 근거다. 적중자가
  0명이면 나눠 줄 상대가 없어 `totalPool` 과 같을 수 있다
- **경기 단위 값이다.** 같은 경기 참여자 모두가 같은 값을 본다. 셋은 함께 채워지므로
  전부 `null` 이거나 전부 값이 있다

## 6. 상태 표현 규칙 (우리 도메인 핵심)

> **⟲ 원문 정정 — 이 절은 통째로 다시 썼다.**
>
> 원문은 *"DB 확정과 온체인 반영이 분리되는 모든 응답은 `status`(`CONFIRMED`/`INVALIDATED`)
> 와 `onChainStatus`(`PENDING`/`CONFIRMED`/`FAILED`) **필드 2개를 항상 같이** 내려준다"*,
> 그리고 잔액을 `balance` 와 `availableBalance` **2종**으로 두라고 했다.
>
> **셋 다 다른 설계로 확정됐다.** 상태는 대상마다 단일 필드이고, 잔액은 하나다.
> 근거: `packages/shared/src/statuses.ts` (합의 가이드 §9 · D3 · D5) ·
> ERD v4.3 · S15P21A503-154.

상태값은 **`@app/shared` 가 단일 정본**이다(§9). ERD v4.3 이 이 값들을 `VarChar` 로
저장하고 Prisma enum 도 CHECK 제약도 걸지 않으므로, 오타를 막는 곳이 그 파일뿐이다.

| 대상 | 상수 | 값 |
|---|---|---|
| 베팅 이벤트 | `BETTING_EVENT_STATUSES` | `OPEN` `CLOSED` `SETTLED` `CANCELLED` |
| **베팅 한 건** | `BET_STATUSES` | `QUEUED` `CONFIRMED` `REJECTED` — **3종뿐** |
| 포인트 원장 방향 | `POINT_DIRECTIONS` | `CHARGE` `WITHDRAW` |
| 충전 | `CHARGE_STATUSES` | `REQUESTED` `PAID` `COMPLETED` `FAILED` |
| 인출 | `WITHDRAW_STATUSES` | `REQUESTED` `BURNED` `COMPLETED` `FAILED` |
| **배치 운송** | `TX_BATCH_STATUSES` | `BUILDING` `SUBMITTED` `FAILED` — **3종뿐** |
| 응모 이벤트 | `RAFFLE_EVENT_STATUSES` | `OPEN` `CLOSED` `DRAWN` |
| **NFT 발행** | `NFT_MINT_STATUSES` | `GENERATING` `DECIDING` `MINTING` `MINTED` `FAILED` `EXPIRED` |
| KBO 경기 | `KBO_GAME_STATUSES` | `SCHEDULED` `FINISHED` `CANCELLED` |

> ⚠️ **KBO 경기 상태는 베팅 이벤트 상태와 다른 축이다** (S15P21A503-488). *취소된 경기에 아직
> `OPEN` 인 이벤트가 붙어 있는* 조합이 실제로 성립하고, 그 조합을 찾아내는 것이 별도 티켓이다.
> 값은 스크래퍼가 주는 한글 3종(`예정`·`완료`·`취소`)에 1:1 대응하며 변환은 일정 수집 잡이 한다.

**NFT 발행 상태에는 "없음" 이 없다.** `GET /users/{userId}/nft-mints/status` 는 발행을 시작한
적이 없는 사용자에게 `status: null` 을 준다 — 상태값이 아니라 **행이 없다**는 뜻이다.
`EXPIRED` 와 구분된다: 그쪽은 30분 결정 시간을 넘겨 **생성 결과가 폐기된** 이력이다.

### 6-1. 베팅 상태가 3종인 이유

합의 가이드 §9 가 **"FE 는 3종만 안다"** 로 못 박았다. 운송 중간 상태(편성·제출)는
응답에 없다 — `batchId` 로 `tx_batches` 를 조인해 파생한다.

**만료도 `REJECTED` 다.** 별도 상태를 두지 않는다(가이드 D5).

```
deadline 경과        → 릴레이어가 REJECTED + 잔액 복구
온체인 BetRejected   → 인덱서가 REJECTED + failReason
```

근거는 다르지만 사용자에게는 똑같이 "안 들어갔다" 이고, 구분이 필요하면 `failReason` 이
한다. 화면에 상태를 하나 더 노출할 이유가 없다.

### 6-2. 배치 운송 상태는 응답에 나가지 않는다

`TX_BATCH_STATUSES` 는 릴레이어 내부 상태다. API 응답에 싣지 않는다.

> 🔴 **`MINED` · `CONFIRMED` 는 없는 상태다.** 한때 표에 있었고
> [-423](https://ssafy.atlassian.net/browse/S15P21A503-423) 이 지웠다.
> **도달하지 않는 상태를 기다린 것이 [-368](https://ssafy.atlassian.net/browse/S15P21A503-368)
> 장애의 원인이었다** — 배치는 `SUBMITTED` 에서 끝나고, 채굴 이후는 인덱서가 이벤트로 본다.
> 정본은 `packages/shared/src/statuses.ts` 이고 `statuses.spec.ts` 가 3종임을 단언한다.

### 6-3. 방향에 종속된 상태는 타입으로 묶는다

`PAID` 는 `CHARGE` 에만, `BURNED` 는 `WITHDRAW` 에만 나온다. 둘을 함께 다룰 때는 목록
두 개를 각자 검사하지 말고 `PointTransactionState` 를 쓴다 — `CHARGE` + `BURNED` 처럼
있을 수 없는 조합을 타입이 막는다.

### 6-4. 포인트 잔액은 **둘**이다 — 베팅용과 인출용

> **⟲ 원문 정정** — 원문은 *"`pointBalance` 하나만 내려주고, 베팅 접수 즉시 차감하므로
> 인출 가능액이 `pointBalance` 와 같다"* 였다. **두 값이 같은 것은 선지급이 없던
> 동안뿐이다.** 근거: ADR-0009 · S15P21A503-354 §7-2 · S15P21A503-356 구현.
>
> **⟲ 원문 정정 2 (S15P21A503-589)** — 같은 문장의 *"접수 즉시 차감"* 도 틀렸다.
> **접수는 차감하지 않고 예약한다** — 총액(`softBalance`·`hardBalance`)은 그대로이고
> 예약(`softReserved`·`hardReserved`)이 늘어 **가용액만 준다.** 실제 차감은 온체인
> 확정 때다. 근거: ADR-0009 · S15P21A503-355 구현 · S15P21A503-467 (Swagger 정합).
>
> 🔴 **정정이 둘로 나뉜 것 자체가 이 문서의 교훈이다.** 원문에는 오류가 둘 있었는데
> 첫 정정이 하나만 고쳤고, 그래서 남은 *"즉시 차감"* 이 **정정을 통과한 것처럼** 보였다.
> 아래 산식은 줄곧 예약 모델이었으므로 문서 안에서 서로 모순된 채 남아 있었다.

충전은 결제 검증 직후 **Soft**(체인 최종 확정 전 포인트)를 선지급한다. Soft 로는 베팅
**접수·예약**만 되고 **인출은 되지 않는다** — 체인에 없는 토큰은 소각할 수 없다. 그래서
두 가용액이 갈라진다.

```text
가용 베팅액 = (soft − softReserved) + (hard − hardReserved)
가용 인출액 =                         hard − hardReserved
```

#### 세 층위가 언제 움직이는가

*"접수는 예약"* 만으로는 **어느 숫자가 바뀌는지** 알 수 없다. 총액·예약·가용액 세 층위는
시점에 따라 이렇게 움직인다 — **베팅과 인출이 같다.**

| 시점 | 동작 | 총액<br>`softBalance`·`hardBalance` | 예약<br>`softReserved`·`hardReserved` | 가용액<br>`availableForBet`·`availableForWithdraw` |
|---|---|---|---|---|
| **접수** (API 호출) | 예약(잠금) | 그대로 | **증가** | **감소** |
| **온체인 확정** (인덱서) | 차감(소비) | **감소** | **감소** | 그대로 |
| **거절 · 만료 · 실패** | 예약 해제 | 그대로 | **감소** | **회복** |

- **인출도 같다.** 접수는 Hard 를 예약하고(`hardReserved` 증가), 실제 차감은 소각 확정
  때다(`hardBalance`·`hardReserved` 함께 감소). 접수 응답이 200 이어도 **총액은 아직
  그대로**이므로, 화면이 "빠져나갔다" 로 그리면 어긋난다.
- **가용액은 저장값이 아니라 파생값이다.** 위 산식으로 총액과 예약에서 계산한다.
- 이 표가 API 관점의 정본이다. Swagger 서술(S15P21A503-467)과 ADR-0009 가 같은 말을
  하는지 의심되면 **여기를 기준으로 맞춘다.**

| 엔드포인트 | 잔액 필드 |
|---|---|
| `GET /users/{userId}` · 베팅 접수 응답 | `pointBalance` **하나** — 뜻은 **가용 베팅액**이다(이름·의미 유지) |
| **`GET /users/{userId}/balance`** | 열 필드 전부. 폴링 대상이다 |

- `pointBalance` 와 `availableForBet` 은 **같은 값**이다. 프론트가 새 이름으로 옮겨 갈
  동안 둘 다 준다
- **충전 응답에는 잔액을 싣지 않는다.** 잔액을 말하는 곳이 둘이면 갈라진다
- 마일리지는 `mileageBalance` 로 별개다 (ADR-0008 — 차감 원장이 없다)
- `GET /users/{userId}` 에 얹지 않고 주소를 따로 둔 이유는 **폴링**이다. 확정을 기다리는 동안 잔액만
  다시 읽어야 하는데, `GET /users/{userId}` 는 이메일·전화번호·주소를 함께 돌려준다

## 7. 페이지네이션

**요청**: `page`(1부터), `size`

> **⟲ 원문 정정** — 원문의 파라미터 이름은 `pageSize` 였다. **`size` 다.**
> 프론트가 이미 `?page=&size=` 로 구현해 머지했다.
> 근거: `fe/src/features/betting-events/api/adminBettingEventsApi.ts` · S15P21A503-233.

**응답**: 페이지 정보는 `data` **안에** 들어간다. 봉투의 형제가 아니다(§3).

```json
{ "success": true,
  "data": { "items": [], "page": 1, "size": 20,
            "totalElements": 137, "totalPages": 7 } }
```

> **⟲ 원문 정정** — 원문은 *"응답의 `meta` 에 `page`, `pageSize`, `total` 포함"* 이었다.
> 위치도 이름도 다르다. `total` 하나가 아니라 `totalElements` + `totalPages` 두 개다.
> 근거: S15P21A503-233 확정본.

- 기본 `size` 20, **최대 100** — 초과 시 400 `VALIDATION_FAILED`
- ~~정렬은 최신순 고정이므로 `sort` 파라미터 없음~~ → **아래 정정**

> **⟲ 원문 정정** — 베팅 이벤트 목록은 **`sort` 파라미터를 받는다** (S15P21A503-584).
> `sort=closesAt` / `sort=createdAt` 이고 **그 외 값은 400** 이다.
>
> **기본값이 경로마다 다르다.** 공개 목록(`GET /betting-events`)은 `closesAt`, 관리자
> 목록(`GET /admin/betting-events`)은 `createdAt` 이다 — 같은 조회 코드를 공유하되 기본값만
> 호출자가 정한다. 공개 목록은 *"지금 들어갈까"* 를 정하는 자리라 등록 시각이 판단에
> 쓸모없고, 관리자 목록은 방금 만든 이벤트를 확인하는 일이 잦다.
>
> `closesAt` 은 단순 오름차순이 아니다 — **참여 가능한 것 먼저**(마감 임박 오름차순),
> 그다음 나머지(마감 내림차순)다. 전 상태를 마감 오름차순으로 세우면 가장 오래전에 끝난
> 경기가 1번째로 온다. 마감이 같으면 참여자가 많은 쪽이 위다 — 그 수는 카드의
> `participantCount` 와 같은 값(확정된 베팅만)이다.
>
> 근거: `be/src/modules/betting-events/dto/list-betting-events.query.dto.ts`(`EVENT_SORTS`) ·
> `betting-events.service.ts`(`readClosingSoonPage`).

> **✅ 구현됐다** — S15P21A503-285 가 `be/src/modules/betting-events/dto/list-betting-events.query.dto.ts`
> 에 넣었다. 첫 소비처는 `GET /api/v1/admin/betting-events` 다.
>
> 정의되지 않은 파라미터(`pageSize` 등)도 400 이다 — 전역 `ValidationPipe` 의
> `forbidNonWhitelisted: true`(`be/src/bootstrap.ts`). 이름을 잘못 안 클라이언트가 조용히
> 기본값으로 도는 대신 즉시 드러난다.

### ⟲ 예외 — 베팅 이벤트 댓글은 커서를 쓴다 (S15P21A503-723)

**`page`/`size` 를 쓰지 않는 유일한 목록이다.** 새 항목이 계속 **앞에** 꽂히는 목록이라
offset 이 어긋난다:

```
1페이지 읽음:  [C10 C9 C8]          ← 이때 C11 이 달린다
2페이지 요청:  skip 3 → [C8 C7 C6]  ← C8 을 두 번 본다
```

대신 **id 커서**를 쓴다. `id` 는 `BIGSERIAL` 이라 단조 증가하고, `createdAt` 과 달리
**동시 삽입에도 동률이 없어서** 커서 키로 맞다.

| 요청 | 뜻 |
|---|---|
| `?size=20` | 최초 진입 · 재개 |
| `?after=<id>` | **폴링** — 그보다 새 댓글 + 상위 50개 중 지워진 것의 id |
| `?before=<id>&size=20` | 이전 댓글 더 보기 |

> 🔴 **지워진 댓글도 실린다** (S15P21A503-743). 세 모드 모두 `deleted: true` · `body: ""` ·
> `author` 없음으로 내려간다 — 화면이 상자를 그대로 두고 "작성자에 의해 삭제되었습니다" 를
> 그리기 위해서다. 목록에서 빼면 상자가 사라지며 **읽던 자리가 밀린다.**
>
> **`mine` 만은 묘비에도 실린다** (S15P21A503-745). `author` 를 빼면서 이것만 남기는 것이
> 모순처럼 보이지만 **노출 범위가 다르다** — `author` 는 모든 조회자가 보고 `mine` 은
> 본인에게만 `true` 다(남에게는 늘 `false`). 화면이 이 값으로 말풍선의 좌우·색을 정하므로
> 빼면 내가 지운 댓글이 새로고침 후 반대편으로 건너간다.
>
> 그래서 `totalCount`(살아 있는 수)와 `items.length` 의 간극이 더 벌어진다. 극단적으로
> **`items` 가 차 있는데 `totalCount` 가 0** 일 수 있다.
>
> `deletedIds` 는 그대로 남는다 — `items` 는 `after` 보다 새 것만 주므로 **이미 받아 둔
> 댓글이 지워진 것**을 알릴 길이 그것뿐이다.

**모드는 `after`/`before` 의 유무만으로 갈린다.** 별도의 모드 파라미터를 두지 않는다 —
`after` 를 쓰는 곳이 폴링뿐이라 그 존재 자체가 모드를 뜻한다.

> ⚠️ **불린 쿼리 파라미터를 만들지 않았다.** 설계 원안에는 `refresh=1` 이 있었는데,
> §5의 `mine` 이 남긴 근거(*"쿼리스트링에 boolean 이 없어서 `true`/`1`/`yes` 중 무엇을
> 참으로 볼지 변환 규칙을 얹어야 한다"*)가 그대로 적용된다. 저장소에 불린 쿼리
> 파라미터는 **하나도 없다.**

**응답의 개수 필드도 다르다** — `totalElements`/`totalPages` 가 아니라
`totalCount`/`hasMore` 다. 페이지가 없으므로 `totalPages` 가 성립하지 않고, 짝 중
하나만 같은 이름을 쓰면 "페이지 응답인가" 하는 오해를 부른다.

- `size` 의 기본값 20 · 최대 100 은 **다른 목록과 같다**
- `hasMore` 는 `size + 1` 개를 조회해 넘치는지로 판정한다. `items.length < size` 로
  추론하면 남은 게 정확히 `size` 개일 때 어긋난다 — 버튼이 그대로 있고 눌렀을 때 0개가 온다
- `items` 는 **항상 `id` 내림차순**이고 화면 표시 순서와 무관하다. 서버는 화면 방향을 모른다

**근거**: `be/src/modules/comments/dto/list-comments.query.dto.ts` ·
`be/src/modules/comments/comments.service.ts`

## 8. 요청 헤더

| 헤더 | 규칙 |
|---|---|
| `Authorization` | `Bearer {token}` |

> **⟲ 원문 정정 — 나머지 두 헤더는 쓰지 않는다.**
>
> **`Idempotency-Key`** — 원문은 *"재화 변동 POST 는 필수(충전·베팅·claim·인출·응모)"*
> 라고 했다. **도입하지 않았다.** 이중 차감은 **DB UNIQUE 제약 + EIP-712 논스**가 막는다.
> 근거: S15P21A503-210 · `fe/src/app/api/client.ts`.
>
> **`X-Request-Id`** — 원문은 *"선택, 미제공 시 서버 생성"* 이라고 했다. **요청 헤더를
> 읽지 않는다.** `AllExceptionsFilter` 가 에러가 날 때 항상 새로 만든다(§3 의
> `error.requestId`). 읽을 클라이언트 코드가 없어서 넣지 않았다.
> 근거: S15P21A503-232.

## 9. 타입 공유

**도메인 상태 enum 은 `@app/shared`(`packages/shared`)가 단일 정본이다.** 컨벤션이 문서가
아니라 컴파일러로 강제되게 하는 것이 목적이다. 프론트·백엔드·컨트랙트가 같은 패키지를
가져다 쓴다.

지금 공유되는 것:

```
statuses.ts       BETTING_EVENT_STATUSES · BET_STATUSES · CHARGE_STATUSES ·
                  POINT_DIRECTIONS · POINT_TRANSACTION_STATUSES ·
                  RAFFLE_EVENT_STATUSES · TX_BATCH_STATUSES · WITHDRAW_STATUSES ·
                  KBO_GAME_STATUSES · USER_ROLES
eip712.ts         EIP712_DOMAIN_NAME · EIP712_DOMAIN_VERSION · buildEip712Domain
metadata-hash.ts  computeMetadataHash
nonce.ts          issueNonce
reject-reasons.ts REJECT_REASONS · REJECT_REASON_MESSAGES · rejectReasonFromNumber
payout-quote.ts   quotePayout · overpromisesAgainstChain
settlement.ts     NO_WINNER_OPTION_INDEX (255 — 무승부)
teams.ts          KBO_TEAMS (축약명이 code 다 — ADR-0013)
nft-mint.ts       NFT_MINT_STATUSES · NFT_MINT_COST
charge-amount.ts  CHARGE_AMOUNT_MIN · CHARGE_AMOUNT_MAX
chatbot-links.ts  CHATBOT_LINK_KINDS
consents.ts       CONSENT_TYPES · CONSENT_VERSIONS
mock-payment.ts   MOCK_PAYMENT_RESULTS
```

> ⚠️ **이 목록은 손으로 관리한다.** 어긋나면 `packages/shared/src/index.ts` 가 맞다.
> 같은 목록이 [`packages/shared/README.md`](../packages/shared/README.md) 에도 있으므로 **함께 고친다.**

> **⟲ 원문 정정 — 절반만 지켜지고 있다.**
>
> 원문은 *"`ApiResponse<T>`, `ErrorCode`, 도메인 상태 enum 은 공유 패키지로 분리"* 라고
> 했다. **도메인 상태 enum 만 공유된다.** 나머지 둘은 양쪽에 따로 있다.
>
> | 타입 | 백엔드 | 프론트 |
> |---|---|---|
> | 응답 봉투 | `be/src/common/swagger/envelope.ts` (Swagger 클래스) | `fe/src/app/types.ts` `ApiResponse<T>` |
> | 에러 코드 | `be/src/common/errors/codes.ts` `ERROR_CODES` | `fe/src/app/types.ts` `CommonErrorCode` |
>
> **에러 코드는 합치지 않기로 결정했다** (S15P21A503-256). 봉투 쪽은 백엔드가 Swagger
> 데코레이터를 붙인 클래스를 쓰고 프론트는 순수 타입이 필요해서 모양 자체가 다르다.

### 9-1. 에러 코드를 공유 패키지로 올리지 않는 이유

**한 번 검토하고 접었다.** 다시 꺼낼 때 같은 논의를 반복하지 않도록 근거를 남긴다.

**① 인증 도메인 코드의 정본은 프론트다.** `codes.ts` 주석이 소유권을 정해 두었다 —
*"인증 도메인의 이름은 `fe/.../auth/model/types.ts` 의 `AUTH_ERROR_CODES` 가 원본이다.
거기에 맞춘다"*. 공유 패키지로 올리는 것은 그 결정을 뒤집는 일이고, **프론트 담당자
합의가 먼저**다.

**② Swagger `enum` 이 목록을 그대로 쓴다.** `envelope.ts` 의 `ApiErrorBody` 가
`enum: Object.values(ERROR_CODES)` 로 만든다. 공유 목록에 프론트 전용 코드
(`NETWORK_ERROR` · `UNEXPECTED_RESPONSE` · `TOKEN_EXPIRED`)가 섞이면 **문서가 "이 API 가
`NETWORK_ERROR` 를 낼 수 있다" 고 거짓말한다.** `codes.ts` 가 이미 경고한 사고 유형이다 —
*"아무도 던지지 않는 코드를 미리 넣지 않는다"*.

**③ 공통 코드만 옮기면 얻는 것이 선언 중복 제거뿐이다.** 프론트에서 `CommonErrorCode` ·
`ApiErrorCode` 를 **소비하는 코드가 없다.** 선언만 있고, 그것도 의도된 것이다.

```ts
// fe/src/app/types.ts — code 를 ApiErrorCode 로 좁히지 않는다.
// 트랙별 접두사가 계속 늘어나므로 수신 타입은 열어두고 분기할 때만 좁힌다.
error: { code: string; ... }
```

사용자 메시지 매핑도 `Record<string, string>` + 폴백이다. **백엔드가 코드를 추가해도
프론트는 조용히 폴백 문구를 보여준다** — 사고가 아니라 열화다. 옮겨도 컴파일러가 강제할
대상이 없다.

### 9-2. 그래서 공통 코드를 고칠 때는 양쪽을 함께 고친다

§4 의 공통 코드 목록을 바꾸면 **두 곳을 손으로 맞춘다.**

```
be/src/common/errors/codes.ts   ERROR_CODES
fe/src/app/types.ts             CommonErrorCode
fe/src/app/api/client.ts        ERROR_MESSAGES  (사용자에게 보일 문구)
```

실제로 그렇게 해 왔다 — `-230` 이 `CONFLICT` · `UNPROCESSABLE_ENTITY` ·
`TOO_MANY_REQUESTS` 를 백엔드에 넣은 뒤 `-234` 가 프론트에 같은 셋을 옮겨 적었다.

> **강제 장치를 원하면 프론트가 먼저 움직여야 한다.** `ERROR_MESSAGES` 를
> `Record<string, string>` 에서 좁힌 타입으로 바꾸면, 백엔드가 코드를 추가할 때 프론트
> 컴파일이 깨져 문구를 강제한다. 그때는 공유 패키지로 올리는 것이 값을 갖는다.
> **지금은 그 결정이 없으므로 하지 않는다.**

### 9-3. `TOKEN_EXPIRED` — 해소됐다

~~프론트는 문구와 라우팅 분기를 갖고 있는데 백엔드는 이 코드를 보내지 않는다. 지금은
프론트에 죽은 분기다.~~ → **백엔드가 보낸다.** 예고대로 `-171` 이 더했고
`auth.service.ts` 가 만료·로그아웃 토큰에 이 코드를 실어 던진다(같은 파일의 스펙이 잠근다).
프론트의 분기는 살아 있다.

**`UNAUTHORIZED` 와 HTTP 상태가 똑같이 401 이므로 구분은 코드로 한다.** 만료는 토큰 안에
평문으로 적혀 있어 알려 줘도 새로 새는 정보가 없지만, 토큰이 없거나 위조된 경우는 사유를
나누는 순간 *"어디까지 맞았는지"* 를 알려주는 셈이 된다.

# [S15P21A503-426] api_convention §1 엔드포인트 표 정정 결과

- **티켓**: [S15P21A503-426](https://ssafy.atlassian.net/browse/S15P21A503-426) — `[BE] api_convention §1 엔드포인트 표를 실제 라우트에 맞게 정정`
- **브랜치**: `docs/S15P21A503-426-api-convention-endpoint-table`
- **계획서**: [`docs/plan/backend/S15P21A503-426-api-convention-endpoint-table.md`](../../plan/backend/S15P21A503-426-api-convention-endpoint-table.md)
- **관련**: [S15P21A503-427](https://ssafy.atlassian.net/browse/S15P21A503-427) `relates to`

**결과** — `docs/api_convention.md` §1 유저 플로우 표 12행 중 **6행**의 경로를 실제 컨트롤러 라우트에
맞췄다. 값만 바꾸지 않고 **왜 바뀌었는지를 `⟲ 원문 정정` 블록 2개로 남겼다.** 바뀐 파일은 `.md` 하나다.

---

## 0. 개념 정리 — 이 문서를 읽는 데 필요한 것

**§1 표가 무엇인가.** `api_convention.md` 는 이 저장소의 **API 규약 정본**이다
([`docs/design_priority.md`](../../design_priority.md) 가 3계층으로 지정했다). 그 §1 에
"유저 플로우 → 엔드포인트" 표가 있다. **1.4 베팅**, **2.3 응모** 같은 플로우 번호에
어떤 경로를 쓰기로 했는지 적은 **이름 설계표**다.

**전수 목록이 아니다.** 문서가 스스로 *"이 표는 이름 설계이지 구현 현황이 아니다"* 라고 밝혀 두었고,
지금 열려 있는 엔드포인트 전수 목록은 [`docs/ARCHITECTURE.md`](../../ARCHITECTURE.md) 의 몫이다.
그래서 이번 작업은 **적혀 있는 행을 바로잡는 것**이지 빠진 행을 채우는 것이 아니다.

**`⟲ 원문 정정` 블록이 무엇인가.** 이 문서는 원래 노션에만 있었고
[S15P21A503-249](https://ssafy.atlassian.net/browse/S15P21A503-249) 가 저장소로 옮겼다.
옮기면서 원문과 달라진 곳마다 `> **⟲ 원문 정정** — 원문은 …` 형태의 인용 블록을 달아
**무엇이 무엇으로 바뀌었고 근거가 어디 있는지**를 적는 규약이 생겼다. 이유는 문서 머리말에 있다:

> 합의되지 않은 규약이 본문처럼 보이면 다음 사람이 그것을 따라간다

값만 조용히 고치면 노션 원문을 보고 온 사람이 되돌린다. 그래서 이번 정정도 같은 형식을 따랐다.

## 1. 구조 — 무엇이 어디에 바뀌었나

**바뀐 파일은 하나다.**

```
docs/
└── api_convention.md      [MODIFY]  §1 표 6행 + 각주 1개 + 정정 블록 2개
```

§1 안에서의 위치:

```
## 1. URL 규칙
├── Base / 리소스명                        (그대로)
├── 유저 플로우 표 12행                     ← ① 6행 수정
│   └── † 각주                             ← ② 신규
├── ⟲ 원문 정정 (베팅·수령 최상위 리소스)     (그대로, 기존)
├── ⟲ 원문 정정 (관리자 경로 3건)            ← ③ 신규
├── ⟲ 원문 정정 (결과 경로 · 인출 2단계)      ← ④ 신규
├── "이 표는 이름 설계이지…"                 (그대로)
├── ⚠️ 인증 엔드포인트 공백                   (그대로)
└── 관리자 API / 필터 / 내 것 조회 …          (그대로)
```

**§2~§9 는 손대지 않았다.** 저장소 곳곳이 `§4`, `§6`, `§9` 처럼 조항 번호로 이 문서를 인용하고 있어서,
번호가 한 칸이라도 밀리면 그 인용이 전부 거짓이 된다.

## 2. 무엇을 왜 그렇게 고쳤나

### 2-1. 관리자 경로 3행 — 문서가 자기 자신과 모순돼 있었다

| 플로우 | 고치기 전 | 고친 뒤 |
|---|---|---|
| 1.5 확정 | `POST /betting-events/{id}/settlement` | `POST /admin/betting-events/{id}/settlement` |
| 1.5 취소 | `POST /betting-events/{id}/cancellation` | `POST /admin/betting-events/{id}/cancellation` |
| 2.4 추첨 | `POST /raffle-events/{id}/draw` | `POST /admin/raffle-events/{id}/draw` |

셋 다 관리자 전용인데 표에 `/admin` 이 없었다. **같은 문서가 30줄 아래에서
"관리자 API: `/admin` 세그먼트로 분리" 라고 못 박는다.** 표와 조항이 정면으로 어긋나 있었다.

실제 구현은 처음부터 `/admin` 이었다 —
[`admin-betting-events.controller.ts`](../../../be/src/modules/betting-events/admin-betting-events.controller.ts) 가
`@Controller('admin/betting-events')` + `@UseGuards(AdminGuard)` 이고, 추첨은
[S15P21A503-203](./S15P21A503-203-raffle-draw.md) 이 관리자 컨트롤러에 만들었다고 결과 문서에 적어 두었다.
**표만 원문 상태로 남아 있었다.**

### 2-2. 결과 경로 1행 — 이름이 바뀌었다

`GET /raffle-events/{id}/draw-result` → `GET /raffle-events/{id}/result`
([`raffle-events.controller.ts`](../../../be/src/modules/raffle-events/raffle-events.controller.ts) 의 `@Get(':id/result')`).

**규칙 위반은 아니다** — §1 의 "동사 URL 금지" 기준으로 `draw-result` 도 `result` 도 명사다.
그냥 구현이 다른 이름으로 나갔고 표가 안 따라왔다.

이 한 줄이 이미 번져 있었다. [`docs/plan/backend/S15P21A503-205-my-page-history-api.md:143`](../../plan/backend/S15P21A503-205-my-page-history-api.md)
이 없는 경로인 `draw-result` 를 근거로 인용한다. **틀린 문서 한 줄이 다른 문서의 근거가 된 상태였다.**

### 2-3. 인출 1행 — 2단계인데 한쪽만 적혀 있었다

```
고치기 전:  POST /point-transactions/withdrawals
고친 뒤:    POST /point-transactions/withdrawals/intents · POST /point-transactions/withdrawals
```

인출은 **서명 문서 발급(`intents`) → 지갑 서명 → 접수** 2단계다
([`withdrawals.controller.ts`](../../../be/src/modules/point-transactions/withdrawals.controller.ts) 에
`@Post('intents')` 와 `@Post()` 가 둘 다 있다).

같은 2단계인 **1.4 베팅과 1.7 수령은 원래 두 줄을 다 적고 있었다.** 인출만 접수 줄만 있어서
**표 안에서 형식이 갈려 있었다** — 읽는 사람이 인출은 1단계라고 오해할 수 있다.

### 2-4. 3.1 내 정보 — 4개를 유지하고 각주를 달았다

실제 `users/{userId}` 하위 라우트는 **9개**인데 표에는 4개만 있다. 두 선택지가 있었다.

| | |
|---|---|
| **A안 (채택)** | 4개 유지 + 빠진 것과 그 이유를 각주(†)로 밝히고 전수 목록은 ARCHITECTURE.md 로 넘긴다 |
| B안 | 9개를 다 적는다 |

**A안을 골랐다.** 이 표는 **유저 플로우 → 엔드포인트** 매핑이다. `users/{userId}/withdrawals` 는
경로상 3.1 하위지만 **플로우로는 1.8 인출**에 속한다. 9개를 다 적으면 3.1 행이 "내 정보 화면이
부르는 것" 이 아니라 "경로가 `/users` 로 시작하는 것 전부" 가 되어 **표가 플로우 표가 아니게 된다.**

대신 불완전해 보이는 것을 그냥 두지 않고 각주로 밝혔다.

> † 3.1 은 **내 정보 화면이 부르는 것**만 적었다. `users/{userId}` 하위는 실제로 9 개이고
> (`/balance` · `/mileage-grants` · `/withdrawals` · `/withdrawals/{id}` · `/claims/{eventId}` 가 더 있다),
> 나머지는 각자 자기 플로우에 속한다 — 인출 이력은 1.8 이다.

### 2-5. 정정 블록은 5개가 아니라 2개다

행 하나에 블록 하나를 달면 표 12행짜리에 정정 블록이 5개 붙어 **본문보다 주석이 길어진다.**
원인이 같은 것을 묶어 2개로 했다.

| 블록 | 묶은 것 | 묶은 이유 |
|---|---|---|
| ③ | 1.5 확정 · 1.5 취소 · 2.4 추첨 | 원인이 하나 — 셋 다 관리자 전용인데 `/admin` 이 빠졌다 |
| ④ | 2.5 결과 · 1.8 인출 | 둘 다 "구현이 표보다 앞서 나갔다" 는 같은 성격 |

## 3. 검증 결과

계획서 §4의 4단계를 전부 실행했다.

**① §1 표 12행의 모든 경로가 실존하는가** — 통과

`be/src/modules/**/*.controller.ts` 의 `@Controller` · `@Get` · `@Post` 데코레이터를 전수 추출해
(모듈 라우트 37개) 표에 적힌 경로 토큰 18개와 대조했다. `{id}` → `:id` 정규화 후 **18개 전부 일치.**

```
✔ POST /point-transactions/charges          ✔ POST /admin/raffle-events/{id}/draw
✔ GET  /betting-events                      ✔ GET  /raffle-events/{id}/result
✔ GET  /betting-events/{id}                 ✔ POST /point-transactions/withdrawals/intents
✔ POST /bets/intents  · POST /bets          ✔ POST /point-transactions/withdrawals
✔ POST /admin/betting-events/{id}/settlement    ✔ GET /users/{userId}
✔ POST /admin/betting-events/{id}/cancellation  ✔ GET /users/{userId}/point-transactions
✔ POST /claims/intents · POST /claims       ✔ GET  /users/{userId}/claims
✔ POST /raffle-events/{id}/entries          ✔ GET  /users/{userId}/entries
```

**② §1~§9 조항 번호가 안 밀렸는가** — 통과

```
24:## 1. URL 규칙            201:## 4. 에러 코드          360:## 7. 페이지네이션
155:## 2. HTTP 메서드·상태 코드  244:## 5. 필드 네이밍·타입    390:## 8. 요청 헤더
174:## 3. 응답 봉투           283:## 6. 상태 표현 규칙       407:## 9. 타입 공유
```

**③ `draw-result` 가 표에 남았는가** — 통과

`docs/api_convention.md` 안에서는 **정정 블록의 인용 한 줄(L99)만** 남았다. 표에는 없다.
그 한 줄은 "원문은 이랬다" 를 적는 자리라 의도된 것이다.

**④ 새로 건 링크 4개가 살아 있는가** — 통과. 4개 파일 전부 실존을 확인했다.

**`pnpm lint` · `pnpm typecheck` 는 실행하지 않았다.** 변경이 `.md` 파일 하나뿐이라
린트·타입체크 대상 경로에 들어가지 않는다. 실행해도 이 변경에 대해 아무것도 검사하지 못한다.

## 4. 아직 안 끝난 것 / 남은 위험

**① `S15P21A503-205` 계획서의 틀린 인용을 그대로 뒀다** — 의도된 선택이다.

최초 티켓의 완료 기준에는 205도 함께 고친다는 항목이 있었으나, **계획서·결과 문서는 그 시점의
기록이라 사후 수정하지 않기로 결정**하고 티켓 설명에서 그 항목을 뺐다 (2026-09-09).

> **위험**: 205를 읽는 사람이 `draw-result` 를 다시 인용할 수 있다.
> 완화: api_convention 의 정정 블록 ④가 옛 이름과 새 이름을 나란히 적어 두어, 대조할 근거는 남는다.

**② 표에 빠진 플로우 번호(1.1 · 1.6 · 2.1 · 2.2)를 채우지 않았다.**
그 번호가 API 없는 화면인지 진짜 누락인지 판단할 근거가 없었다. **추측해서 채우지 않았다.**

**③ 인증 엔드포인트(`/auth/*`)는 여전히 표 밖에 있다.**
문서가 *"원문에 인증 관련 조항이 아예 없어서 예외인지 위반인지 정할 근거가 없다"* 고
공백임을 명시해 둔 상태 그대로다. 정하려면 팀 합의가 먼저다.

**④ 전수 목록의 공백은 그대로다.** `docs/ARCHITECTURE.md` 의 "현재 열려 있는 엔드포인트" 표는
10행에서 멈춰 있고 실제 라우트는 37개다. [S15P21A503-427](https://ssafy.atlassian.net/browse/S15P21A503-427) 이 다룬다.

**⑤ 서버를 띄워 Swagger 실물과 대조하지는 않았다.** 컨트롤러 데코레이터 소스만 읽었다.
라우트 경로 검증에는 충분하지만, 인터셉터가 경로를 변형하는 경우까지는 잡지 못한다.
`setGlobalPrefix('api/v1')` 외에 그런 변형은 확인된 바 없다.

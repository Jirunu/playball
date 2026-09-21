# S15P21A503-814 · 이벤트의 경기 연결 여부 조회 엔드포인트

| | |
|---|---|
| 티켓 | [S15P21A503-814](https://ssafy.atlassian.net/browse/S15P21A503-814) · 작업 · `BE` · High |
| 제목 | [BE] 이벤트의 경기 연결 여부 조회 엔드포인트 신설 |
| 브랜치 | `feature/S15P21A503-814-event-ai-availability` — `develop` @ `e5090a9a` 에서 2026-09-21 생성 |
| 담당 | 조은진 (BE) |
| 상위 에픽 | [S15P21A503-93](https://ssafy.atlassian.net/browse/S15P21A503-93) `[DEV] 1.3 사용자가 한 배팅을 선택하여, 배팅에 대한 상세 정보를 확인한다.` |
| 관련 | [S15P21A503-799](https://ssafy.atlassian.net/browse/S15P21A503-799) (**이 티켓이 blocks** · FE 챗봇 도크가 소비자 · 계획서 [`docs/plan/frontend/S15P21A503-799-…`](../frontend/S15P21A503-799-chatbot-fixed-on-manual-event.md) §3) · [-733](https://ssafy.atlassian.net/browse/S15P21A503-733) (서버가 화면 모드를 들지 않는다) · [-488](https://ssafy.atlassian.net/browse/S15P21A503-488) (수동 생성 이벤트에는 경기가 없다) |

**완료 기준 (티켓 원문)**

1. 이벤트 하나의 경기 연결 여부를 주는 조회 경로가 있고, 배당 RPC 와 풀 집계를 타지 않는다
2. 응답이 화면 모드가 아니라 사실(경기 연결 여부)을 싣는다
3. 없는 이벤트는 상세 조회와 같은 404 로 떨어진다
4. 경로·응답·상태코드가 Swagger 에 드러난다

---

## 1. 왜 이 작업이 필요한가

**챗봇 도크는 `App.tsx` 에 전역으로 걸려 있어 상세 화면이 받아 온 응답에 닿지 못한다.**
도크가 아는 것은 경로뿐(`useMatch('/events/:id')`)이라, 지금은 **관리자가 손으로 만든
이벤트**(`game === null`, [-488](https://ssafy.atlassian.net/browse/S15P21A503-488))에서도
자유 질문 창이 열린다. 무엇을 물어도 AI 는 그 경기를 모른다 — BE 가 `eventId` 로
`kbo_games.id` 를 찾아 사전요약을 답변 근거에 꽂는데([-719](https://ssafy.atlassian.net/browse/S15P21A503-719))
찾을 경기가 없다. [-799](https://ssafy.atlassian.net/browse/S15P21A503-799) 가 그 화면에서
**고정 질문 창**이 열리게 고치는데, 그러려면 도크가 *"이 이벤트에 경기가 붙어 있나"* 를
알아야 한다.

**그 사실을 지금 얻는 유일한 경로가 `GET /betting-events/{id}` 다.** 그런데 그 경로는
선택지별 풀을 `groupBy` 로 집계하고 **선택지마다 `eth_call` 로 배당을 미리보는**, 이
서비스에서 가장 무거운 읽기다
([`betting-events.service.ts:1009~`](../../../be/src/modules/betting-events/betting-events.service.ts)).
**불리언 하나를 얻으려고 그 경로를 한 번 더 타고 응답 본문을 통째로 버리는 것**이 FE 계획
§3 이 A 안을 버린 이유이고, 그 자리에서 C 안(= 이 티켓)이 발행됐다.

> 🔴 **서버는 사실만 준다.** 응답에 화면 모드(`free`/`fixed`)를 싣지 않는다 —
> [-733](https://ssafy.atlassian.net/browse/S15P21A503-733) 에서 서버가 FE 경로(`to`)를 들고
> 있다가 걷어낸 것과 같은 이유다. 화면 갈래는 화면이 정한다.

## 2. 현재 상태

### 2-1. 값은 있는데 싸게 꺼낼 경로가 없다

| 경로 | 이 사실을 주나 | 비용 |
|---|---|---|
| `GET /betting-events/{id}` | 준다 (`game` 객체) | 이벤트 + 선택지 + 베팅 `groupBy` + **선택지 수만큼 `eth_call`** |
| `GET /betting-events` | 준다 (목록 항목의 `game`) | 한 쪽 전체. 게다가 도크는 목록 상태에 닿지 못한다 |
| `GET /betting-events/{id}/pregame-brief` | **간접적으로만** — 경기 없음과 미수집을 **같은 404 로 합친다**(의도) | `ai_contents` 조회 1건 |

### 2-2. 🔴 외래키가 반대쪽에 있다

```
betting_events                 kbo_games
  id ◄────────────────────────  betting_event_id  (BIGINT?, @unique)
```

`betting_events` 에는 `kboGameId` 칸이 **없다**([`schema.prisma:421`](../../../be/prisma/schema.prisma)).
`BettingEvent.kboGame` 은 역방향 관계라 Prisma 가 `kbo_games` 를 한 번 더 조회한다 — 다만
**그 칸이 `@unique`** 라 인덱스를 그대로 탄다. 즉 이 조회는 **PK 1건 + 유니크 1건**이고,
풀 집계도 체인 호출도 없다 (완료 기준 1).

### 2-3. 같은 컨트롤러 경로가 이미 인증 방침으로 갈려 있다

| 라우트 | 컨트롤러 | 인증 |
|---|---|---|
| `GET /betting-events`, `GET /betting-events/{id}` | `BettingEventsController` | 클래스 `@OptionalAuth()` — 비로그인 200, **토큰이 오면 검증**([-554](https://ssafy.atlassian.net/browse/S15P21A503-554)) |
| `GET …/pregame-brief` · `…/result-summary` · `POST …/ai-questions` | `BettingEventAiController` | **로그인 필요** — AI 산출물이라서 |
| `GET …/relay` | `BettingEventRelayController` | **로그인 필요** — 3초 폴링이라 |

세그먼트 수가 달라 **경로 충돌은 없다**(`BettingEventAiController` 머리말).

⚠️ *"하위 라우트는 전부 로그인"* 은 규칙이 아니다 — `GET /betting-events/{id}/comments` 는
공개다(`comments` 모듈). 그래서 이 티켓의 인증 방침은 관례가 아니라 §3-1 에서 따로 정한다.

## 3. 먼저 정한다

### 3-1. 자리 — `BettingEventAiController` + `BettingEventAiService` (로그인 계열)

| 안 | 인증 | 판단 |
|---|---|---|
| **A (채택)** `BettingEventAiController` | **로그인** | 소비자가 로그인 전용이다. 안 쓸 익명 접근을 열지 않는다. `toEventId()` · `eventNotFound()` 를 그대로 쓴다 |
| B `BettingEventsController` | 클래스 `@OptionalAuth()` 상속 | 같은 사실이 이미 공개(`game`)라 표면은 안 넓어지지만, **실재하지 않는 익명 경로를 여는 것** + 2,400줄 서비스에 얹는 것 |

**A 를 고른다** (2026-09-21 사용자 지적으로 B → A 로 바꿈).

- **익명으로 이 경로를 부르는 화면이 없다.** 도크는 `status === 'loading'` · 관리자 ·
  비로그인에서 아예 그려지지 않는다([`ChatbotDock.tsx:296~306`](../../../fe/src/features/chatbot/components/ChatbotDock.tsx)).
  고정 질문(`GET /chatbot/questions`)도 로그인이라 **도크가 부르는 모든 경로가 로그인**이다.
- **404 규칙이 이미 그 서비스에 있다.** `BettingEventAiService.toEventId()` 가 `MAX_BIGINT`
  컷을, `eventNotFound()` 가 상세와 같은 404 를 준다 — 완료 기준 3 이 요구하는 것 그대로다.
- **FE 는 바뀌지 않는다.** `client.ts` 는 토큰이 있으면 항상 싣는다(`client.ts:131`).
  `anonymousFallback` 만 켜지 않으면 된다.

> ⚠️ **같은 사실이 공개 상세(`game`)에도 실려 있는데 이 경로만 로그인이다.** 모순이 아니라
> **좁히는 쪽**이라 문제되지 않는다 — 새어 나가는 것이 없다. 반대로 나중에 비로그인 화면이
> 이 값을 필요로 하면 그때 `@Public()` 을 붙이면 되고, 그 방향이 되돌리기 쉽다.

> ℹ️ `BettingEventAiController` 머리말은 *"셋 다 경기 상세 화면의 AI 영역"* 이라고 적고
> 있다. 이 라우트는 **경기 상세 화면이 아니라 전역 도크**가 부르므로 그 문장에 한 줄을
> 덧댄다 — *"AI 영역을 그릴지 정하는 값이라 전역 도크도 부른다"*.

### 3-2. 경로·응답 — 티켓 제안 그대로

```
GET /api/v1/betting-events/{id}/ai-availability
→ 200 { "data": { "hasGame": true } }
```

- **경로명은 `ai-availability` 를 유지한다.** `game-link` 같은 이름이 응답 필드(`hasGame`)와
  더 맞지만, 티켓 본문과 FE 계획(§5-1 `getAiAvailability`)이 이미 이 이름으로 맞춰져 있고
  **경로는 소비자의 용도를 가리켜도 된다** — 싣는 값이 사실이면 완료 기준 2 를 어기지 않는다.
- **필드는 `hasGame` 하나다.** `eventId` 를 같이 싣지 않는다 — 요청한 쪽이 이미 아는 값이다.
- 응답 봉투(`data`)는 전역 인터셉터가 씌운다. 상세·목록과 같다.

### 3-3. 404 는 상세 조회와 같은 규칙

- 없는 `id` → `404 NOT_FOUND`
- **`BIGINT` 범위를 넘는 `id`** → 같은 404. 조회에 그대로 넣으면 드라이버가 던져 500 이
  되므로 `MAX_BIGINT` 로 먼저 자른다 (`getEvent` · `getPregameBrief` 와 같은 판단)
- `id` 형식 오류(앞자리 0·음수 등) → 기존 `BettingEventIdParamDto` 가 400

**경기가 안 붙은 이벤트는 404 가 아니라 200 + `hasGame: false`** 다. 그것이 이 경로가 답하려는
질문 자체다 — `pregame-brief` 가 그 경우를 404 로 합치는 것과 다르다.

## 4. 무엇을 할 것인가

| 파일 | 할 일 |
|---|---|
| `be/src/modules/betting-events/dto/ai-availability.response.dto.ts` | **신규.** `AiAvailabilityDto { hasGame: boolean }` + `@ApiProperty` 설명(무엇이 `false` 가 되는지, 화면 모드가 아니라는 점) |
| `be/src/modules/betting-events/betting-event-ai.controller.ts` | `@Get(':id/ai-availability')` 추가 (`getPregameBrief` 앞). `@ApiOperation` · `@ApiEnvelope` · `@ApiErrorEnvelope(400/401/404)`. 클래스 머리말에 한 줄(§3-1 각주) |
| `be/src/modules/betting-events/betting-event-ai.service.ts` | `getAiAvailability(rawId)` 추가. `this.toEventId(rawId)` → `bettingEvent.findUnique({ where: { id }, select: { kboGame: { select: { id: true } } } })` → `null` 이면 `this.eventNotFound()`, 아니면 `{ hasGame: row.kboGame !== null }` |
| `be/src/modules/betting-events/betting-event-ai.service.spec.ts` | 케이스 4개 — 경기 있음 `true` · 경기 없음 `false` · 없는 이벤트 404 · `MAX_BIGINT` 초과 404. **`AiPort` 를 부르지 않는 것**도 목 호출 수로 확인한다 |
| `docs/ARCHITECTURE.md` | 엔드포인트 표(§`betting-events`)에 한 줄 추가 — 이 문서가 전수 목록을 가진다(`api_convention.md` 주석) |
| `docs/api_convention.md` | 유저 플로우 표 `1.3` 묶음에 한 줄 추가 |

**새 파일은 DTO 하나뿐이다.** 모듈 배선(`betting-events.module.ts`)은 건드리지 않는다 —
기존 컨트롤러·서비스에 얹는다.

## 5. 검증

| 단계 | 확인 방법 |
|---|---|
| 1. 서비스 단위 테스트 | `pnpm --filter be test betting-event-ai.service` — 위 4 케이스 통과. Prisma 목이라 DB 없이 돈다 |
| 2. 비용 | 같은 테스트에서 `bet.groupBy` · `AiPort` 목이 **0회** 호출됐는지 단언 (완료 기준 1) |
| 3. 로컬 수동 | `pnpm dev` 후 **토큰을 실어** `curl -H "Authorization: Bearer …" /api/v1/betting-events/{경기 붙은 id}/ai-availability` → `hasGame: true`, 수동 생성 이벤트 → `false`, 없는 id → 404, `99999999999999999999` → 404, **토큰 없이 → 401** |
| 4. Swagger | `/api/docs` 에서 경로·응답 스키마·400/401/404 가 보인다 (완료 기준 4) |
| 5. 문서 검사 | `pnpm --filter be test readme-routes` — 문서에 적은 경로가 실재하는지 보는 검사 |
| 6. MR 직전 1회 | `pnpm lint` · `pnpm typecheck` |

e2e(`be/test/`)는 **추가하지 않는다** — 404·봉투·가드는 상세 조회 e2e 가 이미 같은 규칙으로
덮고 있고, CI 는 `test:e2e` 를 돌리지 않아 새 파일이 로컬에서만 도는 검사가 된다. 3번 수동
확인으로 대신한다.

## 6. 하지 않을 것

- **FE 코드** — [-799](https://ssafy.atlassian.net/browse/S15P21A503-799) 의 훅·도크·`copy.ts`
  는 그 티켓에서 한다. 이 브랜치는 BE 만 건드린다
- **`POST /ai-questions` 를 경기 없는 이벤트에서 거절하기** — 그것은
  [-800](https://ssafy.atlassian.net/browse/S15P21A503-800) 이다. 순서 의존도 없다
- **상세 응답 변경** — `game` 은 그대로 둔다. 이 티켓이 여는 것은 칸이 아니라 싼 경로다
- **캐시·ETag·레이트리밋** — 지금 요청 비용이 유니크 인덱스 2회라 근거가 없다
- **`pregame-brief` 의 404 합침을 푸는 것** — 계약 §2-1 이 의도한 설계다
- **🔴 보고만 한다 (고치지 않는다)** — `docs/ARCHITECTURE.md` 의 엔드포인트 표에
  **`GET /betting-events/{id}/result-summary` 행이 빠져 있다**([-492](https://ssafy.atlassian.net/browse/S15P21A503-492) 때 누락).
  "전수 목록" 이라고 적힌 표라 이미 한 칸 어긋나 있다. 별도 문서 정정 티켓 감이다

## 7. 정해진 것 (2026-09-21)

1. ✅ **`docs/ARCHITECTURE.md` · `docs/api_convention.md` 두 줄을 이 MR 에 포함한다.**
2. ✅ **경로명은 `ai-availability` 로 확정한다.** FE 어댑터 메서드명(`getAiAvailability`)도
   그대로 간다.
3. ✅ **인증은 로그인 필요** — `BettingEventAiController` 에 둔다 (§3-1).

### 남은 후속 — 이 브랜치가 아니다

🔴 **799 계획서 §3 의 한 줄이 틀리게 된다.** 거기 *"`-814` 도 같은 성질이라 인증이 필요
없고, 401 → `dropSession()` 경로에 걸리지 않는다"* 라고 적혀 있다. 3번 결정으로 **앞 절은
틀렸고 뒤 절은 여전히 맞다**(도크가 비로그인에 안 뜨므로 401 을 받을 상황이 없다).
그 파일은 아직 커밋되지 않았고 **799 브랜치의 몫**이라 이 커밋에 섞지 않는다 — 799 를
재개할 때 그 줄부터 고친다.

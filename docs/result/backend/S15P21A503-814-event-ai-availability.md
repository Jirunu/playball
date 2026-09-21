# [S15P21A503-814] 이벤트의 경기 연결 여부 조회 엔드포인트

| | |
|---|---|
| 티켓 | [S15P21A503-814](https://ssafy.atlassian.net/browse/S15P21A503-814) |
| 브랜치 | `feature/S15P21A503-814-event-ai-availability` (`develop` @ `e5090a9a` 위) |
| 계획서 | [`docs/plan/backend/S15P21A503-814-event-ai-availability.md`](../../plan/backend/S15P21A503-814-event-ai-availability.md) |
| 상위 에픽 | [S15P21A503-93](https://ssafy.atlassian.net/browse/S15P21A503-93) [DEV] 1.3 사용자가 한 배팅을 선택하여, 배팅에 대한 상세 정보를 확인한다. |
| 관련 | [S15P21A503-799](https://ssafy.atlassian.net/browse/S15P21A503-799) (이 티켓에 막혀 있던 FE) · [S15P21A503-733](https://ssafy.atlassian.net/browse/S15P21A503-733) |

**한 줄 결과** — `GET /api/v1/betting-events/{id}/ai-availability` 를 열었다. 전역 챗봇 도크가
*"이 이벤트에 경기가 붙어 있나"* 를 **PK 조회 + 유니크 인덱스 조회 두 번**으로 알 수 있고,
그 사실을 알려고 가장 무거운 상세 조회를 한 번 더 타지 않아도 된다.

---

## §0 개념 정리 — "경기가 붙어 있다" 가 무슨 뜻인가

이 저장소에서 **베팅 이벤트**(`betting_events`)와 **KBO 경기**(`kbo_games`)는 별개의 줄이고,
둘이 이어져 있을 수도 아닐 수도 있다.

| 이벤트가 생긴 경로 | `kbo_games` 연결 | 화면에 생기는 일 |
|---|---|---|
| 수집 잡 + 생성 워커가 자동 생성 | **있다** | 사전 정보 · 실시간 중계 · 사후 요약 · 자유 질의응답이 전부 성립 |
| 관리자가 손으로 생성 | **없다** | AI 영역이 통째로 없다 (S15P21A503-488 · -580) |

이 티켓이 여는 경로가 답하는 질문은 **그 한 줄**이다 — `hasGame`.

⚠️ 외래키가 **반대쪽에** 있다. `betting_events` 에는 `kboGameId` 칸이 없고,
`kbo_games.betting_event_id` 가 이벤트를 가리키며 그 칸이 `@unique` 다.

```
betting_events                 kbo_games
  id ◄────────────────────────  betting_event_id  (BIGINT?, @unique)
```

그래서 "붙어 있나" 는 **`kbo_games` 쪽 유니크 인덱스를 한 번 보는 일**이다.

## 1. 구조 — 무엇이 어디에 생겼나

```
be/src/modules/betting-events/
├── betting-event-ai.controller.ts     ← 라우트 1개 추가 (넷이 됐다)
├── betting-event-ai.service.ts        ← getAiAvailability() 추가
├── betting-event-ai.service.spec.ts   ← describe 1개 · 케이스 5개 추가
└── dto/
    └── ai-availability.response.dto.ts  ← 🆕 유일한 새 파일

docs/
├── ARCHITECTURE.md      ← 엔드포인트 표에 한 줄
└── api_convention.md    ← 유저 플로우 표(1.3)에 한 줄
```

**모듈 배선(`betting-events.module.ts`)은 건드리지 않았다.** 이미 등록된 컨트롤러·서비스에
얹었다. Prisma 스키마·마이그레이션도 없다 — 읽기만 하는 경로다.

### 1-1. 왜 `BettingEventAiController` 인가

`/betting-events` 접두사를 쓰는 컨트롤러가 셋이고 인증 방침이 갈려 있다.

| 컨트롤러 | 라우트 | 인증 |
|---|---|---|
| `BettingEventsController` | 목록 · 상세 | 클래스 `@OptionalAuth()` (비로그인 200) |
| `BettingEventRelayController` | 중계 | 로그인 |
| **`BettingEventAiController`** | 사전 정보 · 사후 요약 · 질의응답 · **연결 여부** | 로그인 |

처음 계획은 **공개 쪽**이었다 — 같은 사실이 상세 응답의 `game` 으로 이미 공개라서다. 검토
중에 뒤집었다. **이 값을 부르는 화면이 로그인 전용**이기 때문이다. 챗봇 도크는 비로그인 ·
관리자 · 인증 판정 중(`status === 'loading'`)에 **아예 렌더되지 않고**
([`ChatbotDock.tsx:296~306`](../../../fe/src/features/chatbot/components/ChatbotDock.tsx)),
도크가 부르는 다른 경로(`GET /chatbot/questions`)도 로그인이다. 쓰지도 않을 익명 접근을 여는
선택이었다.

> **좁히는 쪽이라 문제가 없다.** 공개는 넓히는 방향이라 되돌리기 어렵지만, 로그인은 나중에
> 비로그인 화면이 이 값을 필요로 하면 `@Public()` 한 줄로 푼다.

부수 이득이 하나 있었다 — `BettingEventAiService` 에 **`toEventId()`(`MAX_BIGINT` 컷)와
`eventNotFound()` 가 이미 있어** 완료 기준 3번(상세와 같은 404)이 재사용으로 끝났다.

### 1-2. 경로 충돌은 없다

```
GET /betting-events              ← BettingEventsController
GET /betting-events/:id          ← BettingEventsController
GET /betting-events/:id/ai-availability   ← 여기 (세그먼트 수가 다르다)
```

`:id` 는 한 세그먼트만 먹으므로 `:id/ai-availability` 를 삼키지 않는다. 컨트롤러가 달라도
마찬가지다 — 이미 중계·사전 정보가 같은 모양으로 붙어 있다.

## 2. 코드 — 파일별로 무엇을 왜

### 2-1. `dto/ai-availability.response.dto.ts` (신규)

```ts
export class AiAvailabilityDto {
  @ApiProperty({ /* … */ })
  hasGame!: boolean;
}
```

**칸이 하나다.** `eventId` 를 같이 싣지 않았다 — 부른 쪽이 이미 아는 값이다.

🔴 **화면 모드를 싣지 않는다.** `{ mode: 'free' | 'fixed' }` 가 아니라 `{ hasGame }` 이다.
서버가 화면 갈래를 들면 화면이 하나 늘 때마다 서버를 고쳐야 한다 —
[-733](https://ssafy.atlassian.net/browse/S15P21A503-733) 에서 서버가 FE 경로(`to`)를 들고
있다가 걷어낸 것과 같은 이유이고, 티켓 완료 기준 2번이 이것이다.

**변환 함수(`toXxxDto`)를 두지 않았다.** 형제 DTO 들은 `BigInt → string` · `Date → ISO` 를
옮기느라 있지만, 여기는 옮길 것이 없다.

### 2-2. `betting-event-ai.service.ts`

```ts
async getAiAvailability(rawId: string): Promise<AiAvailabilityDto> {
  const event = await this.prisma.bettingEvent.findUnique({
    where: { id: this.toEventId(rawId) },
    select: { kboGame: { select: { id: true } } },
  });

  if (event === null) throw this.eventNotFound();

  return { hasGame: event.kboGame !== null };
}
```

읽는 순서대로 세 가지가 담겨 있다.

| 줄 | 무엇을 막나 |
|---|---|
| `this.toEventId(rawId)` | `BIGINT` 범위를 넘는 `id` 를 **조회 전에** 404 로 끊는다. 그대로 넣으면 드라이버가 던져 **500** 이 된다 |
| `select: { kboGame: { select: { id: true } } }` | 경기 행을 통째로 읽지 않는다. 풀 집계도 `eth_call` 도 없다 |
| `event === null` → `eventNotFound()` | 없는 이벤트는 상세 조회와 **같은** 404 `NOT_FOUND` (완료 기준 3) |

🔴 **`kboGame === null` 은 404 가 아니다.** 관리자가 손으로 만든 이벤트이고, 그것이 이 경로가
답하려는 질문 자체라 `hasGame: false` 로 **200** 이다. 같은 경우를 404
`PREGAME_BRIEF_NOT_READY` 로 합치는 `getPregameBrief` 와 **의도적으로 다르다** — 저쪽은 화면이
할 일이 하나(그 영역을 접는다)라 합쳤고, 이쪽은 두 답이 서로 다른 창을 연다.

### 2-3. `betting-event-ai.controller.ts`

```ts
@Get(':id/ai-availability')
```

클래스가 이미 로그인 계열이라 **인증 데코레이터를 따로 붙이지 않았다.** `@Throttle` 도 없다 —
좁은 상한이 붙어 있는 `POST :id/ai-questions` 는 **외부 LLM 요금**이 이유인데, 이 경로는 LLM 을
타지 않는다.

Swagger 설명(완료 기준 4)에 넣은 것: 로그인이 필요한 이유 · 이 경로가 따로 있는 이유(비용) ·
**부르는 쪽이 상세 화면이 아니라 전역 도크**라는 점 · 모드가 아니라 사실을 준다는 점 ·
`hasGame: false` 가 200 이라는 점 · 400/401/404 의 조건.

클래스 머리말도 *"라우트 셋"* → *"넷"* 으로 고치고, **이 라우트만 부르는 쪽이 다르다**는
단서를 남겼다.

### 2-4. `betting-event-ai.service.spec.ts`

케이스 5개를 더했다.

| 케이스 | 보는 것 |
|---|---|
| 경기 있음 → `{ hasGame: true }` | 기본 |
| 경기 없음 → `{ hasGame: false }` | **200 이다.** 404 로 합치지 않았는지 |
| `findFirst` · `fetchPregameBrief` · `askQuestion` 모두 0회 | **싼가** (완료 기준 1) |
| 없는 이벤트 → 404 `NOT_FOUND` | 완료 기준 3 |
| `MAX_BIGINT + 1` → 404 이고 **`findUnique` 는 0회** | 드라이버까지 안 갔는지 |

### 2-5. 문서 두 줄

- [`docs/ARCHITECTURE.md`](../../ARCHITECTURE.md) — 엔드포인트 표. 이 문서가 전수 목록을 가진다
- [`docs/api_convention.md`](../../api_convention.md) — 유저 플로우 표 `1.3` 묶음.
  **‡ 표시를 붙이지 않았다** — 그 각주는 구현 전 계약 문서를 가리키는 표시인데 이 경로는
  처음부터 Swagger 가 정본이다

### 2-6. 낡은 문서 두 곳을 같이 고쳤다

작업 중에 발견한 것이고 **같은 두 파일 안**이라 이 브랜치에서 함께 고쳤다 (별도 티켓 없음).

| 파일 | 무엇이 틀렸나 | 어떻게 고쳤나 |
|---|---|---|
| `docs/ARCHITECTURE.md` | *"전수 목록"* 인 엔드포인트 표에 **`GET /betting-events/{id}/result-summary` 행이 통째로 없었다** ([-492](https://ssafy.atlassian.net/browse/S15P21A503-492) 때 누락) | 행을 추가했다 — 생성 주체(자정 워커 -494) · `eventId` 키가 사전 정보와 다르다는 점 · 404 조건 · **실패한 요약은 재시도가 없어 계속 404** 까지 |
| `docs/api_convention.md` | ‡ 각주가 *"AI 경기 정보 4종은 **아직 구현 전이라 Swagger 에 없다**"* 라고 했다. **넷 다 구현됐고**(`-182` · `-496` · `-492`) 같은 각주가 그 구현 티켓 번호를 이미 적고 있었다 | *"전부 구현됐고 Swagger 가 정본"* 으로 뒤집고, `ai_api_contract.md` 는 각주가 예고한 대로 **결정 근거만 남는 문서**임을 명시했다. 둘이 어긋나면 Swagger 가 맞다 |

## 3. 검증 결과

| 무엇 | 명령 | 결과 |
|---|---|---|
| 서비스 단위 테스트 | `npx jest --testPathPatterns "betting-event-ai.service"` | ✅ **38 passed** (기존 33 + 신규 5) |
| 문서-라우트 일치 | `npx jest --testPathPatterns "readme-routes"` | ✅ 2 passed |
| 린트 | `pnpm lint` | ✅ be · fe · packages/shared 전부 통과 |
| 타입체크 | `pnpm typecheck` | ✅ be · fe · contracts · packages/shared 전부 통과 |

린트·타입체크는 **MR 직전에 각각 한 번씩만** 돌렸다.

### 3-1. 로컬 서버 확인 (`pnpm dev` + 시드 DB)

`user01` 로 로그인해 받은 토큰으로 여섯 갈래를 불렀다.

| 요청 | 응답 | 상태 |
|---|---|---|
| `GET /betting-events/1/ai-availability` (경기 **없음**) | `{"success":true,"data":{"hasGame":false}}` | 200 |
| `GET /betting-events/1/ai-availability` (경기 **연결 후**) | `{"success":true,"data":{"hasGame":true}}` | 200 |
| `GET /betting-events/9999/ai-availability` | `NOT_FOUND` · *경기를 찾을 수 없습니다.* | 404 |
| `GET /betting-events/99999999999999999999/ai-availability` | 같은 `NOT_FOUND` | 404 |
| `GET /betting-events/01/ai-availability` | `VALIDATION_FAILED` · *앞자리 0 이 없는 양의 정수* | 400 |
| **토큰 없이** 호출 | `UNAUTHORIZED` · *로그인이 필요합니다.* | 401 |

**상세 응답과 값이 같은지도 교차 확인했다** — 경기를 연결한 상태에서 `GET /betting-events/1`
의 `game` 이 `{ id: '1', … }` 로 채워졌고 같은 시점 `hasGame` 이 `true` 였다. 연결을 지우자
둘 다 다시 비었다.

> ⚠️ **시드 DB 에는 `kbo_games` 행이 하나도 없어서**(13개 이벤트 전부 `hasGame: false`)
> `true` 를 보려고 이벤트 1번에 연결된 행을 **임시로 넣었다가 확인 직후 지웠다.**
> 확인 후 `select count(*) from kbo_games` = **0** 으로 원상 복귀를 확인했고, 개발 서버도
> 껐다. 로컬 체인(8545)은 띄우지 않아 인덱서가 `ECONNREFUSED` 로 틱을 건너뛰었지만 —
> 이 경로는 체인을 타지 않아 무관하다.

## 4. 아직 안 끝난 것 · 남은 위험

### 4-1. Swagger 화면은 눈으로 보지 않았다

계획서 §5 의 4번이다. 대신 **실제 응답 여섯 갈래를 서버에서 확인했고**(§3-1) 데코레이터가
붙은 상태로 부팅이 통과했다. 문서 렌더링만 확인 안 된 상태다.

### 4-2. 소비자가 아직 없다

이 경로를 부르는 코드는 [-799](https://ssafy.atlassian.net/browse/S15P21A503-799) 가 만든다.
그때까지 **아무도 안 부르는 엔드포인트**다.

### 4-3. 799 계획서의 한 줄이 틀리게 됐다

그 문서 §3 에 *"`-814` 도 같은 성질이라 인증이 필요 없고, 401 → `dropSession()` 경로에 걸리지
않는다"* 라고 적혀 있다. **앞 절은 틀렸고**(로그인이 필요하다) **뒤 절은 맞다**(도크가
비로그인에 안 뜨므로 401 을 받을 상황이 없다). 그 파일은 799 브랜치의 몫이라 이 커밋에 섞지
않았다 — **799 를 재개할 때 그 줄부터 고친다.**

### 4-4. 티켓 밖 변경이 둘 있다

§2-6 의 문서 두 곳이다. **티켓 완료 기준에 없는 변경**이고 사용자 결정으로 별도 티켓 없이
이 브랜치에 담았다 — 둘 다 이 MR 이 이미 건드리는 파일 안이라 브랜치를 나누면 충돌 자리가
겹친다. 리뷰할 때 **엔드포인트 추가와 문서 정정 두 가지가 한 MR 에 있다**는 점을 본다.

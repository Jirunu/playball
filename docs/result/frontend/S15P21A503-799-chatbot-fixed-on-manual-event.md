# S15P21A503-799 — 관리자 수동 생성 이벤트 상세에서 고정 질문 챗봇 (결과)

| | |
|---|---|
| 티켓 | [S15P21A503-799](https://ssafy.atlassian.net/browse/S15P21A503-799) |
| 브랜치 | `feature/S15P21A503-799-chatbot-fixed-on-manual-event` |
| 계획서 | [`docs/plan/frontend/S15P21A503-799-chatbot-fixed-on-manual-event.md`](../../plan/frontend/S15P21A503-799-chatbot-fixed-on-manual-event.md) |
| 선행 | [S15P21A503-814](https://ssafy.atlassian.net/browse/S15P21A503-814) (BE 경량 조회 경로) — 머지 완료 |
| 결과 | 경기가 안 붙은 이벤트 상세에서 챗봇이 **고정 질문 창**을 연다. 문구·캐릭터도 함께 갈린다. **목업·실서버 양쪽에서 확인했다**(§3). |

---

## §0 먼저 알아야 하는 것

### 0-1. 이벤트에 경기가 안 붙어 있을 수 있다

베팅 이벤트는 보통 워커가 KBO 경기에서 자동 생성하지만, **관리자가 폼으로 직접 만들 수도
있다**(`-488`). 그렇게 만든 이벤트에는 붙은 경기가 없다 — 응답의 `game` 이 `null` 이다.

그 이벤트에서 AI 에게 경기를 물으면 **AI 는 그 경기를 모른다.** BE 가 `eventId` 로
`kbo_games` 를 찾아 사전요약을 답변 근거 맨 앞에 꽂는데(`-719`), 찾을 경기가 없기 때문이다.

**상세 화면의 나머지는 이미 이 사실을 알고 있었다.** `-580` 이 AI 패널 셋(사전 정보·중계·
사후 요약)과 길잡이 카드를 `game === null` 하나로 가린다. **챗봇만 몰랐다.**

### 0-2. 챗봇 도크는 상세 화면의 값에 닿지 못한다

챗봇 공(`ChatbotDock`)은 상세 화면의 일부가 아니라 **`App.tsx` 에 전역으로 걸려 있다** — 모든
화면에 상시로 떠 있다. 그래서 상세 화면이 서버에서 받아 온 `game` 은 그 화면의 지역
상태(`useState`) 안에 있고, **도크가 거기에 닿을 길이 없다.** 앱에 공용 캐시·스토어도 없다.

도크가 아는 것은 **주소뿐**이었다.

```ts
const eventDetail = useMatch(ROUTE_PATHS.eventDetail)   // "/events/59 냐?"
const screen = { onEventDetail: eventDetail !== null }  // ← 이 한 줄이 전부였다
```

`/events/59` 에 매칭됐다는 사실만 알 뿐 그 이벤트에 경기가 붙었는지는 모른다. **그래서 이
티켓의 진짜 문제는 "어떻게 그릴까" 가 아니라 "그 값을 어디서 얻을까" 였다.**

### 0-3. 이 화면이 값을 받아 오는 세 층

FE 는 서버 값을 화면까지 **세 층**으로 나른다. 이 티켓이 각 층에 하나씩 더했다.

| 층 | 하는 일 | BE 로 치면 |
|---|---|---|
| **api** | `fetch` 한 번 + **응답 검증** | 컨트롤러가 받는 DTO 검증의 반대 방향 |
| **adapter** | 인터페이스 하나에 **구현 둘**(진짜 서버 / 목업). env 키가 고른다 | `@Inject(AI_PORT) ai: AiPort` 와 같은 포트·어댑터 |
| **hook** | **언제 부를지 · 기다리는 중인지 · 답을 어디 보관할지** | — (React 전용) |

**훅이 왜 필요한가** — React 컴포넌트는 화면을 다시 그릴 때마다 함수가 처음부터 다시
실행된다. 그래서 그 안에서 그냥 `fetch` 를 부르면 무한히 반복된다. *한 번만 부르기* ·
*답을 기억하기* · *떠나면 취소하기* 세 덩어리를 묶어 이름 붙인 것이 커스텀 훅이다.

**화면 컴포넌트가 `fetch` 를 직접 부르지 않는 것은 저장소 규칙이다**(`fe/AGENTS.md`).

---

## §1 구조 — 값이 지나온 길

```
[ChatbotDock.tsx]                     전역 도크. 주소만 안다
      │ useEventGamePresence(eventId, enabled)
      ▼
[hooks/useEventGamePresence.ts] 🆕    'unknown' | 'linked' | 'none'
      │ gameInfoAdapter.getAiAvailability(eventId, signal)
      ▼
[game-info/adapters/gameInfoAdapter]  VITE_GAME_INFO_ADAPTER 가 고른다
      ├── HttpGameInfoAdapter ─→ [api/aiAvailabilityApi.ts] 🆕
      │                            GET /api/v1/betting-events/{id}/ai-availability
      │                            → { hasGame: boolean }        (-814)
      └── MockGameInfoAdapter ─→ id '59' 만 false
```

판정값 하나가 **여섯 자리**를 함께 움직인다.

```
mode: 'free' | 'noGame' | 'fixed'
  ├─ teaserTextFor(mode)          말풍선
  ├─ askLabelFor(mode)            낭독기 이름
  ├─ <MyballCharacter canAskFreely={mode === 'free'}>   헬멧·불꽃 (3자리)
  ├─ useFixedQuestions(isOpen && mode !== 'free' && …)  고정 질문 목록을 받을지
  └─ mode === 'free' ? <ChatPanel/> : <FixedQuestionPanel mode={mode}/>
```

### 파일

| | 파일 | 무엇 |
|---|---|---|
| 🆕 | `fe/src/features/game-info/api/aiAvailabilityApi.ts` | 파서 + 호출 |
| 🆕 | `fe/src/features/chatbot/hooks/useEventGamePresence.ts` | 판정 훅 |
| ✏️ | `fe/src/features/game-info/model/types.ts` | `AiAvailability` 추가 |
| ✏️ | `fe/src/features/game-info/adapters/gameInfoAdapterPort.ts` | 인터페이스에 메서드 하나 |
| ✏️ | `fe/src/features/game-info/adapters/httpGameInfoAdapter.ts` | 구현 (한 줄) |
| ✏️ | `fe/src/features/game-info/adapters/mockGameInfoAdapter.ts` | 구현 + 상수 하나 |
| ✏️ | `fe/src/features/chatbot/components/ChatbotDock.tsx` | 판정과 배선 |
| ✏️ | `fe/src/features/chatbot/lib/copy.ts` | 화면 갈래 둘 → 셋 |
| ✏️ | `fe/src/features/chatbot/components/FixedQuestionPanel.tsx` | 인사말을 prop 으로 |
| ✏️ | `fe/src/features/chatbot/components/ChatPanel.tsx` | 호출부 한 줄 |
| ✏️ | `fe/src/features/chatbot/components/MyballCharacter.tsx` | prop 이름 |
| 📄 | `fe/docs/chatbot-screen-modes.md` | 정정 블록 |

**BE·환경 변수·의존성은 건드리지 않았다.**

---

## §2 코드

### 2-1. api — 파서가 **던진다**

```ts
if (typeof value.hasGame !== 'boolean') {
  throw new TypeError('경기 연결 여부의 hasGame 형식이 올바르지 않습니다.')
}
```

🔴 **`Boolean(value.hasGame)` 으로 눙치지 않는다.** 그러면 칸이 빠진 응답이 `false` 가 되어
**경기가 붙어 있는 이벤트에서 고정 질문 창이 열린다** — 화면이 조용히 틀리는 쪽이다. 던지면
훅이 `'none'` 으로 받으니 결과는 같아 보이지만, 콘솔에 자국이 남는다.

### 2-2. 어댑터 — 왜 `betting-events` 가 아니라 `game-info` 인가

계획서 초안은 공개 도메인(`betting-events`)에 두려 했다. **`-814` 가 로그인 필요로 나오면서
집이 바뀌었다.**

- `GET /betting-events/{id}/…` 로 시작하는 **인증 필요 경로 넷**(사전 정보·중계·사후 요약·
  질의응답)이 이미 `features/game-info` 에 모여 있다. 다섯째도 인가 범위가 같다
- 공개 어댑터에 두면 *"공개 도메인인데 401 을 밟는 메서드"* 가 하나 섞인다
- **챗봇 전용 feature 를 새로 파면 env 키가 하나 는다** — 포트 주석이 `-508` 의 부담으로
  적어 둔 것이다. `VITE_GAME_INFO_ADAPTER` 는 이미 고정 질문 API 까지 가르고 있어(`-681`),
  챗봇이 보는 서버가 이 키 하나로 통째로 갈린다

### 2-3. 목업 — `SEEDS` 로 답하지 않는다

```ts
const NO_GAME_EVENT_ID = '59'
…
return parseAiAvailability({ hasGame: eventId !== NO_GAME_EVENT_ID })
```

🔴 **`SEEDS` 에 씨앗이 있는지로 답하면 틀린다.** 그 씨앗이 답하는 것은 *사전 정보가
채워졌는가*라 **질문이 다르다** — 씨앗이 없는 `55` 는 **경기가 붙어 있는데 사전 정보만 없는
자리**다. 씨앗으로 답했으면 `55` 가 `hasGame: false` 가 되어 목업에서만 고정 질문 창이 열렸다.

정본은 `mockBettingEventsAdapter` 의 id `59`(`gameStatus: null`)이고, 그 파일이 이미
*"키는 `mockBettingEventsAdapter` 의 이벤트 id 와 맞춰야 한다"* 를 지키고 있다.

### 2-4. 훅 — 판정을 **`eventId` 와 함께** 들고 있는다

```ts
const [result, setResult] = useState<{ eventId: string; presence: 'linked' | 'none' } | null>(null)
…
return result !== null && result.eventId === eventId ? result.presence : 'unknown'
```

🔴 **늦게 온 응답이 다음 경기의 판정을 덮지 못하게 하는 장치다.** 상세를 빠르게 옮겨 다니면
이전 요청의 응답이 나중에 도착한다. 판정만 저장했으면 그 값이 새 경기의 답인 것처럼 남는다.
어느 이벤트의 답인지를 함께 저장하니 **`eventId` 가 바뀌는 순간 저절로 `'unknown'` 이 된다** —
되돌리는 코드가 따로 없고, effect 안에서 상태를 동기로 건드리지도 않는다.

세 값의 뜻:

| | 언제 | 화면 |
|---|---|---|
| `'unknown'` | 조회 전·응답 대기 | **창을 열지 않는다** |
| `'linked'` | 경기 있음 | 자유 질문 |
| `'none'` | 경기 없음 **또는 조회 실패** | 고정 질문 |

🔴 **실패를 `'none'` 으로 떨어뜨린다.** `'unknown'` 으로 남기면 그 화면에서 공이 영영 안
눌린다. 조회가 실패했다는 것은 상세 화면도 오류 화면이라는 뜻이라, 거기서 자유 질문을 여는
쪽이 더 이상하다. 401 도 따로 가르지 않는다 — 그때는 세션이 이미 내려가 **도크 자체가
사라진다**.

### 2-5. 도크 — 불리언에서 `mode` 로

```ts
const presence = useEventGamePresence(
  eventDetail?.params.id,
  eventDetail !== null && !isAnonymous && !isAdmin && status !== 'loading',
)
const mode: ChatbotMode =
  eventDetail === null ? 'fixed' : presence === 'linked' ? 'free' : 'noGame'
```

🔴 **`enabled` 가 예의가 아니라 안전장치다.** 이 경로는 로그인이 필요해서, 비로그인으로
부르면 401 이 `notifyUnauthorized()` 로 가고 **멀쩡한 방문자의 세션이 내려간다**(`-602`).
아래쪽 early return 이 그리기를 막아도 **훅은 그보다 위에서 이미 돈다.** `status !== 'loading'`
이 붙은 것도 같은 이유다 — 조회 중에는 `user` 가 `null` 이라 `isAdmin` 이 아직 거짓이다.

⚠️ **판정 전(`'unknown'`)은 `'noGame'` 쪽에 둔다.** 자유 질문 쪽으로 기울면 헬멧 쓴 공이
잠깐 떴다가 고정 질문 창으로 바뀐다(완료 기준 4). 그 구간에는 창을 아예 열지 않는다.

```ts
if (isFlying) return
if (eventDetail !== null && presence === 'unknown') return   // ← 추가한 한 줄
setIsOpen((open) => !open)
```

> **계획서와 달라진 것 하나.** 초안은 `screen = { canAskFreely }` 를 따로 두려 했는데,
> `copy.ts` 가 `ChatbotMode` 를 받게 되면서 **같은 뜻의 값이 둘**이 된다. `mode` 하나만 두고
> 캐릭터에는 `canAskFreely={mode === 'free'}` 로 넘겼다. 바뀐 자리와 개수는 계획서 그대로다.

### 2-6. `copy.ts` — 갈래가 둘에서 셋으로

```ts
export type ChatbotMode = 'free' | 'noGame' | 'fixed'
```

🔴 **`onEventDetail` 이라는 이름을 버렸다.** 경기 상세인데 자유 질문이 안 되는 화면이 생겨서
**경로와 기능이 더는 같은 말이 아니다.**

| mode | 인사말 |
|---|---|
| `free` | `이 경기에 대해 뭐든 물어보세요!` |
| `noGame` | **`이 이벤트는 경기 정보가 없어요.`** |
| `fixed` | `경기 기록은 경기 상세에서 물어볼 수 있어요.` |

**`경기 정보` 는 화면에 실제로 쓰인 말이다** — 그 이벤트에서 안 그려지는 패널의 제목이
그것이다(`PregameBriefPanel`). *"연결된 경기가 없다"* 는 내부 용어라 쓰지 않았다. 사용자는
이벤트와 경기가 다른 것인 줄 모른다. **뭘 할 수 있는지는 덧붙이지 않았다** — 바로 아래에
질문 칩이 있어 한 줄이 더 붙으면 같은 말을 두 번 하는 셈이다(2026-09-21 결정).

**말풍선과 낭독기 이름은 `'noGame'` 과 `'fixed'` 가 같은 값을 쓴다** — 둘 다 경기를 가리키지
않아 그대로 성립한다. 갈래는 나누되 값은 합쳤다.

### 2-7. 패널 둘 · 캐릭터

- **`FixedQuestionPanel`** — `greetingFor({ onEventDetail: false })` 가 **박혀 있었다.** 그대로
  뒀으면 경기 상세를 보고 있는 사람에게 *"경기 기록은 경기 상세에서 물어볼 수 있어요"* 라고
  말한다. **이미 거기 있는데.** `mode` 를 prop 으로 받아 넘긴다. 타입이
  `Extract<ChatbotMode, 'noGame' | 'fixed'>` 라 **`'free'` 를 넘기면 컴파일이 막는다**
- **`ChatPanel`** — `greetingFor('free')` 로 호출부 한 줄만
- **`MyballCharacter`** — `onEventDetail` → `canAskFreely`. **동작은 한 글자도 안 바뀌었다.**
  호출부가 셋(잡고 끄는 중 · `aria-hidden` 장식 · 버튼)이라 셋 다 고쳤다

### 2-8. 문서

`fe/docs/chatbot-screen-modes.md` 의 §2 확정 표가 갈래를 **경로로만** 적어 두었다. 그 문서의
원문 보존 규칙대로 본문은 그대로 두고, `처리 현황` 표에 한 줄과 정정 블록 하나를 더했다.

---

## §3 검증

### 3-1. 실제로 돌려서 본 것

목업 어댑터(`VITE_BETTING_EVENTS_ADAPTER` · `VITE_GAME_INFO_ADAPTER` · `VITE_AUTH_ADAPTER` 를
`mock` 으로) · `localhost:5173` · `yebin` 으로 로그인.

| # | 완료 기준 | 본 것 | |
|---|---|---|---|
| 1 | 경기 없는 상세 → 고정 질문 창 | `/events/59` 에서 공을 누르니 질문 칩 셋이 뜨고, 페이지의 `textbox` 는 **베팅 금액 하나뿐**(챗봇 입력창 없음) | ✅ |
| 2 | 경기 있는 상세 → 기존대로 | `/events/58` 에서 자유 입력창 + 보내기 버튼 + **헬멧 쓴 공** | ✅ |
| 3 | 문구·캐릭터가 창과 맞는가 | `59`: 헬멧 없음 · 낭독기 이름 `마이볼에게 물어보기`(`이 경기에 대해` 빠짐) · 인사말 `안녕하세요! 마이볼이에요.\n이 이벤트는 경기 정보가 없어요.` / `58`: `이 경기에 대해 마이볼에게 물어보기` | ✅ |
| 4 | 판정 전에 자유 질문 창이 열리지 않는가 | 목록에서 `/events/58` 로 이동한 **20ms 뒤 공을 3번 연타** → 창이 하나도 안 열렸다. 판정이 끝난 뒤 한 번 누르니 자유 질문 창이 정상으로 열렸다(**영구 차단 아님**) | ✅ |
| 5 | 상세 밖 불변 | `/events` 에서 기존 인사말 그대로. `/events/59/bet` 도 `'fixed'` — 경기가 없는 이벤트의 베팅 화면이어도 **"그 외"** 로 남는다 | ✅ |
| 6 | 비로그인·관리자 | 비로그인으로 `/events/59` 직접 진입 → **공 자체가 없다**. 관리자로 `/events/58` → **공 없음**. 부를 경로가 없으니 401 도 없다 | ✅ |

### 3-2. 실서버에서 대조 (`http` 어댑터 · 로컬 BE)

목업만으로는 *"내가 만든 값을 내가 읽은 것"* 이라, 로컬 BE·DB 를 띄우고 다시 봤다.

🔴 **로컬 DB 에 경기가 붙은 이벤트가 하나도 없었다** — 13건 전부 `kbo_games` 연결이 비어
있어 **모두 `hasGame: false`** 였다. 대조군이 없으므로 하나를 만들었다.

| 넣은 것 | 값 |
|---|---|
| `kbo_games` | `NC` vs `KT` · 2026-09-17 · 수원 · **`bettingEventId = 4`** |
| `ai_contents` | `PRE_INFO` · `gameId` 로 매달고 `gameKey = gameId` · `eventKey = 0` (`ai-content-types.ts` 규약) |

> 이벤트 4번을 고른 것은 `CANCELLED` 라 `aiPanelVisibility` 가 사전 정보를 `'expanded'` 로
> 주기 때문이다 — 클릭 없이 AI 영역이 보인다. 중계·결과 요약은 그 상태에서 숨김이다.

**API 로 확인한 것**

| 요청 | 응답 |
|---|---|
| `GET /betting-events/4` | `game: { id:"2", awayTeam:"NC", homeTeam:"KT", stadium:"수원" }` |
| `GET /betting-events/1` | `game: null` |
| `GET /betting-events/4/ai-availability` (비로그인) | **401** — 로그인 필요가 맞다 |

**화면에서 확인한 것** — 담당자가 브라우저로 4번(경기 있음)과 나머지(경기 없음)를 직접
대조했고, 창·공·말풍선·인사말이 위 표대로 갈리는 것을 확인했다 (2026-09-21).

### 3-3. 정적 검사

| 명령 | 결과 |
|---|---|
| `pnpm lint` (oxlint) | 통과 |
| `pnpm typecheck` (`tsc -b`) | 통과 |
| `pnpm fe:build` | 통과 (481 modules, 319.13 kB) |

Node 22.23.2 (`fnm env` 적용). 각각 한 번씩만 돌렸다.

🔴 **`fe/` 에는 자동 테스트가 없다** — `*.test.*` 파일이 하나도 없고 `package.json` 에 테스트
스크립트도 없다. 위 수동 확인과 정적 검사가 이 티켓의 검증 전부다.

---

## §4 아직 안 끝난 것 / 남은 위험

### 4-1. 실서버 확인에서 빠진 조각 둘

§3-2 로 계획서 §5 의 7번은 채웠지만, 그 안에서 못 본 것이 둘 있다.

- **요청 수를 세지 않았다.** *"무거운 상세 조회가 두 번 나가지 않는가"* 를 Network 탭에서
  확인하지 않았다. 도크가 부르는 것은 어댑터 한 줄이 가리키는 경량 경로뿐이라 **코드로는
  분명하지만**, 눈으로 센 것은 아니다
- **대조군을 내가 만들었다.** 관리자 폼으로 만든 진짜 이벤트가 아니라, DB 에 직접 넣은
  `kbo_games` 한 줄로 `hasGame: true` 를 만들었다. `game` 칸이 붙는 경로는 같지만
  **관리자 생성 흐름 자체를 지난 이벤트는 아니다**

### 4-2. 창을 연 채로 상세에 들어가면 인사말이 한 박자 늦게 맞는다

챗봇 창을 **열어 둔 상태로** 경기가 붙은 상세로 이동하면, 판정이 끝나기 전 약 한 박자 동안
고정 질문 창이 `이 이벤트는 경기 정보가 없어요` 를 띄웠다가 자유 질문 창으로 바뀐다.
`'unknown'` 을 `'noGame'` 쪽에 둔 대가다.

- **완료 기준 4 는 지켜진다** — 막아야 하는 것은 *자유 질문 창이 먼저 뜨는 것*이고, 이건
  반대 방향이다
- 창을 닫은 상태에서 들어가는 흔한 경로에서는 **클릭 자체가 막혀** 보이지 않는다(§3-1 4번)
- ⚠️ **눈으로 재현해 보지는 않았다.** 코드상 그렇게 된다는 판단이다

### 4-3. 상세를 열 때마다 요청이 하나 는다

로그인한 사용자가 경기 상세에 들어갈 때마다 `ai-availability` 가 한 번 나간다. 캐시가 없어
같은 이벤트를 다시 열면 또 나간다. **PK 조회 하나짜리 경로라 싸지만 0 은 아니다** — 앱에 공용
캐시를 들이지 않기로 한 결과이고(계획서 §6), 그 판단이 뒤집히면 이 훅이 첫 후보다.

### 4-4. ⚠️ 로컬 `fe/.env` 에 `VITE_NFT_MINTS_ADAPTER` 가 없었다

**이 티켓과 무관한 문제다.** 최근 머지된 `-766` 이 들여온 키인데 로컬 `.env` 에 없어서
**앱이 통째로 뜨지 않았다**(흰 화면 + 콘솔 오류). 확인을 진행하려고
`VITE_NFT_MINTS_ADAPTER=mock` 을 채워 두었다 — `.env` 는 gitignore 대상이라 커밋되지 않는다.
나머지 어댑터 키는 확인 전 값(`http`)으로 되돌렸다.

> 같은 일이 다른 팀원에게도 날 수 있다. `-766` 이 `.env.example` 만 고쳤다면, 각자 로컬
> `.env` 에 키를 직접 더해야 한다.

---

## §5 하지 않은 것 (계획서 §6 대조)

| 계획서가 금지한 것 | 지켰나 |
|---|---|
| 고정 질문 목록을 이 화면용으로 새로 만들기 | ✅ 손대지 않았다 |
| 이 MR 에서 BE 건드리기 | ✅ `be/` 변경 없음 |
| `ChatPanel` · `useChatSession` · `useFixedQuestions` 내부 고치기 | ✅ 호출 인자와 한 줄만 |
| `/events/:id/bet` 손보기 | ✅ 그대로 (§3-1 5번) |
| 상세 화면(`PublicEventDetail`) 고치기 | ✅ 건드리지 않았다 |
| 전역 캐시·상태 라이브러리 들이기 | ✅ 의존성 추가 없음 |
| `'noGame'` 말풍선·낭독기 문구 따로 쓰기 | ✅ `'fixed'` 와 같은 값 |
| 캐릭터에 "경기 없음" 표시 만들기 | ✅ 더하는 방향으로만 갈랐다 |

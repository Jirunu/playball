# [FE] 관리자 수동 생성 이벤트 상세에서 고정 질문 챗봇 노출

| | |
|---|---|
| **티켓** | [S15P21A503-799](https://ssafy.atlassian.net/browse/S15P21A503-799) · 작업 · `FE` · Medium · SP 미지정 |
| **브랜치** | `feature/S15P21A503-799-chatbot-fixed-on-manual-event` — `develop` @ `9161be14` (814 머지본) 기준 |
| **담당** | 조은진 |
| **상위 에픽** | [S15P21A503-521](https://ssafy.atlassian.net/browse/S15P21A503-521) `[DESIGN] 서비스 UX 흐름 및 UI 디자인 개선` |
| **선행** | ✅ [S15P21A503-814](https://ssafy.atlassian.net/browse/S15P21A503-814) (**blocks** · BE 경량 조회 엔드포인트) — 2026-09-21 `develop` 머지 완료 (`9161be14`). **확정된 계약은 §3** |
| **관련** | [S15P21A503-800](https://ssafy.atlassian.net/browse/S15P21A503-800) (relates · BE 가 같은 이벤트의 AI 질의를 거절) · [-580](https://ssafy.atlassian.net/browse/S15P21A503-580) (상세 AI 패널 가리기) · [-680](https://ssafy.atlassian.net/browse/S15P21A503-680) · [-681](https://ssafy.atlassian.net/browse/S15P21A503-681) |

**완료 기준 (티켓 원문)**

1. 관리자 수동 생성 이벤트 상세에서 공을 누르면 고정 질문 창이 열리고 자유 입력창이 없다
2. 경기가 연결된 이벤트 상세에서는 기존대로 자유 질문 창이 열린다
3. 말풍선·낭독기 문구와 캐릭터 표시가 실제로 열리는 창과 어긋나지 않는다
4. 상세 응답을 받기 전(판정 불가 구간)에 자유 질문 창이 잠깐 열리지 않는다

---

## 1. 왜 이 작업이 필요한가

**관리자가 손으로 만든 이벤트에는 붙어 있는 KBO 경기가 없다**(`game === null`). 그 이벤트
상세에서 지금 공을 누르면 **자유 질문 창(`ChatPanel`)이 열린다.** 무엇을 물어도 AI 는 그
경기를 모른다 — BE 가 `eventId` 로 `kbo_games.id` 를 찾아 사전요약을 답변 근거 맨 앞에 꽂는데
(`-719`), 찾을 경기가 없다.

**같은 화면의 나머지는 이미 이 사실을 안다.** `-580` 이 상세의 AI 패널 셋(사전 정보·중계·
사후 요약)과 길잡이 카드를 `game === null` 하나로 가린다
([`PublicEventDetail.tsx:279`](../../../fe/src/features/betting-events/components/PublicEventDetail.tsx) ·
`:420`). 그래서 그 화면은 **AI 영역이 통째로 없는데 공만 "이 경기, 저에게 물어보세요!" 라고
말하고 있다.**

챗봇도 같은 기준을 따르게 해서, 그 이벤트에서는 **다른 화면과 같은 고정 질문 창**이 열리게
한다. 고정 질문 셋(내 베팅 · 열린 경기 · 응모 가능)은 경기에 묶이지 않은 질문이라 이 화면에서
그대로 성립한다. **질문 목록은 손대지 않는다** — 티켓이 그렇게 지정했다.

> ℹ️ **[-800](https://ssafy.atlassian.net/browse/S15P21A503-800) 이 같은 구멍을 서버 쪽에서
> 막는다.** 순서 의존은 없다 — 어느 쪽이 먼저 머지돼도 최종 상태는 같다.

## 2. 현재 상태

### 2-1. 도크가 아는 것은 **경로뿐**이다

[`ChatbotDock.tsx:122`](../../../fe/src/features/chatbot/components/ChatbotDock.tsx)

```ts
const eventDetail = useMatch(ROUTE_PATHS.eventDetail)
const screen = { onEventDetail: eventDetail !== null }   // :131
```

**이 한 줄이 이 티켓의 전부다.** `useMatch` 는 `/events/59` 에 매칭됐다는 사실만 알려 주고
그 이벤트에 경기가 붙어 있는지는 모른다. `ChatbotDock` 은 `App.tsx` 에 전역으로 걸려 있어
(`App.tsx:44`) **상세 화면이 받아 온 응답에 닿을 길이 없다** — 그 응답은
`EventDetailContent` 의 지역 `useState` 안에 있고(`PublicEventDetail.tsx:110~`), 앱에 공용
캐시·스토어가 없다(전역 상태는 `AuthContext` 하나뿐이다).

**그래서 이 티켓의 실제 질문은 "어떻게 그릴까" 가 아니라 "그 값을 어디서 얻을까" 다.** §3.

### 2-2. `screen.onEventDetail` 하나에 여섯 자리가 매달려 있다

> 줄 번호는 `9161be14` 기준이다. ⚠️ **캐릭터를 그리는 자리가 셋이다** — 하나만 고치면
> 타입이 안 맞는다.

| 쓰는 곳 | 줄 | 하는 일 |
|---|---|---|
| `teaserTextFor(screen)` | `:275` | 말풍선 — `이 경기, 저에게 물어보세요!` |
| `askLabelFor(screen)` | `:472` | 낭독기 이름 — `이 경기에 대해 마이볼에게 물어보기` |
| `<MyballCharacter onEventDetail>` | `:392` · `:431` · `:477` | **헬멧·불꽃**을 얹는다 (`-680`). ⚠️ **세 군데다** — 잡고 끄는 중 · 장식(`aria-hidden`) · 버튼 |
| `useFixedQuestions(isOpen && !screen.onEventDetail …)` | `:200` | 고정 질문 목록을 받을지 |
| 패널 분기 | `:562` | `ChatPanel` / `FixedQuestionPanel` |

**완료 기준 3번이 이 표다.** 여섯 자리가 같은 값을 보고 있어서 값 하나만 바꾸면 문구·캐릭터·
창이 함께 움직인다 — 반대로 패널만 갈아 끼우면 **헬멧 쓴 공이 고정 질문 창을 여는** 상태가
된다.

### 2-3. 🔴 화면 모드가 둘인데 실제 상황은 셋이다

`copy.ts` 의 타입이 그 둘을 못 박아 두었다 —
[`copy.ts:18`](../../../fe/src/features/chatbot/lib/copy.ts) `type Screen = { onEventDetail: boolean }`.

| 상황 | 창 | 인사말 (`greetingFor`) |
|---|---|---|
| 경기 상세 · `game` 있음 | `ChatPanel` | `이 경기에 대해 뭐든 물어보세요!` |
| 상세 밖 | `FixedQuestionPanel` | `경기 기록은 경기 상세에서 물어볼 수 있어요.` |
| 🔴 **경기 상세 · `game === null`** | `FixedQuestionPanel` ← 이 티켓 | **둘 다 틀리다** |

**마지막 줄의 인사말이 문제다.** `FixedQuestionPanel` 은 인사말을 `greetingFor({
onEventDetail: false })` 로 **박아 두고** 있어서(`FixedQuestionPanel.tsx:147`), 그대로 두면
경기 상세를 보고 있는 사람에게 *"경기 기록은 경기 상세에서 물어볼 수 있어요"* 라고 말한다.
**이미 거기 있다.** 완료 기준 3번이 요구하는 것이 이 줄이다 (§4-4).

말풍선(`저에게 뭐든 물어보세요!`)과 낭독기 이름(`마이볼에게 물어보기`)은 상세 밖 문구를
그대로 써도 어긋나지 않는다 — 둘 다 경기를 가리키지 않는다.

### 2-4. 확인 대상 이벤트가 목업에 이미 있다

[`mockBettingEventsAdapter.ts:161`](../../../fe/src/features/betting-events/adapters/mockBettingEventsAdapter.ts) —
**id `59` 가 목록에서 유일하게 `game` 이 없는 이벤트**이고, `-580` 이 상세에서 AI 영역이 안
그려지는 것을 눈으로 확인하려고 심어 둔 자리다. 이 티켓의 수동 검증도 거기서 한다(§5).

⚠️ **로컬 `fe/.env` 는 전부 `http` 다** (2026-09-21 확인). 목업으로 확인하려면
`VITE_BETTING_EVENTS_ADAPTER` 와 **`VITE_GAME_INFO_ADAPTER` 둘 다** `mock` 으로 잠깐 내린다 —
앞의 것이 이벤트 `59` 를 목록·상세에 내놓고, 뒤의 것이 이 티켓의 `hasGame` 을 가른다(§4-1).
gitignore 대상이라 커밋될 일은 없지만 **확인이 끝나면 되돌린다.**

## 3. 값을 어디서 얻나 — `-814` 경량 경로

도크는 경로만 알고 `game` 에 닿지 못한다(§2-1). 그래서 **BE 가 `hasGame` 만 주는 경로를 따로
열었다** — [-814](https://ssafy.atlassian.net/browse/S15P21A503-814), 2026-09-21 머지 완료.
**판정은 지금처럼 도크가 한다** — `useFixedQuestions` 도 *"`ChatbotDock` 이 판정한다"* 를
전제로 쓰여 있다(`useFixedQuestions.ts:86`).

| | |
|---|---|
| 경로 | `GET /api/v1/betting-events/{id}/ai-availability` |
| 응답 | `{ "hasGame": boolean }` — 상세 응답의 `game !== null` 과 같은 값 |
| **인증** | 🔴 **로그인 필요** (401 `UNAUTHORIZED` / `TOKEN_EXPIRED`) |
| 경기 없음 | **404 가 아니라 `hasGame: false` 로 200** — 그것이 이 경로가 답하는 질문이다 |
| 없는 `id` | 404 `NOT_FOUND`. `BIGINT` 범위 초과도 같다 |
| 잘못된 `id` 형식 | 400 `VALIDATION_FAILED` |
| 비용 | PK 조회 하나 + `kbo_games.betting_event_id` 유니크 인덱스. **풀 집계·`eth_call` 없음** |

구현 위치는 `be/src/modules/betting-events/betting-event-ai.controller.ts` — 사전 정보·중계·
사후 요약·질의응답과 **같은 컨트롤러**다.

**🔴 로그인이 필요하다는 점이 FE 배치를 정한다.** 같은 접두사(`/betting-events/{id}/…`)의 인증
경로 넷이 이미 `features/game-info` 에 모여 있다. 공개 도메인(`betting-events`)에 두면 *"공개
어댑터인데 401 을 밟는 메서드"* 가 하나 생기고, 챗봇 전용 feature 를 새로 파면 **env 키가 하나
는다**(포트 주석 · `-508` 이 겪은 부담). → §4-1

**🔴 401 은 세션을 내린다.** `apiRequest` 의 401 이 `notifyUnauthorized()` 로 가고 그것이
`-602` 의 세션 하차다. 도크가 비로그인·관리자·`loading` 에서 **부르지 않게 막는 것이 선택이
아니라 필수**다. → §4-2 의 `enabled`

> 🔴 **서버는 사실(`hasGame`)만 주고 화면 모드(`free`/`fixed`)를 주지 않는다.** `-733` 에서
> 서버가 FE 경로(`to`)를 들고 있다가 걷어낸 것과 같은 이유다 — 화면 갈래는 화면이 정한다.

## 4. 무엇을 할 것인가

### 4-1. 조회 경로 — api · 어댑터 · 훅

**(a) `game-info` 쪽에 조회 하나를 더한다.**

> **`game-info` 인 이유는 §3 에 있다** — 인증 필요 경로 넷(사전 정보 · 중계 · 사후 요약 ·
> 질의응답)이 이미 거기 모여 있고, 다섯째도 인가 범위가 같다.

화면이 `fetch` 를 직접 부르지 않는 규칙(`coding.md`)대로 세 층을 다 지난다.

| 파일 | 더할 것 |
|---|---|
| `features/game-info/api/aiAvailabilityApi.ts` (신규) | `parseAiAvailability(value)` + `fetchAiAvailability(eventId, signal)`. `resultSummaryApi.ts` 가 형식의 기준이다 — 가장 작고 모양이 같다. **모르는 칸은 버린다** |
| `features/game-info/model/types.ts` | `AiAvailability = { hasGame: boolean }` |
| `adapters/gameInfoAdapterPort.ts` | 인터페이스에 `getAiAvailability(eventId, signal?): Promise<AiAvailability>` 추가 |
| `adapters/httpGameInfoAdapter.ts` | `fetchAiAvailability` 로 넘긴다 (다른 넷과 같은 한 줄) |
| `adapters/mockGameInfoAdapter.ts` | **id `59` 만 `false`**, 나머지는 `true`. 같은 파서를 거친다 |

> 🔴 **목업의 근거를 `SEEDS` 에서 뽑지 않는다.** 그 씨앗은 *사전 정보가 채워졌는가*라
> **질문이 다르다** — 씨앗이 없는 `55` 는 경기가 붙어 있는데 사전 정보만 없는 자리다
> (`mockGameInfoAdapter` 머리말 표). 씨앗으로 답하면 `55` 가 `hasGame: false` 가 되어
> 목업만 틀린 화면을 그린다. **상수 하나를 명시**하고 `mockBettingEventsAdapter` 의 id `59`
> 를 가리키는 주석을 단다 — 그 파일이 이미 *"키는 `mockBettingEventsAdapter` 의 이벤트 id 와
> 맞춰야 한다"* 를 지키고 있다.

> 🔴 **인터페이스에 메서드를 더하면 목업도 반드시 같이 구현된다** — 타입체크가 강제한다.
> 한쪽만 채워 두 모드가 다르게 구르는 일이 없다.

> ⚠️ **`VITE_GAME_INFO_ADAPTER` 가 이 호출도 함께 가른다.** 그 키는 이미 **고정 질문 API 까지**
> 가르고 있어서(`-681`, `fe/.env.example` 주석), 챗봇이 보는 서버가 이 키 하나로 통째로
> 갈린다 — 도크 입장에서는 오히려 일관된다. 검증할 때 `VITE_BETTING_EVENTS_ADAPTER` 와
> **둘 다** 내려야 한다 (§5).

**(b) 훅 — `features/chatbot/hooks/useEventGamePresence.ts` (신규)**

```ts
/** 지금 화면의 이벤트에 KBO 경기가 붙어 있는가. */
export type GamePresence = 'unknown' | 'linked' | 'none'

/**
 * 경기 연결 여부를 도크가 직접 확인한다 (S15P21A503-799).
 *
 * 🔴 **`'unknown'` 을 `'linked'` 로 낙관하지 않는다.** 응답 전에 자유 질문 쪽으로 기울면
 * 헬멧 쓴 공이 잠깐 떴다가 고정 질문 창으로 바뀐다 — 완료 기준 4번이 막는 장면이다.
 *
 * 🔴 **실패는 `'none'` 이다.** `'unknown'` 으로 남기면 그 화면에서 공이 영영 안 눌린다
 * (§4-2). 조회가 실패했다는 것은 상세 화면도 오류 화면이라는 뜻이라, 거기서 자유 질문을
 * 여는 쪽이 더 이상하다.
 */
export function useEventGamePresence(
  eventId: string | undefined,
  enabled: boolean,
): GamePresence
```

- `useEffect` 안에서 `gameInfoAdapter.getAiAvailability(eventId, signal)` 한 번.
  `AbortController` 로 정리한다 — 상세를 빠르게 옮겨 다니면 늦게 온 응답이 새 화면의 판정을
  덮는다.
- 의존성은 `[eventId, enabled]`. `eventId` 가 바뀌면 **즉시 `'unknown'` 으로 되돌린다** —
  이전 경기의 판정이 새 경기에 남아 있으면 안 된다.
- 어댑터는 **배럴에서 가져온다** — `import { gameInfoAdapter } from '@/features/game-info'`.
  같은 feature 의 `useChatSession.ts:7` 이 이미 그 길이다. (초안은 `betting-events` 배럴을
  피하라고 적었는데, 그건 그쪽 배럴이 목업 어댑터를 경유해 순환을 만들기 때문이었다.
  `game-info` 배럴에는 그 문제가 없고 챗봇이 이미 쓰고 있다.)
- **`AiAvailability` 타입을 배럴로 내보내지 않는다.** 훅이 읽는 것은 `hasGame` 하나이고
  반환형은 `GamePresence` 라, 타입이 feature 밖으로 나갈 이유가 없다.

> ⚠️ **실패에 401 이 섞인다** (§3). 다만 그때는 `notifyUnauthorized()` 가 이미 세션을
> 내린 뒤라 **도크 자체가 사라진다** — `'none'` 으로 떨어뜨려 두는 것으로 충분하고, 401 만
> 따로 가르지 않는다. 가르면 이미 없는 화면을 위한 분기가 된다.

### 4-2. `ChatbotDock.tsx` — `onEventDetail` → `mode`

> 🔄 **구현하며 바뀐 것 (2026-09-21).** 초안은 `screen = { canAskFreely }` 라는 값을 따로
> 두려 했는데, §4-3 이 `copy.ts` 를 `ChatbotMode` 로 바꾸면서 **같은 뜻의 값이 둘**이 된다.
> `mode` 하나만 두고 캐릭터에는 `canAskFreely={mode === 'free'}` 로 넘긴다 — 바뀌는 자리와
> 개수는 아래 그대로다.

```ts
const presence = useEventGamePresence(
  eventDetail?.params.id,
  // 🔴 **비로그인으로 부르면 멀쩡한 방문자의 세션이 내려간다.** 이 경로는 인증이 필요하고
  //    (S15P21A503-814), 401 은 `notifyUnauthorized()` 로 가서 `-602` 의 세션 하차가 된다.
  //    공이 안 뜨는 사람에게는 애초에 부를 이유도 없다 — `:305`·`:306` 의 early return 이
  //    그리기를 막아도 훅은 그보다 위에서 이미 돌기 때문에, 조건을 여기서 한 번 더 세운다.
  //    `status !== 'loading'` 은 그 줄들과 같은 이유다 — 조회 중에는 `user` 가 null 이라
  //    `isAdmin` 이 아직 거짓이다 (`:301` 주석).
  eventDetail !== null && !isAnonymous && !isAdmin && status !== 'loading',
)
/*
  챗봇이 지금 무엇을 할 수 있는가. **경로 + 경기 연결** 둘 다 본다 (S15P21A503-799).
  전에는 경로만 봤고, 그래서 관리자가 손으로 만든 이벤트에서도 입력창이 열렸다.

  판정 전(`'unknown'`)은 `'noGame'` 쪽에 둔다 — 자유 질문 쪽으로 기울면 헬멧이 깜빡인다.
*/
const mode: ChatbotMode =
  eventDetail === null ? 'fixed' : presence === 'linked' ? 'free' : 'noGame'
```

- `:200` 고정 질문 게이트: `isOpen && !screen.onEventDetail && …` → `isOpen && mode !== 'free' && …`
  — **경기 없는 상세에서 목록을 받아야 하므로 이 줄이 같이 바뀌어야 한다.**
- `:562` 패널 분기: `screen.onEventDetail ?` → `mode === 'free' ?`. `FixedQuestionPanel` 에는
  `mode` 를 넘긴다 (§4-4)
- `:392` · `:431` · `:477` 캐릭터 prop: `onEventDetail={…}` → `canAskFreely={mode === 'free'}` —
  **세 군데 다 고친다.** 앞의 둘(잡고 끄는 중 · `aria-hidden` 장식)은 값이 사실상 늘
  거짓이지만, 한쪽만 고치면 타입이 안 맞는다
- `:183` `useChatSession(eventDetail?.params.id)` 는 **그대로 둔다** (§6).

**판정 전에는 창을 열지 않는다.** `:456` 의 `if (isFlying) return` 바로 아래 한 줄이다.

```ts
// 판정 전에는 열지 않는다 (S15P21A503-799, 완료 기준 4). 어느 창을 열지 모르는 구간이고
// 상세 화면도 아직 "불러오는 중…" 이다. 실패해도 `'none'` 으로 떨어지므로 영영 안 눌리는
// 상태로 남지 않는다.
if (eventDetail !== null && presence === 'unknown') return
```

> ⚠️ **그 구간 동안 공은 상세 밖 모습이다** — 헬멧 없음 · `저에게 뭐든 물어보세요!` ·
> `마이볼에게 물어보기`. 판정이 `'linked'` 로 끝나면 헬멧이 얹힌다. **약화가 아니라 아직
> 더하지 않은 상태**라 `-680` 의 *"다른 화면을 약화로 그리지 않는다"* 와 어긋나지 않는다.
> 말풍선은 첫 등장이 2.6초 뒤(`TEASER_FIRST_DELAY_MS`)라 보통 판정이 먼저 끝난다.

### 4-3. `copy.ts` — 모드를 셋으로

`type Screen = { onEventDetail: boolean }` 하나가 세 함수의 입구다. **칸 이름만 바꿔서는
모자라다** — §2-3 의 셋째 줄에 줄 인사말이 없다.

```ts
/**
 * 챗봇이 지금 무엇을 할 수 있는가 (S15P21A503-799 에서 둘 → 셋).
 *
 * 🔴 **`onEventDetail` 이라는 이름을 버린다.** 경기 상세인데 자유 질문이 안 되는 화면이
 * 생겨서(관리자 수동 생성 이벤트) **경로와 기능이 더는 같은 말이 아니다.**
 */
export type ChatbotMode =
  /** 경기 상세 · 경기가 붙어 있다. 자유 입력이 열린다. */
  | 'free'
  /** 경기 상세인데 붙은 경기가 없다 — 고정 질문만. */
  | 'noGame'
  /** 그 밖의 모든 화면 — 고정 질문만. */
  | 'fixed'
```

- `greetingFor(mode)` — 세 갈래. `'noGame'` 문구 (2026-09-21 사용자 결정):

  ```text
  안녕하세요! 마이볼이에요.
  이 이벤트는 경기 정보가 없어요.
  ```

  **`경기 정보` 는 화면에 실제로 쓰인 말이다** — 그 이벤트에서 안 그려지는 패널의 제목이
  그것이다(`PregameBriefPanel.tsx:55`). *"연결된 경기가 없다"* 는 내부 용어라 쓰지 않는다.
  ⚠️ **뭘 할 수 있는지는 덧붙이지 않는다.** 바로 아래에 질문 칩이 있어 한 줄이 더 붙으면
  같은 말을 두 번 하는 셈이다.

- `teaserTextFor(mode)` · `askLabelFor(mode)` — **`'noGame'` 은 `'fixed'` 와 같은 값을 준다.**
  두 문구 모두 경기를 가리키지 않아 그대로 성립한다. 갈래는 나누되 값은 합친다.

### 4-4. `FixedQuestionPanel.tsx` — 인사말을 받는다

`:147` 의 `greetingFor({ onEventDetail: false })` 가 **박혀 있어서** 경기 상세에서 열리면
거짓말을 한다(§2-3). `mode: 'noGame' | 'fixed'` 를 prop 으로 받아 그대로 넘긴다 — 도크가 이미
아는 값이라 패널이 다시 판정하지 않는다.

`ChatPanel.tsx:110` 의 `greetingFor({ onEventDetail: true })` 는 `greetingFor('free')` 로 바뀌기만
한다 — 그 창은 `'free'` 에서만 열린다.

### 4-5. `MyballCharacter.tsx` — prop 이름과 주석

`onEventDetail?: boolean` (`:78` · `:95` · `:134`) → `canAskFreely?: boolean`. **동작은 그대로다**
(헬멧·불꽃은 `true` 일 때만). 기본값 `false` 도 유지한다 — 랜딩에서 장식으로 쓰는 자리가 있다.
머리말 주석의 *"지금 화면이 경기 상세인가"* 를 *"자유 질문이 되는 상태인가"* 로 고친다.

### 4-6. `fe/docs/chatbot-screen-modes.md` — 정정 블록 하나

§2 의 확정 표가 `경기 상세 → ChatPanel` 을 **경로만으로** 못 박고 있다. 그 문서의 규칙대로
**본문은 고치지 않고**, 머리말 `처리 현황` 표에 한 줄과 `-777` 블록 아래에 정정 블록을 더한다.

```text
### 🔴 경기 상세라고 항상 자유 질문이 아니다 — `game === null` 은 고정 질문 (`-799`)
```

## 5. 검증

> 🔴 **`fe/` 에는 자동 테스트가 없다** (`*.test.ts*` 파일이 하나도 없고 `fe/package.json` 에
> 테스트 스크립트도 없다). 이 티켓은 **수동 확인 + 타입·린트·빌드**가 전부이고, 그 사실을
> 결과 문서에 그대로 적는다.

| # | 단계 | 확인 방법 |
|---|---|---|
| 1 | 경기 없는 상세에서 고정 질문 창 (기준 1) | 두 어댑터 키를 `mock` 으로 내리고(§2-4) `/events/59` → 공 클릭 → **입력창이 없는** 고정 질문 창 |
| 2 | 경기 있는 상세는 그대로 (기준 2) | 같은 목업의 다른 이벤트 → 자유 입력창 + 헬멧 |
| 3 | 문구·캐릭터 일치 (기준 3) | `/events/59` 에서 ① 헬멧 없음 ② 말풍선 `저에게 뭐든 물어보세요!` ③ 낭독기 이름에 `이 경기에 대해` 없음 ④ 인사말이 §4-3 문구 |
| 4 | 판정 불가 구간 (기준 4) | DevTools Network 를 `Slow 3G` 로 두고 `/events/59` 진입 → 상세가 뜨기 전 공을 연타 → **자유 질문 창이 한 번도 안 뜬다** |
| 5 | 상세 밖 불변 | `/events` · `/raffles` · `/events/59/bet` 에서 기존 고정 질문 창 그대로 |
| 6 | 🔴 비로그인·관리자에게 **요청이 안 나간다** | 비로그인 랜딩의 공·`LoginInvitePanel`, 관리자 전 화면 공 없음 (`-777`). **Network 탭에 `ai-availability` 가 한 건도 없어야 한다** — 401 이 나가면 그 자리에서 세션이 내려간다(§3). 비로그인으로 `/events/59` 를 직접 열어 확인한다 |
| 7 | 실서버 경로 | 두 키를 `http` 로 되돌리고, 로컬 BE 에 관리자 폼으로 경기 없는 이벤트를 하나 만들어 1·3 을 다시 본다. Network 탭에서 ① `ai-availability` 가 **200 + `{"hasGame":false}`** ② **상세 조회가 두 번 나가지 않는지**(무거운 경로 재호출 없음) 함께 본다 |
| 8 | 타입·린트·빌드 | MR 직전 `pnpm lint` · `pnpm typecheck` 각 1회, `pnpm fe:build` |

⚠️ 7번은 로컬 BE + DB(`pnpm infra:up`)가 떠 있어야 한다. 못 돌리면 **결과 문서에 "실행하지
못한 검증" 으로 적는다** — 목업과 실서버가 같은 파서(`parseBettingEventDetail`)를 지나므로
차이가 날 자리는 좁지만, 확인하지 않은 것을 했다고 적지 않는다.

## 6. 하지 않을 것

- **고정 질문 목록을 이 화면용으로 새로 만들지 않는다.** 티켓이 명시했고, 목록의 정본은
  서버(`be/src/modules/chatbot/chatbot.questions.ts`)다
- **이 MR 에서 BE 를 건드리지 않는다.** 조회 경로는
  [-814](https://ssafy.atlassian.net/browse/S15P21A503-814), 질의 거절은
  [-800](https://ssafy.atlassian.net/browse/S15P21A503-800) 이다 — **티켓도 MR 도 따로 간다**
- **`ChatPanel` · `useChatSession` · `useFixedQuestions` 의 내부를 고치지 않는다.** 바뀌는 것은
  도크가 넘기는 **판정값**뿐이다 (`useFixedQuestions` 는 호출 인자만). `useChatSession` 에
  `eventId` 를 안 넘기는 안도 버린다 — 창이 안 열려 `messages` 가 빌 수밖에 없고, `-731` 의
  비우기 규칙만 흔든다
- **`/events/:id/bet` 은 건드리지 않는다.** 그 화면은 이미 "그 외" 라 고정 질문이 열린다
  (`chatbot-screen-modes.md` §2). 바뀔 것이 없다
- **상세 화면(`PublicEventDetail`)을 고치지 않는다.** `-580` 의 가드는 이미 맞다
- **전역 캐시·상태 라이브러리를 들이지 않는다.** 요청 하나를 아끼려고 앱 전체의 데이터 흐름을
  바꿀 자리가 아니다 (§3)
- **`'noGame'` 의 말풍선·낭독기 문구를 따로 쓰지 않는다.** 상세 밖 문구가 그대로 맞다(§4-3).
  문구가 늘면 *"이 화면은 또 뭐가 다른가"* 를 읽는 사람이 매번 확인해야 한다
- **캐릭터에 "경기 없음" 표시를 만들지 않는다.** `-680` 이 *"다른 화면을 약화로 그리지
  않는다"* 로 정했다 — 상세 쪽을 더하는 방향으로만 가른다

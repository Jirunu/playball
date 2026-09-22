# S15P21A503-864 · 화면을 이동하면 챗봇 대화창을 닫는다

| | |
|---|---|
| 티켓 | [S15P21A503-864](https://ssafy.atlassian.net/browse/S15P21A503-864) · 작업 · `FE` · Medium · **SP 미지정** |
| 브랜치 | `bugfix/S15P21A503-864-close-chat-on-navigate` (`develop` 기준) |
| 담당 | 조은진 |
| 상위 에픽 | [S15P21A503-521](https://ssafy.atlassian.net/browse/S15P21A503-521) `[DESIGN] 서비스 UX 흐름 및 UI 디자인 개선` |
| 관련 | [-801](https://ssafy.atlassian.net/browse/S15P21A503-801) (접어두기, 완료 기준 2의 출처) · [-731](https://ssafy.atlassian.net/browse/S15P21A503-731) (경기가 바뀌면 대화를 비운다) · [-681](https://ssafy.atlassian.net/browse/S15P21A503-681) (고정 질문 별도 세션) · [-772](https://ssafy.atlassian.net/browse/S15P21A503-772) (답변의 이동 버튼) |

**완료 기준**

1. 대화창을 열어 둔 채 다른 화면으로 이동하면 창이 닫힌다
2. 접어두기(`isFolded`)는 지금 동작을 유지한다 — 라우트 이동 중 접힘이 유지되는 것은 [-801](https://ssafy.atlassian.net/browse/S15P21A503-801) 의 결정이다

---

## 1. 왜 이 작업이 필요한가

**`ChatbotDock` 은 앱 셸이라 라우트가 바뀌어도 언마운트되지 않는다.** [`App.tsx`](../../../fe/src/app/App.tsx) 가
`<main>` 밖에 두고 있고, 그것은 대화를 이어 주려고 **일부러** 고른 자리다. 대신 열려 있던
창(`isOpen`)까지 같이 따라온다.

지금 화면에서 실제로 일어나는 일 넷이다.

**① 창이 내용만 갈린 채 남는다.** 경기 상세에서 자유 질문 창(`ChatPanel`)을 열어 두고 `/events` 로
가면, 같은 자리의 같은 창이 고정 질문 창(`FixedQuestionPanel`)으로 바뀐다. 헤더 색까지 라임에서
네이비로 바뀌는데([-778](https://ssafy.atlassian.net/browse/S15P21A503-778)), **사용자는 아무것도 열지 않았다.**

**② 도착한 화면의 오른쪽 아래를 덮는다.** 창은 자리와 무관하게 `right: 24` · `bottom: 132` 에
폭 344px 로 뜬다. [-801](https://ssafy.atlassian.net/browse/S15P21A503-801) 이 캐릭터에게서 되찾아 준 그 구간을, 열린 창은 더 크게 가린다.

**③ 떠나는 순간 요청이 하나 나간다.** 고정 질문 목록은 `isOpen && mode !== 'free' && !isAnonymous`
일 때 받는다([`ChatbotDock.tsx:230`](../../../fe/src/features/chatbot/components/ChatbotDock.tsx)). 자유 질문 창을 열어 둔 채 경기 상세를 벗어나면 `mode` 가 `'fixed'` 로
바뀌면서 이 조건이 처음으로 참이 된다 — **사용자가 그 화면에서 열지도 않은 창의 목록**을 받는다.

**④ 공이 안 보이는 화면을 지나가도 상태가 살아 있다.** 비로그인은 랜딩 밖에서 `null` 을
반환하고([`ChatbotDock.tsx:336`](../../../fe/src/features/chatbot/components/ChatbotDock.tsx)) 관리자는 어디서나 `null` 인데, 그리기만 멈출 뿐 `isOpen` 은 남는다.

⚠️ **다만 비로그인은 애초에 창을 열 수 없다** — 랜딩 코너는 놀이터(`-741`)라 캐릭터가 버튼이
아니고, 히어로 자리도 버튼을 내린다(`-777`). 그래서 `LoginInvitePanel` 은 지금 화면에서 닿을 수
없고, 이 티켓의 이득도 비로그인에는 없다. **별건이라 여기서 다루지 않는다**(§6).

## 2. 현재 상태

### 2-1. 창을 닫는 경로는 다섯이고, 전부 사용자의 손이다

| 닫는 곳 | 포커스 |
|---|---|
| 캐릭터 버튼 토글 ([`ChatbotDock.tsx:493`](../../../fe/src/features/chatbot/components/ChatbotDock.tsx)) | 누른 버튼에 그대로 |
| `Esc` ([`ChatbotDock.tsx:309`](../../../fe/src/features/chatbot/components/ChatbotDock.tsx)) | `buttonRef` 로 되돌린다 |
| `ChatPanel` · `FixedQuestionPanel` 의 닫기 | `buttonRef` 로 되돌린다 |
| `LoginInvitePanel` 의 닫기 | 되돌리지 않는다 |
| `FixedQuestionPanel` 의 이동 버튼 → `goTo()` | 위 `onClose` 를 그대로 부른다 → `buttonRef` |

마지막 줄이 **지금 있는 유일한 "이동하면 닫는다"** 다. 챗봇 답변 안의 버튼([-772](https://ssafy.atlassian.net/browse/S15P21A503-772))에만 걸려
있고, 헤더·본문 링크·뒤로가기에는 없다.

### 2-2. `pathname` 은 이미 읽고 있다

[`ChatbotDock.tsx:123`](../../../fe/src/features/chatbot/components/ChatbotDock.tsx) 의 `useLocation()` 이 자리 판정(`useBallPlacement`)·놀이터 자격(`canPlay`)·접기
가능 여부(`foldable`)에 쓰인다. **`isOpen` 만 이 값을 안 본다.**

### 2-3. 세션은 창과 따로 산다

`useChatSession` · `useFixedQuestions` 둘 다 `ChatbotDock` 이 들고 있다. 창을 닫아도 대화가
남아야 해서 그렇게 뒀다(`fe/docs/chatbot-screen-modes.md`). **그래서 창을 닫는 것은 대화를 지우는
것이 아니다** — 다시 열면 그대로다. 대화를 비우는 것은 [-731](https://ssafy.atlassian.net/browse/S15P21A503-731) 의 `eventId` 변경뿐이고 이 티켓과 별개다.

### 2-4. FE 에는 테스트 러너가 없다

[`fe/package.json`](../../../fe/package.json) 에 `test` 스크립트가 없고 `fe/src` 에 `*.test.*` 가 0개다. 검증은 **브라우저 수동
확인 + 린트·타입체크·빌드**다(§4).

## 3. 무엇을 할 것인가

**고치는 파일은 [`fe/src/features/chatbot/components/ChatbotDock.tsx`](../../../fe/src/features/chatbot/components/ChatbotDock.tsx) 하나다.** 새 파일도 새 훅도 만들지 않는다.

### 3-1. `pathname` 이 바뀌면 `isOpen` 을 내린다 — 렌더 중 파생으로

`const [isOpen, setIsOpen] = useState(false)` 바로 아래에 둔다.

```tsx
const [openedPathname, setOpenedPathname] = useState(pathname)
if (pathname !== openedPathname) {
  setOpenedPathname(pathname)
  setIsOpen(false)
}
```

**`useEffect` 로 하지 않는다.** 이유가 둘이다.

| | `useEffect(…, [pathname])` | 렌더 중 파생 |
|---|---|---|
| 새 화면의 첫 프레임 | **옛 창이 한 번 그려진 뒤** 닫힌다 — 티켓이 적은 증상이 1프레임짜리로 남는다 | 그려지지 않는다 |
| oxlint `react/set-state-in-effect` | 걸린다 → 억제 주석이 필요하다 | 걸리지 않는다 |

두 번째 줄이 이 파일에서 특히 무겁다. 같은 기능 폴더의 [`useChatSession.ts:104`](../../../fe/src/features/chatbot/hooks/useChatSession.ts) 가 그 규칙을 한 줄
끄면서 **왜 규칙이 권하는 셋이 거기서는 다 막히는지**를 길게 적어 뒀다. 여기서는 막히지 않는다 —
ref 를 건드리지 않아 `react/refs` 와 부딪히지 않고, 마이크로태스크 경합도 없다. **규칙이 첫
번째로 권하는 안을 그대로 쓸 수 있는 자리**다.

🔴 **early return 들보다 위에 둔다.** 관리자·비로그인 비랜딩 화면은 `null` 을 반환하는데(§1-④),
그 아래에 두면 **그 화면을 지나가는 동안에는 닫히지 않는다.**

### 3-2. `pathname` 만 본다 — 쿼리·해시는 아니다

같은 화면 안에서 쿼리만 바뀌는 자리가 이미 둘 있다.

| 화면 | 쿼리 | 바뀌는 것 |
|---|---|---|
| `/rankings` | `?metric` · `?period` | 랭킹 탭 |
| `/events/:id` | `?option` | 베팅 옵션 선택 |

여기서 창이 닫히면 **탭을 누를 때마다 대화창이 사라진다.** `useLocation().pathname` 은 쿼리·해시를
빼고 주므로 따로 거를 것이 없다.

`/events/A` → `/events/B` 는 `pathname` 이 달라 닫힌다. 맞는 동작이다 — [-731](https://ssafy.atlassian.net/browse/S15P21A503-731) 이 이미 그 경계에서
대화를 비우고 있어, 지금은 **빈 창이 남는다.**

### 3-3. 접힘은 건드리지 않는다 (완료 기준 2)

`setIsFolded` 를 부르지 않는다. 접은 채로 이동하면 접힌 손잡이가 그대로 따라온다.

접힘과 열림이 동시에 참일 수 있지만 화면은 하나만 그린다 — `isFolded && foldable` 이 먼저 걸려
손잡이만 남기고 반환하기 때문이다([`ChatbotDock.tsx:352`](../../../fe/src/features/chatbot/components/ChatbotDock.tsx)). 이 티켓이 그 우선순위를 바꾸지 않는다.

### 3-4. 포커스를 옮기지 않는다

`Esc` 와 닫기 버튼이 `buttonRef.current?.focus()` 를 부르는 것은 **사용자가 창 안에서 닫았기
때문**이다. 라우트 이동은 다르다 — 헤더 링크로 옮겼으면 포커스는 그 링크에 있어야 하고, 여기서
챗봇 버튼으로 끌어오면 **새 화면의 포커스가 오른쪽 아래 구석으로 튄다.**

챗봇 답변의 이동 버튼으로 옮긴 경우는 `goTo()` → `onClose()` 가 지금도 `buttonRef` 로 돌린다.
그 경로는 **그대로 둔다.**

### 3-5. `goTo()` 의 `onClose()` 는 남긴다

중복처럼 보이지만 덮는 경우가 다르다. `/events` 에서 *"경기 전체 보기"* 를 누르면 목적지가 지금
경로와 같아 **`pathname` 이 바뀌지 않는다** — §3-1 의 파생이 돌지 않는다. 지우면 그 버튼만 창이
안 닫힌다.

### 3-6. 주석

| 위치 | 할 일 |
|---|---|
| §3-1 이 들어가는 자리 | 왜 렌더 중 파생인지, 왜 `pathname` 만 보는지, 왜 포커스를 안 옮기는지 |
| `ChatbotDock` 머리말 | **창은 닫히고 대화는 남는다**는 한 줄. 지금은 "언마운트되지 않는다" 까지만 적혀 있어 창도 남는 것이 의도인 것처럼 읽힌다 |
| `isFolded` 주석의 *"라우트를 옮기는 동안에는 유지된다"* | **그대로 둔다.** 여전히 참이고, 이제 열림과 대비되어 뜻이 더 분명해진다 |
| [`App.tsx`](../../../fe/src/app/App.tsx) 의 *"라우트가 바뀌어도 다시 마운트되지 않아 대화도 이어진다"* | **그대로 둔다.** 대화는 실제로 이어진다 |

## 4. 검증

테스트 러너가 없다(§2-4). 1~10은 `pnpm fe:dev` 로 띄워 손으로 확인한다.

| # | 단계 | 확인 방법 |
|---|---|---|
| 1 | **완료 기준 1** | 경기 상세에서 자유 질문 창을 열고 `/events` 로 이동 → **창이 닫히고 공만 남는다** |
| 2 | 대화가 안 지워졌는가 | **같은 화면에서** 닫았다 열면 말풍선이 그대로. (경기 상세를 떠났다 오면 비워지는데, 그건 `-731` 의 기존 동작이다) |
| 3 | 경기 사이 이동 | `/events/A` → `/events/B` → 닫힌다 |
| 4 | 랭킹 탭 | `/rankings` 에서 창을 열고 `metric`·`period` 탭 전환 → **창이 유지된다** |
| 5 | 베팅 옵션 | 경기 상세에서 창을 열고 옵션 선택(`?option`) → **창이 유지된다** |
| 6 | **완료 기준 2** | 접어두고 라우트 이동 → 손잡이가 그대로 따라온다 |
| 7 | 챗봇 이동 버튼 | 고정 질문 답변의 버튼 → 이동 + 닫힘 + 포커스가 챗봇 버튼 (기존 동작) |
| 8 | 같은 경로 이동 버튼 | `/events` 에서 *"경기 전체 보기"* → **닫힌다** (§3-5) |
| 9 | 비로그인 | **확인 불가.** 비로그인은 창을 여는 버튼 자체가 없다 (§1-④) |
| 10 | 포커스 | 헤더 링크로 이동한 직후 `document.activeElement` 가 **헤더 링크** (챗봇 버튼이 아니다) |
| 11 | MR 직전 | `pnpm lint` · `pnpm typecheck` **각각 한 번** · `pnpm fe:build` |

4·5·6·10 이 회귀 확인이다. 1만 보고 끝내면 **탭을 누를 때마다 창이 닫히는 화면**을 만들어 놓고
모른다.

## 5. 함정과 대응

**1. 버려지는 렌더에서 `useFixedQuestions` 가 `isOpen = true` 로 불린다.**
렌더 중 `setState` 는 그 렌더의 결과를 버리고 즉시 다시 돌린다. 훅은 첫 패스에서도 호출되지만
**effect 는 커밋된 렌더에서만 돈다** — §1-③ 의 요청은 나가지 않는다. 반대로 되면 이 티켓이
없애려던 요청이 그대로 남으므로, 네트워크 탭으로 한 번 확인한다.

**2. 렌더 중에 건드리는 것은 자기 상태뿐이다.**
`setIsOpen` 과 `setOpenedPathname` 둘만이다. 세션 훅·`isFolded`·ref 는 손대지 않는다. 다른
컴포넌트의 상태를 렌더 중에 바꾸면 React 가 경고한다.

**3. 창을 닫는 것과 대화를 지우는 것을 섞지 않는다.**
"이동하면 닫는다" 를 "이동하면 비운다" 로 넓히면 [-731](https://ssafy.atlassian.net/browse/S15P21A503-731)·[-681](https://ssafy.atlassian.net/browse/S15P21A503-681) 이 일부러 정한 보존 규칙을
뒤집는다. [-681](https://ssafy.atlassian.net/browse/S15P21A503-681) 은 고정 질문 답변이 경기 상세를 들렀다 나올 때 같이 사라지지 않게 **별도 상태로
갈라 두기까지 했다.** 이 티켓은 `isOpen` 한 값만 만진다.

**4. 이동 중에 답변을 기다리고 있을 수 있다.**
창이 닫혀도 요청은 살아 있고 답은 세션에 담긴다. 다시 열면 보인다 — 지금도 창을 손으로 닫았을
때와 같은 동작이다. **바꾸지 않는다.**

## 6. 하지 않을 것

- **`EventCommentsDock` 을 건드리지 않는다.** 배선은 닮았지만 `PublicEventDetail` 안에 있어
  ([`EventCommentsButton.tsx:94`](../../../fe/src/features/event-comments/components/EventCommentsButton.tsx)) 화면을 떠나면 **언마운트된다.** 같은 문제가 없다.
- **`isOpen` 을 저장하지 않는다.** 이동하면 닫는 것이 이 티켓이고, 저장은 정반대다.
- **접기 동작·저장 여부를 바꾸지 않는다.** (완료 기준 2)
- **세션 훅 둘을 건드리지 않는다.** (§5-3)
- **라우트 이동에 포커스 복귀를 붙이지 않는다.** (§3-4)
- **`App.tsx`·라우터·`routePaths.ts` 를 건드리지 않는다.**
- **`goTo()` 의 `onClose()` 를 지우지 않는다.** (§3-5)
- **비로그인이 `LoginInvitePanel` 에 닿지 못하는 것을 고치지 않는다.** (§1-④) 창을 여는 규칙
  자체를 바꾸는 일이고, `-741` 놀이터와 `-777` 노출 범위의 결정이 맞물려 있다. **별도 티켓이다.**

## 7. 열린 질문

**스토리 포인트가 비어 있다.** 컨벤션상 필수인데 티켓에 값이 없다. 한 파일 · 네 줄 + 주석이고
품이 대부분 회귀 확인이라 **SP 1** 로 본다. 착수 전에 상태 전환과 함께 채워 달라.

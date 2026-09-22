# S15P21A503-859 · 챗봇 질문 입력 상한을 50자로 낮춘다

| | |
|---|---|
| 티켓 | [S15P21A503-859](https://ssafy.atlassian.net/browse/S15P21A503-859) · 작업 · `FE` · Medium |
| 제목 | [FE] 챗봇 질문 입력 상한을 50자로 낮춘다 |
| 브랜치 | `feature/S15P21A503-859-chatbot-question-length` — `develop` @ `f493dd78` 에서 2026-09-22 생성 |
| 담당 | 조은진 (FE) |
| 상위 에픽 | [S15P21A503-521](https://ssafy.atlassian.net/browse/S15P21A503-521) `[DESIGN] 서비스 UX 흐름 및 UI 디자인 개선` |
| 관련 | [-860](https://ssafy.atlassian.net/browse/S15P21A503-860) (**BE 짝 티켓 · MR 올라감** · `@Length(1, 50)`) · [-835](https://ssafy.atlassian.net/browse/S15P21A503-835) (AI 가드레일) · [-682](https://ssafy.atlassian.net/browse/S15P21A503-682) (지금의 1000 을 넣은 티켓) |

**완료 기준 (티켓 원문)**

1. 챗봇 입력칸에 51자째가 입력되지 않는다
2. 상한에 닿았을 때 사용자가 왜 더 못 치는지 알 수 있다 (글자수 표시)

---

## 1. 왜 이 작업이 필요한가

**입력칸이 1000자를 받는데 실제로 통과하는 것은 50자다.** [-860](https://ssafy.atlassian.net/browse/S15P21A503-860) 이 BE 검증을 `@Length(1, 50)` 으로 낮췄고(MR 대기), AI 가드레일도 같은 값으로 맞춰지는 중이다. 그래서 지금은 사용자가 **길게 다 쓰고 보낸 뒤에야** 거부당한다.

**게다가 그 거부가 이유를 말해 주지 않는다.** -860 작업 중 로컬에서 실제로 확인한 400 봉투다:

```json
{ "code": "VALIDATION_FAILED",
  "message": "입력값이 올바르지 않습니다.",
  "details": [{ "field": "question", "reasons": ["question 은 1~50자여야 합니다."] }] }
```

상한을 말해 주는 문구는 `details` 안에 있는데, `ApiError` 는 `error.message` 만 들고(`fe/src/app/api/client.ts`) 챗봇은 `ApiError.message` 만 읽는다(`errorView.ts` → `useChatSession`). 화면에 뜨는 것은 **`입력값이 올바르지 않습니다.`** 뿐이다.

즉 **50자라는 사실을 사용자에게 알려 줄 수 있는 자리가 화면밖에 없다.** 완료 기준 2 가 글자수 표시를 요구하는 이유가 여기 있다.

## 2. 현재 상태

### 2-1. 값과 주석

| 자리 | 파일 | 지금 |
|---|---|---|
| 상수 | `fe/src/features/game-info/model/types.ts:241` | `QUESTION_MAX_LENGTH = 1000` |
| 상수 주석 | 같은 파일 `:240` | *"BE `AiQuestionRequestDto` 의 `@Length(1, 1000)` 과 같은 값이다"* — **이미 거짓이다**(BE 는 50) |
| 인자 타입 주석 | 같은 파일 `:210` | `/** 1~1000자. 빈 문자열은 부를 이유가 없어 화면에서 막는다. */` |
| 입력칸 | `fe/src/features/chatbot/components/ChatPanel.tsx:183-184` | `/* BE @Length(1, 1000) 과 같은 값… */` + `maxLength={QUESTION_MAX_LENGTH}` |

티켓이 말한 "주석 두 곳"에 더해 **`AskQuestionParams.question` 의 `1~1000자` 서술까지 셋**이다.

### 2-2. 이 엔드포인트로 가는 화면 경로는 하나다

```
ChatPanel.tsx:79  ask(draft)
  → useChatSession → httpGameInfoAdapter → askAiQuestion
  → POST /betting-events/{id}/ai-questions
```

`FixedQuestionPanel.tsx:276` 의 `ask(question)` 은 **다른 API 다** — `useFixedQuestions` → `chatbotAdapter` 로 가고 그 파일 머리말이 *"🔴 AI 를 부르지 않는다"* 로 못 박혀 있다. 고정 질문 문구가 50자를 넘어도 이 상한에 걸리지 않는다.

`QUESTION_MAX_LENGTH` 를 읽는 곳도 `ChatPanel.tsx:184` 하나뿐이다(`features/game-info/index.ts` 가 재수출).

### 2-3. 글자수 카운터 선례가 없다

`fe/src` 에서 `maxLength` 를 쓰는 입력칸은 여럿인데(로그인 · 프로필 · 가입) **글자수를 보여 주는 곳은 하나도 없다.** 이 티켓이 만드는 UI 는 그래서 새것이다.

## 3. 무엇을 할 것인가

### 3-1. `fe/src/features/game-info/model/types.ts`

| 줄 | 바꿀 것 |
|---|---|
| 210 | `1~1000자` → `1~50자` |
| 240 | 주석을 **"BE·AI 와 같은 값"** 으로 다시 쓴다. BE 쪽 [-860](https://ssafy.atlassian.net/browse/S15P21A503-860) 이 DTO 머리말에 *"같은 값을 드는 자리가 셋"* 이라고 적었으므로 여기서도 같은 불변식을 가리킨다 |
| 241 | `QUESTION_MAX_LENGTH = 1000` → `50` |

### 3-2. `fe/src/features/chatbot/components/ChatPanel.tsx`

**① 입력칸 주석**(`:183`) — `@Length(1, 1000)` → `@Length(1, 50)`. *"넘겨 보내면 400"* 이라는 뜻은 유지하되, **그 400 이 이유를 말해 주지 않는다**는 것을 한 줄 덧붙인다. 이 카운터가 왜 필요한지가 거기 걸려 있다.

**② 글자수 카운터 신설** — 지금 `<form>` 이 `flex gap-2` 로 입력칸과 버튼을 한 줄에 놓는다. 이것을 세로 두 줄로 바꾸고 **아래 줄에 카운터**를 둔다.

```
┌─────────────────────────────┐
│ [무엇이 궁금하세요?    ] [보내기] │
│                      12 / 50 │
└─────────────────────────────┘
```

- **항상 보인다.** 임계값부터 나타나게 하면 "몇 자부터 보일까" 라는 상수를 하나 더 만들어야 하고, 갑자기 나타나는 요소가 좁은 패널(344px)에서 더 시끄럽다
- 토큰은 `text-body-sm text-n-400` — `design-system.md` 의 보조 글자 규격이다. `n-300` 은 이 크기에서 대비 3:1 을 못 넘는다
- **상한에 닿으면 문구를 더한다** — `50 / 50 · 더 입력할 수 없어요`. AGENTS.md 가 *"색상만으로 상태를 전달하지 않는다"* 고 해서 색 변경만으로 끝내지 않는다
- **스크린리더**: 카운터 자체는 매 타자마다 읽히면 시끄러우므로 조용한 텍스트로 두고, **상한에 닿았을 때만** 내용이 생기는 `sr-only` + `aria-live="polite"` 영역을 따로 둔다

### 3-3. `maxLength` 만으로는 부족하다 — 상태에서 한 번 더 자른다

> 📌 구현 중 정정. **처음에는 `maxLength` 속성만 쓰고 `onChange` 에서 자르지 않기로 했다** — 브라우저가 IME 까지 막아 준다고 봤기 때문이다. **틀렸다.**

실제 화면에서 확인한 것:

| 경로 | 결과 |
|---|---|
| `maxLength` 속성 | 50 |
| 값을 **직접 대입**(51자) | 51자 그대로 들어간다 |
| `onChange` 경유(60자) | 60자 그대로, 카운터가 `60 / 50` 까지 올라간다 |

`maxLength` 는 **사용자의 키 입력과 붙여넣기만** 막는다. 값을 써 넣는 경로는 막지 않는데, **한글 IME 의 조합 중인 글자가 그 경로로 들어온다.** 그러면 `onChange` 가 51자를 들고 오고 `value={draft}` 가 그것을 도로 써 넣어 51번째 글자가 화면에 남는다.

그래서 `onChange` 에서 `slice(0, QUESTION_MAX_LENGTH)` 로 자른다. **`maxLength` 도 함께 남긴다** — 평범한 타이핑·붙여넣기는 브라우저가 막는 편이 커서가 덜 튄다.

## 4. 검증

| 단계 | 확인 방법 |
|---|---|
| 51자째가 안 들어간다 | `pnpm fe:dev` → 이벤트 상세에서 챗봇 열고 50자까지 친 뒤 더 쳐 본다. 붙여넣기로 긴 문장도 넣어 본다 (잘려서 50자) |
| 이유를 알 수 있다 | 50자에서 카운터가 `50 / 50 · 더 입력할 수 없어요` 로 바뀌는지 |
| 실제 요청 | 50자 질문을 보내 **400 이 아니라 AI 응답**이 오는지 (BE 3000 · AI 8000 로컬 기동 상태) |
| 레이아웃 | 좁은 패널에서 카운터 줄이 버튼·입력칸을 밀지 않는지 |
| 린트·타입 | MR 직전 `pnpm lint` · `pnpm typecheck` **각각 한 번** · `pnpm fe:build` |

## 5. 하지 않을 것

- **`be/` 를 건드리지 않는다.** [-860](https://ssafy.atlassian.net/browse/S15P21A503-860) 이 이미 MR 에 올라가 있다.
- **`FixedQuestionPanel` · `useFixedQuestions` 를 건드리지 않는다** (§2-2 — 다른 API 다).
- **`errorView.ts` 의 `details` 미표시를 고치지 않는다.** 400 봉투의 필드 문구를 화면에 띄우는 것은 챗봇만의 문제가 아니라 공용 오류 계층 변경이다. 이 티켓의 카운터가 챗봇 쪽 필요를 채우므로 여기서 손대지 않고, **별도 티켓 후보로 남긴다.**
- 다른 화면의 `maxLength` 입력칸에 카운터를 퍼뜨리지 않는다. 지금 필요한 곳은 여기 하나다.
- 챗봇 패널의 색·간격·레이아웃을 이 기회에 정리하지 않는다.

## 6. 열린 질문

**카운터를 항상 보여 줄 것인가.** §3-2 는 항상 보이는 쪽으로 정했다 — 임계값 상수를 새로 만들지 않아도 되고, 요소가 갑자기 나타나는 편이 좁은 패널에서 더 산만하다는 판단이다. 다만 *"평소엔 깔끔하게 두고 40자쯤부터 보이게"* 가 취향에 맞으면 그쪽도 완료 기준을 채운다. **넘어가도 되면 항상 보이는 쪽으로 구현한다.**

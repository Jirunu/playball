# S15P21A503-527 챗봇 캐릭터와 대화 창 UI — 계획서

|           |                                                                                                     |
| --------- | --------------------------------------------------------------------------------------------------- |
| 티켓      | [S15P21A503-527](https://ssafy.atlassian.net/browse/S15P21A503-527) [FE] 챗봇 캐릭터와 대화 창 UI     |
| 상위 에픽 | [S15P21A503-521](https://ssafy.atlassian.net/browse/S15P21A503-521) [DESIGN] 서비스 UX 흐름 및 UI 디자인 개선 |
| 브랜치    | `feature/S15P21A503-527-chatbot-character-ui`                                                        |
| 담당      | 임지영 (FE)                                                                                          |
| 작성      | 2026-09-15                                                                                           |

**완료 기준 (티켓 원문)** — 캐릭터를 누르면 창이 열리고 다시 누르면 닫힌다.
~~쓴 에셋의 출처 표기가 화면에 있다.~~ → **출처 표기는 불필요로 확정** (2026-09-15 사용자 확인.
쓰는 에셋이 티켓에 적힌 Poly Pizza CC-BY 자산이 아니다).

**목업** — https://claude.ai/artifact/Gc6G2zXPSi2FZoH5A1heAu (v4)

---

## 1. 왜 이 작업이 필요한가

AI 가 만든 경기 정보를 지금은 **경기 상세 화면에서만** 볼 수 있다
(`PregameBriefPanel`, `LiveRelayPanel`). 질의응답은 API 가 있는데도
([S15P21A503-182](https://ssafy.atlassian.net/browse/S15P21A503-182), 완료)
**부르는 화면이 하나도 없다.**

전역 진입점(캐릭터)을 두면 어느 화면에서든 물어볼 수 있다. 서비스 성격상 이 진입점은
**AI 가 무엇을 하는 곳인지 보여주는 자리**이기도 하다 — 예측·추천이 아니라 사실 정보라는
것을, 예시 질문이 직접 말한다.

랜딩에는 이미 **캐릭터가 앉을 자리가 비어 있다.**
`fe/src/features/landing/components/HeroPrompt.tsx:186` 의 점선 원이 그것이고,
주석이 *"말풍선을 띄우는 캐릭터 자리. 아직 정해지지 않았다(2026-09-11)"* 라고 적혀 있다.

## 2. 현재 상태

### 있는 것

| | |
| --- | --- |
| BE 질의응답 API | `POST /api/v1/betting-events/{id}/ai-questions` — 완료 |
| AI 서버 | `/qna`. **경기와 무관하게 답한다** (`game_id` 는 선택이고 읽지도 않는다) |
| FE 어댑터 패턴 | `features/game-info/` 에 port · http · mock 3종이 서 있다 |
| 캐릭터 자리 | `HeroPrompt.tsx` 의 `h-56 w-56` 점선 원 |
| 계약 문서 | `docs/ai_api_contract.md` §2-2 |

### 없는 것

- FE 어디에도 **`ai-questions` 를 부르는 코드가 없다** (`grep` 확인)
- `GameInfoAdapter` 에 `askQuestion` 메서드가 없다 — 포트 주석이 *"쓸 사람이 그때 메서드를 더한다"* 라고 적어 두었다
- **이벤트에 묶이지 않은 질의응답 경로가 BE 에 없다** → §7 열린 질문 1

### 에셋

사용자가 준 렌더 PNG 두 장을 확인했다. **둘 다 알파 정상**이라 배경 제거 작업은 없다.

| 파일 | 용도 |
| --- | --- |
| `palyball_chatbot2.png` (1166×1161) | 눈 없는 몸통 → **이것을 쓴다** |
| `playball_chatbot.png` (1150×1143) | 눈 있는 버전 → **눈 좌표 측정에만** 썼다 |

눈 위치를 픽셀로 재서 몸통 이미지 기준 비율로 환산했다 —
`left 38.3% / 62.3%`, `top 51.5%`, 크기 `10.2% × 15.5%`.
두 원본의 bbox 비율이 달라(791×815 vs 818×843) 양쪽에 같은 정사각 크롭을 씌운 뒤 쟀다.

512px 로 줄이고 PNG 적응형 필터로 재압축해 **654KB → 217KB** (67% 감소).
프리멀티플라이드 알파로 리샘플해 가장자리 흰 테두리가 없다.

## 3. 무엇을 만드나 — 화면 동작

| 화면 | 동작 |
| --- | --- |
| **일반 화면 전부** | 오른쪽 아래 76px 고정. **제자리에서만** 통통 튄다 |
| **랜딩 · 비로그인** | 히어로 구간엔 안 뜸 → 말풍선 옆 224px → 스크롤해 그 자리를 지나면 **카드 위를 5번 튀며** 작아져 코너 착지 → **되올리면 한 번 크게 튀어 원래 자리로 복귀** |
| **랜딩 · 로그인** | `HeroPrompt` 가 안 그려져 앉을 자리가 없다 → **처음부터 코너** |

공통으로:

- 캐릭터를 누르면 대화창이 열리고 다시 누르면 닫힌다 (완료 기준)
- 눈이 커서를 따라가고 불규칙하게 깜빡인다
- 이동하면 굴러간다 — **회전 각도는 이동 거리에서 나온다**(`이동거리 ÷ 반지름`)
- 말풍선 티저가 **3번 띄우고 그만둔다.** 창을 한 번 열면 즉시 정지
- `prefers-reduced-motion` 이면 연출을 전부 끄고 코너에 정지 배치

### 대화창

- 인사말: `안녕하세요! 마이볼이에요.` / `언제든 저에게 궁금한 점을 물어보세요!`
- 예시 질문 5개 — **전부 사실 조회·이용 안내다.** 여기에 "누가 이겨?" 를 넣는 순간
  서비스 원칙(AI 는 정보 제공만)이 화면에서 깨진다
- 로딩 · 오류 · 재시도 · 가드레일 응답 구분 표시
- 닫기는 Esc · 닫기 버튼 · 캐릭터 재클릭 셋 다 (`RewardDialog` 와 같은 규칙)

## 4. 무엇을 할 것인가 — 파일 단위

### 새로 만드는 것

```
fe/public/chatbot/ball-body.png          512×512 · 217KB · 눈 없는 몸통

fe/src/features/chatbot/
├─ index.ts                              공개 배럴. 밖에서는 ChatbotDock 만 쓴다
├─ model/types.ts                        ChatMessage · ChatStatus
├─ lib/examples.ts                       예시 질문 + 티저 문구 (순수 상수)
├─ chatbot.css                           스타일 소켓 — @keyframes 만
├─ hooks/
│  ├─ useMyballGaze.ts                   시선 추적 + 깜빡임
│  └─ useMyballFlight.ts                 랜딩 착지·귀환 연출
└─ components/
   ├─ ChatbotDock.tsx                    전역 진입점. 위치·모드 판단은 전부 여기
   ├─ MyballCharacter.tsx                몸통 + 눈 + 바운스 (표시 전용)
   └─ ChatPanel.tsx                      대화창

fe/src/features/game-info/api/aiQuestionApi.ts    호출 + 응답 런타임 검증
```

### 고치는 것

| 파일 | 변경 |
| --- | --- |
| `fe/src/features/game-info/adapters/gameInfoAdapterPort.ts` | `askQuestion` 추가. 포트 주석의 *"쓸 사람이 그때 더한다"* 를 이행 |
| `…/adapters/httpGameInfoAdapter.ts` | `askQuestion` 구현 |
| `…/adapters/mockGameInfoAdapter.ts` | `askQuestion` 목업 — 지연·가드레일·502 를 재현한다 |
| `fe/src/app/App.tsx` | `<ChatbotDock />` 를 `ErrorBoundary` 안, `<main>` **밖**에 둔다 |
| `fe/src/features/landing/components/HeroPrompt.tsx` | 점선 자리표시를 실제 슬롯으로 (`id` 부여, 크기 유지) |
| `fe/.env.example` | `VITE_GAME_INFO_ADAPTER` 의 낡은 주석 수정 (`-182` 는 완료됐다) |

**새 env 키를 만들지 않는다.** `VITE_GAME_INFO_ADAPTER` 하나를 그대로 쓴다 —
포트 주석이 어댑터를 나누면 키를 하나 더 만들어 세 곳에 등록해야 한다고
([S15P21A503-508](https://ssafy.atlassian.net/browse/S15P21A503-508) 경험) 적어 두었다.

### 지켜야 할 규칙

- `components/` 에서 `fetch` 를 직접 부르지 않는다 → `gameInfoAdapter` 싱글턴만
- **목업 어댑터도 같은 파서를 거친다** (`pregameBriefApi.ts` 와 같은 규칙)
- 질의는 **생성이므로 `AbortSignal` 을 받지 않는다** (`coding.md` 규칙 9).
  대신 요청 중에는 전송을 잠근다
- `sessionId` 는 `crypto.randomUUID()` — `fe/src/app/uuid.ts` 가 이미 있으면 그것을 쓴다
- 색·간격·radius 는 `design-system.md` 토큰만. 캐릭터 연출용 `@keyframes` 는
  `chatbot.css` 에 격리한다 (`styling.md` 의 **스타일 소켓** — animation 은 미확정 범위다)

### z-index

`index.css` 의 토큰을 쓴다. 캐릭터와 대화창은 **모달보다 아래**여야 한다 —
`RewardDialog`(`z-modal` 400)가 열렸을 때 공이 그 위를 덮으면 안 된다.

| 요소 | 값 |
| --- | --- |
| 캐릭터 · 티저 · 대화창 | `z-dropdown` (200) |
| 기존 모달 | `z-modal` (400) — 건드리지 않음 |

## 5. 검증

작업 중 반복 실행하지 않는다. MR 직전에 한 번씩.

| 단계 | 확인 방법 |
| --- | --- |
| 1. 타입·린트 | `pnpm --filter fe typecheck` · `pnpm --filter fe lint` **각 1회** |
| 2. 빌드 | `pnpm fe:build` — `public/` 에 에셋을 더하므로 돌린다 |
| 3. 열고 닫기 (완료 기준) | dev 서버에서 캐릭터 클릭 → 창 열림 / 재클릭 → 닫힘. Esc · 닫기 버튼도 |
| 4. 전역 노출 | `/events` · `/me` · `/charge` · `/raffles` 에서 코너에 뜨는지 |
| 5. 랜딩 3분기 | 비로그인 착지·귀환 / 로그인 코너 / 히어로 구간 숨김 |
| 6. 질의 경로 | 목업 어댑터로 성공 · 가드레일 · 502 재시도 · 로딩 3초 이상 |
| 7. 키보드 | Tab 으로 캐릭터 도달, Enter 로 열림, 창 안 포커스 이동 |
| 8. 동작 줄이기 | OS 설정 켠 뒤 연출이 멈추고 코너에 정지 배치되는지 |
| 9. 반응형 | 375px 에서 캐릭터가 내용을 가리지 않고 창이 화면 안에 들어오는지 |
| 10. 모달 충돌 | 랜딩에서 선택지 → `RewardDialog` 열었을 때 공이 그 위를 덮지 않는지 |

⚠️ **헤드리스로 확인 못 하는 것** — 시선 추적과 착지 연출은 `requestAnimationFrame`·
`IntersectionObserver` 기반이라 브라우저에서 눈으로 본다. 결과 문서에 그렇게 적는다.

## 6. 하지 않을 것

- **BE·AI 코드를 건드리지 않는다.** 필요한 것은 `fe/docs/api/ai-questions-global-endpoint.md` 로 요청만 한다
- **three.js 등 3D 라이브러리를 도입하지 않는다.** 전부 CSS·이미지로 푼다 (의존성 0개)
- **비로그인에게 AI API 를 부르지 않는다** ([S15P21A503-602](https://ssafy.atlassian.net/browse/S15P21A503-602) 원칙).
  캐릭터를 누르면 대화창 대신 로그인 유도를 띄운다
- **대화를 저장하지 않는다.** 새로고침하면 사라지는 것이 정상이다 (서버도 저장하지 않는다)
- 출처 표기 · 푸터 신설 — 표기 불필요로 확정됐다
- 사후 요약(`result-summary`) 연동 — 별도 티켓이다
- `prediction-events → betting-events` 리네이밍 등 인접 정리 — 범위 밖이다

## 7. 열린 질문

### 1. 🔴 이벤트에 묶이지 않은 질의응답 경로 — BE 회신 대기

> 🚫 **2026-09-17 — 전역 질의 경로는 열지 않기로 정리됐다**
> ([S15P21A503-683](https://ssafy.atlassian.net/browse/S15P21A503-683)). 경기 상세 밖에서는
> 자유 질문 자체를 열지 않고, 그 화면들은 BE 가 서빙하는 고정 질문을 쓴다
> (`fe/docs/chatbot-screen-modes.md` §2 · [`-681`](https://ssafy.atlassian.net/browse/S15P21A503-681)).
> **아래는 당시 판단이다 — 고쳐 쓰지 않고 남겨 둔다.**

`fe/docs/api/ai-questions-global-endpoint.md` 로 요청한다.
**이것이 이번 작업의 유일한 외부 의존이다.**

그동안 FE 는 이렇게 짠다 — 막히지 않는다.

```ts
askQuestion({ question, sessionId, eventId })
//                                 ^^^^^^^ 경기 상세에서만 채워진다
```

- `eventId` 가 있으면 → `betting-events/{id}/ai-questions` (**오늘 동작한다**)
- 없으면 → `ai-questions` (**BE 회신 후 동작**)

분기 자체는 추측이 아니다. 지금 두 경우가 다 존재한다 — 경기 상세에는 `id` 가 있고
다른 화면에는 없다. BE 가 거절하면 `else` 가지를 "경기를 고르면 물어볼 수 있어요" 안내로
바꾼다 (요청 문서 §5 차선 1).

기본 env 는 `VITE_GAME_INFO_ADAPTER=mock` 그대로 둔다. 회신 전에 `http` 로 켜지 않는다.

### 2. 티켓 분할은 구현 후에

사용자 지시로 **구현을 마친 뒤** `-521` 아래에 만든다. 분할안은 실제로 만든 것에
맞춰 다시 짠다 — 이번 조사로 로그인 분기·로딩·재시도·세션 관리가 더해져
처음 제안한 3/2/3 보다 늘어난다.

### 3. 확인받고 싶은 것

- 캐릭터를 누를 때 **비로그인이면 로그인 유도**로 보내는 것이 맞나?
  (대화창을 열되 입력만 막는 방법도 있다 — 지금 계획은 로그인 유도다)
- 대화창 폭 **344px** · 최대 높이 240px 로 잡았다. 더 크게 갈까?

---

> ⛔ **이 계획서 확인을 받고 나서 코드를 시작한다.**

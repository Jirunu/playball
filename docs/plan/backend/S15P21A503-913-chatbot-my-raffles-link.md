# S15P21A503-913 — 챗봇 "내 응모 보러 가기" 링크를 내 응모 내역으로 연결

| | |
|---|---|
| **티켓** | [S15P21A503-913](https://ssafy.atlassian.net/browse/S15P21A503-913) |
| **제목** | [BE] 챗봇 "내 응모 보러 가기" 링크를 내 응모 내역으로 연결 |
| **브랜치** | `feature/S15P21A503-913-chatbot-my-raffles-link` (`develop` 에서 뗀다 — §7-1) |
| **담당** | 조은진 |
| **상위 에픽** | [S15P21A503-93](https://ssafy.atlassian.net/browse/S15P21A503-93) [DEV] 1.3 사용자가 한 배팅을 선택하여, 배팅에 대한 상세 정보를 확인한다. |
| **관련** | [S15P21A503-804](https://ssafy.atlassian.net/browse/S15P21A503-804)(`relates to`, 이 버튼을 만든 티켓) · [S15P21A503-733](https://ssafy.atlassian.net/browse/S15P21A503-733)(경로 대신 종류를 내려주는 구조) · [S15P21A503-857](https://ssafy.atlassian.net/browse/S15P21A503-857)(내 응모 내역 화면) |

**완료 기준**

- 응모 이력이 있는 사용자의 답변이 `kind: myRaffles` 를 내려보낸다
- FE 가 그 링크를 `/account/raffles` 로 보낸다
- 응모 0건 갈래는 `raffles`(공개 목록) 를 유지한다 — 빈 화면으로 보내지 않는다

---

## 1. 왜 이 작업이 필요한가

챗봇 고정 질문 *"내가 응모한 거 어떻게 됐어?"* 의 답변에 `내 응모 보러 가기` 버튼이 붙는다.
**이 버튼이 공개 응모 목록(`/raffles`)으로 간다.**

`-804` 가 이 버튼을 만들 때는 **내 응모 내역 화면이 없었다.** 그래서 목록 카드가 이벤트마다
*"내 응모권 N장이 들어있어요"* 를 그리는 것에 기대어 공개 목록으로 대신 보냈고, 그 사정을
`chatbot.questions.ts` 주석에 남겨 두었다.

`-857` 이 `/account/raffles`(내 응모 내역)를 붙이면서 **그 전제가 사라졌다.** 지금은 버튼이
약속하는 화면이 실제로 존재하는데 버튼은 여전히 옆 화면으로 간다.

## 2. 현재 상태

### 2-1. `raffles` 한 종류를 버튼 네 개가 나눠 쓴다

BE 는 경로가 아니라 **행선지의 종류**만 내려보낸다(`-733`). 지금 `raffles` 를 쓰는 버튼은 넷이다.

| 내려보내는 곳 | 라벨 | 나오는 상황 | 가야 할 곳 |
|---|---|---|---|
| `chatbot.service.ts:273` | 응모 이벤트 보러 가기 | *"응모할 수 있는 거 있어?"* → 0건 | `/raffles` |
| `chatbot.service.ts:279` | 응모 이벤트 전체 보기 | 열린 응모가 상한(5개) 초과 | `/raffles` |
| `chatbot.service.ts:335` | 응모 이벤트 보러 가기 | *"내가 응모한 거 어떻게 됐어?"* → **응모 이력 0건** | `/raffles` |
| `chatbot.service.ts:348` | **내 응모 보러 가기** | 응모 이력 있음 | **`/account/raffles`** |

**넷 중 하나만 행선지가 틀렸다.**

### 2-2. 세 번째 줄이 일부러 `raffles` 인 것에 주의한다

`chatbot.service.ts:327-331` 이 그 이유를 적어 두었다 — 응모가 없는 사람에게
*"내 응모 보러 가기"* 는 **빈 화면을 약속하는 말**이라, 라벨과 행선지를 함께 공개 목록으로
돌린다. 이 갈래는 이번 변경 대상이 아니다.

## 3. 결정 — 종류를 하나 늘린다

`linkPath.ts` 의 `case 'raffles'` 를 `ROUTE_PATHS.myRaffles` 로 바꾸면 한 줄로 끝나지만
**나머지 세 버튼까지 내 응모 내역으로 끌려간다.** *"응모 이벤트 전체 보기"* 를 눌렀는데 내
응모 목록이 뜨고, 2-2 의 0건 사용자는 피하려던 빈 화면에 그대로 떨어진다.

**`ChatbotLinkKind` 에 `myRaffles` 를 더해 네 번째 줄만 가른다.** 행선지가 둘로 갈리는 이상
종류도 둘이어야 한다 — 경로를 아는 곳은 FE 한 곳뿐이라는 `-733` 의 구조가 그렇게 요구한다.

## 4. 무엇을 할 것인가

### 4-1. `packages/shared/src/chatbot-links.ts`

`CHATBOT_LINK_KINDS` 에 `'myRaffles'` 를 더한다. 목록 끝이 아니라 **`raffles` 다음**에 둔다 —
`ROUTE_PATHS` 의 키 순서와 읽는 순서를 맞춘다.

머리말 주석의 *"나머지 셋은 목록 화면이라 `id` 가 없다"* 를 **넷**으로 고친다.

### 4-2. `be/src/modules/chatbot/chatbot.questions.ts`

`LIST_LINKS.myRaffles` 의 `kind` 를 `'raffles'` → `'myRaffles'` 로 바꾼다.

위에 붙은 주석(*"행선지는 `raffles` 와 같다 …"*)은 **사실이 아니게 되므로 지운다.** 대신 남길
것은 하나다 — **응모 이력이 0건인 사람에게는 이 링크를 쓰지 않는다.** 그 규칙은 행선지가
갈린 뒤에 오히려 더 중요해진다.

### 4-3. `fe/src/features/chatbot/lib/linkPath.ts`

`chatbotLinkPath` 에 `case 'myRaffles': return ROUTE_PATHS.myRaffles` 를 더한다.

`case 'raffles'` 는 **그대로 둔다.** 이 함수에 `default` 가 없어서(의도된 설계), 4-1 만 하고
여기를 빼면 **타입체크에서 깨진다** — 빠뜨릴 수 없는 구조다.

### 4-4. `be/src/modules/chatbot/chatbot.service.spec.ts`

`getAnswer — my-raffles` 블록에서 고칠 것:

- 기대값 두 곳(`:429`, `:442`) 의 `kind` 를 `'myRaffles'` 로
- 첫 테스트 이름 *"두 숫자를 한 문장에 담고 **응모 목록으로** 보낸다"* → 내 응모 내역으로
- 0건 테스트 위 주석의 *"**같은 화면으로 보내면서도** 하는 말을 바꾼다"* — 이제 화면도
  갈리므로 문장을 고친다

0건 테스트(`:451`)의 기대값 `kind: 'raffles'` 는 **그대로 둔다.** 이 줄이 2-2 의 결정을
지키는 회귀 테스트다.

### 4-5. 건드리지 않아도 되는 것 (확인만)

- `dto/chatbot-answer.response.dto.ts` — Swagger `enum` 이 `CHATBOT_LINK_KINDS` 파생이라
  자동으로 따라온다
- `fe/.../model/types.ts` · `api/chatbotApi.ts` — `ChatbotLinkKind` 에서 파생하는 파서·타입이라
  손댈 것이 없다

## 5. 검증

| 단계 | 확인 방법 |
|---|---|
| 1. 종류 추가 | `pnpm typecheck` — 4-3 을 빼먹으면 `chatbotLinkPath` 반환이 `string \| undefined` 가 되어 **여기서 깨진다** |
| 2. BE 답변 | `pnpm test` — `getAnswer — my-raffles` 3개. 이력 있음 2개는 `myRaffles`, 0건 1개는 `raffles` |
| 3. 화면 (이력 있음) | 로컬 `VITE_GAME_INFO_ADAPTER=http` · 응모 이력 있는 계정 → 챗봇 4번 질문 → 버튼 → **`/account/raffles` 도착** |
| 4. 화면 (0건) | 응모 이력 0건 계정(`user02`) → 같은 질문 → **`/raffles` 도착**, 라벨도 *"응모 이벤트 보러 가기"* |
| 5. 회귀 | 3번 질문(*"응모할 수 있는 거 있어?"*)의 버튼이 여전히 `/raffles` 로 간다 |
| 6. MR 직전 | `pnpm lint` · `pnpm typecheck` 각각 **한 번** |

## 6. 하지 않을 것

- **`raffles` 로 남는 세 버튼의 행선지·라벨을 바꾸지 않는다.** §2-1 표의 위 세 줄이다
- **응모 0건 갈래를 건드리지 않는다.** 빈 화면 회피는 `-804` 가 내린 결정이고 이 티켓의 범위가 아니다
- **`mockChatbotAdapter.ts` 를 고치지 않는다.** 질문이 3개뿐이라 `my-raffles` 자체가 없다 —
  실서버(4개)보다 뒤처져 있지만 이 티켓과 다른 일이다 (§7-2)
- **`ROUTE_PATHS` · 내 응모 내역 화면을 건드리지 않는다.** 경로는 이미 있다
- **`myBets` 처럼 이름을 맞추는 주변 정리를 하지 않는다**

## 7. 열린 질문

### 7-1. 🔴 브랜치를 어디서 떼나 — 지금 워킹트리가 비어 있지 않다

현재 `feature/S15P21A503-908-admin-chatbot-and-charge-limit` 위에 있고 **수정된 파일이 14개
남아 있다**(`be/` · `fe/` · `packages/shared/` · `contracts/deployments/`). `packages/shared/` 는
이번 티켓도 건드리는 자리라 그대로 두고 브랜치를 떼면 섞인다.

- (가) 908 을 먼저 마무리하고 913 에 착수한다
- (나) 908 변경을 stash 하고 `develop` 에서 913 브랜치를 뗀다

**결정이 필요하다.** 어느 쪽이든 §4 는 그대로다.

### 7-2. mock 어댑터가 실서버보다 한 질문 뒤처진 것 — 별도 티켓으로 낼까

`mockChatbotAdapter.ts` 의 질문은 3개고 `my-raffles` 가 없다. 그 파일 주석은 *"문장과 링크를
실서버와 같은 모양으로 맞춰 두었다"* 고 적고 있어 **주석이 사실과 다르다.** `mock` 으로 내려
화면을 짜는 사람은 이번에 바뀐 버튼을 목업에서 볼 수 없다.

이 티켓에 넣지 않는다(§6). 티켓을 따로 낼지는 판단이 필요하다.

# S15P21A503-913 — 챗봇 "내 응모 보러 가기" 링크를 내 응모 내역으로 연결

| | |
|---|---|
| **티켓** | [S15P21A503-913](https://ssafy.atlassian.net/browse/S15P21A503-913) |
| **브랜치** | `feature/S15P21A503-913-chatbot-my-raffles-link` (`develop` 에서 뗐다) |
| **계획서** | [`docs/plan/backend/S15P21A503-913-chatbot-my-raffles-link.md`](../../plan/backend/S15P21A503-913-chatbot-my-raffles-link.md) |
| **결과** | 링크 종류에 `myRaffles` 를 더해, 응모 이력이 있는 사람의 버튼만 `/account/raffles` 로 간다. 나머지 세 버튼은 `/raffles` 그대로. |

---

## 0. 먼저 알아야 하는 것 — 챗봇은 경로를 모른다

챗봇 답변에는 화면으로 보내는 버튼이 붙는다. **BE 는 그 버튼의 경로를 모른다.**

```
BE                      @app/shared                 FE
chatbot.service.ts  →   ChatbotLinkKind      →   chatbotLinkPath()  →  ROUTE_PATHS
{ kind: 'raffles' }     ('raffles' | ...)        switch (kind)         '/raffles'
```

`-733` 이 만든 구조다. 그 전에는 BE 가 `to: '/events'` 처럼 **FE 경로를 베껴** 내려줬고, FE 가
경로를 바꾸면 BE 는 모른 채 죽은 링크를 서빙했다(`-729` 가 `/me` → `/account` 로 바꾼 전례).

여기서 나오는 결론이 이 티켓의 전부다 — **행선지를 가르려면 종류를 갈라야 한다.**
BE 에서 경로를 바꿀 방법이 아예 없다.

## 1. 무엇이 문제였나

고정 질문 *"내가 응모한 거 어떻게 됐어?"* 의 답변에 붙는 `내 응모 보러 가기` 버튼이
**공개 응모 목록(`/raffles`)으로 갔다.**

`-804` 가 이 버튼을 만들 때 내 응모 내역 화면이 없었다. 목록 카드가 이벤트마다
*"내 응모권 N장"* 을 그리는 것에 기대어 공개 목록으로 대신 보냈다. `-857` 이
`/account/raffles` 를 붙이면서 그 전제가 사라졌는데 버튼은 그대로였다.

## 2. 구조 — `raffles` 를 쓰던 버튼 넷 중 하나만 갈랐다

| 내려보내는 곳 | 라벨 | 나오는 상황 | 이전 | **이후** |
|---|---|---|---|---|
| `chatbot.service.ts:273` | 응모 이벤트 보러 가기 | 열린 응모 0건 | `/raffles` | `/raffles` |
| `chatbot.service.ts:279` | 응모 이벤트 전체 보기 | 열린 응모 5개 초과 | `/raffles` | `/raffles` |
| `chatbot.service.ts:335` | 응모 이벤트 보러 가기 | **내 응모 이력 0건** | `/raffles` | `/raffles` |
| `chatbot.service.ts:348` | 내 응모 보러 가기 | 내 응모 이력 있음 | `/raffles` | **`/account/raffles`** |

세 번째 줄이 `raffles` 로 남은 것은 실수가 아니다. 응모가 없는 사람에게
*"내 응모 보러 가기"* 는 **빈 화면을 약속하는 말**이라, `-804` 가 라벨과 행선지를 함께
공개 목록으로 돌려 두었다. 그 결정을 그대로 지켰다.

> ⛔ **`linkPath.ts` 의 `case 'raffles'` 를 바꾸는 한 줄짜리 방법을 쓰지 않았다.** 그러면 네
> 버튼이 전부 끌려가, *"응모 이벤트 전체 보기"* 가 내 응모 목록을 열고 세 번째 줄의 0건
> 사용자가 피하려던 빈 화면에 떨어진다.

## 3. 파일별로 무엇을 했나

### 3-1. `packages/shared/src/chatbot-links.ts` — 종류를 하나 늘렸다

```ts
export const CHATBOT_LINK_KINDS = [
  'events',
  'raffles',
  'myRaffles',   // ← 추가
  'myBets',
  'eventDetail',
  'raffleDetail',
] as const;
```

`raffles` 바로 다음에 뒀다 — `ROUTE_PATHS` 의 키 순서와 읽는 순서를 맞춘다.
머리말 주석의 *"나머지 셋은 목록 화면"* 도 **넷**으로 고쳤다.

**이 한 줄이 나머지를 강제한다.** 응답 DTO 의 Swagger `enum`, FE 의 파서(`chatbotApi.ts`),
FE 타입(`ChatbotLink`)이 전부 이 배열에서 파생하므로 따로 고칠 것이 없다.

### 3-2. `be/src/modules/chatbot/chatbot.questions.ts` — 버튼의 종류를 바꿨다

```ts
myRaffles: { label: '내 응모 보러 가기', kind: 'myRaffles' },   // 이전: kind: 'raffles'
```

위에 붙어 있던 주석(*"행선지는 `raffles` 와 같다 — 목록 카드가 …"*)은 **사실이 아니게 되어
지웠다.** 대신 남긴 것은 하나다 — 이력 0건인 사람에게는 이 링크를 쓰지 않는다는 규칙과,
그 갈래가 `answerMyRaffles` 에 있다는 위치.

### 3-3. `fe/src/features/chatbot/lib/linkPath.ts` — 갈래를 받았다

```ts
    case 'raffles':
      return ROUTE_PATHS.raffles
    case 'myRaffles':
      return ROUTE_PATHS.myRaffles
```

이 함수에는 `default` 가 없다(의도된 설계). 3-1 만 하고 여기를 빠뜨리면 반환 타입이
`string | undefined` 가 되어 **타입체크가 깨진다** — 실제로 첫 `pnpm typecheck` 가 이것으로
실패했고(§4-1), 그게 이 설계가 노린 동작이다.

### 3-4. `be/src/modules/chatbot/chatbot.service.spec.ts` — 기대값 다섯 곳

| 위치 | 바꾼 것 |
|---|---|
| `:424` 테스트 이름 | *"응모 목록으로 보낸다"* → *"내 응모 내역으로 보낸다"* |
| `:429` · `:442` | 기대 `kind` 를 `myRaffles` 로 |
| `:447` 주석 | *"같은 화면으로 보내면서도"* → 화면도 갈리므로 문장을 고침 |
| `:451` 테스트 이름 | *"응모 목록"* → *"공개 응모 목록"* (행선지가 둘이 되어 구별이 필요해졌다) |
| `:520` | 🔴 **계획서에 없던 다섯 번째 기대값** ↓ |

`:520` 은 *"버튼은 항상 하나다"* 를 세 가지 개수 조합으로 확인하는 테스트인데, 세 조합이
전부 `raffles` 이던 시절이라 `kind` 까지 한 줄로 단언하고 있었다. **계획서를 쓸 때 놓쳤고
테스트가 잡아냈다.** 개수별로 갈라 받도록 고쳤다.

```ts
        expect(links).toHaveLength(1);
        // 0건만 공개 목록으로 간다. 정확한 링크는 위 세 테스트가 고정한다.
        expect(links[0]?.kind).toBe(counts[0] === 0 ? 'raffles' : 'myRaffles');
```

`:451` 의 0건 기대값(`kind: 'raffles'`)은 **그대로 뒀다.** 그 줄이 §2 세 번째 줄의 결정을
지키는 회귀 테스트다.

## 4. 검증 결과

### 4-1. `pnpm typecheck` — 통과 (⚠️ 전제가 있다)

**처음에는 실패했다.**

```
fe typecheck: src/features/chatbot/lib/linkPath.ts(27,10): error TS2678:
  Type '"myRaffles"' is not comparable to type 'DetailLinkKind | ListLinkKind'.
```

FE 는 `@app/shared` 의 **빌드 산출물(`dist/`)** 을 보는데 `pnpm typecheck` 는 그것을 다시
만들지 않는다. `pnpm --filter @app/shared build` 를 먼저 돌리고 나서 통과했다.

```
packages/shared typecheck: Done
contracts typecheck: Done
fe typecheck: Done
be typecheck: Done
```

> 이건 이 티켓의 문제가 아니라 **저장소 공통 사정**이다. `be` 의 `test` 스크립트는
> `pnpm --filter @app/shared build && jest` 로 빌드를 앞에 달고 있는데, 루트 `typecheck` 에는
> 그것이 없다. `packages/shared` 를 건드리는 사람은 매번 손으로 빌드해야 한다 (§6).

### 4-2. `pnpm lint` — 통과

```
packages/shared lint: Done
fe lint: Done
be lint: Done
```

### 4-3. 백엔드 단위 테스트 — 통과

```
pnpm --filter be test
Test Suites: 93 passed, 93 total
Tests:       2170 passed, 2170 total
```

챗봇만 따로:

```
pnpm --filter be exec jest src/modules/chatbot
Tests:       33 passed, 33 total
```

`getAnswer — my-raffles` 4개가 §2 표를 그대로 고정한다 — 이력 있음 둘은 `myRaffles`,
0건 하나는 `raffles`, 버튼 개수 하나는 개수별로 갈라 확인.

### 4-4. `pnpm --filter @app/shared test` — 통과

```
Test Suites: 7 passed, 7 total
Tests:       98 passed, 98 total
```

## 5. 하지 않은 것

- `raffles` 로 남는 세 버튼의 행선지·라벨 — 그대로다
- 응모 0건 갈래 (`chatbot.service.ts:335`) — 그대로다
- `ROUTE_PATHS` · 내 응모 내역 화면 — 경로는 `-857` 이 이미 만들어 뒀다
- `mockChatbotAdapter.ts` — §6 참고

## 6. 아직 안 끝난 것 · 남은 위험

### 6-1. 브라우저 수동 확인 — 담당자가 직접 했다

계획서 §5 의 3~5번(실제로 눌러서 도착 화면 확인)은 **Claude 가 실행하지 않았다.** 로컬
서버는 세 개 다 떠 있었지만(FE 5173 · BE 3000 · 체인 8545) 확인에 계정 로그인이 필요했다.
**담당자가 2026-09-23 로컬에서 직접 확인했다.**

확인한 절차 — 로컬 `user01`(응모 두 줄이 들어간 시드 계정):

1. 챗봇 → *"내가 응모한 거 어떻게 됐어?"* → 버튼 → **`/account/raffles` 도착**
2. 응모 0건 계정 → 같은 질문 → **`/raffles` 도착**, 라벨도 *"응모 이벤트 보러 가기"*
3. *"응모할 수 있는 거 있어?"* → 버튼이 여전히 `/raffles`

> FE dev 서버는 `@app/shared` 를 Vite 사전 번들(`optimizeDeps`) 대상으로 잡고 있지 않아
> 재빌드한 `dist/` 를 새로고침만으로 집어 온다. 다만 §4-1 의 빌드를 **먼저 돌린 상태여야**
> 한다.

자동 검증이 닿지 않는 구간은 FE 파서가 새 종류를 통과시키는지 하나였는데, 그 파서도 같은
`CHATBOT_LINK_KINDS` 에서 파생한다 — 수동 확인으로 그 구간까지 닫혔다.

### 6-2. mock 어댑터가 실서버보다 한 질문 뒤처져 있다

`fe/src/features/chatbot/adapters/mockChatbotAdapter.ts` 의 질문은 **3개**고
`my-raffles` 가 없다(실서버는 4개). 그 파일 주석은 *"문장과 링크를 실서버와 같은 모양으로
맞춰 두었다"* 고 적고 있어 **주석이 사실과 다르다.**

`VITE_GAME_INFO_ADAPTER=mock` 으로 화면을 짜는 사람은 이번에 바뀐 버튼을 목업에서 볼 수
없다. 이 티켓 범위 밖이라 손대지 않았다. **티켓 발행 여부는 미정.**

### 6-3. 루트 `typecheck` 가 `@app/shared` 빌드를 앞에 달고 있지 않다

§4-1 의 사정이다. `packages/shared` 를 고친 사람은 루트 `pnpm typecheck` 가 **옛 `dist/` 를
기준으로 통과하거나 실패**하는 것을 보게 된다. 이번에는 실패 쪽이라 바로 알아챘지만,
종류를 **지우는** 변경이었다면 조용히 통과했을 수 있다.

고치려면 루트 `typecheck` 에 `be` 의 `test` 와 같은 빌드 선행을 넣으면 된다. 다른 파트가
쓰는 스크립트라 **이 티켓에서 바꾸지 않았고, 티켓도 내지 않았다.**

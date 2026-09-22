# S15P21A503-772 · 챗봇 답변 링크를 대상 id로 받아 경로를 조합한다

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-772](https://ssafy.atlassian.net/browse/S15P21A503-772) |
| 제목 | [FE] 챗봇 답변 링크를 대상 id로 받아 경로를 조합한다 |
| 브랜치 | `feature/S15P21A503-772-chatbot-link-compose-path` |
| 담당 | 조은진 |
| 상위 에픽 | [S15P21A503-521](https://ssafy.atlassian.net/browse/S15P21A503-521) · [DESIGN] 서비스 UX 흐름 및 UI 디자인 개선 |
| 짝 티켓 | [S15P21A503-733](https://ssafy.atlassian.net/browse/S15P21A503-733) (BE, 구현 완료 · 머지 전) |

**완료 기준**

1. `ChatbotLink` 가 경로 문자열이 아니라 대상(종류 + id)을 갖고, 이동 경로는 `ROUTE_PATHS` 로 조합한다
2. 모르는 종류가 오면 버튼을 그리지 않는다 (화면이 통째로 오류가 되지 않는다)
3. 목업 어댑터도 같은 모양을 쓴다

---

## 1. 왜 이 작업이 필요한가

733 이 BE 응답에서 프론트 경로 문자열을 없앴다. 화면은 아직 `to` 를 기대한다.

```ts
// fe/src/features/chatbot/api/chatbotApi.ts
if (typeof value.to !== 'string' || value.to === '') {
  throw new TypeError('답변 응답 형식이 올바르지 않습니다.')
}
```

**`to` 가 안 오면 버튼 하나가 빠지는 게 아니라 답변 전체가 오류 갈래로 간다.** 733 이 머지되는
순간부터 이 코드가 챗봇을 죽인다. 이 티켓이 그 짝이다.

## 2. ⚠️ 이 브랜치는 `develop` 이 아니라 733 브랜치에서 땄다

`git-convention` 은 `feature` 를 `develop` 에서 따라고 한다. **여기서는 그럴 수 없다** —
FE 가 `@app/shared` 의 `ChatbotLinkKind` 를 import 해야 하는데 그 타입이 733 브랜치에만 있다.
`develop` 에서 따면 타입체크가 바로 깨진다 (`origin/develop` 에 `chatbot-links.ts` 없음을 확인).

그래서 `refactor/S15P21A503-733-chatbot-link-by-target` 에서 땄다. **733 이 먼저 머지되면**
이 MR 의 diff 는 772 것만 남는다. 머지 순서가 BE → FE 인 것과 같은 방향이다.

## 3. 현재 상태

`to` 를 소비하는 곳은 넷이다.

| 파일 | 지금 하는 일 |
|---|---|
| `model/types.ts` | `ChatbotLink = { label: string; to: string }` |
| `api/chatbotApi.ts` | `parseLink` 가 `to` 를 검증하고, 없으면 throw |
| `components/FixedQuestionPanel.tsx` | `navigate(link.to)` · `key={link.to|label}` |
| `adapters/mockChatbotAdapter.ts` | 목업 링크 8개가 `to` 를 들고 있다 |

FE 는 경로 조합 함수를 **이미 갖고 있다** — `routePaths.ts` 의 `eventDetailPath(id)` ·
`raffleDetailPath(id)` 가 `encodeURIComponent` 까지 한다. 새로 만들 것이 아니라 부르면 된다.

## 4. 무엇을 할 것인가

### 4-1. 타입 — 판별 유니온으로 받는다

`id` 가 있는 종류와 없는 종류를 타입으로 가른다. **shared 의 유니온에서 파생한다.**

```ts
type ListKind = Exclude<ChatbotLinkKind, 'eventDetail' | 'raffleDetail'>
type DetailKind = Extract<ChatbotLinkKind, 'eventDetail' | 'raffleDetail'>

export type ChatbotLink =
  | { label: string; kind: ListKind }
  | { label: string; kind: DetailKind; id: string }
```

**손으로 목록을 적지 않는 것이 핵심이다.** BE 가 shared 에 종류를 하나 더하면 그것이
`ListKind` 로 자동으로 들어오고, 그러면 §4-2 의 switch 가 비어 있는 갈래를 갖게 되어
**FE 타입체크가 깨진다.** 733 결과 문서 §6-3 이 약속한 것이 이것이다.

### 4-2. 새 파일 · `lib/linkPath.ts` — 경로를 만드는 유일한 곳

`lib/` 는 이 기능의 순수 로직 자리다 (`copy.ts` · `flightFrames.ts` 가 이미 있다).

```ts
export function chatbotLinkPath(link: ChatbotLink): string {
  switch (link.kind) {
    case 'events': return ROUTE_PATHS.events
    case 'raffles': return ROUTE_PATHS.raffles
    case 'myBets': return ROUTE_PATHS.myBets
    case 'eventDetail': return eventDetailPath(link.id)
    case 'raffleDetail': return raffleDetailPath(link.id)
  }
}
```

**`default` 를 두지 않는다.** 두면 종류가 늘어도 조용히 통과한다. 반환 타입을 `string` 으로
못 박아 두면, 갈래가 빠지는 순간 `string | undefined` 가 되어 컴파일이 깨진다.

### 4-3. 파서가 모르는 종류를 걸러 낸다

완료 기준 ②의 자리다. **경로를 만드는 곳이 아니라 API 경계에서 막는다** — `fe/AGENTS.md` 의
*"API 경계에서 예기치 않은 응답을 처리한다"* 와 같은 방향이고, 그래야 §4-2 가 총함수로 남는다.

- `label` 이 없거나 빈 문자열 → **throw** (기존과 같다. 모양이 깨진 것이다)
- `kind` 가 `CHATBOT_LINK_KINDS` 에 없음 → **그 링크만 버린다**
- 상세 종류인데 `id` 가 없거나 빈 문자열 → **그 링크만 버린다**

**throw 에서 버리기로 바꾸는 이유를 적어 둔다.** 기존 주석은 *"빈 문자열이 오면 눌러도 아무
일이 없는 버튼이 생기므로 막는다"* 였고, 그 목적(죽은 버튼을 막는다)은 버리기로도 달성된다.
게다가 모르는 종류는 **BE 가 종류를 늘리고 FE 가 아직 안 받은 창**에서 정상적으로 생길 수
있는 값이라, 답변 전체를 오류로 만들 이유가 없다.

### 4-4. 화면

`navigate(link.to)` → `navigate(chatbotLinkPath(link))`. `key` 는 `to` 가 없어지므로
`kind`(+`id`)와 `label` 로 짓는다.

### 4-5. 목업 어댑터

링크 8개를 새 모양으로. 목업은 **같은 파서를 거치므로** 모양이 틀리면 목업 시나리오에서 바로 드러난다.

### 4-6. FE 문서

`fe/docs/chatbot-screen-modes.md` §4-2 가 `{ label, to }` 모양을 확정한 문서다. 733 이
**FE 문서라 772 에 넘긴다**고 적었다. 그 절의 응답 모양을 새 계약으로 고친다.

## 5. 검증

| 단계 | 확인 방법 |
|---|---|
| 타입 | `pnpm --filter fe typecheck` |
| 린트 | `pnpm --filter fe lint` |
| 빌드 | `pnpm fe:build` |
| **종류가 늘면 컴파일이 깨진다** | shared 에 가짜 종류를 **일시 추가** → `fe typecheck` 가 `linkPath.ts` 를 지목하며 실패. 되돌리고 재통과 |
| 목업으로 화면 확인 | `mockChatbotAdapter` 로 버튼 6개·1개 답변이 그려지고 이동이 되는지 |

## 6. 하지 않을 것

- **`to` 를 남겨 두지 않는다.** 733 과 같은 창에서 끝낸다
- **테스트 프레임워크를 도입하지 않는다.** FE 에 러너가 없고 `fe/AGENTS.md` 가 임의 도입을 금한다
- **버튼의 생김새·문구·개수를 바꾸지 않는다.** 라벨 30자 절단은 서버가 계속 쥔다
- **`routePaths.ts` 를 고치지 않는다.** 이미 있는 함수를 부르기만 한다
- BE 파일을 건드리지 않는다

## 7. 열린 질문

없다. 계약은 733 에서 확정됐다.

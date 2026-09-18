# S15P21A503-733 · 챗봇 답변 링크를 프론트 경로 대신 대상 id로 내려준다

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-733](https://ssafy.atlassian.net/browse/S15P21A503-733) |
| 브랜치 | `refactor/S15P21A503-733-chatbot-link-by-target` |
| 계획서 | [`docs/plan/backend/S15P21A503-733-chatbot-link-by-target.md`](../../plan/backend/S15P21A503-733-chatbot-link-by-target.md) |
| 짝 티켓 | [S15P21A503-772](https://ssafy.atlassian.net/browse/S15P21A503-772) (FE, 아직 안 함) |

**한 줄 결과** — 챗봇 답변의 이동 버튼에서 프론트 라우트 경로 문자열을 없애고, 대상의
**종류 + id** 만 내려주도록 바꿨다. 경로를 아는 곳이 FE 한 곳으로 줄었다.

> ⚠️ **이 변경은 API 계약을 깬다.** 772 가 함께 머지되기 전에는 화면의 챗봇 답변이 오류로
> 떨어진다. §6 을 먼저 읽는다.

---

## 0. 개념 정리

이 문서에 계속 나오는 말 넷.

| 말 | 뜻 |
|---|---|
| **챗봇 고정 질문** | 사용자가 타이핑하지 않고 누르기만 하는 질문 3개. AI 를 부르지 않고 DB 조회로 답한다 |
| **이동 버튼(link)** | 답변 말풍선 아래에 붙는 버튼. 누르면 해당 화면으로 이동한다 |
| **라우트 경로 정본** | `fe/src/app/routePaths.ts` 의 `ROUTE_PATHS`. 프론트 화면 주소 문자열이 정의된 **유일한** 곳 |
| **`kind`(대상 종류)** | 이번에 생긴 것. `'events'` 처럼 *"어느 화면인가"* 만 말하고 주소는 말하지 않는다 |

## 1. 무엇이 문제였나

BE 가 **FE 의 주소 문자열을 베껴서** 들고 있었다.

```
fe/src/app/routePaths.ts    ← 정본:  myBets: '/account/bets'
be/.../chatbot.questions.ts ← 사본:  myBets: '/account/bets'   ⟵ 손으로 맞춰 둔 값
```

FE 가 주소를 바꾸면 BE 는 모른다. 컴파일도 테스트도 통과하고, **버튼을 눌러 404 를 봐야**
안다. 실제로 `-729` 가 `/me` 를 `/account` 로 바꾼 적이 있고, 그때 BE 가 함께 고쳐진 것은
사람이 기억했기 때문이다.

원래 티켓은 *"검사를 붙여 어긋나면 잡자"* 였다. 검토 끝에 **계약을 바꿔 사본 자체를 없애는**
쪽으로 틀었다. 네 안의 비교와 근거는 계획서 §2 에 있다.

## 2. 구조 — 무엇이 어디에 생겼나

### 2-1. 파일

```
packages/shared/src/
├── chatbot-links.ts        ← 신규. 대상 종류 목록(두 파트의 합의점)
└── index.ts                  재수출 한 줄 추가

be/src/modules/chatbot/
├── chatbot.questions.ts    ← 경로 상수·경로 조합 함수 삭제, kind 기반으로
├── chatbot.service.ts        호출 2곳
├── chatbot.service.spec.ts   기대값
└── dto/
    └── chatbot-answer.response.dto.ts   to → kind + id
```

### 2-2. 값이 흐르는 길

**전:** BE 가 주소를 완성해서 보냈다.

```
DB(id=58) ─▶ BE: '/events/' + 58 ─▶ { label, to: '/events/58' } ─▶ FE: navigate(to)
                  ↑ 여기에 FE 주소가 박혀 있다
```

**후:** BE 는 *"경기 상세, 58번"* 까지만 말하고 주소는 FE 가 만든다.

```
DB(id=58) ─▶ BE: { label, kind: 'eventDetail', id: '58' } ─▶ FE: ROUTE_PATHS 로 조합 ─▶ navigate
                                                                  ↑ 주소를 아는 유일한 곳
```

### 2-3. 응답 모양

```jsonc
// 전
{ "label": "두산 베어스 vs LG 트윈스", "to": "/events/58" }
{ "label": "경기 전체 보기",          "to": "/events" }

// 후
{ "label": "두산 베어스 vs LG 트윈스", "kind": "eventDetail", "id": "58" }
{ "label": "경기 전체 보기",          "kind": "events" }
```

### 2-4. 왜 종류만 shared 에 올렸나

경로 상수 전체(`ROUTE_PATHS`)를 공유 패키지로 올리는 안도 있었다. **FE 39개 파일 145곳**이
그것을 읽어서 옮기는 비용이 목적에 비해 컸다.

두 파트가 **반드시** 합의해야 하는 것은 주소가 아니라 **종류 목록**이고, 그것은 문자열 5개짜리
배열 하나다. 그것만 올렸다. 덕분에 FE 가 `switch` 로 받으면 BE 가 종류를 늘리는 순간 FE
타입체크가 깨진다 — 조용히 틀리는 대신 시끄럽게 깨진다.

## 3. 코드 — 파일별로

### 3-1. `packages/shared/src/chatbot-links.ts` (신규)

`statuses.ts` · `teams.ts` 와 같은 모양이다. `as const` 배열에서 타입을 파생한다
(TS `enum` 을 안 쓰는 이유는 `index.ts` 머리말과 `statuses.ts` 에 이미 적혀 있다 — FE 가
`erasableSyntaxOnly` 를 켜 두었다).

```ts
export const CHATBOT_LINK_KINDS = [
  'events', 'raffles', 'myBets', 'eventDetail', 'raffleDetail',
] as const;
export type ChatbotLinkKind = (typeof CHATBOT_LINK_KINDS)[number];
```

이름을 `ROUTE_PATHS` 의 키와 같게 맞췄다. **읽기 편하라고 맞춘 것이지 계약이 아니다** —
FE 가 `ROUTE_PATHS[kind]` 로 색인하면 이름이 갈리는 날 조용히 `undefined` 가 된다. 파일
주석에 그 경고를 적어 뒀다.

### 3-2. `be/.../chatbot.questions.ts`

**지운 것**

- `ROUTES` 상수 (`/events` · `/raffles` · `/account/bets`)
- `eventDetailPath(id)` · `raffleDetailPath(id)` — 주소를 조합하던 함수 둘

**바꾼 것**

```ts
export interface ChatbotLink {
  label: string;
  kind: ChatbotLinkKind;
  id?: string;   // eventDetail · raffleDetail 에만
}
```

`LIST_LINKS` 에 `as const satisfies Record<string, ChatbotLink>` 를 붙였다. `as const` 만
두면 `kind` 가 `'events'` 같은 **리터럴 타입**으로만 좁혀지고 `ChatbotLinkKind` 에 실제로
속하는지 아무도 안 본다. `satisfies` 가 그 검사를 컴파일 타임에 건다.

`toItemLinks` 의 인자가 하나 바뀌었다.

```ts
// 전: (rows, total, toPath: (id: bigint) => string, allLink)
// 후: (rows, total, kind: Extract<ChatbotLinkKind, 'eventDetail' | 'raffleDetail'>, allLink)
```

**`Extract` 로 좁힌 이유** — 항목 버튼은 상세 화면으로만 간다. 좁히지 않으면
`toItemLinks(rows, total, 'events', …)` 처럼 **id 를 실을 수 없는 종류**를 넘겨도 컴파일이
통과하고, 런타임에 `{ kind: 'events', id: '58' }` 이라는 뜻이 안 맞는 값이 나간다.

`id` 는 `String(row.id)` 로 명시 변환한다. 내부 id 는 `bigint` 인데 **JSON 에 `bigint` 가 없다.**
전에는 템플릿 문자열 안에서 암묵적으로 변환되고 있었다.

### 3-3. `be/.../chatbot.service.ts`

import 에서 경로 조합 함수 둘을 빼고, 호출 2곳을 문자열로 바꿨다. 그 외 로직은 안 건드렸다.

```ts
// 전: toItemLinks(rows, total, eventDetailPath,  LIST_LINKS.allEvents)
// 후: toItemLinks(rows, total, 'eventDetail',    LIST_LINKS.allEvents)
```

### 3-4. `be/.../dto/chatbot-answer.response.dto.ts`

`to` 를 `kind` + `id?` 로 바꿨다. `kind` 는 `@ApiProperty({ enum: CHATBOT_LINK_KINDS })` 라
**Swagger 가 상수에서 값 목록을 받아 간다** — 문서에 손으로 적으면 그것이 또 하나의 사본이 된다.

`to` 에 달려 있던 ⚠️ *"서버가 프론트 경로를 들고 있다. 라우트를 바꾸면 이 값도 함께 바꿔야
한다"* 설명을 **지웠다.** 그 문장이 더 이상 사실이 아닌 것이 이 작업의 결과다. 대신 *"모르는
값이 오면 그 버튼을 그리지 않는다"* 를 적었다 — 772 가 지켜야 할 약속이다.

### 3-5. `be/.../chatbot.service.spec.ts`

기대값 11곳을 `kind`/`id` 로 바꿨다. `'상세 경로로 붙인다'` 였던 테스트 이름 둘은
`'상세 대상으로 붙인다'` 로 고쳤다 — 경로를 더 이상 안 붙이므로 이름이 거짓이 된다.

**테스트를 새로 만들지는 않았다.** 기존 26개가 이미 링크의 모양을 전수로 보고 있어서,
`to` → `kind`/`id` 로 바꾸는 것만으로 새 계약을 그대로 검사한다.

## 4. 검증 결과

전부 실제로 돌린 것이다.

| 무엇 | 명령 | 결과 |
|---|---|---|
| 공유 패키지 빌드 | `pnpm --filter @app/shared build` | 통과 |
| 공유 패키지 테스트 | `pnpm --filter @app/shared test` | **98 passed / 7 suites** |
| 공유 패키지 린트·타입 | `pnpm --filter @app/shared lint` · `typecheck` | 통과 |
| 챗봇 단위 테스트 | `pnpm --filter be test -- chatbot` | **26 passed** |
| BE 전체 단위 테스트 | `pnpm --filter be test` | **1681 passed / 76 suites** |
| 모듈 경계 | `pnpm --filter be depcruise` | `no dependency violations (390 modules, 1657 dependencies)` |
| BE 빌드 | `pnpm --filter be build` | 통과 |
| 저장소 린트 | `pnpm lint` (1회) | 통과 |
| 저장소 타입체크 | `pnpm typecheck` (1회) | 통과 (be · fe · shared · contracts) |

### 완료 기준 ① — 경로 문자열이 사라졌다

`be/src/modules/chatbot/` 에서 `'/events` · `'/raffles` · `'/account` 를 찾고 주석 줄을 뺀
결과가 **0건**이다.

⚠️ **주석에는 1건 남아 있다.** `chatbot.questions.ts` 가 *"`-675` 때는 `to: '/events'` 처럼
FE 라우트 경로를 베껴 내려줬는데…"* 라고 **과거를 설명하는** 자리다. 코드가 아니므로 남겼다.

### 완료 기준 ③ — Swagger

서버를 띄우는 대신 **빌드 산출물의 데코레이터 메타데이터를 직접 읽었다.** Swagger 가
문서를 만들 때 쓰는 바로 그 값이다.

```
ChatbotLinkDto 속성: label, kind, id
 - label: type=String  example="경기 전체 보기"
 - kind:  type=string  enum=["events","raffles","myBets","eventDetail","raffleDetail"]  example="events"
 - id:    type=String  required=false  example="58"
```

`to` 가 없고, `kind` 가 상수에서 값 5개를 받아 갔고, `id` 가 선택 필드로 잡혔다.

## 5. 실행하지 못한 검증

- **e2e(`pnpm --filter be test:e2e`)를 돌리지 않았다.** 챗봇 e2e 스펙이 없어서(`be/test/`
  확인) 이 변경을 지나는 e2e 경로가 없다. 다른 e2e 에 영향이 없다는 것은 단위 테스트 전수와
  타입체크로 갈음했다.
- **`/api/docs` 렌더링 화면을 눈으로 보지 않았다.** 위 §4 는 메타데이터까지만 확인한 것이다.
  렌더 단계에서 틀어질 여지는 낮지만 0 은 아니다.

## 6. 아직 안 끝난 것 · 남은 위험

### 6-1. 🔴 FE 가 아직 안 바뀌었다 — develop 이 깨지는 창

**이 브랜치만 머지하면 챗봇 답변이 화면에서 오류로 떨어진다.** 짐작이 아니라 코드에서
확인된다 — `fe/src/features/chatbot/api/chatbotApi.ts` 의 `parseLink` 가 이렇게 생겼다.

```ts
if (typeof value.to !== 'string' || value.to === '') {
  throw new TypeError('답변 응답 형식이 올바르지 않습니다.')
}
```

`to` 가 안 오면 **버튼 하나가 빠지는 게 아니라 답변 전체가 오류 갈래로 간다.**

그리고 `Jenkinsfile.be.ci` 의 `shouldDeploy()` 가 develop push 에 CD 를 자동으로 걸어서
**dev 환경까지 그 상태가 나간다.**

> **그래서 733 MR 을 혼자 먼저 올려두면 안 된다.** [772](https://ssafy.atlassian.net/browse/S15P21A503-772)
> MR 을 함께 준비해서 **BE → FE 순서로 연달아** 머지한다. 확장-수축(`to` 와 `kind` 를 한동안
> 같이 내려보내기) 대신 연속 머지로 가기로 정했다 — 계획서 §7.

### 6-2. FE 문서가 잠깐 낡는다

`fe/docs/chatbot-screen-modes.md` §4-2 가 `{ label, to }` 모양을 확정한 문서다. **FE 문서라
772 에 넘겼다.** 낡아 있는 구간은 6-1 의 창과 같아서 따로 늘어나는 위험이 아니다.

### 6-3. `kind` 가 새 합의 대상이다

경로 문자열은 없앴지만 **종류 목록이 두 파트의 합의점으로 남는다.** BE 가 종류를 늘리고
FE 가 안 받으면 그 버튼이 안 그려진다.

전보다는 낫다. 전에는 **틀린 주소 → 404** 였고 잡는 곳이 없었다. 지금은 FE 가
`ChatbotLinkKind` 를 `switch` 로 받는 한 **FE 타입체크가 컴파일 타임에** 잡는다.
그 `switch` 를 실제로 그렇게 쓰는 것이 772 의 완료 기준이다.

### 6-4. 라벨 자르기는 그대로 BE 에 있다

`LABEL_MAX_LENGTH = 30` 은 안 건드렸다. 표시 예산을 서버가 쥔다는 `-676` 결정 그대로다.
이 티켓은 **주소만** 옮겼다.

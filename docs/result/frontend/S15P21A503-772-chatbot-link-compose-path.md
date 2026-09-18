# S15P21A503-772 · 챗봇 답변 링크를 대상 id로 받아 경로를 조합한다

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-772](https://ssafy.atlassian.net/browse/S15P21A503-772) |
| 브랜치 | `feature/S15P21A503-772-chatbot-link-compose-path` |
| 계획서 | [`docs/plan/frontend/S15P21A503-772-chatbot-link-compose-path.md`](../../plan/frontend/S15P21A503-772-chatbot-link-compose-path.md) |
| 짝 티켓 | [S15P21A503-733](https://ssafy.atlassian.net/browse/S15P21A503-733) (BE) · [결과 문서](../backend/S15P21A503-733-chatbot-link-by-target.md) |

**한 줄 결과** — 서버가 주는 *대상 종류 + id* 를 받아 화면이 `ROUTE_PATHS` 로 경로를 만든다.
경로를 아는 곳이 FE 한 곳으로 줄었고, **서버가 종류를 늘리면 FE 타입체크가 깨진다.**

> ⚠️ **이 브랜치는 `develop` 이 아니라 733 브랜치에서 땄다.** 이유는 §1-2.

---

## 0. 무슨 일이 있었나 — 733 과 짝이다

`-675` 이후 서버는 이동 버튼에 **프론트 경로 문자열**을 실어 보냈다(`to: '/events/58'`).
그 값은 `fe/src/app/routePaths.ts` 의 사본이라, 화면이 경로를 바꾸면 서버는 모른 채 죽은
링크를 서빙했다. 733 이 서버에서 그 사본을 없앴고(`kind` + `id` 만 보낸다), **이 티켓이
받는 쪽을 맞춘다.**

733 이 머지되는 순간 이 작업이 없으면 챗봇 답변이 통째로 오류가 된다 — 기존 파서가
`to` 가 없으면 `throw` 했다.

## 1. 구조

### 1-1. 무엇이 어디에

```
fe/src/features/chatbot/
├── lib/linkPath.ts          ← 신규. 경로를 만드는 유일한 곳
├── model/types.ts             ChatbotLink 를 판별 유니온으로
├── api/chatbotApi.ts          파서가 모르는 종류를 걸러 낸다
├── components/FixedQuestionPanel.tsx   navigate(chatbotLinkPath(link))
└── adapters/mockChatbotAdapter.ts      목업 링크 8개

fe/docs/chatbot-screen-modes.md   §4-2 정정 블록 추가 (733 이 넘긴 몫)
```

### 1-2. 브랜치를 `develop` 에서 따지 않은 이유

`git-convention` 은 `feature` 를 `develop` 에서 따라고 한다. **여기서는 불가능했다** —
이 코드가 `@app/shared` 의 `ChatbotLinkKind` 를 import 하는데, 그 타입은 733 브랜치에만
있다(`origin/develop` 에 `packages/shared/src/chatbot-links.ts` 없음을 확인했다).
`develop` 에서 따면 첫 타입체크에서 깨진다.

그래서 `refactor/S15P21A503-733-chatbot-link-by-target` 에서 땄다. **733 이 먼저 머지되면
이 MR 의 diff 는 772 것만 남는다.** 머지 순서(BE → FE)와 같은 방향이다.

### 1-3. 책임이 어떻게 갈렸나

```
서버 응답 ─▶ chatbotApi.ts (파서)          ─▶ linkPath.ts        ─▶ navigate
             "이 버튼을 쓸 수 있는가"          "어디로 가는가"
             못 쓰면 버린다                    총함수. 못 가는 경우가 없다
```

**방어를 한 곳에만 둔다.** 파서가 걸러 냈으므로 `linkPath.ts` 는 `default` 갈래가 필요 없고,
그래서 갈래가 빠지면 컴파일이 깨진다. 두 곳에 방어를 두면 어느 쪽이 참인지 알 수 없어진다.

## 2. 코드

### 2-1. `model/types.ts` — 판별 유니온

```ts
type ListLinkKind = Exclude<ChatbotLinkKind, DetailLinkKind>
type DetailLinkKind = Extract<ChatbotLinkKind, 'eventDetail' | 'raffleDetail'>

export type ChatbotLink =
  | { label: string; kind: ListLinkKind }
  | { label: string; kind: DetailLinkKind; id: string }
```

**`id?: string` 하나로 두지 않은 이유** — 그러면 상세로 가는 링크에 `id` 가 없어도 컴파일이
통과하고, 경로 조합이 런타임에야 깨진다.

🔴 **종류 목록을 손으로 적지 않는다.** `@app/shared` 의 `ChatbotLinkKind` 에서 파생하므로,
서버가 종류를 늘리면 그것이 `ListLinkKind` 로 자동으로 들어오고 §2-2 의 switch 가 갈래
하나를 잃는다. 733 결과 문서 §6-3 이 약속한 안전장치가 이 두 줄이다.

### 2-2. `lib/linkPath.ts` (신규)

```ts
export function chatbotLinkPath(link: ChatbotLink): string {
  switch (link.kind) {
    case 'events':       return ROUTE_PATHS.events
    case 'raffles':      return ROUTE_PATHS.raffles
    case 'myBets':       return ROUTE_PATHS.myBets
    case 'eventDetail':  return eventDetailPath(link.id)
    case 'raffleDetail': return raffleDetailPath(link.id)
  }
}
```

**`default` 를 두지 않는다.** 반환 타입이 `string` 이라 갈래가 빠지면 `string | undefined` 가
되어 컴파일이 깨진다. `default: return ROUTE_PATHS.home` 같은 것을 두면 종류가 늘었을 때
조용히 엉뚱한 화면으로 보내고, 알아차릴 방법이 없다.

`eventDetailPath` · `raffleDetailPath` 는 **새로 만들지 않았다** — `routePaths.ts` 에 이미
있었고 `encodeURIComponent` 까지 한다.

같은 파일에 `chatbotLinkKey` 도 뒀다. 전에는 `to` 가 목록 `key` 였는데, 같은 화면을 가리키는
버튼이 한 답변에 둘 있을 수 있어(*"경기 보러 가기"* 와 *"경기 전체 보기"* 는 둘 다 `events`)
`kind`(+`id`)에 `label` 을 함께 쓴다.

### 2-3. `api/chatbotApi.ts` — 못 쓰는 버튼을 버린다

```ts
function parseLink(value: unknown): ChatbotLink | null {
  // label 이 없다 → throw (서버가 고장 난 것이다)
  if (!isLinkKind(value.kind)) return null                       // 모르는 종류 → 버린다
  if (상세 종류 && id 없음) return null                           // 갈 곳이 없다 → 버린다
}
```

🔴 **기존 동작을 바꾼 부분이다.** `-675` 때는 이 자리가 `to === ''` 를 `throw` 했다.

throw 와 버리기를 가른 기준은 **"서버가 고장 난 것인가, 앞서간 것인가"** 다. `label` 이 없는
것은 고장이다. 반면 **모르는 종류**는 서버가 종류를 늘리고 화면이 아직 안 받은 창에서
**정상적으로 생길 수 있는 값**이다. 그것 때문에 답변 전체를 오류로 만들면 나머지 멀쩡한
버튼까지 사라진다. 기존 주석이 적어 둔 목적(*"눌러도 아무 일이 없는 버튼을 막는다"*)은
버리기로도 그대로 달성된다 — 죽은 버튼이 안 그려지는 것은 같고, 답변이 살아남는 것만 다르다.

`parseChatbotAnswer` 가 `null` 을 걷어 낸다. 남은 것이 0개여도 오류로 보지 않는다 — 기존
주석대로 빈 배열은 *"버튼을 그리지 않는다"* 로 다룬다.

### 2-4. 화면과 목업

`navigate(link.to)` → `navigate(chatbotLinkPath(link))`, `key` → `chatbotLinkKey(link)`.
목업 링크 8개도 새 모양으로 바꿨다 — 목업은 **같은 파서를 거치므로** 모양이 틀리면 목업
시나리오에서 바로 드러난다.

### 2-5. `fe/docs/chatbot-screen-modes.md`

이 문서는 *"본문은 원문 보존 규칙 때문에 고치지 않는다"* 로 정정을 블록으로 쌓는다. 같은
방식으로 `-733`·`-772` 정정 블록을 덧붙였다 — `-676` 블록의 `to` 도 이제 옛것이라는 것까지.

## 3. 검증 결과

| 무엇 | 명령 | 결과 |
|---|---|---|
| 타입 | `pnpm --filter fe typecheck` | 통과 |
| 린트 | `pnpm --filter fe lint` (oxlint) | 통과 |
| 빌드 | `pnpm fe:build` | 통과 · 677 KB · 번들에 `chatbot/questions`·`eventDetail`·`raffleDetail` 있음 |
| **종류가 늘면 깨지는가** | shared 에 가짜 종류 일시 추가 | `linkPath.ts(21,53): error TS2366` 으로 정확히 지목하며 실패. 되돌리고 재통과 |
| 수동 확인 | 로컬 BE+FE | **사용자가 수행**해 완료 (아래 ⚠️) |

⚠️ **수동 확인은 사용자가 했고 나는 화면을 직접 보지 않았다.** 확인용 데이터는 내가
`be/prisma/seed.ts` 에 임시로 넣었다 — 열린 경기 6건 · 응모 6건으로 맞춰 *"버튼 6개"*
(항목 5 + 전체 보기) 장면이 나오게 했고, 양쪽 마지막 항목은 제목이 30자를 넘겨 `…` 절단을
볼 수 있게 했다. 챗봇이 쓰는 조건 그대로 DB 를 조회해 `열린 경기 6 / 응모 가능 6` 을 확인했다.
**그 시드는 이 MR 에 포함하지 않는다** (§4-3).

### 3-1. 🔴 검증 도중 발견 — `pnpm fe:build` 가 한동안 죽은 번들을 만들고 있었다

처음 빌드가 284 KB 로 나와 파 보니 **앱 코드가 통째로 빠진 번들**이었다. 소스맵의 `sources`
에 `App.tsx` · `main.tsx` · `routes.tsx` 가 하나도 없었다(src 모듈 39개뿐). 내 변경 5개
파일을 고쳐도 **번들 해시가 바뀌지 않았다** — 챗봇 트리가 아예 그래프에 없었다.

**원인은 코드가 아니라 로컬 `fe/.env` 였다.** 소스가 읽는 `VITE_EVENT_COMMENTS_ADAPTER`
(최근 develop 머지로 들어온 키)가 그 파일에 없었다. 키가 없으면 어댑터 선택자의 `throw` 가
상수로 접히고 rollup 이 그 아래 트리를 전부 지운다 — **빌드는 성공하고 경고도 없다.**
키를 넣자 677 KB 가 되고 챗봇 코드가 들어왔다.

⚠️ **`infra/jenkins/run-ci.sh` 의 `/api/v1` 가드가 이 죽은 번들을 통과시킨다.** 살아남은
api 모듈에 그 문자열이 남기 때문이다. `-633` 이 바로 이 사고를 막으려고 넣은 가드인데
같은 사고의 다른 모양을 못 잡는다. **별도 티켓감이다** (§4-2).

## 4. 아직 안 끝난 것 · 남은 위험

### 4-1. 🔴 733 과 연달아 머지해야 한다

이 MR 만 머지하면 **화면이 `kind` 를 기대하는데 서버는 `to` 를 준다** — 모든 버튼이
`isLinkKind` 검사에서 걸러져 **버튼이 하나도 안 그려진다**(답변 문장은 나온다).
반대로 733 만 머지하면 답변이 통째로 오류가 된다.

**733 → 772 순서로, 리뷰를 길게 끌지 말고 연달아 머지한다.** `Jenkinsfile.be.ci` 의
`shouldDeploy()` 가 develop push 에 CD 를 자동으로 걸어서 dev 환경까지 그 상태가 나간다.

### 4-2. CI 가드 구멍 (티켓 없음)

§3-1 의 문제. `/api/v1` 문자열 검사로는 부족하고, 소스맵의 `sources` 에 `App.tsx` 가 있는지
보는 쪽이 확실하다. 이 MR 의 범위가 아니라 고치지 않았다.

### 4-3. 임시 시드는 커밋하지 않는다

`be/prisma/seed.ts` 에 `⛔ 임시: S15P21A503-772 수동 확인용` 블록 둘을 넣어 두었다.
**이 MR 에 포함하지 않는다.** 지울 때는 그 블록을 지우고 `pnpm --filter be seed` 를 다시
돌린다. `fe/.env` 에 추가한 키도 gitignore 라 커밋에 들어가지 않는다.

### 4-4. FE 에는 자동 테스트가 없다

`fe` 에 테스트 러너가 없어서(`fe/AGENTS.md` 가 임의 도입을 금한다) 파서의 "버리기" 동작을
자동으로 고정해 두지 못했다. 지금 그것을 지키는 것은 타입과 수동 확인뿐이다.

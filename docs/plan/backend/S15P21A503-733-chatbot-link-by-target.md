# S15P21A503-733 · 챗봇 답변 링크를 프론트 경로 대신 대상 id로 내려준다

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-733](https://ssafy.atlassian.net/browse/S15P21A503-733) |
| 제목 | [BE] 챗봇 답변 링크를 프론트 경로 대신 대상 id로 내려준다 |
| 브랜치 | `refactor/S15P21A503-733-chatbot-link-by-target` (`develop` 기준) |
| 담당 | 조은진 |
| 상위 에픽 | [S15P21A503-93](https://ssafy.atlassian.net/browse/S15P21A503-93) · [DEV] 1.3 사용자가 한 배팅을 선택하여, 배팅에 대한 상세 정보를 확인한다. |
| 짝 티켓 | [S15P21A503-772](https://ssafy.atlassian.net/browse/S15P21A503-772) · [FE] 챗봇 답변 링크를 대상 id로 받아 경로를 조합한다 (`relates to`) |
| 관련 | [S15P21A503-675](https://ssafy.atlassian.net/browse/S15P21A503-675) (링크를 만든 티켓) · [S15P21A503-729](https://ssafy.atlassian.net/browse/S15P21A503-729) (`/me` → `/account`) |

**완료 기준**

1. `chatbot.questions.ts` 에서 프론트 경로 문자열이 사라진다
2. 대상 종류 유니온이 `@app/shared` 에 있고 BE·FE 가 같은 것을 본다
3. Swagger 응답 예시가 새 모양과 같다
4. 검사를 붙이는 원안 대신 이 방식을 고른 근거를 문서에 남긴다

---

## 1. 왜 이 작업이 필요한가

챗봇 답변의 이동 버튼은 `{ label, to }` 로 나가고, `to` 는 **FE 라우트 경로 문자열의 사본**이다.
정본은 `fe/src/app/routePaths.ts`, 사본은 `be/src/modules/chatbot/chatbot.questions.ts` 다.

FE 가 경로를 바꾸면 BE 는 모른다. 빌드도 타입체크도 통과한다. **버튼을 눌러 404 를 봐야**
안다. 가설이 아니다 — `-729` 가 `/me` 를 `/account` 로 바꾼 전례가 있고, 그때 BE 가 함께
고쳐진 것은 사람이 기억했기 때문이다.

지금 이것을 지키는 수단은 주석뿐이다. `chatbot.questions.ts` 도, `chatbot-answer.response.dto.ts`
Swagger 설명도, FE `model/types.ts` 도 전부 🔴·⚠️ 로 *"어긋날 수 있다"* 를 적어 두었다.
**셋 다 사실을 적었을 뿐 아무것도 강제하지 않는다.**

## 2. 왜 검사가 아니라 계약 변경인가 — 원안 폐기 기록

> 완료 기준 ④ 가 요구하는 근거다.

티켓의 원래 제목은 *"챗봇 답변 링크가 프론트 라우트에 실재하는지 **검사한다**"* 였다.
`be/src/modules/readme-routes.spec.ts`(`-465`)가 쓰는 방식 — BE 테스트가 `node:fs` 로 FE 소스를
읽어 대조하는 것 — 을 그대로 적용하는 안이었다. 세 안을 놓고 비교한 끝에 **버렸다.**

| 안 | 내용 | 판단 |
|---|---|---|
| A · 검사 추가 | BE 테스트가 `routePaths.ts` 를 fs 로 읽어 대조 | ❌ **중복을 영구히 떠안고 파수꾼을 하나 더 키운다.** 정규식 파서 30줄이 생기고, 테스트가 `fe/` 위치에 물리적으로 의존한다 |
| B · `ROUTE_PATHS` 를 `@app/shared` 로 | 경로 상수 자체를 공유 패키지로 | ❌ **FE 39개 파일 145곳**이 `ROUTE_PATHS` 를 읽는다. BE 티켓이 FE 전역을 갈아엎는다 |
| C · FE 테스트가 BE 사본 검사 | 정본을 가진 쪽이 지킨다 | ❌ **FE 에 테스트 러너가 없다.** `fe/package.json` 에 `test` 스크립트가 없고 spec 파일이 0개다. vitest 도입이 선행돼야 한다 |
| **D · 계약을 바꿔 사본을 없앤다** | BE 는 대상 종류 + id 만, 경로 조합은 FE | ✅ **채택** |

D 를 고른 이유는 하나다. **A·B·C 는 전부 "어긋난 것을 잡는" 안이고, D 는 "어긋날 것이 없게"
만든다.** BE 가 FE 경로를 아예 모르면 대조할 대상 자체가 없다. 루트 `CLAUDE.md` §2-2
(문제를 푸는 최소한의 코드)의 방향이다.

비용도 재 보니 D 가 싸다. `to` 를 **소비하는** FE 파일은 4개뿐이다 — B안의 145곳과 다르다.

| FE 파일 | 하는 일 |
|---|---|
| `model/types.ts` | `ChatbotLink` 타입 |
| `api/chatbotApi.ts` | `parseLink` 검증 |
| `components/FixedQuestionPanel.tsx` | `navigate(to)` |
| `adapters/mockChatbotAdapter.ts` | 목업 값 8개 |

### D 가 남기는 것 — 새 합의 대상

경로 문자열은 사라지지만 **대상 종류(`kind`) 유니온이 두 쪽의 새 합의 대상**이 된다.
BE 가 `kind` 를 늘리고 FE 가 안 받으면 그 버튼이 안 그려진다.

여기서 B안이 **싸게** 돌아온다. `ROUTE_PATHS` 전체는 145곳이 읽어서 못 올렸지만,
**`kind` 유니온은 5개짜리 문자열 배열 하나**다. `@app/shared` 에 올리면 FE 가 exhaustive
switch 로 받게 되고, BE 가 늘리는 순간 FE typecheck 가 깨진다. 좋은 쪽의 깨짐이다.

실패 모드를 비교하면 D 가 낫다.

| | 어긋났을 때 | 누가 잡나 |
|---|---|---|
| 지금 | 틀린 경로 → **404** | 아무도. 눌러봐야 안다 |
| A안 | 틀린 경로 → 404 | CI 테스트 |
| **D안** | 모르는 `kind` → **버튼을 안 그림** | FE typecheck (shared 유니온) |

## 3. 현재 상태

### 3-1. BE 가 들고 있는 경로 (전부 `chatbot.questions.ts` 안)

값이 새는 곳이 없다는 것을 확인했다 — `chatbot.service.ts` 는 `LIST_LINKS` 와 두 헬퍼만 쓰고
경로 문자열을 직접 쓰지 않는다.

| 출처 | 값 | 바뀔 `kind` |
|---|---|---|
| `ROUTES.events` | `/events` | `events` |
| `ROUTES.raffles` | `/raffles` | `raffles` |
| `ROUTES.myBets` | `/account/bets` | `myBets` |
| `eventDetailPath(id)` | `/events/<id>` | `eventDetail` + `id` |
| `raffleDetailPath(id)` | `/raffles/<id>` | `raffleDetail` + `id` |

`LIST_LINKS` 5개(`events`·`allEvents`·`raffles`·`allRaffles`·`myBets`)는 전부 위 세 상수를 가리킨다.

### 3-2. FE 가 이미 갖고 있는 것

`routePaths.ts` 에 `eventDetailPath(id: string)` · `raffleDetailPath(id: string)` 가 **이미 있다.**
`encodeURIComponent` 까지 들어 있다. 772 는 조합 함수를 새로 만드는 것이 아니라 **있는 것을
부르기만 하면 된다.**

## 4. 무엇을 할 것인가

### 4-1. 계약 모양 — 평평한 `{ label, kind, id? }`

```jsonc
// 목록 버튼
{ "label": "경기 전체 보기", "kind": "events" }
// 항목 버튼
{ "label": "두산 베어스 vs LG 트윈스", "kind": "eventDetail", "id": "58" }
```

**중첩 판별 유니온(`target: { kind, id }`)이 아니라 평평하게 간다.** NestJS 의 Swagger·
class-validator 가 중첩 판별 유니온을 잘 못 그린다 — `oneOf` 를 손으로 적어 줘야 하고 그게
또 하나의 사본이 된다. 평평하면 `@ApiProperty({ enum })` 하나로 끝난다.

**`id` 는 문자열이다.** BE 내부는 `bigint` 지만 JSON 에 `bigint` 가 없다. 지금도 템플릿
문자열로 암묵 변환되고 있었고, 이제 `String(row.id)` 로 명시한다.

**`kind` 이름을 `ROUTE_PATHS` 의 키와 같게 맞춘다** (`events`·`raffles`·`myBets`·`eventDetail`·
`raffleDetail`). 계약상 요구는 아니고 772 의 switch 를 읽기 쉽게 하려는 것이다 — 이름이 같다고
FE 가 `ROUTE_PATHS[kind]` 로 색인하면 안 된다. **switch 를 쓴다**(빠진 갈래를 컴파일러가 잡게).

### 4-2. 새 파일 · `packages/shared/src/chatbot-links.ts`

`statuses.ts` · `teams.ts` 와 같은 모양(const 배열 + 파생 타입)을 따른다.

```ts
export const CHATBOT_LINK_KINDS = [
  'events', 'raffles', 'myBets', 'eventDetail', 'raffleDetail',
] as const;

export type ChatbotLinkKind = (typeof CHATBOT_LINK_KINDS)[number];
```

`src/index.ts` 에 재수출한다. **상대 경로에 `.js` 를 붙인다** — 그 파일 머리말이 ESM 산출물
때문이라고 적어 두었다.

### 4-3. 고치는 파일

| 파일 | 무엇을 |
|---|---|
| `be/src/modules/chatbot/chatbot.questions.ts` | `ROUTES` 상수와 `eventDetailPath`·`raffleDetailPath` **삭제**. `ChatbotLink` 를 `{ label; kind; id? }` 로. `LIST_LINKS` 를 `kind` 기반으로. `toItemLinks` 의 `toPath: (id) => string` 인자를 `kind: ChatbotLinkKind` 로 바꾸고 `id: String(row.id)` 를 싣는다 |
| `be/src/modules/chatbot/chatbot.service.ts` | import 에서 두 헬퍼 제거. 호출 2곳(`eventDetailPath` → `'eventDetail'`, `raffleDetailPath` → `'raffleDetail'`) |
| `be/src/modules/chatbot/dto/chatbot-answer.response.dto.ts` | `to` → `kind`(+`@ApiProperty({ enum: CHATBOT_LINK_KINDS })`) · `id?`. **`to` 에 붙어 있던 ⚠️ "서버가 프론트 경로를 들고 있다" 설명은 지운다** — 더 이상 사실이 아닌 것이 이 작업의 결과다 |
| `be/src/modules/chatbot/chatbot.service.spec.ts` | `to:` 기대값 10곳을 `kind`/`id` 로 |

챗봇 e2e 스펙은 없다(`be/test/` 확인). 단위 스펙만 고치면 된다.

## 5. 검증

| 단계 | 확인 방법 |
|---|---|
| **경로 문자열이 실제로 사라졌다** (완료 기준 ①) | `grep -rn "'/events'\|'/raffles'\|'/account" be/src/modules/chatbot/` → **0건** |
| 답변 모양이 맞다 | `pnpm --filter be test -- chatbot` → 통과 |
| shared 가 성립한다 (완료 기준 ②) | `pnpm --filter @app/shared build` · `lint` · `typecheck` · `test` |
| 모듈 경계 | `pnpm --filter be depcruise` |
| Swagger 예시 (완료 기준 ③) | 로컬 기동 후 `/api/docs` 의 `ChatbotLinkDto` 가 `kind` enum 5개 + `id?` 로 그려지는지 눈으로 |
| MR 직전 | `pnpm lint` · `pnpm typecheck` **각각 1회** |

## 6. 하지 않을 것

- **A안(검사 스펙)을 만들지 않는다.** §2 에서 폐기했다. `readme-routes.spec.ts` 도 건드리지 않는다
- **`ROUTE_PATHS` 를 `@app/shared` 로 옮기지 않는다.** 올리는 것은 `kind` 유니온뿐이다
- **FE 파일을 고치지 않는다.** 4개 파일 전부 772 의 몫이다
- **`fe/docs/chatbot-screen-modes.md` 를 고치지 않는다.** §4-2 가 `{ label, to }` 모양을 확정한
  문서라 갱신이 필요하지만 **FE 문서라 772 에 넘긴다.** BE 머지 시점부터 FE 머지 전까지 그
  문서가 잠깐 낡는데, 코드가 깨져 있는 창과 같은 창이라 따로 늘어나는 위험이 아니다
- **라벨 30자 자르기를 FE 로 옮기지 않는다.** 표시 예산은 서버가 쥔다는 기존 결정(`-676`)
  그대로다. 이 티켓은 **경로만** 옮긴다
- **질문·답변 문구, 버튼 개수, `ITEM_LINK_LIMIT` 을 바꾸지 않는다**
- **`to` 를 남겨 두지 않는다** (§7 결정)

## 7. 결정 사항

### 머지 순서 — BE 먼저, FE 바로 뒤 (연속 머지)

`to` 를 지우고 `kind` 로 바꾸는 **깨는 변경**이라, 733 이 머지된 뒤 772 가 머지되기 전까지
develop 의 챗봇 버튼이 죽는다. `Jenkinsfile.be.ci` 의 `shouldDeploy()` 가 develop push 에 CD 를
걸어서 dev 환경에도 그 상태가 나간다.

**확장-수축(`to` 와 `kind` 를 한동안 같이 내려보내기) 대신 연속 머지로 간다** — 사용자 결정.
단계가 줄고 죽은 필드가 안 남는다. 두 티켓 담당자가 같은 사람이라 창이 짧다.

> ⚠️ **733 MR 은 772 MR 이 준비된 뒤에 올린다.** 먼저 올려 두고 리뷰를 기다리면 창이 길어진다.

### `blocks` 가 아니라 `relates to`

772 는 `mockChatbotAdapter.ts` 를 새 모양으로 바꿔 BE 없이 진행할 수 있다. 컨벤션의 blocks
판별 테스트("한 줄도 못 나가는가")에 걸리지 않는다.

## 8. 열린 질문

없다. 계약 모양·`kind` 이름·머지 순서가 §4·§7 에서 정해졌다.

# S15P21A503-740 — 챗봇 고정 질문에서 이용 안내 둘 제거 (계획서)

| | |
|---|---|
| 티켓 | [S15P21A503-740](https://ssafy.atlassian.net/browse/S15P21A503-740) `[BE] 챗봇 고정 질문에서 이용 안내 둘 제거` |
| 상위 에픽 | [S15P21A503-93](https://ssafy.atlassian.net/browse/S15P21A503-93) `[DEV] 1.3 사용자가 한 배팅을 선택하여, 배팅에 대한 상세 정보를 확인한다.` |
| 브랜치 | `feature/S15P21A503-740-drop-guide-questions` — `origin/develop`(`743d6ce8`)에서 따고 갇혀 있던 문서 커밋을 **cherry-pick 했다** (§3-4) |
| 담당 | 조은진 (BE) · Medium · 라벨 `BE` · 보고자 조은진 |
| 상태 | `진행 중` (2026-09-17 착수와 함께 옮김) |
| 근거 문서 | [`fe/docs/chatbot-screen-modes.md`](../../../fe/docs/chatbot-screen-modes.md) §4-1 · §4-2 |
| 관련 | [`-675`](S15P21A503-675-chatbot-questions-api.md) (안내형 둘을 만든 티켓) · [`-676`](S15P21A503-676-chatbot-live-data-answers.md) (데이터형 셋) · [`-680`](../frontend/S15P21A503-680-chatbot-detail-character.md) (상세 예시 질문에서 둘을 뺀 티켓) · [`-681`](../frontend/S15P21A503-681-chatbot-question-panel.md) (이 티켓을 분리시킨 작업) |

> 📌 **착수 전에 미리 쓴 계획서다.** 원래는 브랜치도 티켓 상태도 건드리지 않은 상태로 썼고,
> 확인을 받은 뒤 착수하면서 🔄 표시를 단 줄들(머리말 · §1-3 · §3-4 · §6-1)을 갱신했다.

**완료 기준** (티켓 본문 그대로)

| | 완료 기준 | 이번 MR |
|---|---|---|
| 1 | `GET /api/v1/chatbot/questions` 가 질문 셋만 준다 | ✅ |
| 2 | 안내형 질문 둘과 그에 딸린 스펙 케이스가 정리된다 (쓰이지 않게 된 `static` 갈래 포함) | ✅ |
| 3 | FE 목업 씨앗(`mockChatbotAdapter`)과 문서(Swagger 설명 · `chatbot-screen-modes.md` 처리 현황)가 실제 응답과 맞는다 | ✅ |

> ➕ **2026-09-17 · 담당자가 범위를 넓혔다.** *"이거 하는 김에 고정 챗봇 + AI 챗봇 관련 서술도
> 싹 훑어보고 고칠 거 고치자. 챗봇 기능은 이제 어느 정도 끝났다 — 링크 정본 잡는 것만 남았다."*
> 훑은 결과와 이번 MR 에 넣을 것은 **§3-3** 에 있다. **지금 틀린 서술은 없었고**, 고칠 것은
> 이번 변경이 낡게 만드는 세 줄뿐이다.

---

## 1. 왜 이 작업이 필요한가

### 1-1. 질문 목록이 BE 상수라 FE 가 지울 수 없다

목록은 [`chatbot.questions.ts`](../../../be/src/modules/chatbot/chatbot.questions.ts) 의
`CHATBOT_QUESTIONS` 배열 하나에서 나온다. 화면은 받은 순서대로 그리기만 한다
(근거 문서 §4-2 — *"질문을 FE 에 하드코딩하지 않는다"*). **그래서 FE 티켓(`-681`)에서는
손댈 것이 없어 이 티켓으로 갈라졌다.**

### 1-2. 지우면 무엇이 사라지는지 — 확인한 사실

티켓 본문이 *"지우면 서비스에서 충전·마일리지 안내가 사라진다는 것을 알고 지운다"* 라고
못 박았다. 실제로 확인한 범위는 이렇다.

| | 사라지는 것 | 남는 것 |
|---|---|---|
| 충전 | *"포인트는 충전 화면에서 채울 수 있어요…"* 문장 | **진입 경로는 남는다** — `AppHeader` 에 `/charge` 버튼이 상시로 있다 ([`AppHeader.tsx:125`](../../../fe/src/app/components/AppHeader.tsx#L125)) |
| 마일리지 | *"응모 이벤트 참여에 쓸 수 있어요. 포인트와 달리 인출은 되지 않아요"* 문장 | 잔액 표시는 헤더에 남는다. **그러나 *"어디에 쓰는지 · 인출이 안 된다"* 를 말해 주는 자리는 서비스에 남지 않는다** |

`-680` 이 경기 상세 예시 질문(`copy.ts` 의 `EXAMPLE_QUESTIONS`)에서 이미 둘을 뺐으므로,
**이 티켓 뒤에는 챗봇 어느 화면에서도 이용 안내가 나오지 않는다.**

### 1-3. 왜 지우기로 했나 — 담당자 결정 (2026-09-17)

> *"저 두 개의 질문은 **처음 사용하는 사용자용**인데, 그러면 이 서비스를 많이 사용해 본
> 사용자한테는 쓸모없을 거라고 생각했다."*

고정 질문 패널은 **다섯 자리짜리 한 벌**이고 사용자가 고를 수 없다. 그 자리를 신규 사용자용
안내가 둘 차지하면, 재방문자에게는 **누를 이유가 없는 버튼이 40%** 다. 남는 셋은 누구에게나
그 시점의 자기 상태를 돌려준다(내 베팅 · 열린 경기 · 응모 가능).

> ⚠️ **반대 방향도 성립한다 — 남은 위험으로 적어 둔다.** 시연 자리의 방문자는 대부분
> **처음 보는 사람**이라, 실제로 마주치는 사용자 구성이 "숙련자 위주" 가 아닐 수 있다.
> 중간 안(순서를 뒤로 밀기 · 베팅 이력 0건인 사용자에게만 노출)도 있었지만 **둘 다 지금보다
> 코드가 늘어난다.** 담당자가 위 근거로 제거를 선택했고, 이 계획서는 그대로 따른다.

---

## 2. 지금 상태

```text
be/src/modules/chatbot/
├── chatbot.questions.ts       ← 질문 5개 상수 · static|data 두 갈래 타입 · ROUTES
├── chatbot.service.ts         ← static 분기 + 데이터형 답변 생성기 셋
├── chatbot.service.spec.ts    ← 453줄. 안내형 회귀 케이스 2개 · 순서 케이스 1개
├── chatbot.controller.ts      ← Swagger 설명 2곳이 "다섯" · "안내형" 을 적고 있다
└── dto/                       ← example 값 2곳이 'charge-howto'
fe/src/features/chatbot/adapters/mockChatbotAdapter.ts   ← 씨앗이 질문 5개 · 답변 5개
fe/docs/chatbot-screen-modes.md                          ← 처리 현황 표가 "목록은 이제 다섯"
```

**타입이 두 갈래로 갈라져 있다** (`-676` 이 가른 것).

| 갈래 | 질문 | 답변 |
|---|---|---|
| `static` | `charge-howto` · `mileage-usage` | 상수 문장 + 링크 |
| `data` | `my-bets` · `open-events` · `open-raffles` | 요청 시점에 DB 로 만든다 |

**이번에 지우는 둘이 `static` 갈래의 전부다.** 지우면 갈래가 하나만 남는다.

---

## 3. 무엇을 할 것인가

### 3-1. 질문 타입을 하나로 되돌린다

**지금 질문 타입은 "둘 중 하나" 로 갈라져 있다.**

```ts
type ChatbotQuestion =
  | { kind: 'static'; id: string;         label: string; answer: string; links: ChatbotLink[] }  // 충전 · 마일리지
  | { kind: 'data';   id: DataQuestionId; label: string }                                        // 내 베팅 · 열린 경기 · 응모
```

`kind` 는 **"이 질문이 어느 종류냐" 를 적어 둔 표딱지**다. 서비스가 그걸 보고 갈라진다 —
`kind === 'static'` 이면 상수 문장을 그대로 주고, 아니면 DB 를 조회한다.

**이번에 지우는 둘이 `static` 종류의 전부다.** 그러면 종류가 하나뿐인데 표딱지는 남는다 —
모든 질문에 `kind: 'data'` 가 적혀 있고, 서비스는 **절대 참이 되지 않는 `if`** 를 계속 들고
있게 된다. 읽는 사람은 "`static` 도 있나 보다" 하고 **없는 갈래를 찾는다.**

그래서 표딱지와 갈림길을 같이 걷어내고 원래 모양으로 되돌린다.

```ts
interface ChatbotQuestion { id: DataQuestionId; label: string }
```

| 안 | 내용 | 판단 |
|---|---|---|
| **가** | 위처럼 되돌린다. `kind` · `ChatbotQuestionBase` · 서비스의 `static` 분기까지 지운다 | **✅ 채택** |
| 나 | 유니온 모양은 두고 `static` 변형만 비운다 | ✖ 값이 하나뿐인 판별자가 남는다 |

**가를 고른 이유**: `-676` 이 이 유니온을 만들면서 *"변형이 하나일 때 분기 구조를 먼저 만드는
것은 루트 `CLAUDE.md` §2-2 가 금지하는 예상 기반 추상화라서다 — 둘이 된 지금 가른다"* 라고
적어 두었다. 다시 하나가 됐으니 같은 기준으로 합친다. 티켓 완료 기준 2도 *"쓰이지 않게 된
`static` 갈래 포함"* 이라고 명시했다.

### 3-2. 파일별 변경

| 파일 | 무엇을 |
|---|---|
| [`be/.../chatbot.questions.ts`](../../../be/src/modules/chatbot/chatbot.questions.ts) | 질문 2개 삭제 · 유니온 → 단일 타입(§3-1) · **`ROUTES.charge` 삭제**(유일한 사용처가 `charge-howto` 였다) · 낡아지는 주석 3곳(파일 머리말 *"질문이 다섯 줄"* · `ITEM_LINK_LIMIT` 의 *"패널 자체가 버튼 5개짜리"* · `CHATBOT_QUESTIONS` 위 *"안내형 둘이 앞에 온다"*) |
| [`be/.../chatbot.service.ts`](../../../be/src/modules/chatbot/chatbot.service.ts) | `getAnswer` 의 `if (question.kind === 'static')` 분기 삭제. **`undefined` 좁히기 분기는 남긴다** — `find` 의 반환 때문에 문법이 요구하는 것이라 성격이 다르다 |
| [`be/.../chatbot.service.spec.ts`](../../../be/src/modules/chatbot/chatbot.service.spec.ts) | `describe('getAnswer — 안내형 (회귀)')` 의 케이스 2개 삭제. **그 안의 *"모든 질문이 빈 답변과 빈 버튼 없이 채워져 있다"* 는 살려서 옮긴다**(데이터형에도 유효한 계약이다). 순서 케이스를 셋으로 고치고, 파일 머리말의 *"질문 다섯이 순서대로"* 를 함께 고친다 |
| [`be/.../chatbot.controller.ts`](../../../be/src/modules/chatbot/chatbot.controller.ts) | Swagger 설명 2곳 — 목록의 *"지금은 다섯이다 — 안내형 둘과 실데이터 셋"*, 답변의 *"안내형 질문은 1개지만"* |
| [`be/.../dto/chatbot-questions.response.dto.ts`](../../../be/src/modules/chatbot/dto/chatbot-questions.response.dto.ts) | `example` 둘(`'charge-howto'` · `'포인트 어떻게 충전해?'`) → 남는 질문의 값 · *"지금은 안내형 둘뿐이고 `-676` 이 …더한다"* 설명 현행화 |
| [`be/.../dto/question-id.param.dto.ts`](../../../be/src/modules/chatbot/dto/question-id.param.dto.ts) | `example: 'charge-howto'` → `'my-bets'` (`enum` 은 상수에서 파생되므로 자동으로 셋이 된다) |
| [`be/.../dto/chatbot-answer.response.dto.ts`](../../../be/src/modules/chatbot/dto/chatbot-answer.response.dto.ts) | *"안내형 질문은 1개지만"* 을 데이터형 기준으로 다시 쓴다 · **`ChatbotLinkDto` 의 `example` 둘(`'충전하러 가기'` · `'/charge'`)** 을 남는 답변의 값으로 바꾼다 |
| [`fe/.../mockChatbotAdapter.ts`](../../../fe/src/features/chatbot/adapters/mockChatbotAdapter.ts) | `QUESTIONS` 씨앗에서 2줄, `ANSWERS` 에서 2개 삭제 · 시나리오 표의 *"질문 다섯"* · *"안내형 둘은 글자까지 같다"* 주석 정리 |
| [`fe/docs/chatbot-screen-modes.md`](../../../fe/docs/chatbot-screen-modes.md) | **처리 현황 표에 `-740` 줄을 더한다** · *"`-676` 이 머지되어 목록은 이제 다섯이다"* → 셋. **§4-1 · §4-2 본문은 건드리지 않는다** — 그 문서가 스스로 정한 원문 보존 규칙이다 |

**FE 코드에서 값이 바뀌는 것은 목업 씨앗 한 파일뿐이다.** `FixedQuestionPanel` ·
`useFixedQuestions` 는 질문 개수를 가정하지 않아 동작은 그대로다 — 다만 **주석 한 곳**이
낡는다(§3-3 표).

### 3-3. 챗봇 서술 전수 훑기 (2026-09-17 · 담당자 요청으로 범위에 추가)

*"고정 챗봇 + AI 챗봇 관련 서술을 싹 훑어보고 고칠 것을 고치자"* 에 따라 **살아 있는 서술**
— 코드 주석 · Swagger 설명 · 유지되는 문서 — 을 전수로 봤다. `docs/plan` · `docs/result` 는
**그 시점의 기록이라 훑기 대상이 아니다**(고치면 그때의 판단이 지워진다. `-682` 결과 문서가
🔄 주석만 덧댄 것과 같은 규칙).

#### (1) 지금 틀린 서술 — **없다**

| 훑은 곳 | 판정 |
|---|---|
| `fe/src/features/chatbot/**` (12파일) · `fe/src/features/game-info/**` | `-674` · `-681` · `-683` · `-731` 이 전부 반영돼 있다 |
| `be/.../betting-events/betting-event-ai.{controller,service}.ts` · `dto/ai-question.request.dto.ts` | `sessionId` 400 · 서버가 키를 만드는 것까지 현행 |
| `be/src/clients/ai/adapters/http-ai.adapter.ts` | `-719` 의 `game_id` 전송이 주석까지 반영됨 |
| [`docs/ai_api_contract.md`](../../../docs/ai_api_contract.md) §2-2 · §4 | 요청 본문 `{ question }` · 400 규칙 현행 |
| [`fe/docs/api/ai-questions-global-endpoint.md`](../../../fe/docs/api/ai-questions-global-endpoint.md) | 철회(`-683`) · 세션 키(`-674`) · `{id}` 근거 무효(`-719`)가 머리말과 §3 에 모두 붙어 있다 |
| [`be/src/modules/README.md`](../../../be/src/modules/README.md) §5 | 개수를 적지 않아 이번 변경과 무관하다 |
| `fe/.env.example` · `docs/design_priority.md` · `README.md` · `fe/AGENTS.md` | 챗봇 서술 없음 또는 현행 |

**남은 부채는 `-733`(링크 경로 정본 검사) 하나뿐이고 이미 티켓이 있다.**
`chatbot.questions.ts` 머리말과 `fe/.../model/types.ts:46` 이 그 자리를 가리키고 있다 —
**이번에 건드리지 않는다.**

#### (2) 이번 변경이 **낡게 만드는** 서술 — 같은 MR 에서 고친다

| 파일 | 지금 뭐라고 적혀 있나 |
|---|---|
| [`docs/ARCHITECTURE.md:199`](../../../docs/ARCHITECTURE.md#L199) | *"개수를 가정하지 않는다(**지금은 다섯**)"* |
| [`docs/ARCHITECTURE.md:200`](../../../docs/ARCHITECTURE.md#L200) | *"**안내형은 1개**지만 열린 경기·응모는 최대 6개"* |
| [`fe/.../useFixedQuestions.ts:61`](../../../fe/src/features/chatbot/hooks/useFixedQuestions.ts#L61) | 답변을 자기 상태에 둔 이유를 *"**충전 방법**을 물어봤는데 경기 하나 들렀다 오니 답이 없어졌다"* 로 들고 있다. **결정은 그대로 유효하다**(남는 셋도 특정 경기에 묶인 답이 아니다) — **예시 문장만** 남는 질문으로 바꾼다 |

> 🔴 **이 셋은 별도 티켓으로 빼지 않는다.** 내 변경이 거짓으로 만드는 문장이라 같은 MR 에서
> 고치는 것이 맞다. (2)에 없는 것은 건드리지 않는다.

### 3-4. `-681` 문서 — 로컬에만 있는 정정을 함께 올린다

**`-681` MR 이 이미 머지된 뒤에 문서 정정 커밋이 하나 생겼고, 그게 원격에 못 올라갔다.**

```text
origin/develop  ──────●  (-681 머지 완료)
                       \
로컬 -681 브랜치         ●  3b3f5ec0  docs: [S15P21A503-681] 티켓 정보 반영과 검증 데이터 정리 기록
                           ← 올릴 MR 이 없어 여기 갇혀 있다
```

`3b3f5ec0` 이 담고 있는 것 (계획서 · 결과 문서 2파일, +32/-11):

| 무엇 | 내용 |
|---|---|
| 머리말 | 커넥터 장애로 비워 둔 **에픽 `-521` · Medium · SP 5 · 상태** 를 채웠다 |
| 계획서 §6-0 · 결과 §5-5 | *"티켓을 읽지 못했다"* → **읽고 대조한 결과**로 바꾸고 닫았다. `-740` 발행 사실도 적었다 |
| 결과 §5-7 | 로컬 검증용 주입 데이터를 id 대조로 지운 결과 (`OPEN` 2건이 남아 보이는 이유까지) |

**이 커밋을 `-740` MR 에 실어 보낸다.**

> 🔄 **착수 시점에 방법이 바뀌었다** — 브랜치를 따려던 순간 작업 트리가 이미 `develop` 으로
> 옮겨져 pull 된 상태(`743d6ce8`, `-681` 머지 반영)였다. 그래서 `develop` 에서 따고
> **`3b3f5ec0` 을 cherry-pick 했다**(충돌 없음 → `7b287b97`). 결과 diff 는 같고, 브랜치
> 기준이 `git-convention` §1(*"`feature` 는 `develop` 에서 딴다"*)에 오히려 맞다.

> ⚠️ **MR 하나에 티켓 둘의 변경이 섞인다.** `git-convention` §3 의 *"이슈 1개당 MR 1개"* 에서
> 벗어나는 자리라 **MR 본문에 이유를 적는다** — 커밋이 분리돼 있어 이력에서는 갈라 읽힌다.

#### 함께 고칠 것 — 훑다가 찾은 것

| 파일 | 무엇 |
|---|---|
| [`docs/result/frontend/S15P21A503-681-...`](../frontend/S15P21A503-681-chatbot-question-panel.md) | 🔴 **§5 절 번호가 어긋나 있다** — `5-1 → 5-2 → 5-3 → 5-4 → **5-6** → **5-5** → 5-7` 순서다. 5-5 와 5-6 을 맞바꿔 순서를 바로잡는다 |
| 같은 파일 머리말 | *"고정 질문 **다섯**을 그리고"* 가 이번 MR 로 거짓이 된다. **본문을 고치지 않고** `-682` 결과 문서가 쓴 방식대로 **🔄 한 줄**을 덧댄다 — *"`-740` 이후 셋"* |

> ⛔ 본문의 나머지 *"다섯"*(§2 의 레이아웃 판단 근거, §4 의 검증 기록)은 **그대로 둔다.**
> 그때 화면에서 관찰한 것이고, 고치면 왜 그렇게 정했는지가 지워진다.

### 3-5. 커밋 분할 (예정)

1. `feat: [S15P21A503-740] 챗봇 고정 질문에서 이용 안내 둘 제거` — BE 코드·스펙·Swagger + FE 목업 씨앗 + `useFixedQuestions` 주석
2. `docs: [S15P21A503-740] 계획서·결과 문서와 근거 문서 갱신` — `docs/plan` · `docs/result` · `fe/docs` · `docs/ARCHITECTURE.md`

---

## 4. 검증

| 단계 | 확인 방법 |
|---|---|
| 1. 목록이 셋만 나온다 | `chatbot.service.spec.ts` 의 순서 케이스가 `['my-bets','open-events','open-raffles']` 로 통과 |
| 2. 지운 id 가 400 이 된다 | `QuestionIdParamDto` 케이스에 `charge-howto` 를 **거부되는 값**으로 넣어 확인 (지금 `'nope'` 자리에 실제로 있었던 id 를 쓰는 편이 회귀로서 낫다) |
| 3. `static` 잔재가 없다 | `grep -rn "charge-howto\|mileage-usage" be/src fe/src` 가 0줄 |
| 3-b. 낡은 서술이 없다 | `grep -rn "안내형\|지금은 다섯" be/src fe/src docs/ARCHITECTURE.md fe/docs` 가 `docs/plan`·`docs/result` 밖에서 0줄 (§3-3) |
| 4. 타입·린트 | MR 직전 `pnpm lint` · `pnpm typecheck` **각각 한 번** |
| 5. 단위 테스트 | `pnpm test` — 챗봇 모듈은 e2e 가 없다(확인함). DB 는 목이다 |
| 6. 실응답 | 로컬 기동 후 `GET /api/v1/chatbot/questions` 가 셋, `GET /api/v1/chatbot/questions/charge-howto` 가 400 `VALIDATION_FAILED` |

> 6번을 못 돌리면 결과 문서에 **"실서버 확인 0회"** 라고 적는다. 숨기지 않는다.

---

## 5. 하지 않을 것

- **충전·마일리지 안내를 다른 곳에 옮겨 심지 않는다.** 티켓은 *제거*만 지시했다. 안내가 필요하다는 판단이 서면 별도 티켓이다(§6-1).
- **`fe/docs/chatbot-screen-modes.md` 의 §4-1 · §4-2 본문을 고치지 않는다.** 처리 현황 표에만 적는다.
- **[`FixedQuestionPanel.tsx`](../../../fe/src/features/chatbot/components/FixedQuestionPanel.tsx) 의 *"질문 다섯이 네 줄로 감싸며"* 주석을 고치지 않는다.** 레이아웃을 왜 바꿨는지에 대한 **그때의 관찰**이다. 다만 셋으로 줄어 접힘 설계가 과해졌는지는 §6-3 에서 묻는다.
- **답변 생성기(`answerers`) · 항목 버튼 상한 · 링크 상수를 건드리지 않는다.** `ROUTES.charge` 외에는 쓰이는 값이다.
- **`ChatbotLink` 타입과 `LIST_LINKS` 는 지우지 않는다.** `LIST_LINKS.raffles` 는 `open-raffles` 0건 답변이 계속 쓴다.

---

## 6. 열린 질문 — 착수 전에 답이 필요하다

### 6-1. ✅ 닫힘 — 제거 근거를 받았다 (2026-09-17)

*"신규 사용자용 질문이라 재방문자에게는 쓸모없다"* — 원문과 반대 방향의 위험까지 **§1-3** 에
적었다. 결과 문서에도 그대로 옮긴다.

**아직 안 정한 것 하나** — **마일리지 설명(응모 전용 · 인출 불가)을 다른 화면이 대신 말해야
하는가?** §1-3 의 근거가 *"신규 사용자에게는 필요한 정보"* 를 전제로 하므로, 그 자리를
가입 흐름이나 응모 화면이 맡을지는 **이 티켓 밖의 판단**이다. 필요하면 후속 티켓 후보이고,
필요 없다고 정하면 그 판단을 결과 문서에 적는다. **이번 MR 에서는 어느 쪽도 만들지 않는다.**

### 6-2. 브랜치 타입 — `feature/` 로 잡았다

컨벤션 표에 *제거* 가 없다. `chore` 는 설정·의존성·CI 용이고, 이 변경은 **API 응답이 달라지는
제품 동작 변경**이라 `feature/` 를 골랐다. (선례로 `-683` 은 비슷한 성격을 `chore/` 로 냈다 —
다르게 가고 싶으면 말해 달라.)

### 6-3. 질문이 셋으로 줄어든 뒤의 패널 접힘 — 이번 범위 밖으로 둘까

`-681` 이 *"질문 다섯이 네 줄을 먹어서"* 첫 답변 뒤 자동 접힘을 넣었다. 셋이면 전제가 약해진다.
**이번 티켓에서는 건드리지 않는 쪽으로 계획했다.** FE 티켓이고, 줄여 보고 나서 판단할 일이다.

---

> ⛔ **여기서 멈춘다.** §6 의 답을 받고, 브랜치를 딴 뒤에 코드를 건드린다.

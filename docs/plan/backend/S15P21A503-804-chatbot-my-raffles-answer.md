# S15P21A503-804 · 챗봇 고정 질문에 내 응모 내역 답변 추가

| | |
|---|---|
| 티켓 | [S15P21A503-804](https://ssafy.atlassian.net/browse/S15P21A503-804) · 작업 · `BE` · Medium |
| 제목 | [BE] 챗봇 고정 질문에 내 응모 내역 답변 추가 |
| 브랜치 | `feature/S15P21A503-804-chatbot-my-raffles-answer` — `develop` @ `df17196d` ([-800](https://ssafy.atlassian.net/browse/S15P21A503-800) 머지 커밋) 에서 2026-09-21 생성 |
| 담당 | 조은진 (BE) |
| 상위 에픽 | [S15P21A503-93](https://ssafy.atlassian.net/browse/S15P21A503-93) `[DEV] 1.3 사용자가 한 배팅을 선택하여, 배팅에 대한 상세 정보를 확인한다.` |
| 관련 | [-676](https://ssafy.atlassian.net/browse/S15P21A503-676) (실데이터 답변 셋 · 이 티켓이 넷째를 더한다) · [-740](https://ssafy.atlassian.net/browse/S15P21A503-740) (안내형 둘을 빼 셋으로 줄인 티켓) · [-733](https://ssafy.atlassian.net/browse/S15P21A503-733) · [-772](https://ssafy.atlassian.net/browse/S15P21A503-772) (버튼이 경로 대신 `kind`+`id` 를 싣는다) · [-718](https://ssafy.atlassian.net/browse/S15P21A503-718) (응모 목록 카드가 내 응모 상황을 보여준다 · **§3-4 의 근거**) · [-478](https://ssafy.atlassian.net/browse/S15P21A503-478) (응모 상태는 저장값이 아니라 파생) |

**완료 기준 (티켓 원문)**

1. `GET /chatbot/questions` 가 질문 넷을 순서대로 준다 (새 질문이 맨 뒤)
2. `GET /chatbot/questions/my-raffles` 가 요약 문장과 **응모 목록 버튼 하나**를 준다
3. 한 이벤트에 응모를 여러 번 나눠 넣어도 1개로 센다
4. 결과가 나온 이벤트가 0개면 문장을 나눠 쓴다 (*"아직 결과가 나온 건 없어요"*)
5. 응모 이력이 0건이면 개수를 말하지 않고 응모 목록으로 보낸다
6. 남의 응모를 세지 않는다 (호출자 id 로만 좁힌다)

> ℹ️ **②는 2026-09-21 에 고친 것이다.** 원래 본문은 *"이벤트마다 응모 상세로 가는 버튼을
> 붙인다 (open-raffles 와 같은 상한 — 5개 + 전체 보기)"* 였다. 담당자 결정으로 버튼 하나가
> 됐고(§3-4), **티켓 본문과 완료 기준을 그에 맞춰 수정했다.**

---

## 1. 왜 이 작업이 필요한가

**응모에 마일리지를 넣은 사람이 그 결과를 확인할 경로가 챗봇에 없다.**

지금 고정 질문 셋 중 응모를 다루는 것은 *"응모할 수 있는 거 있어?"* 하나뿐이고, 그것은
**앞으로 할 일**만 답한다. 이미 넣은 응모가 어떻게 됐는지는 챗봇이 말하지 못한다 —
베팅 쪽에는 *"내가 건 베팅 어떻게 됐어?"* 가 있어 **두 도메인이 짝이 맞지 않는다.**

응모는 베팅보다 결과가 늦게 나온다. 추첨은 관리자가 마감 후에 손으로 돌리고
(`raffle-draw.service.ts`), 그 사이 사용자에게 알림이 가지 않는다. **응모한 사람은 언제
결과가 나오는지 알 방법이 없어 화면을 다시 열어 봐야 한다.** 이 질문이 그 왕복을 없앤다.

## 2. 현재 상태

### 2-1. 질문은 셋이고, 넷째를 더하는 비용이 작다

[`chatbot.questions.ts`](../../../be/src/modules/chatbot/chatbot.questions.ts) 의
`DataQuestionId` 유니온에 id 를 더하면 서비스의 `answerers` 레코드가 **컴파일로 강제된다** —
목록에는 뜨는데 누르면 터지는 질문이 생기지 않는다. 경로 파라미터 허용 목록
(`CHATBOT_QUESTION_IDS`)도 질문 테이블에서 파생되므로 따로 고칠 곳이 없다.

### 2-2. 응모 이벤트 상태에서 *"결과가 나왔다"* 는 `DRAWN` 하나다

`raffle_events.status` 는 `OPEN` · `CLOSED` · `DRAWN` 셋이지만 **`CLOSED` 는 저장되지 않는다** —
마감 잡이 없어 `OPEN` 에서 곧장 `DRAWN` 으로 간다([-478](https://ssafy.atlassian.net/browse/S15P21A503-478)).
그래서 다른 경로들은 노출 상태를 `closesAt` 으로 파생하지만, **이 질문은 파생이 필요 없다.**
세려는 것이 *"결과가 나왔는가"* 뿐이고 그것은 `status === 'DRAWN'` 과 정확히 같다.

### 2-3. 응모 줄과 이벤트는 1:N 이다

`raffle_entries` 에 `UNIQUE(raffleEventId, userId)` 가 **의도적으로 없다** — 같은 이벤트에
여러 번 나눠 넣을 수 있다. 응모 줄을 세면 *"3개 응모했어요"* 라고 해 놓고 실제 이벤트는
1개인 상태가 된다.

### 2-4. *"내 응모 내역"* 화면은 없다. 대신 **목록이 그 일을 겸한다**

`GET /users/{userId}/entries` 는 [-205](https://ssafy.atlassian.net/browse/S15P21A503-205) 가
만들었고 [-594](https://ssafy.atlassian.net/browse/S15P21A503-594) 가 그 DTO 버그까지 고쳤지만,
**부르는 화면이 없다.** `routePaths.ts` 에 대응 라우트도 없다.
[`raffleEventsAdapterPort.ts`](../../../fe/src/features/raffle-events/adapters/raffleEventsAdapterPort.ts)
가 *"사용자 단위 목록이라 화면도 따로다. **별도 티켓으로 다룬다**"* 고 적어 두었는데,
**그 티켓은 끝내 만들어지지 않았다** (2026-09-21 Jira 전수 확인 · §7).

**그 자리를 응모 목록(`/raffles`)이 메우고 있다.**

| 목록 화면이 이미 보여주는 것 | 근거 |
|---|---|
| 마감·추첨 완료 이벤트도 함께 나온다 (열린 것만 거르지 않는다) | `RaffleListPage.tsx` — *"목록에는 마감·추첨 완료도 함께 오므로"* |
| 카드마다 **내 응모권 N장이 들어있어요** | `RaffleCard.tsx` 의 `panelLine` |
| 추첨이 끝난 카드에 **결과 확인 →** 스티커, 누르면 그 카드만 결과 페이지로 | [-718](https://ssafy.atlassian.net/browse/S15P21A503-718) |

즉 **오늘 서비스에서 *"내 응모 상황"* 에 가장 가까운 화면이 응모 목록이다.**

## 3. 결정

### 3-1. 집계는 `raffleEvent.count` 의 관계 필터로 한다

```ts
const mine = { entries: { some: { userId } } };
const [entered, drawn] = await this.prisma.$transaction([
  this.prisma.raffleEvent.count({ where: mine }),
  this.prisma.raffleEvent.count({ where: { ...mine, status: RAFFLE_DRAWN } }),
]);
```

`raffleEntry.groupBy` 로 `raffleEventId` 를 모아 세는 방법도 되지만, **이벤트 단위 집계를
이벤트 테이블에서 한다.** `some` 은 `EXISTS` 로 풀려 이벤트당 한 번만 세므로 완료 기준 ③이
코드가 아니라 **쿼리 모양으로** 보장된다 — 중복 제거 로직을 손으로 적지 않는다.
`@@index([raffleEventId, userId])` 가 그 서브쿼리를 그대로 받는다.

완료 기준 ⑥(남의 응모)도 `mine` 하나가 두 조회에 공통으로 들어가 갈라질 자리가 없다.

### 3-2. 두 `count` 를 한 `$transaction` 으로 묶는다

`my-bets` 가 두 count 를 안 묶는 것과 갈린다. 그쪽은 **서로 배타적인 집합**이고 합계를
말하지 않아 다른 스냅샷에서 나와도 문장이 모순되지 않는다. 이쪽은 **m 이 n 의 부분집합**이라,
두 조회 사이에 추첨이 돌면 *"4개 중 5개"* 라는 문장이 나갈 수 있다.

### 3-3. 문장 세 갈래

| 상황 | 문장 | 버튼 |
|---|---|---|
| 응모 이력 0건 | `아직 응모한 이벤트가 없어요.` | `응모 이벤트 보러 가기` |
| 결과 0개 | `응모한 이벤트가 {n}개 있어요. 아직 결과가 나온 건 없어요.` | `내 응모 보러 가기` |
| 그 외 | `응모한 이벤트 {n}개 중 결과가 나온 건 {m}개예요.` | `내 응모 보러 가기` |

완료 기준 ④가 요구하는 *"문장을 나눠 쓴다"* 는 **두 문장**이다 — `0개예요` 는 숫자로는 맞지만
읽는 사람에게 *"떨어졌다"* 로 읽힌다.

**`my-bets` 와 같은 모양이다** — 0건이면 시작하러 가는 곳(`events` / `raffles`)으로, 이력이
있으면 내 것을 보는 곳(`myBets` / 응모 목록)으로 보낸다.

### 3-4. 버튼은 **응모 목록 하나** (담당자 결정, 2026-09-21)

**이벤트별 `raffleDetail` 버튼을 만들지 않는다.** 티켓 본문과 다르므로 §7 에서 티켓을 고친다.

근거는 §2-4 다 — **상세로 흩어 보내는 것보다 목록 한 곳이 더 많이 보여준다.**

| | 이벤트별 상세 버튼 5개 | 목록 버튼 1개 |
|---|---|---|
| 내 응모권 수 | 그 이벤트 것만 | **모든 이벤트 것을 한 화면에서** |
| 결과 진입 | 상세 → 결과, 두 번 누른다 | **카드의 결과 스티커가 바로 결과로** |
| 5개 넘을 때 | 6개째 버튼만 목록으로 새는 비대칭 | 없음 |
| 말풍선 | 버튼 6개 | 버튼 1개 |

`@app/shared` 의 `CHATBOT_LINK_KINDS` 도, `toItemLinks` · `ITEM_LINK_LIMIT` 도 건드리지 않는다.

> **잃는 것** — *"어느 이벤트인지"* 를 챗봇이 말하지 않는다. [-676](https://ssafy.atlassian.net/browse/S15P21A503-676)
> 이 항목 버튼을 넣은 이유(*"개수만 주는 답은 묻기 전과 정보량이 같다"*)가 여기서는 약하다:
> 그때는 **열린 경기**라 *"이름을 보고 바로 들어가는 것"* 이 목적이었지만, 이 질문의 답은
> *"결과가 나왔는가"* 이고 그 확인은 **결국 목록에서 한다.**

### 3-5. 라벨은 둘로 나눈다

`LIST_LINKS` 에 `myRaffles: { label: '내 응모 보러 가기', kind: 'raffles' }` 한 줄을 더한다.
행선지는 `raffles` 와 같지만 **읽는 사람에게 하는 말이 다르다** — 0건인 사람에게
*"내 응모 보러 가기"* 는 빈 화면을 약속하는 말이 된다.

한 `kind` 에 라벨이 둘인 것은 이미 있는 모양이다 (`events` / `allEvents`).

## 4. 무엇을 할 것인가

| 파일 | 변경 |
|---|---|
| `be/src/modules/chatbot/chatbot.questions.ts` | `DataQuestionId` 에 `'my-raffles'` · `CHATBOT_QUESTIONS` 맨 뒤에 `{ id: 'my-raffles', label: '내가 응모한 거 어떻게 됐어?' }` · `LIST_LINKS.myRaffles` 한 줄 |
| `be/src/modules/chatbot/chatbot.service.ts` | `answerers` 에 `'my-raffles'` · `answerMyRaffles(userId)` 신설 |
| `be/src/modules/chatbot/chatbot.service.spec.ts` | 스텁의 `raffleEvent.count` 가 호출 순서로 두 숫자를 주도록 확장 · `my-raffles` 세 갈래 테스트 · 목록이 넷인지 |
| `be/src/modules/chatbot/chatbot.controller.ts` | Swagger 의 *"지금은 셋이다"* 서술 갱신 |
| `be/src/modules/chatbot/dto/chatbot-questions.response.dto.ts` | 같은 이유로 개수 서술 갱신 |
| `be/src/modules/chatbot/dto/chatbot-answer.response.dto.ts` | *"버튼이 1개인 질문"* 목록에 새 질문 추가 (항목 버튼이 붙는 쪽은 그대로 둘) |
| `fe/docs/chatbot-screen-modes.md` | 추적 표에 한 줄 — 질문이 넷이 됐다 |

새 파일·새 의존성·마이그레이션 없음. `@app/shared` 도 손대지 않는다.

## 5. 검증

| 단계 | 확인 방법 |
|---|---|
| 목록이 넷이고 새 질문이 맨 뒤 | 스펙 — `CHATBOT_QUESTIONS` 순서 · 실서버 `GET /chatbot/questions` |
| 이벤트 단위 집계 | 스펙 — 서비스가 만든 `where` 가 `entries: { some: { userId } }` 인지 기록해 확인 · 실서버에서 **한 이벤트에 두 번 응모한 계정**으로 호출해 1개로 세는지 |
| 세 문장 갈래 | 스펙 — `(0,0)` · `(n,0)` · `(n,m)` 세 조합 |
| 버튼이 하나이고 행선지가 `raffles` | 스펙 — 세 갈래 모두 `links.length === 1` · 0건만 라벨이 다른지 |
| 한 스냅샷 | 스펙 — `$transaction` 호출 1회 |
| 남의 응모 제외 | 스펙 — 두 조회의 `where` 가 모두 호출자 `userId` 로 좁혀지는지 |
| 회귀 | `pnpm test` (기존 챗봇 스펙 전부) · MR 직전 `pnpm lint` · `pnpm typecheck` 각 1회 |

**실서버 호출은 결과 문서에 붙인다.** 스펙은 DB 를 목으로 두므로 *"조건식이 실제로 맞는 행을
고르는가"* 는 그쪽에서만 실증된다 — 기존 챗봇 스펙 머리말이 같은 선을 긋고 있다.

## 6. 하지 않을 것

- **이벤트별 버튼을 만들지 않는다** (§3-4). `toItemLinks` · `ITEM_LINK_LIMIT` 는 그대로 둔다 —
  `open-events` · `open-raffles` 가 쓰고 있다.
- **FE 코드를 건드리지 않는다.** 질문 목록은 서버가 주고 `chatbotApi.ts` 파서는 개수를
  가정하지 않으며 `raffles` kind 는 `linkPath.ts` 가 이미 받는다 — **실서버 연동에 필요한
  FE 변경이 0줄이다.**
- **`fe/.../mockChatbotAdapter.ts` 의 질문 셋을 넷으로 늘리지 않는다.** FE 영역이고, 로컬은
  `http` 어댑터로 도는 중이라 막히는 사람이 없다. FE 담당이 필요할 때 고친다.
- **`CHATBOT_LINK_KINDS` 에 `myRaffles` 를 더하지 않는다** — 받을 화면이 없다(§2-4).
  더한 것은 `LIST_LINKS` 의 **라벨**이고, `kind` 는 기존 `raffles` 다.
- **`GET /users/{userId}/entries` 를 호출하지 않는다.** 모듈 간 import 는
  `no-cross-module-import` 가 error 로 막는다. 챗봇은 Prisma 로 직접 읽는다.
- **당첨 여부를 말하지 않는다.** *"n개 당첨됐어요"* 는 `raffle_winners` 조인이 하나 더 붙고,
  근거 문서 §4-2 가 기각한 목록형 응답 쪽으로 한 걸음 간다. 티켓이 요구한 숫자는 둘이다.
- **알림·푸시를 만들지 않는다.** §1 이 말한 *"결과가 나와도 알 수 없다"* 의 근본 해법이지만
  이 티켓의 범위가 아니다.

## 7. 열린 질문

**없다.** 티켓 본문과 완료 기준 ②는 §3-4 의 결정에 맞춰 **2026-09-21 에 수정했다.**

> 후속 후보(**티켓 없음**): *내 응모 이력 화면(FE)*. `raffleEventsAdapterPort.ts` 가
> *"별도 티켓으로 다룬다"* 고 적어 둔 그 티켓이 만들어지지 않았고, BE API(`-205`)만 소비자
> 없이 남아 있다. 그 화면이 생기면 `CHATBOT_LINK_KINDS` 에 `myRaffles` 를 더해 이 버튼의
> 행선지를 옮긴다.

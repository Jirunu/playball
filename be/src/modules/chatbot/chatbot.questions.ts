/**
 * @file chatbot.questions.ts
 * @description 챗봇 고정 질문 목록과, 답변에 붙는 이동 버튼 (S15P21A503-675 · -676 · -733 · -804).
 *
 * ## 왜 테이블이 아니라 소스 상수인가
 *
 * 질문이 네 줄이고 운영자가 화면에서 고칠 일이 없다. 표를 만들면 마이그레이션·시드·관리
 * 화면이 딸려 오는데 **그 셋 중 무엇도 필요하지 않다.**
 *
 * ## 왜 FE 가 아니라 BE 에 있나
 *
 * 답변 넷(내 베팅·열린 경기·응모 가능·내 응모)이 전부 DB 를 봐야 나오는 문장이다. 질문만 FE 에
 * 있으면 **문구와 답변이 서로 다른 저장소에서 갈라진다** —
 * `fe/docs/chatbot-screen-modes.md` §4-2 가 그래서 서버에서 받으라고 정했다.
 */

import { type ChatbotLinkKind } from '@app/shared';

/**
 * 답변에 딸려 나가는 이동 버튼.
 *
 * **경로 문자열을 싣지 않는다** (S15P21A503-733). `-675` 때는 `to: '/events'` 처럼 FE 라우트
 * 경로를 베껴 내려줬는데, 그러면 FE 가 경로를 바꿀 때 **여기가 조용히 틀린 값이 된다**
 * (버튼을 눌러 404 를 봐야 안다). 실제로 `-729` 가 `/me` 를 `/account` 로 바꾼 적이 있다.
 *
 * 이제 **어디로 가는지의 종류만** 말하고 경로 조합은 `routePaths.ts` 를 가진 FE 가 한다.
 * 종류 목록(`ChatbotLinkKind`)이 두 쪽의 합의 대상이라 `@app/shared` 에 있다.
 */
export interface ChatbotLink {
  label: string;
  /** 이동 대상의 종류. */
  kind: ChatbotLinkKind;
  /**
   * 대상 식별자. `eventDetail` · `raffleDetail` 에만 있다.
   *
   * **문자열이다.** 내부 id 는 `bigint` 인데 JSON 에 `bigint` 가 없다.
   */
  id?: string;
}

/** 목록 화면으로 가는 버튼. 항목이 하나도 없을 때와, 상한을 넘겨 다 못 보여줄 때 쓴다. */
export const LIST_LINKS = {
  events: { label: '경기 보러 가기', kind: 'events' },
  allEvents: { label: '경기 전체 보기', kind: 'events' },
  raffles: { label: '응모 이벤트 보러 가기', kind: 'raffles' },
  allRaffles: { label: '응모 이벤트 전체 보기', kind: 'raffles' },
  /**
   * 응모 목록이지만 **내 응모를 보러 가는 말**이다 (S15P21A503-804).
   *
   * 행선지는 `raffles` 와 같다 — 목록 카드가 이벤트마다 *"내 응모권 N장이 들어있어요"* 를
   * 그리고, 추첨이 끝난 카드는 결과 페이지로 보낸다(`-718`). **응모 이력이 0건인 사람에게는
   * 쓰지 않는다** — *"내 응모 보러 가기"* 가 빈 화면을 약속하는 말이 된다.
   */
  myRaffles: { label: '내 응모 보러 가기', kind: 'raffles' },
  myBets: { label: '내 참가 내역 보기', kind: 'myBets' },
} as const satisfies Record<string, ChatbotLink>;

/**
 * 답변 하나에 붙일 수 있는 **항목 버튼의 최대 개수**.
 *
 * **5 인 이유** — KBO 정규 시즌 하루 편성이 5경기라 *"지금 열린 경기"* 가 그날 경기를
 * 통째로 담는다. **질문 개수와는 무관하다** (`-740` 이 질문을 셋으로 줄인 뒤에도 그대로다).
 *
 * 넘치면 잘라 내고 **목록 화면으로 가는 버튼을 하나 덧붙인다**(`toItemLinks`).
 */
export const ITEM_LINK_LIMIT = 5;

/**
 * 항목 버튼의 라벨 상한.
 *
 * 🔴 **`betting_events.title` 은 `VarChar(200)` 짜리 운영자 자유 입력이다.** 실제 값은
 * `두산 베어스 vs LG 트윈스` 수준이라 자를 일이 드물지만, 안 자르면 제목 하나가 말풍선을
 * 통째로 먹는다. **자를 일이 거의 없어도 상한은 서버가 쥔다** — FE 가 `text-overflow` 로
 * 감추면 *"뭐가 잘렸는지"* 가 화면마다 달라진다.
 */
const LABEL_MAX_LENGTH = 30;

/**
 * 제목을 버튼 라벨로 옮긴다. 상한을 넘으면 말줄임표로 끝낸다.
 *
 * @param title 이벤트 제목 (DB 값 그대로)
 * @returns 30자 이하의 라벨
 */
function toLabel(title: string): string {
  return title.length <= LABEL_MAX_LENGTH
    ? title
    : `${title.slice(0, LABEL_MAX_LENGTH - 1)}…`;
}

/**
 * 조회한 행들을 항목 버튼으로 옮기고, 다 못 담았으면 목록 버튼을 덧붙인다.
 *
 * **상한 규칙이 여기 한 곳에 있다.** 경기와 응모가 같은 규칙을 쓰는데 각자 적으면 한쪽만
 * 고쳐져 조용히 갈라진다.
 *
 * @param rows 이미 `ITEM_LINK_LIMIT` 개 이하로 잘려 온 행
 * @param total 조건에 맞는 전체 개수 (문장에 적히는 숫자)
 * @param kind 항목 버튼이 가리킬 상세 화면의 종류
 * @param allLink 다 못 담았을 때 덧붙일 목록 버튼
 * @returns 항목 버튼들 (+ 필요하면 목록 버튼)
 */
export function toItemLinks(
  rows: readonly { id: bigint; title: string }[],
  total: number,
  kind: Extract<ChatbotLinkKind, 'eventDetail' | 'raffleDetail'>,
  allLink: ChatbotLink,
): ChatbotLink[] {
  const items = rows.map((row) => ({
    label: toLabel(row.title),
    kind,
    id: String(row.id),
  }));

  return total > items.length ? [...items, allLink] : items;
}

/**
 * 질문의 id. **전부 답변을 DB 에서 만든다.**
 *
 * 🔴 **이 유니온이 서비스의 답변 생성기 목록을 강제한다** (`Record<DataQuestionId, …>`).
 * 여기에 id 를 더하면서 생성기를 안 만들면 **컴파일이 깨진다** — *"목록에는 뜨는데 누르면
 * 터지는"* 질문이 생기지 않는다.
 */
export type DataQuestionId =
  'my-bets' | 'open-events' | 'open-raffles' | 'my-raffles';

/**
 * 고정 질문 하나. `label` 은 **사용자가 묻는 말이라 반말**이다 — 답변은 존댓말.
 *
 * ## 갈래가 없다 (S15P21A503-740)
 *
 * `-676` 때는 `static | data` 두 갈래였다. 상수 문장으로 답하는 이용 안내(충전·마일리지)가
 * 있어서다. `-740` 이 그 둘을 지우면서 **남은 갈래가 하나뿐이라 판별자(`kind`)를 걷어냈다** —
 * 값이 하나뿐인 판별자는 읽는 사람에게 **없는 갈래를 찾게 만들고**, 서비스에는 절대 참이
 * 되지 않는 분기를 남긴다.
 */
export interface ChatbotQuestion {
  id: DataQuestionId;
  label: string;
}

/**
 * 목록 응답의 순서가 곧 **화면 표시 순서**다.
 *
 * **`-676` 이 낸 순서 그대로다.** 앞에 있던 이용 안내 둘(충전·마일리지)을 `-740` 이 지웠고,
 * 남은 셋의 상대 순서는 흔들지 않았다 — 화면에 이미 익은 자리를 이유 없이 바꾸지 않는다.
 * `-804` 가 더한 넷째도 **맨 뒤**다. 짝이 되는 `my-bets` 옆에 두면 읽기는 좋지만, 그러려고
 * 앞의 셋을 밀면 이미 익은 자리가 셋 다 바뀐다.
 *
 * 🔴 **질문을 늘릴 때의 기준 둘** (근거 문서 §4-2).
 * ① 화면에 이미 보이는 것은 묻지 않는다 — `내 포인트 얼마야?` 는 `AppHeader` 가 상시로
 *    보여주므로 챗봇을 여는 쪽이 고개를 드는 것보다 느리다.
 * ② 승패·확률·추천을 묻는 질문을 넣지 않는다. AI 가 거절하기 전에 **화면이 먼저**
 *    서비스가 예측을 해 준다고 말하는 것이 된다(루트 `CLAUDE.md` §7).
 */
export const CHATBOT_QUESTIONS: readonly ChatbotQuestion[] = [
  { id: 'my-bets', label: '내가 건 베팅 어떻게 됐어?' },
  { id: 'open-events', label: '지금 열린 경기 뭐 있어?' },
  { id: 'open-raffles', label: '응모할 수 있는 거 있어?' },
  { id: 'my-raffles', label: '내가 응모한 거 어떻게 됐어?' },
];

/**
 * 경로 파라미터 검증용 id 목록.
 *
 * **질문 테이블에서 파생한다.** 따로 적으면 질문을 더할 때 한쪽만 고쳐 400 이 나는 경로가
 * 생긴다.
 */
export const CHATBOT_QUESTION_IDS: readonly string[] = CHATBOT_QUESTIONS.map(
  (question) => question.id,
);

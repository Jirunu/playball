/**
 * @file chatbot.questions.ts
 * @description 챗봇 고정 질문 목록과, 답변에 붙는 프론트 경로 (S15P21A503-675 · -676).
 *
 * ## 왜 테이블이 아니라 소스 상수인가
 *
 * 질문이 다섯 줄이고 운영자가 화면에서 고칠 일이 없다. 표를 만들면 마이그레이션·시드·관리
 * 화면이 딸려 오는데 **그 셋 중 무엇도 필요하지 않다.**
 *
 * ## 왜 FE 가 아니라 BE 에 있나
 *
 * 답변 셋(내 베팅·열린 경기·응모 가능)이 전부 DB 를 봐야 나오는 문장이다. 질문만 FE 에
 * 있으면 **문구와 답변이 서로 다른 저장소에서 갈라진다** —
 * `fe/docs/chatbot-screen-modes.md` §4-2 가 그래서 서버에서 받으라고 정했다.
 */

/**
 * 답변에 딸려 나가는 이동 버튼.
 *
 * 🔴 **BE 가 FE 의 경로 문자열을 들고 있다.** 정본은 `fe/src/app/routePaths.ts` 이고 이
 * 파일은 그것을 베껴 둔 것이다 — 저쪽이 바뀌면 **여기는 조용히 틀린 값이 된다**(버튼을
 * 눌러야 알 수 있다). 실제로 `-729` 가 `/me` 를 `/account` 로 바꾼 적이 있다.
 *
 * 모양은 `fe/docs/chatbot-screen-modes.md` §4-2 가 `{ label, to }` 로 확정했다.
 * **경로를 이 파일 한 곳에만 두는 것**이 완화책의 전부이고, 자동 검사는 `-733` 이 맡았다.
 */
export interface ChatbotLink {
  label: string;
  /** 프론트 라우트 경로. */
  to: string;
}

/**
 * 답변이 가리키는 프론트 경로. **전부 여기에만 적는다.**
 *
 * ⚠️ 아래 값은 2026-09-17 `origin/develop` `8de7a4d5` 의 `fe/src/app/routePaths.ts` 와
 * 대조한 것이다. 상세 둘은 `routes.tsx` 에 실제 컴포넌트가 걸려 있는 것까지 확인했다 —
 * `routePaths.ts` 주석이 응모 상세를 *"자리표시"* 라고 적어 두었는데 **그 주석이 낡았다.**
 */
const ROUTES = {
  charge: '/charge',
  raffles: '/raffles',
  events: '/events',
  myBets: '/account/bets',
} as const;

/** 경기 상세. `/events/:id` 에 `PublicEventDetail` 이 걸려 있다. */
function eventDetailPath(id: bigint): string {
  return `${ROUTES.events}/${id}`;
}

/**
 * 응모 상세. `/raffles/:id` 에 `RaffleDetailPage` 가 걸려 있다.
 *
 * **투입(`/raffles/:id/entry`)이 아니라 상세로 보낸다.** 상품·마감·단가를 보고 결정하는
 * 자리를 건너뛰지 않는다.
 */
function raffleDetailPath(id: bigint): string {
  return `${ROUTES.raffles}/${id}`;
}

/** 목록 화면으로 가는 버튼. 항목이 하나도 없을 때와, 상한을 넘겨 다 못 보여줄 때 쓴다. */
export const LIST_LINKS = {
  events: { label: '경기 보러 가기', to: ROUTES.events },
  allEvents: { label: '경기 전체 보기', to: ROUTES.events },
  raffles: { label: '응모 이벤트 보러 가기', to: ROUTES.raffles },
  allRaffles: { label: '응모 이벤트 전체 보기', to: ROUTES.raffles },
  myBets: { label: '내 참가 내역 보기', to: ROUTES.myBets },
} as const;

/**
 * 답변 하나에 붙일 수 있는 **항목 버튼의 최대 개수**.
 *
 * **5 인 이유** — KBO 정규 시즌 하루 편성이 5경기라 *"지금 열린 경기"* 가 그날 경기를
 * 통째로 담는다. 고정 질문 패널 자체가 버튼 5개짜리라 화면에서도 낯설지 않다.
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
 * @param toPath 행 id 를 프론트 경로로 바꾸는 함수
 * @param allLink 다 못 담았을 때 덧붙일 목록 버튼
 * @returns 항목 버튼들 (+ 필요하면 목록 버튼)
 */
export function toItemLinks(
  rows: readonly { id: bigint; title: string }[],
  total: number,
  toPath: (id: bigint) => string,
  allLink: ChatbotLink,
): ChatbotLink[] {
  const items = rows.map((row) => ({
    label: toLabel(row.title),
    to: toPath(row.id),
  }));

  return total > items.length ? [...items, allLink] : items;
}

export { eventDetailPath, raffleDetailPath };

/**
 * 답변을 DB 에서 만들어야 하는 질문의 id.
 *
 * 🔴 **이 유니온이 서비스의 답변 생성기 목록을 강제한다** (`Record<DataQuestionId, …>`).
 * 여기에 id 를 더하면서 생성기를 안 만들면 **컴파일이 깨진다** — *"목록에는 뜨는데 누르면
 * 터지는"* 질문이 생기지 않는다.
 */
export type DataQuestionId = 'my-bets' | 'open-events' | 'open-raffles';

/** 질문 공통 칸. `label` 은 **사용자가 묻는 말이라 반말**이다 — 답변은 존댓말. */
interface ChatbotQuestionBase {
  id: string;
  label: string;
}

/**
 * 고정 질문 하나. **두 갈래다** (S15P21A503-676).
 *
 * | | `static` | `data` |
 * |---|---|---|
 * | 답변 | 이 파일의 상수 | 요청 시점에 DB 로 만든다 |
 * | 예 | 충전 안내 | 지금 열린 경기 |
 *
 * `-675` 때는 한 갈래뿐이라 가르지 않았다. 변형이 하나일 때 분기 구조를 먼저 만드는 것이
 * 루트 `CLAUDE.md` §2-2 가 금지하는 예상 기반 추상화라서다 — **둘이 된 지금 가른다.**
 */
export type ChatbotQuestion =
  | (ChatbotQuestionBase & {
      kind: 'static';
      answer: string;
      /** **비어 있지 않다.** 안내형은 갈 곳이 있어서 만든 질문이다. */
      links: ChatbotLink[];
    })
  | (ChatbotQuestionBase & { kind: 'data'; id: DataQuestionId });

/**
 * 목록 응답의 순서가 곧 **화면 표시 순서**다.
 *
 * **안내형 둘이 앞에 온다.** 근거 문서 §4-3 의 표 순서이고 `-675` 가 이미 그렇게 냈다 —
 * 기존 두 줄의 위치를 흔들지 않는 것이 덤이다.
 *
 * 🔴 **질문을 늘릴 때의 기준 둘** (근거 문서 §4-2).
 * ① 화면에 이미 보이는 것은 묻지 않는다 — `내 포인트 얼마야?` 는 `AppHeader` 가 상시로
 *    보여주므로 챗봇을 여는 쪽이 고개를 드는 것보다 느리다.
 * ② 승패·확률·추천을 묻는 질문을 넣지 않는다. AI 가 거절하기 전에 **화면이 먼저**
 *    서비스가 예측을 해 준다고 말하는 것이 된다(루트 `CLAUDE.md` §7).
 */
export const CHATBOT_QUESTIONS: readonly ChatbotQuestion[] = [
  {
    kind: 'static',
    id: 'charge-howto',
    label: '포인트 어떻게 충전해?',
    answer:
      '포인트는 충전 화면에서 채울 수 있어요. 충전한 포인트로 경기 예측에 참여할 수 있어요.',
    links: [{ label: '충전하러 가기', to: ROUTES.charge }],
  },
  {
    kind: 'static',
    id: 'mileage-usage',
    label: '마일리지 어디에 써?',
    /*
      둘째 문장이 **적립 조건이 아니라 인출 여부**인 것은, 질문이 "어디에 써" 이고 포인트와
      가장 헷갈리는 지점이 그것이기 때문이다. 마일리지는 응모에만 쓰이고 인출 경로가 없다
      (`fe/docs/api/signup-mileage-grant.md` §2).
    */
    answer:
      '마일리지는 응모 이벤트 참여에 쓸 수 있어요. 포인트와 달리 인출은 되지 않아요.',
    links: [LIST_LINKS.raffles],
  },
  { kind: 'data', id: 'my-bets', label: '내가 건 베팅 어떻게 됐어?' },
  { kind: 'data', id: 'open-events', label: '지금 열린 경기 뭐 있어?' },
  { kind: 'data', id: 'open-raffles', label: '응모할 수 있는 거 있어?' },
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

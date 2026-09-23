// 챗봇 답변에 붙는 이동 버튼이 **어디를 가리키는가**. 경로 문자열이 아니라 대상의 종류다.
//
// 이 파일이 shared 에 있는 이유 (S15P21A503-733):
// 원래 BE 가 `to: '/events'` 처럼 **FE 라우트 경로를 베껴** 내려주고 있었다. FE 가 경로를
// 바꾸면 BE 는 모른 채 죽은 링크를 서빙했고(-729 가 /me → /account 로 바꾼 전례가 있다),
// 그것을 지키는 수단은 주석뿐이었다. 이제 BE 는 종류와 id 만 내려주고 경로 조합은
// `fe/src/app/routePaths.ts` 를 가진 FE 가 한다 — **경로를 아는 곳이 한 곳뿐이 된다.**
//
// 🔴 **경로 상수(ROUTE_PATHS) 자체를 여기로 올리지는 않았다.** FE 39개 파일 145곳이 그것을
// 읽어서 옮기는 비용이 목적에 비해 크다. 두 쪽이 반드시 합의해야 하는 것은 경로가 아니라
// **종류 목록**이고, 그것만 올리면 FE 의 exhaustive switch 가 빠진 갈래를 컴파일 타임에 잡는다.

/**
 * 이동 대상의 종류.
 *
 * 이름을 `ROUTE_PATHS` 의 키와 같게 맞춰 두었다. **읽기 편하라고 맞춘 것이지 계약이 아니다** —
 * FE 가 `ROUTE_PATHS[kind]` 로 색인하면 이름이 갈리는 날 조용히 undefined 가 된다.
 * **switch 로 받는다.**
 *
 * `eventDetail` · `raffleDetail` 은 `id` 를 함께 받는다. 나머지 넷은 목록 화면이라 `id` 가 없다.
 */
export const CHATBOT_LINK_KINDS = [
  'events',
  'raffles',
  'myRaffles',
  'myBets',
  'eventDetail',
  'raffleDetail',
] as const;
export type ChatbotLinkKind = (typeof CHATBOT_LINK_KINDS)[number];

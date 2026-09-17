// feature 밖에서 쓰는 것만 내보낸다.
export { default as LiveRelayPanel } from './components/LiveRelayPanel'
export { default as PregameBriefPanel } from './components/PregameBriefPanel'
export { default as ResultSummaryPanel } from './components/ResultSummaryPanel'
export type { PregameBrief, PregameTeamBrief, ResultSummary } from './model/types'
// 상세 화면이 세 패널을 어떻게 띄울지 정하는 규칙 (S15P21A503-656). 판정 대상이 이 feature 의
// 패널이라 규칙도 여기 둔다 — 부르는 쪽은 이벤트 상태만 넘긴다.
export { aiPanelVisibility } from './lib/aiPanelVisibility'
export type { AiPanelVisibility, PanelVisibility } from './lib/aiPanelVisibility'

/*
  질의응답은 **다른 feature(`chatbot`)가 부른다.** 사전 정보·중계와 달리 화면이 이 feature
  안에 없어서, 패널이 아니라 어댑터와 타입을 내보낸다.

  챗봇 쪽에 어댑터를 따로 두지 않는 이유는 포트 주석에 있다 — 같은 AI 도메인이고 env 키를
  하나 더 만들 이유가 없다.
*/
export { gameInfoAdapter } from './adapters/gameInfoAdapter'
export { QUESTION_MAX_LENGTH } from './model/types'
export type { AiAnswer, AskQuestionParams } from './model/types'
// 베팅 자리 ↔ AI 정보 영역을 잇는 링크 (S15P21A503-706).
export { AiInfoLink, BackToBettingLink, BETTING_OPTIONS_ID } from './components/AiPanelLink'

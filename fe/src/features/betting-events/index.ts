export { default as AdminEventCreate } from './components/AdminEventCreate'
export { default as AdminEventList } from './components/AdminEventList'
export { default as AdminPendingEventList } from './components/AdminPendingEventList'
export { default as PublicEventList } from './components/PublicEventList'
export { default as PublicEventDetail } from './components/PublicEventDetail'
export { default as AdminBettingEventCard } from './components/AdminBettingEventCard'
export { default as BettingEventCard } from './components/BettingEventCard'
// 상세 조회는 베팅 화면(S15P21A503-332)이 쓴다. 다른 feature 가 부르는 유일한 경계다.
export { publicBettingEventsAdapter } from './adapters/publicBettingEventsAdapter'
// 목업들이 공유하는 지난 경기 씨앗 (S15P21A503-384). 목업 밖에서는 쓰지 않는다.
// 풀과 온체인 여부도 여기서 나온다 — 상세의 배당률과 베팅의 예상 수령액이 같은 판을 봐야
// 한다 (S15P21A503-419).
export {
  mockEventTitle,
  mockOptionLabel,
  // 알림 목업이 "취소 환불" 알림을 실제로 취소된 경기에 붙일 때 쓴다 (S15P21A503-881).
  // 번호를 베껴 적으면 씨앗이 바뀌는 날 알림만 딴 경기를 가리킨다.
  MOCK_CANCELLED_EVENT_ID,
  MOCK_OFFCHAIN_EVENT_ID,
  readMockEventPools,
} from './adapters/mockEventSeeds'
// 구단 엠블럼 경로. 랜딩이 회전 구단의 엠블럼을 그릴 때 쓴다 (S15P21A503-739).
// 🔴 열쇠는 **축약명**이다 (`KIA` · `두산`). 정식명을 넣으면 전부 undefined 가 된다 (ADR-0013).
export { teamLogoOf } from './lib/teamLogo'
// 구단 대표색과 코드 목록. 랭킹이 구단 행을 그릴 때 쓴다 (S15P21A503-797).
// 엠블럼과 같은 이유로 여기서 내보낸다 — feature 안쪽(`lib/`·`model/`)을 직접 import 하면
// 이 파일이 말하는 "다른 feature 가 부르는 유일한 경계" 가 무의미해진다.
export { teamColorOf } from './lib/teamColor'
export type { KboTeamCode } from './lib/teamColor'
export { KBO_TEAMS } from './model/types'
export {
  canCancelBettingEvent,
  canSettleBettingEvent,
  CANCELLATION_BLOCKED_MESSAGE,
  EVENT_CATEGORIES,
  ODDS_UNAVAILABLE,
  SETTLEMENT_BLOCKED_MESSAGE,
} from './model/types'
export type { PublicBettingEventsAdapter } from './adapters/publicBettingEventsAdapter'
export type {
  CreateBettingEventRequest,
  CreateBettingEventResponse,
  EventCategory,
  BettingEvent,
  BettingEventDetail,
  BettingEventDetailOption,
  BettingEventOption,
  BettingEventForm,
  BettingEventListQuery,
  BettingEventPage,
  BettingEventStatus,
  StalePendingEvent,
  SettleBettingEventRequest,
  SettleBettingEventResponse,
  CancelBettingEventRequest,
  CancelBettingEventResponse,
} from './model/types'

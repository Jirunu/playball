/**
 * @file watched-events
 * @description 인덱서가 감시 및 디코딩하는 스마트 컨트랙트 이벤트 명칭 및 ABI 시그니처 정의
 */

/**
 * PredictionMarket 컨트랙트 감시 이벤트 8종
 */
export const MARKET_EVENTS = [
  'EventCreated',
  'BetPlaced',
  'BetRejected',
  'EventSettled',
  'EventCancelled',
  'Claimed',
  'Refunded',
  'Withdrawn',
] as const;

/** PredictionMarket 감시 이벤트 유니온 타입 */
export type MarketEventName = (typeof MARKET_EVENTS)[number];

/**
 * PointToken 컨트랙트 감시 이벤트 (ERC-20 표준 Transfer)
 */
export const TOKEN_EVENTS = ['Transfer'] as const;

/** PointToken 감시 이벤트 유니온 타입 */
export type TokenEventName = (typeof TOKEN_EVENTS)[number];

/** 인덱서 감시 대상 전체 이벤트 명칭 목록 */
export const WATCHED_EVENT_NAMES = [...MARKET_EVENTS, ...TOKEN_EVENTS] as const;

/** 인덱서 감시 대상 전체 이벤트 유니온 타입 */
export type WatchedEventName = (typeof WATCHED_EVENT_NAMES)[number];

/**
 * PredictionMarket 이벤트 디코딩을 위한 ethers 호환 ABI 시그니처 조각.
 *
 * indexed 파라미터와 데이터 타입 구성은 컨트랙트 바이트코드의 topic0 및 로그 데이터 레이아웃과 일치해야 합니다.
 */
export const MARKET_EVENT_FRAGMENTS = [
  'event EventCreated(uint256 indexed eventId, bytes32 metadataHash, uint64 closesAt, uint8 optionCount, uint256 minBet, uint256 maxBet)',
  'event BetPlaced(uint256 indexed eventId, address indexed bettor, uint8 optionIndex, uint256 amount, uint256 nonce)',
  'event BetRejected(address indexed bettor, uint256 nonce, uint8 reason)',
  'event EventSettled(uint256 indexed eventId, uint8 winningOptionIndex, uint256 totalPool, uint256 winnerPool, uint256 rake)',
  'event EventCancelled(uint256 indexed eventId)',
  'event Claimed(uint256 indexed eventId, address indexed user, uint256 amount)',
  'event Refunded(uint256 indexed eventId, address indexed user, uint256 amount)',
  'event Withdrawn(address indexed user, uint256 amount, uint256 nonce)',
] as const;

/**
 * PointToken(ERC-20) 이벤트 디코딩을 위한 ABI 시그니처 조각.
 */
export const TOKEN_EVENT_FRAGMENTS = [
  'event Transfer(address indexed from, address indexed to, uint256 value)',
] as const;

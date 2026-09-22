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

/**
 * PlayerCard(ERC-721) 컨트랙트 감시 이벤트 (S15P21A503-757)
 *
 * 🔴 **여기에 `Transfer` 를 넣으면 안 된다.** ERC-721 의 `Transfer` 는 ERC-20 과 `topic0` 가
 * 같아(시그니처가 둘 다 `Transfer(address,address,uint256)`) 공용 `Interface` 가 둘을
 * 구분하지 못한다 — 그래서 어댑터가 topic 개수로 가려내 **건너뛴다**(S15P21A503-714).
 *
 * `CardMinted` 는 그 충돌을 피해 가려고 컨트랙트가 따로 낸 로그다
 * ([ADR-0015](../../../../docs/adr/0015-player-card-contract.md) §결정 5). 이름이 겹치지 않아
 * 기존 디코딩 경로를 한 줄도 고치지 않고 붙는다.
 */
export const PLAYER_CARD_EVENTS = ['CardMinted'] as const;

/** PlayerCard 감시 이벤트 유니온 타입 */
export type PlayerCardEventName = (typeof PLAYER_CARD_EVENTS)[number];

/** 인덱서 감시 대상 전체 이벤트 명칭 목록 */
export const WATCHED_EVENT_NAMES = [
  ...MARKET_EVENTS,
  ...TOKEN_EVENTS,
  ...PLAYER_CARD_EVENTS,
] as const;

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

/**
 * PlayerCard(ERC-721) 이벤트 디코딩을 위한 ABI 시그니처 조각 (S15P21A503-757).
 *
 * ⚠️ **`cid` 는 `indexed` 가 아니다.** 동적 타입을 indexed 로 두면 topic 에 원문이 아니라
 * 해시가 실려 DB `imageCid` 와 대조할 수 없다 — 컨트랙트가 그렇게 선언한 이유이고
 * (`PlayerCard.sol` §이벤트), 여기서 `indexed` 를 잘못 붙이면 **디코딩이 조용히 어긋난다.**
 */
export const PLAYER_CARD_EVENT_FRAGMENTS = [
  'event CardMinted(uint256 indexed tokenId, address indexed owner, string cid)',
] as const;

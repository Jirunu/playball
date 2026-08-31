// 인덱서가 읽는 이벤트 목록. 컨트랙트별로 나눠 둔 이유는 커서가 주소마다 따로이기 때문이다 —
// 어느 주소에서 어떤 이벤트가 나오는지가 곧 커서 하나가 담당하는 범위다.
//
// **출처: Phase 0 합의 가이드 D1** (컨트랙트 인터페이스 확정분).
// 이름·타입·indexed 여부가 그 문서와 한 글자도 다르면 안 된다 — 다르면 topic0 이 어긋나
// 로그를 조용히 건너뛴다. 아래 rpc-chain.adapter.spec.ts 가 topic0 을 고정값으로 잠근다.
//
// 이 목록이 바뀌면 함께 바뀌는 것:
//   · 목 어댑터 픽스처 (S15P21A503-158)
//   · HANDLERS 레지스트리 키 (핸들러 티켓들)
//
// 이 파일에는 **이름과 조각만** 둔다. 어느 주소를 볼지는 env 가 정하고(chain.module.ts),
// 무엇을 할지는 핸들러가 정한다.

/**
 * PredictionMarket 의 이벤트 8종.
 *
 * 베팅 한 건의 생애가 이 목록에 그대로 나타난다 —
 * 생성(EventCreated) → 참가/거절(BetPlaced·BetRejected) → 정산/취소(EventSettled·EventCancelled)
 * → 수령/환불(Claimed·Refunded). Withdrawn 은 포인트 인출(소각)이다.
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
export type MarketEventName = (typeof MARKET_EVENTS)[number];

/**
 * PointToken 의 이벤트.
 *
 * 표준 ERC20 `Transfer` 하나뿐이다 — 민팅은 `from = 0x0`, 소각은 `to = 0x0` 으로 표현된다.
 * 별도 Mint/Burn 이벤트를 두지 않는 것이 클로즈드 포인트 토큰의 설계다(S15P21A503-173).
 */
export const TOKEN_EVENTS = ['Transfer'] as const;
export type TokenEventName = (typeof TOKEN_EVENTS)[number];

export const WATCHED_EVENT_NAMES = [...MARKET_EVENTS, ...TOKEN_EVENTS] as const;
export type WatchedEventName = (typeof WATCHED_EVENT_NAMES)[number];

// ─────────────────────────────────────────────────────────────
// ABI 조각 — rpc 어댑터가 로그를 디코딩하는 데 쓴다
// ─────────────────────────────────────────────────────────────
//
// **이름만으로는 로그를 파싱할 수 없다.** 파라미터 타입과 indexed 여부까지 맞아야
// topic0(= keccak256(시그니처))이 일치하고, 어긋난 조각은 로그를 **조용히 건너뛴다.**
// 그래서 이름(위)과 조각(아래)을 따로 둔다.

/**
 * PredictionMarket 이벤트 조각 — 합의 가이드 D1 그대로.
 *
 * `indexed` 를 옮겨 적을 때 특히 조심해야 한다. indexed 필드는 로그의 `topics` 로 올라가고
 * 나머지는 `data` 에 들어가는데, 이 배치가 틀리면 **topic0 은 맞는데 디코딩 값이 어긋난다** —
 * 조각이 아예 없는 것보다 찾기 어려운 종류의 실패다.
 *
 * 인자 의미(가이드 D1·D8):
 *   BetRejected.reason  — §4-5 거절 사유 코드. bets.failReason 으로 옮겨 적는다
 *   EventSettled.rake   — 수수료 5%. totalPool×95/100 을 나눗셈 마지막에 한 번만 한다
 *   Withdrawn           — 포인트 소각(인출). PointToken 의 Transfer(to=0x0)와 짝이다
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
 * PointToken 은 **표준 ERC20 `Transfer`** 만 쓴다(S15P21A503-173).
 * 표준이라 컨트랙트 구현과 무관하게 시그니처를 단정할 수 있다.
 */
export const TOKEN_EVENT_FRAGMENTS = [
  'event Transfer(address indexed from, address indexed to, uint256 value)',
] as const;

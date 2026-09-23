// 공개 표면. 여기에 로직을 두지 않는다 — 무엇이 공유 자산인지 한눈에 보이게 하는 목록이다.
//
// 상대 경로에 .js 를 붙인다. ESM 산출물(dist/esm)이 표준 ESM 으로 유효하려면 확장자가
// 있어야 한다 — 없으면 Vite 처럼 확장자를 보정해 주는 번들러에서만 로드된다.
// TypeScript 는 './x.js' 를 './x.ts' 로 해석하므로 CJS 산출물도 그대로 동작한다.
// 스펙 파일은 빌드 대상이 아니라(tsconfig.build.json 이 제외) 확장자를 붙이지 않았다.

export { CHARGE_AMOUNT_MAX, CHARGE_AMOUNT_MIN } from './charge-amount.js';

export { CHATBOT_LINK_KINDS, type ChatbotLinkKind } from './chatbot-links.js';

export {
  CONSENT_TYPES,
  CONSENT_VERSIONS,
  type ConsentType,
} from './consents.js';

export {
  BET_EIP712_TYPES,
  CLAIM_EIP712_TYPES,
  EIP712_DOMAIN_NAME,
  EIP712_DOMAIN_VERSION,
  MINT_CARD_EIP712_TYPES,
  PLAYER_CARD_EIP712_DOMAIN_NAME,
  PLAYER_CARD_EIP712_DOMAIN_VERSION,
  WITHDRAW_EIP712_TYPES,
  buildEip712Domain,
  buildPlayerCardEip712Domain,
  type BetSignaturePayload,
  type ClaimSignaturePayload,
  type Eip712Domain,
  type MintCardSignaturePayload,
  type WithdrawSignaturePayload,
} from './eip712.js';

export { computeMetadataHash, type EventMetadata } from './metadata-hash.js';

export {
  NFT_MINT_COST,
  NFT_MINT_STATUSES,
  type NftMintStatus,
} from './nft-mint.js';

export {
  MOCK_PAYMENT_RESULTS,
  type MockPaymentResult,
} from './mock-payment.js';

export { issueNonce } from './nonce.js';

export { NOTIFICATION_TYPES, type NotificationType } from './notifications.js';

export {
  overpromisesAgainstChain,
  quotePayout,
  type PayoutQuote,
} from './payout-quote.js';

export {
  REJECT_REASONS,
  REJECT_REASON_MESSAGES,
  SERVER_REJECT_REASONS,
  rejectReasonFromNumber,
  type RejectReasonCode,
  type RejectReasonNumber,
  type ServerRejectReasonCode,
} from './reject-reasons.js';

export { NO_WINNER_OPTION_INDEX } from './settlement.js';

export {
  BETTING_EVENT_STATUSES,
  BET_STATUSES,
  CHARGE_STATUSES,
  KBO_GAME_STATUSES,
  POINT_DIRECTIONS,
  POINT_TRANSACTION_STATUSES,
  RAFFLE_EVENT_STATUSES,
  TX_BATCH_STATUSES,
  USER_ROLES,
  WITHDRAW_STATUSES,
  type BetStatus,
  type BettingEventStatus,
  type ChargeStatus,
  type KboGameStatus,
  type PointDirection,
  type PointTransactionState,
  type PointTransactionStatus,
  type RaffleEventStatus,
  type TxBatchStatus,
  type UserRole,
  type WithdrawStatus,
} from './statuses.js';

export { KBO_TEAMS, type KboTeamCode } from './teams.js';

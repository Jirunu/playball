/**
 * @file args
 * @description 온체인 이벤트 로그 인자(Record<string, unknown>)를 타입 안전한 도메인 프로젝션 인자로 파싱 및 정규화하는 유틸리티
 */

import { getAddress } from 'ethers';

/**
 * 인자 파싱 결과 판정 타입 (Result 패턴).
 * 파싱 실패 시 예외를 던지지 않고 실패 사유를 값으로 반환하여 인덱서 커서의 지속적 롤백을 방지합니다.
 */
export type ParseResult<T> =
  { ok: true; value: T } | { ok: false; reason: string };

/** 파서 내부 예외 (attempt 경계에서 ParseResult로 변환됨) */
class ArgsError extends Error {}

function pick(args: Record<string, unknown>, key: string): unknown {
  const value = args[key];
  if (value === undefined || value === null) {
    throw new ArgsError(`${key} 가 없다`);
  }
  return value;
}

/** 10진수 문자열을 BigInt로 파싱 */
function decimal(args: Record<string, unknown>, key: string): bigint {
  const value = pick(args, key);
  if (typeof value !== 'string') {
    throw new ArgsError(`${key} 가 문자열이 아니다: ${typeof value}`);
  }
  if (!/^\d+$/.test(value)) {
    throw new ArgsError(`${key} 가 10진수 문자열이 아니다: ${value}`);
  }
  return BigInt(value);
}

/** 작은 범위 정수 파싱 (Prisma Int 컬럼용) */
function smallInt(
  args: Record<string, unknown>,
  key: string,
  max: number,
): number {
  const value = decimal(args, key);
  if (value > BigInt(max)) {
    throw new ArgsError(`${key} 가 ${max} 를 넘는다: ${value.toString()}`);
  }
  return Number(value);
}

/** 이더리움 주소 검증 및 소문자 정규화 */
function address(args: Record<string, unknown>, key: string): string {
  const value = pick(args, key);
  if (typeof value !== 'string') {
    throw new ArgsError(`${key} 가 문자열이 아니다: ${typeof value}`);
  }
  try {
    return getAddress(value).toLowerCase();
  } catch {
    throw new ArgsError(`${key} 가 주소가 아니다: ${value}`);
  }
}

/** bytes32 64자리 hex 문자열 검증 */
function bytes32(args: Record<string, unknown>, key: string): string {
  const value = pick(args, key);
  if (typeof value !== 'string' || !/^0x[0-9a-fA-F]{64}$/.test(value)) {
    throw new ArgsError(`${key} 가 0x + 64자 hex 가 아니다: ${String(value)}`);
  }
  return value;
}

/** 불투명 식별자 문자열 검증 */
function opaqueId(args: Record<string, unknown>, key: string): string {
  const value = pick(args, key);
  if (typeof value !== 'string' || value.length === 0) {
    throw new ArgsError(`${key} 가 비어 있지 않은 문자열이 아니다`);
  }
  if (value.length > 100) {
    throw new ArgsError(`${key} 가 100자를 넘는다`);
  }
  return value;
}

/** 온체인 unix 초 타임스탬프를 Date 객체로 변환 */
function secondsToDate(args: Record<string, unknown>, key: string): Date {
  const seconds = decimal(args, key);
  return new Date(Number(seconds) * 1000);
}

/** 파서 실행 경계: ArgsError를 포착하여 ParseResult로 변환 */
function attempt<T>(parse: () => T): ParseResult<T> {
  try {
    return { ok: true, value: parse() };
  } catch (error) {
    if (error instanceof ArgsError) {
      return { ok: false, reason: error.message };
    }
    throw error;
  }
}

/**
 * EventCreated 이벤트 인자 정의
 */
export interface EventCreatedArgs {
  /** 온체인 이벤트 ID */
  eventId: string;
  /** 메타데이터 해시 */
  metadataHash: string;
  /** 마감 일시 */
  closesAt: Date;
  /** 선택지 개수 */
  optionCount: number;
  /** 최소 베팅 금액 */
  minBet: bigint;
  /** 최대 베팅 금액 */
  maxBet: bigint;
}

/**
 * EventCreated 이벤트 로그 인자를 파싱합니다.
 */
export function parseEventCreated(
  args: Record<string, unknown>,
): ParseResult<EventCreatedArgs> {
  return attempt(() => ({
    eventId: opaqueId(args, 'eventId'),
    metadataHash: bytes32(args, 'metadataHash'),
    closesAt: secondsToDate(args, 'closesAt'),
    optionCount: smallInt(args, 'optionCount', 255),
    minBet: decimal(args, 'minBet'),
    maxBet: decimal(args, 'maxBet'),
  }));
}

/**
 * Transfer (PointToken) 이벤트 인자 정의
 */
export interface TransferArgs {
  /** 출금 지갑 주소 (소문자 hex, 민팅 시 ZERO_ADDRESS) */
  from: string;
  /** 입금 지갑 주소 (소문자 hex, 소각 시 ZERO_ADDRESS) */
  to: string;
  /** 전송 포인트 수량 */
  value: bigint;
}

/**
 * Transfer 이벤트 로그 인자를 파싱합니다.
 */
export function parseTransfer(
  args: Record<string, unknown>,
): ParseResult<TransferArgs> {
  return attempt(() => ({
    from: address(args, 'from'),
    to: address(args, 'to'),
    value: decimal(args, 'value'),
  }));
}

/** 논스를 정규형 10진수 문자열로 반환 */
function nonce(args: Record<string, unknown>, key: string): string {
  return decimal(args, key).toString();
}

/**
 * BetPlaced 이벤트 인자 정의
 */
export interface BetPlacedArgs {
  /** 온체인 이벤트 ID */
  eventId: string;
  /** 베팅 참여자 지갑 주소 */
  bettor: string;
  /** 선택지 번호 */
  optionIndex: number;
  /** 베팅 금액 */
  amount: bigint;
  /** 정규형 10진수 논스 문자열 */
  nonce: string;
}

/**
 * BetPlaced 이벤트 로그 인자를 파싱합니다.
 */
export function parseBetPlaced(
  args: Record<string, unknown>,
): ParseResult<BetPlacedArgs> {
  return attempt(() => ({
    eventId: opaqueId(args, 'eventId'),
    bettor: address(args, 'bettor'),
    optionIndex: smallInt(args, 'optionIndex', 255),
    amount: decimal(args, 'amount'),
    nonce: nonce(args, 'nonce'),
  }));
}

/**
 * BetRejected 이벤트 인자 정의
 */
export interface BetRejectedArgs {
  /** 베팅 참여자 지갑 주소 */
  bettor: string;
  /** 정규형 10진수 논스 문자열 */
  nonce: string;
  /** 온체인 거절 사유 코드 번호 */
  reason: number;
}

/**
 * BetRejected 이벤트 로그 인자를 파싱합니다.
 */
export function parseBetRejected(
  args: Record<string, unknown>,
): ParseResult<BetRejectedArgs> {
  return attempt(() => ({
    bettor: address(args, 'bettor'),
    nonce: nonce(args, 'nonce'),
    reason: smallInt(args, 'reason', 255),
  }));
}

/**
 * EventSettled 이벤트 인자 정의
 */
export interface EventSettledArgs {
  eventId: string;
  winningOptionIndex: number;
  totalPool: bigint;
  winnerPool: bigint;
  rake: bigint;
}

/**
 * EventSettled 이벤트 로그 인자를 파싱합니다.
 */
export function parseEventSettled(
  args: Record<string, unknown>,
): ParseResult<EventSettledArgs> {
  return attempt(() => ({
    eventId: opaqueId(args, 'eventId'),
    winningOptionIndex: smallInt(args, 'winningOptionIndex', 255),
    totalPool: decimal(args, 'totalPool'),
    winnerPool: decimal(args, 'winnerPool'),
    rake: decimal(args, 'rake'),
  }));
}

/**
 * EventCancelled 이벤트 인자 정의
 */
export interface EventCancelledArgs {
  eventId: string;
}

/**
 * EventCancelled 이벤트 로그 인자를 파싱합니다.
 */
export function parseEventCancelled(
  args: Record<string, unknown>,
): ParseResult<EventCancelledArgs> {
  return attempt(() => ({
    eventId: opaqueId(args, 'eventId'),
  }));
}

/**
 * Claimed / Refunded 이벤트 인자 정의 (S15P21A503-196).
 *
 * **두 로그의 모양이 같다.** 컨트랙트가 이벤트 상태에 따라 이름만 나눴을 뿐이고
 * (`PredictionMarket.claimFor`), 백엔드가 할 일은 양쪽이 동일하다 — 수령 표시 + 잔액 증액.
 */
export interface ClaimedArgs {
  /** 온체인 이벤트 ID */
  eventId: string;
  /** 수령자 지갑 주소 (소문자 hex) */
  user: string;
  /** 실제로 지급된 금액. **우리가 계산한 payoutAmount 가 아니라 체인이 보낸 값이다** */
  amount: bigint;
}

/**
 * Claimed 이벤트 로그 인자를 파싱합니다.
 */
export function parseClaimed(
  args: Record<string, unknown>,
): ParseResult<ClaimedArgs> {
  return attempt(() => ({
    eventId: opaqueId(args, 'eventId'),
    user: address(args, 'user'),
    amount: decimal(args, 'amount'),
  }));
}

/**
 * Refunded 이벤트 로그 인자를 파싱합니다. 인자 구성이 `Claimed` 와 같습니다.
 */
export function parseRefunded(
  args: Record<string, unknown>,
): ParseResult<ClaimedArgs> {
  return parseClaimed(args);
}

/**
 * Withdrawn 이벤트 인자 정의 (S15P21A503-199).
 *
 * **`nonce` 가 이 로그의 존재 이유다.** 같은 트랜잭션이 `Transfer(user → 0x0)` 도 함께
 * 남기지만 그쪽에는 요청 식별자가 없어, 같은 금액의 인출이 둘 떠 있으면 어느 줄의 소각인지
 * 구분할 수 없다. 이 값이 `point_transactions.nonce` 와 정확히 맞물린다.
 */
export interface WithdrawnArgs {
  /** 인출한 지갑 주소 (소문자 hex) */
  user: string;
  /** 실제로 소각된 금액. 체인이 보낸 값이다 */
  amount: bigint;
  /** 정규형 10진수 논스 문자열 — 원장 줄을 찾는 열쇠 */
  nonce: string;
}

/**
 * Withdrawn 이벤트 로그 인자를 파싱합니다.
 */
export function parseWithdrawn(
  args: Record<string, unknown>,
): ParseResult<WithdrawnArgs> {
  return attempt(() => ({
    user: address(args, 'user'),
    amount: decimal(args, 'amount'),
    nonce: nonce(args, 'nonce'),
  }));
}

/**
 * CardMinted (PlayerCard) 이벤트 인자 정의 (S15P21A503-757).
 *
 * **`cid` 가 이 로그의 존재 이유다.** `tokenId` 만 필요했다면 ERC-721 의 `Transfer` 로도
 * 충분했겠지만 그쪽은 ERC-20 과 `topic0` 가 겹친다. 컨트랙트가 발행당 약 2,500 가스를 더 써서
 * `cid` 를 실어 보낸 것은 **핸들러가 `tokenURI()` 를 조회할 수 없기 때문**이다(불변식 1:
 * 외부 네트워크 호출 금지). 이 값이 `nft_mints.imageCid` 와 맞물려 *"이 토큰이 정말 그 행의
 * 것인가"* 를 답한다 (ADR-0015 §결정 5).
 */
export interface CardMintedArgs {
  /** 체인이 정한 토큰 번호. 1부터 순차이고 0 을 쓰지 않는다 */
  tokenId: bigint;
  /** 카드를 받은 지갑 주소 (소문자 hex) */
  owner: string;
  /** `ipfs://` 접두사 없는 이미지 CID. `nft_mints.imageCid` 와 대조한다 */
  cid: string;
}

/**
 * CardMinted 이벤트 로그 인자를 파싱합니다.
 *
 * `cid` 에 `opaqueId` 를 쓰는 이유는 **100자 상한**이다 — `imageCid` 컬럼이 `VarChar(100)` 이라
 * 더 긴 값은 애초에 그 행의 것일 수 없다.
 */
export function parseCardMinted(
  args: Record<string, unknown>,
): ParseResult<CardMintedArgs> {
  return attempt(() => ({
    tokenId: decimal(args, 'tokenId'),
    owner: address(args, 'owner'),
    cid: opaqueId(args, 'cid'),
  }));
}

export { address, bytes32, decimal, opaqueId, secondsToDate, smallInt };

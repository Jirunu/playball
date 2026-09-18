import { REJECT_REASONS, type RejectReasonCode } from '@app/shared';
import { getAddress, keccak256, toUtf8Bytes } from 'ethers';
import type { NormalizedChainEvent } from '../../src/clients/chain/chain.port';

// 목 어댑터에 흘려 넣을 이벤트 빌더.
//
// **이 파일의 값은 "만든다" 가 아니라 "진짜와 같다는 것이 증명된다" 에 있다.**
// chain-events.integration-spec.ts 가 여기서 만든 이벤트를 거꾸로 raw log 로 인코딩한 뒤
// RpcChainAdapter 와 **같은 정규화 경로**로 디코딩해 원본과 비교한다. 어긋나면 깨진다.
//
// ⚠️ **여기서 어댑터를 import 하지 않는다.** 나중에 src/indexer/** 의 핸들러 스펙이 이
//    픽스처를 쓰게 되는데, 픽스처가 어댑터를 물고 있으면 depcruise 의
//    ports-only-no-adapter-import 규칙(src/indexer → src/clients/*/adapters 금지)에
//    전이적으로 걸린다. 어댑터 의존은 적합성 스펙 한 곳에만 둔다.

// 정규화 규약(chain.port.ts): 모든 정수 타입은 10진 문자열이다.
// ethers 는 uint8 도 uint256 도 bigint 로 돌려주므로 폭에 상관없이 같은 처리다.
function dec(value: bigint | number | string): string {
  return BigInt(value).toString();
}

/**
 * 읽기 쉬운 합성 주소. **실제 배포 주소를 쓰지 않는다** — 로컬 체인은 휘발성이라
 * 재배포마다 주소가 바뀌고, 픽스처가 그것을 따라다닐 이유가 없다.
 *
 * 체크섬 표기로 만드는 이유: ethers 가 로그를 디코딩할 때 주소를 체크섬으로 돌려주므로,
 * 소문자로 두면 적합성 검증에서 어긋난다. **DB 는 소문자로 저장하니 핸들러가
 * `toLowerCase()` 를 해야 한다** — 그 사실이 이 픽스처로 드러난다.
 *
 * ⚠️ **니블에 a~f 중 하나를 쓴다. 숫자만으로 만들면 안 된다.**
 * EIP-55 체크섬은 a~f 글자의 대소문자만 바꾸므로, `0x1111…1111` 처럼 숫자뿐인 주소는
 * 체크섬과 소문자가 **같은 문자열**이 된다. 그러면 "픽스처가 소문자를 냈다" 는 실수를
 * 적합성 테스트가 잡지 못한다 — 실제로 한 번 놓쳤다.
 * `chain-events.integration-spec.ts` 가 대문자 포함을 단언해 이 조건을 지킨다.
 */
function addr(nibble: string): string {
  return getAddress(`0x${nibble.repeat(40)}`);
}

/** 0x + 64자 hex. txHash · blockHash · bytes32 에 쓴다. */
function hash32(label: string): string {
  return keccak256(toUtf8Bytes(label));
}

export const FIXTURE_CHAIN_ID = 31337;

export const MARKET_ADDRESS = addr('a');
export const TOKEN_ADDRESS = addr('b');
/** 카드 NFT 컨트랙트. 세 번째 감시 주소다 (S15P21A503-756). */
export const PLAYER_CARD_ADDRESS = addr('c');

export const BETTOR_A = addr('d');
export const BETTOR_B = addr('e');

/** 민팅은 from, 소각은 to 가 이 주소다 (S15P21A503-173). */
export const ZERO_ADDRESS = `0x${'0'.repeat(40)}`;

/**
 * `blockNumber` 가 없다 — 목 어댑터가 `emit()` 시점의 높이로 채운다.
 * 그래서 "몇 번째 블록인가" 는 픽스처가 아니라 **테스트의 재생 순서**가 정한다.
 */
export type ChainEventFixture = Omit<NormalizedChainEvent, 'blockNumber'>;

interface LogMeta {
  /** 같은 트랜잭션에 여러 로그를 담고 싶을 때 지정한다. */
  txHash?: string;
  /** 블록 안 일련번호. 같은 블록에서 순서를 시험할 때 쓴다. */
  logIndex?: number;
}

function marketEvent(
  eventName: string,
  args: Record<string, unknown>,
  meta: LogMeta = {},
): ChainEventFixture {
  return {
    chainId: FIXTURE_CHAIN_ID,
    blockHash: hash32(`block:${eventName}`),
    txHash: meta.txHash ?? hash32(`tx:${eventName}`),
    logIndex: meta.logIndex ?? 0,
    address: MARKET_ADDRESS,
    eventName,
    args,
  };
}

// ─────────────────────────────────────────────────────────────
// PredictionMarket 8종 — watched-events.ts 의 MARKET_EVENT_FRAGMENTS 순서
// ─────────────────────────────────────────────────────────────

export function eventCreated(
  p: {
    eventId: bigint | number | string;
    /** 생략하면 eventId 로 결정적 해시를 만든다. */
    metadataHash?: string;
    /** 유닉스 **초**. 컨트랙트가 uint64 로 받는다. */
    closesAt: number;
    optionCount: number;
    minBet: bigint | number | string;
    maxBet: bigint | number | string;
  },
  meta?: LogMeta,
): ChainEventFixture {
  return marketEvent(
    'EventCreated',
    {
      eventId: dec(p.eventId),
      metadataHash: p.metadataHash ?? hash32(`meta:${String(p.eventId)}`),
      closesAt: dec(p.closesAt),
      optionCount: dec(p.optionCount),
      minBet: dec(p.minBet),
      maxBet: dec(p.maxBet),
    },
    meta,
  );
}

export function betPlaced(
  p: {
    eventId: bigint | number | string;
    bettor: string;
    optionIndex: number;
    amount: bigint | number | string;
    nonce: bigint | number | string;
  },
  meta?: LogMeta,
): ChainEventFixture {
  return marketEvent(
    'BetPlaced',
    {
      eventId: dec(p.eventId),
      bettor: getAddress(p.bettor),
      optionIndex: dec(p.optionIndex),
      amount: dec(p.amount),
      nonce: dec(p.nonce),
    },
    meta,
  );
}

/**
 * 거절은 **이벤트 단위가 아니다** — eventId 가 없다.
 * (bettor, nonce) 로 접수 건을 되짚는다. 트랜잭션이 교체되면 해시는 바뀌지만 논스는 안 바뀐다.
 */
export function betRejected(
  p: {
    bettor: string;
    nonce: bigint | number | string;
    /** 코드로 받아 번호로 옮긴다 — 번호를 손으로 적지 않는다(§4-5 표가 한 벌이다). */
    reason: RejectReasonCode;
  },
  meta?: LogMeta,
): ChainEventFixture {
  return marketEvent(
    'BetRejected',
    {
      bettor: getAddress(p.bettor),
      nonce: dec(p.nonce),
      reason: dec(reasonNumber(p.reason)),
    },
    meta,
  );
}

/** 코드 → 온체인 uint8. `@app/shared` 의 표에서 찾는다. */
export function reasonNumber(code: RejectReasonCode): number {
  const found = REJECT_REASONS.find((r) => r.code === code);
  // 타입상 못 찾을 수 없지만, 표가 바뀌었을 때 조용히 0 이 되는 것을 막는다.
  if (found === undefined)
    throw new Error(`알 수 없는 거절 사유 코드: ${code}`);
  return found.reason;
}

export function eventSettled(
  p: {
    eventId: bigint | number | string;
    winningOptionIndex: number;
    totalPool: bigint | number | string;
    winnerPool: bigint | number | string;
    rake: bigint | number | string;
  },
  meta?: LogMeta,
): ChainEventFixture {
  return marketEvent(
    'EventSettled',
    {
      eventId: dec(p.eventId),
      winningOptionIndex: dec(p.winningOptionIndex),
      totalPool: dec(p.totalPool),
      winnerPool: dec(p.winnerPool),
      rake: dec(p.rake),
    },
    meta,
  );
}

export function eventCancelled(
  p: { eventId: bigint | number | string },
  meta?: LogMeta,
): ChainEventFixture {
  return marketEvent('EventCancelled', { eventId: dec(p.eventId) }, meta);
}

export function claimed(
  p: {
    eventId: bigint | number | string;
    user: string;
    amount: bigint | number | string;
  },
  meta?: LogMeta,
): ChainEventFixture {
  return marketEvent(
    'Claimed',
    {
      eventId: dec(p.eventId),
      user: getAddress(p.user),
      amount: dec(p.amount),
    },
    meta,
  );
}

export function refunded(
  p: {
    eventId: bigint | number | string;
    user: string;
    amount: bigint | number | string;
  },
  meta?: LogMeta,
): ChainEventFixture {
  return marketEvent(
    'Refunded',
    {
      eventId: dec(p.eventId),
      user: getAddress(p.user),
      amount: dec(p.amount),
    },
    meta,
  );
}

/** 포인트 인출(소각). PointToken 의 `Transfer(to = 0x0)` 와 짝이다. */
export function withdrawn(
  p: {
    user: string;
    amount: bigint | number | string;
    nonce: bigint | number | string;
  },
  meta?: LogMeta,
): ChainEventFixture {
  return marketEvent(
    'Withdrawn',
    {
      user: getAddress(p.user),
      amount: dec(p.amount),
      nonce: dec(p.nonce),
    },
    meta,
  );
}

// ─────────────────────────────────────────────────────────────
// PointToken — 표준 ERC20 Transfer 하나뿐
// ─────────────────────────────────────────────────────────────

/**
 * `from = 0x0` 이 민팅, `to = 0x0` 이 소각이다.
 * 별도 Mint/Burn 이벤트를 두지 않는 것이 클로즈드 포인트 토큰의 설계다(S15P21A503-173).
 */
export function transfer(
  p: { from: string; to: string; value: bigint | number | string },
  meta: LogMeta = {},
): ChainEventFixture {
  return {
    chainId: FIXTURE_CHAIN_ID,
    blockHash: hash32('block:Transfer'),
    txHash: meta.txHash ?? hash32(`tx:Transfer:${p.from}:${p.to}`),
    logIndex: meta.logIndex ?? 0,
    address: TOKEN_ADDRESS,
    eventName: 'Transfer',
    args: {
      from: getAddress(p.from),
      to: getAddress(p.to),
      value: dec(p.value),
    },
  };
}

/** 충전 확정 — 사용자 지갑으로 민팅한다(S15P21A503-175). */
export function minted(
  p: { to: string; value: bigint | number | string },
  meta?: LogMeta,
): ChainEventFixture {
  return transfer({ from: ZERO_ADDRESS, to: p.to, value: p.value }, meta);
}

/** 인출 확정 — 사용자 지갑에서 소각한다. `Withdrawn` 과 짝으로 온다. */
export function burned(
  p: { from: string; value: bigint | number | string },
  meta?: LogMeta,
): ChainEventFixture {
  return transfer({ from: p.from, to: ZERO_ADDRESS, value: p.value }, meta);
}

// ─────────────────────────────────────────────────────────────
// PlayerCard — CardMinted 하나뿐 (S15P21A503-757)
//
// ⚠️ **ERC-721 `Transfer` 픽스처를 만들지 않는다.** 같은 발행에서 함께 나오지만 어댑터가
//    topic 개수로 가려내 건너뛰므로(S15P21A503-714) 인덱서에 도달하지 않는다. 픽스처로
//    만들어 두면 "목으로는 흐르는데 실체인에서는 안 오는" 경로가 생긴다.
// ─────────────────────────────────────────────────────────────

/**
 * 카드 발행 — 릴레이어의 `mintFor` 가 성공하면 나온다.
 *
 * `cid` 는 `indexed` 가 아니다. 핸들러가 이 값을 `nft_mints.imageCid` 와 대조하므로
 * **원문이 그대로 실려야 한다** (indexed 였다면 해시가 온다).
 */
export function cardMinted(
  p: { tokenId: bigint | number | string; owner: string; cid: string },
  meta: LogMeta = {},
): ChainEventFixture {
  return {
    chainId: FIXTURE_CHAIN_ID,
    blockHash: hash32('block:CardMinted'),
    txHash: meta.txHash ?? hash32(`tx:CardMinted:${dec(p.tokenId)}`),
    logIndex: meta.logIndex ?? 0,
    address: PLAYER_CARD_ADDRESS,
    eventName: 'CardMinted',
    args: {
      tokenId: dec(p.tokenId),
      owner: getAddress(p.owner),
      cid: p.cid,
    },
  };
}

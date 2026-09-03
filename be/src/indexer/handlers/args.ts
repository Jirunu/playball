import { getAddress } from 'ethers';

// 체인 이벤트의 `args` 를 DB 가 쓸 수 있는 값으로 좁힌다.
//
// **왜 필요한가** — `NormalizedChainEvent.args` 는 `Record<string, unknown>` 이다. 포트가
// 이벤트를 몰라야 어댑터를 갈아끼울 수 있으므로 그 타입이 맞다(chain.port.ts). 대가로
// 핸들러가 아무 값이나 꺼내 쓸 수 있고, **틀린 값도 타입이 잡지 못한다.**
// 파서를 두면 그 자리가 유일한 관문이 된다.
//
// **흡수하는 어긋남 둘** (S15P21A503-158 이 픽스처를 실제 모양으로 강제하면서 드러났다)
//
//   | 체인이 주는 것            | DB 가 요구하는 것        |
//   |---------------------------|--------------------------|
//   | 주소가 체크섬 `0xDDdD…`    | 소문자 (users.walletAddress) |
//   | 정수가 문자열 `"0"`        | `Int` / `BigInt`         |
//
// 둘 다 안 맞추면 **조용히 어긋난다** — 조회가 0건이 되는데 에러는 안 난다.
//
// **던지지 않는다.** 핸들러가 던지면 인덱서 트랜잭션이 롤백되고 커서가 안 움직여서
// 같은 구간을 영영 통과하지 못하고 매 틱 실패만 반복한다. 그래서 파서는 예외 대신
// `ParseResult` 를 돌려주고, 호출자가 `ok` 를 보고 건너뛸지 결정한다.
// (`@app/shared` 의 `rejectReasonFromNumber` 가 같은 이유로 `undefined` 를 돌려준다.)

/** 파싱 결과. 실패를 값으로 돌려주므로 호출자가 잊고 넘어갈 수 없다. */
export type ParseResult<T> =
  { ok: true; value: T } | { ok: false; reason: string };

/** 파서 내부에서만 쓰는 예외. 경계에서 `ParseResult` 로 바뀐다. */
class ArgsError extends Error {}

function pick(args: Record<string, unknown>, key: string): unknown {
  const value = args[key];
  if (value === undefined || value === null) {
    throw new ArgsError(`${key} 가 없다`);
  }
  return value;
}

/**
 * 10진 문자열 정수. `uint*`/`int*` 는 폭에 상관없이 이 모양으로 온다 —
 * ethers 가 `uint8` 도 `bigint` 로 돌려주고, 어댑터의 정규화가 전부 문자열로 누른다.
 */
function decimal(args: Record<string, unknown>, key: string): bigint {
  const value = pick(args, key);
  if (typeof value !== 'string') {
    throw new ArgsError(`${key} 가 문자열이 아니다: ${typeof value}`);
  }
  // 0x 접두사나 지수 표기가 섞이면 BigInt 해석이 달라진다. 10진수만 받는다.
  if (!/^\d+$/.test(value)) {
    throw new ArgsError(`${key} 가 10진수 문자열이 아니다: ${value}`);
  }
  return BigInt(value);
}

/** `uint8` 처럼 작은 정수. Prisma `Int` 컬럼에 넣는다. */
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

/**
 * 주소. **소문자로 낮춘다** — DB 저장 규칙이 소문자다(`users.walletAddress`).
 * `getAddress` 를 먼저 통과시켜 체크섬이 틀린 주소를 걸러낸다.
 */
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

/** `bytes32`. utf8 로 디코딩하지 않는다 — 임의의 32바이트가 항상 유효한 utf8 은 아니다. */
function bytes32(args: Record<string, unknown>, key: string): string {
  const value = pick(args, key);
  if (typeof value !== 'string' || !/^0x[0-9a-fA-F]{64}$/.test(value)) {
    throw new ArgsError(`${key} 가 0x + 64자 hex 가 아니다: ${String(value)}`);
  }
  return value;
}

/**
 * 온체인 식별자. **불투명 문자열로 다룬다.**
 *
 * `chain.port.ts` 가 "핸들러는 id 의 모양에 의존하면 안 된다" 고 못 박았다 —
 * 목 어댑터는 가독성을 위해 더 짧은 값을 쓸 수 있다. 그래서 숫자로 바꾸지 않고
 * 비어 있지 않은 문자열인지만 본다. `betting_events.chainEventId` 가 `VarChar(100)` 이다.
 */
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

/** 유닉스 **초** → `Date`. 컨트랙트는 `uint64` 초를 쓰고 DB 는 `Timestamptz` 다. */
function secondsToDate(args: Record<string, unknown>, key: string): Date {
  const seconds = decimal(args, key);
  // Date 는 밀리초를 받는다. 초를 그대로 넘기면 1970년이 된다.
  return new Date(Number(seconds) * 1000);
}

/** 경계 — 내부 예외를 결과 값으로 바꾼다. */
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

// ─────────────────────────────────────────────────────────────
// 이벤트별 파서
// ─────────────────────────────────────────────────────────────

/**
 * `EventCreated(uint256 eventId, bytes32 metadataHash, uint64 closesAt,
 *               uint8 optionCount, uint256 minBet, uint256 maxBet)`
 */
export interface EventCreatedArgs {
  /** `betting_events.chainEventId`. 불투명 문자열이다 */
  eventId: string;
  /** 온체인 커밋 해시. 대기소 메타로 재계산한 값과 대조한다 */
  metadataHash: string;
  closesAt: Date;
  /** 만들 선택지 개수. **로그가 확정한다** */
  optionCount: number;
  minBet: bigint;
  maxBet: bigint;
}

export function parseEventCreated(
  args: Record<string, unknown>,
): ParseResult<EventCreatedArgs> {
  return attempt(() => ({
    eventId: opaqueId(args, 'eventId'),
    metadataHash: bytes32(args, 'metadataHash'),
    closesAt: secondsToDate(args, 'closesAt'),
    // uint8 이므로 255 가 상한이다. 선택지가 그보다 많을 일은 없다.
    optionCount: smallInt(args, 'optionCount', 255),
    minBet: decimal(args, 'minBet'),
    maxBet: decimal(args, 'maxBet'),
  }));
}

/**
 * 표준 ERC20 `Transfer(address indexed from, address indexed to, uint256 value)`.
 *
 * **민팅과 소각이 이 하나로 표현된다** — 클로즈드 포인트 토큰이라 별도 Mint/Burn
 * 이벤트를 두지 않았다(S15P21A503-173).
 *
 *   `from = 0x0` → 민팅 (충전 확정)   `to = 0x0` → 소각 (인출 확정)
 *
 * 두 주소를 **소문자로 낮추는 것이 이 파서의 핵심 역할**이다. 체인은 체크섬 표기
 * (`0xDDdD…`)로 주는데 `users.walletAddress` 는 소문자로 저장된다
 * (`auth.service.ts` 가 `toLowerCase()` 한다). 안 맞추면 조회가 0건이 되는데
 * **에러는 안 난다** — 충전이 조용히 반영되지 않는다.
 */
export interface TransferArgs {
  /** 소문자. 민팅이면 `ZERO_ADDRESS` */
  from: string;
  /** 소문자. 소각이면 `ZERO_ADDRESS` */
  to: string;
  value: bigint;
}

export function parseTransfer(
  args: Record<string, unknown>,
): ParseResult<TransferArgs> {
  return attempt(() => ({
    from: address(args, 'from'),
    to: address(args, 'to'),
    value: decimal(args, 'value'),
  }));
}

/**
 * 논스. **10진 문자열로 돌려준다** — `bets.nonce` 가 `String @db.VarChar(78)` 이고
 * **78 은 `2^256 − 1` 의 10진 자릿수**다. 즉 스키마가 이미 이 표기를 뜻한다.
 *
 * `decimal()` 로 검증(10진수만 통과)한 뒤 다시 문자열로 만드는 것이 핵심이다. 그
 * 왕복이 **정규형**을 만든다 — 앞자리 0 도 `0x` 도 남지 않는다. 체인이 `"0001001"` 을
 * 줘도 DB 의 `"1001"` 과 맞는다.
 *
 * ⚠️ 반대쪽(`-185` 접수 API)이 같은 정규형으로 저장해야 조회가 성립한다. 어긋나면
 * **조회가 0건이 되는데 에러는 안 난다.** 그 티켓에 코멘트로 알렸다.
 */
function nonce(args: Record<string, unknown>, key: string): string {
  return decimal(args, key).toString();
}

/**
 * `BetPlaced(uint256 eventId, address bettor, uint8 optionIndex,
 *            uint256 amount, uint256 nonce)`
 */
export interface BetPlacedArgs {
  /** 로그의 온체인 이벤트 id. `betting_events.chainEventId` 와 대조한다 */
  eventId: string;
  /** 소문자 */
  bettor: string;
  optionIndex: number;
  amount: bigint;
  /** 정규형 10진 문자열. `bets` 조회 열쇠의 절반 */
  nonce: string;
}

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
 * `BetRejected(address bettor, uint256 nonce, uint8 reason)`
 *
 * **`eventId` 가 없다.** 거절은 이벤트 단위가 아니라 요청 단위이기 때문이다 — 배치는
 * 한 건이 실패해도 되돌리지 않고 로그를 남긴 뒤 다음 항목으로 넘어간다(합의 가이드
 * §4-5). 그래서 `(bettor, nonce)` 가 접수 건을 되짚는 유일한 열쇠다.
 */
export interface BetRejectedArgs {
  /** 소문자 */
  bettor: string;
  /** 정규형 10진 문자열 */
  nonce: string;
  /**
   * 온체인 사유 번호. **코드 문자열로의 변환은 여기서 하지 않는다** —
   * `@app/shared` 의 `rejectReasonFromNumber` 가 모르는 번호에 `undefined` 를
   * 돌려주므로, 그 폴백을 어떻게 적을지는 핸들러가 정한다.
   */
  reason: number;
}

export function parseBetRejected(
  args: Record<string, unknown>,
): ParseResult<BetRejectedArgs> {
  return attempt(() => ({
    bettor: address(args, 'bettor'),
    nonce: nonce(args, 'nonce'),
    // uint8 이므로 255 가 상한이다. 표(§4-5)는 지금 9개지만 상한은 ABI 가 정한다.
    reason: smallInt(args, 'reason', 255),
  }));
}

/**
 * `EventSettled(uint256 eventId, uint8 winningOptionIndex, uint256 totalPool, uint256 winnerPool, uint256 rake)`
 */
export interface EventSettledArgs {
  eventId: string;
  winningOptionIndex: number;
  totalPool: bigint;
  winnerPool: bigint;
  rake: bigint;
}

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
 * `EventCancelled(uint256 eventId)`
 */
export interface EventCancelledArgs {
  eventId: string;
}

export function parseEventCancelled(
  args: Record<string, unknown>,
): ParseResult<EventCancelledArgs> {
  return attempt(() => ({
    eventId: opaqueId(args, 'eventId'),
  }));
}

// 아래 파서들은 각 핸들러 티켓이 자기 이벤트를 맡을 때 더한다.
// 위 원시 함수(decimal · smallInt · address · bytes32 · opaqueId · secondsToDate)를
// 재사용하면 흡수 규칙이 한 벌로 유지된다.
//   Claimed        S15P21A503-196
//   Refunded       S15P21A503-196
//   Withdrawn      S15P21A503-199 계열
export { address, bytes32, decimal, opaqueId, secondsToDate, smallInt };

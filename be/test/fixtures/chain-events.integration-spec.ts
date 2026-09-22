import { Interface } from 'ethers';
import { MockChainAdapter } from '../../src/clients/chain/adapters/mock-chain.adapter';
import {
  WATCHED_EVENTS,
  toJsonSafeArgs,
} from '../../src/clients/chain/adapters/rpc-chain.adapter';
import { WATCHED_EVENT_NAMES } from '../../src/clients/chain/watched-events';
import {
  BETTOR_A,
  BETTOR_B,
  MARKET_ADDRESS,
  PLAYER_CARD_ADDRESS,
  TOKEN_ADDRESS,
  ZERO_ADDRESS,
  betPlaced,
  betRejected,
  burned,
  cardMinted,
  claimed,
  eventCancelled,
  eventCreated,
  eventSettled,
  minted,
  reasonNumber,
  refunded,
  withdrawn,
  type ChainEventFixture,
} from './chain-events';
import {
  allScenarios,
  cancelledScenario,
  normalScenario,
  rejectedScenario,
  withdrawScenario,
} from './scenarios';

// 픽스처가 **실제 체인 로그와 같은 모양인지** 증명한다.
//
// 왜 필요한가 — 컨트랙트가 스텁이라(모든 함수 revert) 실제 로그를 뽑을 수 없고, 목이 유일한
// 검증 수단이다. 그런데 픽스처를 손으로 적으면 RpcChainAdapter 가 실제로 내는 모양과
// 어긋나도 **아무도 모른다.** 그 어긋남은 S15P21A503-160(실체인 전환)에서야 드러나고,
// 그때는 핸들러 6종을 다시 쓰는 일이 된다.
//
// 증명 방식 — 왕복.
//
//   픽스처 → NormalizedChainEvent
//              ↓ Interface.encodeEventLog  (watched-events.ts 의 조각으로)
//            raw log { topics, data }
//              ↓ parseLog → toJsonSafeArgs  ← RpcChainAdapter 와 **같은 함수**
//            NormalizedChainEvent′
//
//   원본 args === NormalizedChainEvent′ args 여야 한다.
//
// 이 파일이 *integration-spec* 인 이유: be 의 단위 jest 는 rootDir 가 src 라 test/ 를 훑지
// 않는다(be/package.json). 이름이 (e2e|integration)-spec 이어야 실행된다.
// DB 는 쓰지 않는다 — 순수 인코딩·디코딩이다.

const iface = new Interface(WATCHED_EVENTS);

/** 59자 CIDv1 base32. `nft_mints.imageCid` 가 `VarChar(100)` 이라 길이가 의미를 갖는다. */
const FIXTURE_CID = `bafkrei${'a'.repeat(52)}`;

/**
 * 정규화된 args 를 다시 ABI 값으로 되돌린다.
 *
 * `toJsonSafeArgs` 가 bigint 를 문자열로 눌러 놓았으므로, 인코딩하려면 정수 타입만 bigint 로
 * 복원해야 한다. 주소·bytes32 는 문자열 그대로 들어간다.
 */
function toAbiValues(fixture: ChainEventFixture): unknown[] {
  const fragment = iface.getEvent(fixture.eventName);
  if (fragment === null) {
    throw new Error(`ABI 조각이 없다: ${fixture.eventName}`);
  }

  return fragment.inputs.map((input) => {
    const value = fixture.args[input.name];
    if (value === undefined) {
      throw new Error(`${fixture.eventName}.${input.name} 이 픽스처에 없다`);
    }
    const isInteger =
      input.type.startsWith('uint') || input.type.startsWith('int');
    return isInteger ? BigInt(value as string) : value;
  });
}

/** 픽스처 → raw log → 어댑터와 같은 정규화. 실제 체인이 지나는 경로다. */
function roundTrip(fixture: ChainEventFixture): Record<string, unknown> {
  const fragment = iface.getEvent(fixture.eventName);
  if (fragment === null) {
    throw new Error(`ABI 조각이 없다: ${fixture.eventName}`);
  }

  const { topics, data } = iface.encodeEventLog(fragment, toAbiValues(fixture));

  const parsed = iface.parseLog({ topics: [...topics], data });
  if (parsed === null) {
    throw new Error(`디코딩 실패: ${fixture.eventName}`);
  }

  return toJsonSafeArgs(parsed);
}

describe('픽스처가 실제 체인 로그와 같은 모양이다', () => {
  // 10종 각각 하나씩. 인자 조합이 다양할 필요는 없다 —
  // 검증하는 것은 "값" 이 아니라 "모양" 이다.
  const cases: ReadonlyArray<[string, ChainEventFixture]> = [
    [
      'EventCreated',
      eventCreated({
        eventId: 1,
        closesAt: 1_767_225_600,
        optionCount: 2,
        minBet: 100,
        maxBet: 1000,
      }),
    ],
    [
      'BetPlaced',
      betPlaced({
        eventId: 1,
        bettor: BETTOR_A,
        optionIndex: 0,
        amount: 300,
        nonce: 1001,
      }),
    ],
    [
      'BetRejected',
      betRejected({
        bettor: BETTOR_A,
        nonce: 1002,
        reason: 'INSUFFICIENT_BALANCE',
      }),
    ],
    [
      'EventSettled',
      eventSettled({
        eventId: 1,
        winningOptionIndex: 0,
        totalPool: 1000,
        winnerPool: 300,
        rake: 50,
      }),
    ],
    ['EventCancelled', eventCancelled({ eventId: 1 })],
    ['Claimed', claimed({ eventId: 1, user: BETTOR_A, amount: 950 })],
    ['Refunded', refunded({ eventId: 1, user: BETTOR_A, amount: 300 })],
    ['Withdrawn', withdrawn({ user: BETTOR_A, amount: 2500, nonce: 9001 })],
    ['Transfer', minted({ to: BETTOR_A, value: 10_000 })],
    [
      'CardMinted',
      cardMinted({ tokenId: 1, owner: BETTOR_A, cid: FIXTURE_CID }),
    ],
  ];

  it('10종을 모두 덮는다 — 감시 목록과 개수가 같다', () => {
    // 이벤트가 늘었는데 픽스처를 안 만들면 여기서 걸린다.
    expect(cases).toHaveLength(WATCHED_EVENT_NAMES.length);
    expect(new Set(cases.map(([name]) => name))).toEqual(
      new Set(WATCHED_EVENT_NAMES),
    );
  });

  it.each(cases)(
    '%s — 인코딩·디코딩 왕복 후 args 가 같다',
    (_name, fixture) => {
      expect(roundTrip(fixture)).toEqual(fixture.args);
    },
  );

  it.each(cases)('%s — 정수는 10진 문자열이다', (_name, fixture) => {
    const fragment = iface.getEvent(fixture.eventName);

    for (const input of fragment?.inputs ?? []) {
      if (!input.type.startsWith('uint') && !input.type.startsWith('int')) {
        continue;
      }
      const value = fixture.args[input.name];
      expect(typeof value).toBe('string');
      // 10진수만 — 0x 접두사나 지수 표기가 섞이면 BigInt 파싱이 달라진다.
      expect(value as string).toMatch(/^\d+$/);
    }
  });

  it('픽스처 주소에 대문자가 있다 — 체크섬 검증이 작동하기 위한 전제다', () => {
    // EIP-55 체크섬은 a~f 글자의 대소문자만 바꾼다. 숫자뿐인 주소(0x1111…)는
    // 체크섬과 소문자가 같은 문자열이라, 위 왕복 단언이 "픽스처가 소문자를 냈다" 는
    // 실수를 **잡지 못한다.** 실제로 한 번 놓쳐서 이 단언을 넣었다.
    for (const address of [
      MARKET_ADDRESS,
      TOKEN_ADDRESS,
      PLAYER_CARD_ADDRESS,
      BETTOR_A,
      BETTOR_B,
    ]) {
      expect(address).toMatch(/[A-F]/);
    }
  });

  it('CardMinted 는 PLAYER_CARD_ADDRESS 에서 나온다', () => {
    // 커서가 주소마다 따로라(S15P21A503-157), 카드 로그가 토큰 주소에서 나오면
    // "카드 커서만 전진하는가" 같은 성질을 시험할 수 없다.
    const fixture = cardMinted({
      tokenId: 1,
      owner: BETTOR_A,
      cid: FIXTURE_CID,
    });

    expect(fixture.address).toBe(PLAYER_CARD_ADDRESS);
    expect(fixture.address).not.toBe(TOKEN_ADDRESS);
  });

  it.each(cases)('%s — 주소는 0x + 40자 hex 다', (_name, fixture) => {
    const fragment = iface.getEvent(fixture.eventName);

    for (const input of fragment?.inputs ?? []) {
      if (input.type !== 'address') continue;
      expect(fixture.args[input.name] as string).toMatch(/^0x[0-9a-fA-F]{40}$/);
    }
  });

  it('bytes32 는 0x + 64자 hex 다 — utf8 로 디코딩하지 않는다', () => {
    const created = eventCreated({
      eventId: 7,
      closesAt: 1_767_225_600,
      optionCount: 2,
      minBet: 1,
      maxBet: 2,
    });

    expect(created.args.metadataHash as string).toMatch(/^0x[0-9a-fA-F]{64}$/);
  });

  it('로그 메타도 실제 모양이다 — txHash·blockHash 가 0x + 64자', () => {
    for (const [, fixture] of cases) {
      expect(fixture.txHash).toMatch(/^0x[0-9a-fA-F]{64}$/);
      expect(fixture.blockHash).toMatch(/^0x[0-9a-fA-F]{64}$/);
    }
  });
});

describe('주소가 컨트랙트별로 갈린다', () => {
  // 커서가 주소마다 따로이므로(S15P21A503-157), 픽스처가 주소를 섞으면
  // "토큰 커서만 전진하는가" 같은 성질을 시험할 수 없다.
  it('마켓 이벤트 8종은 MARKET_ADDRESS 에서 나온다', () => {
    const marketFixtures = allScenarios().filter(
      (f) => f.eventName !== 'Transfer',
    );

    expect(marketFixtures.length).toBeGreaterThan(0);
    for (const f of marketFixtures) {
      expect(f.address).toBe(MARKET_ADDRESS);
    }
  });

  it('Transfer 는 TOKEN_ADDRESS 에서 나온다', () => {
    const tokenFixtures = allScenarios().filter(
      (f) => f.eventName === 'Transfer',
    );

    expect(tokenFixtures.length).toBeGreaterThan(0);
    for (const f of tokenFixtures) {
      expect(f.address).toBe(TOKEN_ADDRESS);
    }
  });
});

describe('시나리오', () => {
  it('정상 — 생성부터 수령까지 순서대로 온다', () => {
    expect(normalScenario().map((f) => f.eventName)).toEqual([
      'EventCreated',
      'BetPlaced',
      'BetPlaced',
      'EventSettled',
      'Claimed',
    ]);
  });

  it('정상 — 금액의 합이 맞는다', () => {
    const events = normalScenario();
    const bets = events.filter((f) => f.eventName === 'BetPlaced');
    const settled = events.find((f) => f.eventName === 'EventSettled');
    const claim = events.find((f) => f.eventName === 'Claimed');

    const betSum = bets.reduce(
      (acc, f) => acc + BigInt(f.args.amount as string),
      0n,
    );
    const totalPool = BigInt(settled?.args.totalPool as string);
    const rake = BigInt(settled?.args.rake as string);

    // 합이 안 맞으면 핸들러 테스트가 말이 안 되는 값을 검증하게 된다.
    expect(totalPool).toBe(betSum);
    expect(rake).toBe((totalPool * 5n) / 100n);
    expect(BigInt(claim?.args.amount as string)).toBe(totalPool - rake);
  });

  it('거절 — 통과와 거절이 같은 트랜잭션에 담긴다', () => {
    // 배치는 한 건이 실패해도 되돌리지 않는다(§4-5).
    // 같은 txHash + 다른 logIndex 가 그 성질의 표현이다.
    const [, placed, rejected] = rejectedScenario();

    expect(placed?.eventName).toBe('BetPlaced');
    expect(rejected?.eventName).toBe('BetRejected');
    expect(rejected?.txHash).toBe(placed?.txHash);
    expect(rejected?.logIndex).not.toBe(placed?.logIndex);
  });

  it('거절 — 사유가 §4-5 표의 번호로 실린다', () => {
    const rejected = rejectedScenario().find(
      (f) => f.eventName === 'BetRejected',
    );

    expect(rejected?.args.reason).toBe(
      String(reasonNumber('INSUFFICIENT_BALANCE')),
    );
  });

  it('거절 — eventId 가 없다', () => {
    // 거절은 이벤트 단위가 아니라 (bettor, nonce) 로 되짚는다.
    const rejected = rejectedScenario().find(
      (f) => f.eventName === 'BetRejected',
    );

    expect(rejected?.args).not.toHaveProperty('eventId');
    expect(rejected?.args).toHaveProperty('nonce');
  });

  it('취소 — 환불 합이 총액과 같다 (수수료가 끼지 않는다)', () => {
    const events = cancelledScenario();
    const betSum = events
      .filter((f) => f.eventName === 'BetPlaced')
      .reduce((acc, f) => acc + BigInt(f.args.amount as string), 0n);
    const refundSum = events
      .filter((f) => f.eventName === 'Refunded')
      .reduce((acc, f) => acc + BigInt(f.args.amount as string), 0n);

    expect(refundSum).toBe(betSum);
  });

  it('취소 — 정산 이벤트가 섞이지 않는다', () => {
    const names = cancelledScenario().map((f) => f.eventName);

    expect(names).toContain('EventCancelled');
    expect(names).not.toContain('EventSettled');
    expect(names).not.toContain('Claimed');
  });

  it('인출 — Withdrawn 과 소각 Transfer 가 같은 금액으로 짝을 이룬다', () => {
    const [w, burn] = withdrawScenario();

    expect(w?.eventName).toBe('Withdrawn');
    expect(burn?.eventName).toBe('Transfer');
    expect(burn?.args.to).toBe(ZERO_ADDRESS);
    expect(burn?.args.value).toBe(w?.args.amount);
  });

  it('민팅은 from 이 0x0 이다', () => {
    const mint = minted({ to: BETTOR_A, value: 10_000 });

    expect(mint.args.from).toBe(ZERO_ADDRESS);
    expect(mint.args.to).toBe(BETTOR_A);
  });

  it('소각은 to 가 0x0 이다', () => {
    const burn = burned({ from: BETTOR_A, value: 10_000 });

    expect(burn.args.from).toBe(BETTOR_A);
    expect(burn.args.to).toBe(ZERO_ADDRESS);
  });
});

describe('목 어댑터에서 재생된다', () => {
  // 완료 기준이 "재생할 수 있다" 이므로 실제로 흘려 본다.
  // MockChainAdapter 는 DB 를 쓰지 않아 여기서 바로 확인할 수 있다.

  async function replayThrough(
    fixtures: readonly ChainEventFixture[],
    addresses: readonly string[],
  ) {
    const chain = new MockChainAdapter();

    for (const f of fixtures) {
      // 한 블록에 하나씩 올린다 — 재생 순서가 블록 순서가 된다.
      chain.advanceBlocks(1);
      chain.emit(f);
    }

    const head = await chain.getLatestBlockNumber();
    return chain.getEvents(1n, head, addresses);
  }

  it('정상 시나리오가 순서대로 나온다', async () => {
    const events = await replayThrough(normalScenario(), [MARKET_ADDRESS]);

    expect(events.map((e) => e.eventName)).toEqual([
      'EventCreated',
      'BetPlaced',
      'BetPlaced',
      'EventSettled',
      'Claimed',
    ]);
  });

  it('주소 필터가 걸린다 — 인출 짝이 커서별로 갈린다', async () => {
    // Withdrawn 은 마켓, 소각 Transfer 는 토큰에서 나온다.
    // 커서가 주소마다 따로이므로(S15P21A503-157) 조회도 갈려야 한다.
    const scenario = withdrawScenario();

    const marketOnly = await replayThrough(scenario, [MARKET_ADDRESS]);
    const tokenOnly = await replayThrough(scenario, [TOKEN_ADDRESS]);

    expect(marketOnly.map((e) => e.eventName)).toEqual(['Withdrawn']);
    expect(tokenOnly.map((e) => e.eventName)).toEqual(['Transfer']);
  });

  /**
   * 시나리오에 **일부러 없는** 이벤트와 그 이유.
   *
   * 비워 두면 새 이벤트가 시나리오에서 빠져도 아래 단언이 조용히 통과한다 —
   * 그래서 목록을 만들고 이유를 적는다 (`UNWATCHED_BY_DESIGN` 과 같은 장치다).
   */
  const NOT_IN_SCENARIOS: readonly string[] = [
    // 카드 발행은 베팅·충전 사슬과 엮이지 않는다. 사용자 한 명의 독립 흐름이라
    // 전용 스펙(`test/nft-card-minted.integration-spec.ts`)이 따로 재생한다.
    'CardMinted',
  ];

  it('8종 + Transfer 가 한 번의 재생으로 모두 나온다', async () => {
    const events = await replayThrough(allScenarios(), [
      MARKET_ADDRESS,
      TOKEN_ADDRESS,
    ]);

    // 완료 기준의 "이벤트 8종" 이 빠짐없이 재생되는지.
    expect(
      new Set([...events.map((e) => e.eventName), ...NOT_IN_SCENARIOS]),
    ).toEqual(new Set(WATCHED_EVENT_NAMES));
  });

  it('블록 번호가 목이 채운 값으로 붙는다', async () => {
    const events = await replayThrough(normalScenario(), [MARKET_ADDRESS]);

    // 픽스처에는 blockNumber 가 없다. 목이 emit 시점의 높이로 채운다.
    expect(events.map((e) => e.blockNumber)).toEqual([1n, 2n, 3n, 4n, 5n]);
  });
});

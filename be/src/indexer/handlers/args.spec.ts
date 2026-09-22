import {
  BETTOR_A,
  BETTOR_B,
  betPlaced,
  betRejected,
  cardMinted,
  eventCreated,
  eventSettled,
  eventCancelled,
  reasonNumber,
} from '../../../test/fixtures/chain-events';
import { normalScenario } from '../../../test/fixtures/scenarios';
import {
  parseBetPlaced,
  parseBetRejected,
  parseCardMinted,
  parseEventCreated,
  parseEventSettled,
  parseEventCancelled,
} from './args';

// 파서가 **픽스처를 통과하는지**가 이 스펙의 핵심이다.
//
// S15P21A503-158 이 "픽스처는 실제 체인 로그와 같은 모양이다" 를 왕복 인코딩으로 증명했다.
// 여기서 그 픽스처를 파서에 먹여 통과시키면 사슬이 이어진다.
//
//   실제 체인 로그 ↔ 픽스처      ← S15P21A503-158 (왕복 증명)
//   픽스처 ↔ 파서               ← 이 스펙
//   파서 ↔ DB 컬럼              ← 타입이 지킨다
//
// 픽스처를 import 하는 이유가 이것이다. 손으로 args 를 적으면 첫 번째 고리가 끊긴다.

describe('parseEventCreated', () => {
  const fixture = eventCreated({
    eventId: 42,
    closesAt: 1_767_225_600,
    optionCount: 2,
    minBet: 1_000,
    maxBet: 100_000,
  });

  it('픽스처를 통과시킨다', () => {
    const result = parseEventCreated(fixture.args);

    expect(result.ok).toBe(true);
  });

  it('정수 문자열을 bigint 로 좁힌다', () => {
    const result = parseEventCreated(fixture.args);

    if (!result.ok) throw new Error(result.reason);
    expect(result.value.minBet).toBe(1_000n);
    expect(result.value.maxBet).toBe(100_000n);
  });

  it('optionCount 는 number 다 — Prisma Int 컬럼에 들어간다', () => {
    const result = parseEventCreated(fixture.args);

    if (!result.ok) throw new Error(result.reason);
    expect(result.value.optionCount).toBe(2);
    expect(typeof result.value.optionCount).toBe('number');
  });

  it('closesAt 은 초를 밀리초로 올려 Date 로 만든다', () => {
    const result = parseEventCreated(fixture.args);

    if (!result.ok) throw new Error(result.reason);
    // 초를 그대로 Date 에 넘기면 1970년이 된다.
    expect(result.value.closesAt.toISOString()).toBe(
      '2026-01-01T00:00:00.000Z',
    );
  });

  it('eventId 는 숫자로 바꾸지 않는다 — 불투명 문자열이다', () => {
    const result = parseEventCreated(fixture.args);

    if (!result.ok) throw new Error(result.reason);
    expect(result.value.eventId).toBe('42');
    expect(typeof result.value.eventId).toBe('string');
  });

  it('metadataHash 를 그대로 넘긴다 — utf8 로 디코딩하지 않는다', () => {
    const result = parseEventCreated(fixture.args);

    if (!result.ok) throw new Error(result.reason);
    expect(result.value.metadataHash).toBe(fixture.args.metadataHash);
    expect(result.value.metadataHash).toMatch(/^0x[0-9a-fA-F]{64}$/);
  });

  it('시나리오의 EventCreated 도 통과한다', () => {
    const created = normalScenario().find(
      (f) => f.eventName === 'EventCreated',
    );

    expect(created).toBeDefined();
    expect(parseEventCreated(created?.args ?? {}).ok).toBe(true);
  });
});

describe('parseEventCreated — 잘못된 입력은 던지지 않고 실패를 돌려준다', () => {
  // 핸들러가 던지면 인덱서 트랜잭션이 롤백되고 커서가 안 움직인다.
  // 같은 구간을 영영 통과하지 못하므로 **실패를 값으로** 받아야 한다.
  const base = eventCreated({
    eventId: 1,
    closesAt: 1_767_225_600,
    optionCount: 2,
    minBet: 1,
    maxBet: 2,
  }).args;

  function withArgs(patch: Record<string, unknown>) {
    return parseEventCreated({ ...base, ...patch });
  }

  it.each([
    ['eventId 없음', { eventId: undefined }],
    ['metadataHash 없음', { metadataHash: undefined }],
    ['closesAt 없음', { closesAt: undefined }],
    ['optionCount 없음', { optionCount: undefined }],
    ['minBet 없음', { minBet: undefined }],
    ['maxBet 없음', { maxBet: undefined }],
  ])('%s — ok:false', (_label, patch) => {
    expect(withArgs(patch).ok).toBe(false);
  });

  it('정수 자리에 number 가 오면 거부한다', () => {
    // 어댑터의 정규화가 문자열로 눌러야 한다. number 면 uint256 정밀도가 이미 깨졌다.
    const result = withArgs({ minBet: 1000 });

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toContain('문자열이 아니다');
  });

  it('16진수 문자열을 거부한다', () => {
    // '0x10' 을 BigInt 로 넘기면 16 이 된다. 10진수만 받아야 값이 안 바뀐다.
    const result = withArgs({ minBet: '0x10' });

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toContain('10진수');
  });

  it('bytes32 가 짧으면 거부한다', () => {
    expect(withArgs({ metadataHash: '0xabc' }).ok).toBe(false);
  });

  it('optionCount 가 uint8 상한을 넘으면 거부한다', () => {
    const result = withArgs({ optionCount: '256' });

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toContain('255');
  });

  it('실패 이유에 어느 필드인지 담긴다', () => {
    const result = withArgs({ maxBet: undefined });

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toContain('maxBet');
  });
});

// ─────────────────────────────────────────────────────────────
// 베팅 확정·거절 (S15P21A503-189)
// ─────────────────────────────────────────────────────────────
//
// **논스 정규화에 스펙을 따로 두는 이유.** 다른 필드는 어긋나면 파싱이 실패하거나
// 타입이 잡지만, 논스는 **표기가 달라도 파싱은 성공하고 조회만 0건이 된다.** 에러가
// 안 나므로 테스트가 유일한 방어다. `-185` 에 코멘트로 알린 규약이 이것이다.

describe('parseBetPlaced', () => {
  const fixture = betPlaced({
    eventId: 42,
    bettor: BETTOR_A,
    optionIndex: 1,
    amount: 300,
    nonce: 1001,
  });

  it('픽스처를 통과시킨다', () => {
    expect(parseBetPlaced(fixture.args).ok).toBe(true);
  });

  it('bettor 를 소문자로 낮춘다 — users.walletAddress 가 소문자다', () => {
    const result = parseBetPlaced(fixture.args);

    if (!result.ok) throw new Error(result.reason);
    // 픽스처는 체크섬 표기로 준다. 그대로 조회하면 0건이 되는데 에러는 안 난다.
    expect(fixture.args.bettor).not.toBe(result.value.bettor);
    expect(result.value.bettor).toBe(BETTOR_A.toLowerCase());
  });

  it('nonce 를 문자열로 돌려준다 — bets.nonce 가 VarChar 다', () => {
    const result = parseBetPlaced(fixture.args);

    if (!result.ok) throw new Error(result.reason);
    expect(result.value.nonce).toBe('1001');
    expect(typeof result.value.nonce).toBe('string');
  });

  it('nonce 의 앞자리 0 을 지운다 — DB 표기와 맞추는 정규형이다', () => {
    const result = parseBetPlaced({ ...fixture.args, nonce: '0001001' });

    if (!result.ok) throw new Error(result.reason);
    expect(result.value.nonce).toBe('1001');
  });

  it('uint256 최대값을 정밀도 손실 없이 옮긴다 — 78자리가 VarChar(78) 의 근거다', () => {
    const max = (2n ** 256n - 1n).toString();
    expect(max).toHaveLength(78);

    const result = parseBetPlaced({ ...fixture.args, nonce: max });

    if (!result.ok) throw new Error(result.reason);
    expect(result.value.nonce).toBe(max);
  });

  it('16진 표기 nonce 를 거부한다 — 0x3e9 를 조용히 넘기면 조회가 0건이 된다', () => {
    const result = parseBetPlaced({ ...fixture.args, nonce: '0x3e9' });

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toContain('nonce');
  });

  it('amount 는 bigint 다', () => {
    const result = parseBetPlaced(fixture.args);

    if (!result.ok) throw new Error(result.reason);
    expect(result.value.amount).toBe(300n);
  });

  it('optionIndex 는 number 다 — Prisma Int 컬럼에 들어간다', () => {
    const result = parseBetPlaced(fixture.args);

    if (!result.ok) throw new Error(result.reason);
    expect(result.value.optionIndex).toBe(1);
    expect(typeof result.value.optionIndex).toBe('number');
  });

  it('optionIndex 0 을 통과시킨다 — 선택지는 0부터다', () => {
    const result = parseBetPlaced({ ...fixture.args, optionIndex: '0' });

    if (!result.ok) throw new Error(result.reason);
    expect(result.value.optionIndex).toBe(0);
  });

  it('시나리오의 BetPlaced 도 통과한다', () => {
    const placed = normalScenario().filter((f) => f.eventName === 'BetPlaced');
    expect(placed).toHaveLength(2);

    for (const f of placed) {
      expect(parseBetPlaced(f.args).ok).toBe(true);
    }
  });
});

describe('parseBetRejected', () => {
  const fixture = betRejected({
    bettor: BETTOR_B,
    nonce: 2002,
    reason: 'INSUFFICIENT_BALANCE',
  });

  it('픽스처를 통과시킨다', () => {
    expect(parseBetRejected(fixture.args).ok).toBe(true);
  });

  it('reason 을 번호 그대로 돌려준다 — 코드 변환은 핸들러가 한다', () => {
    const result = parseBetRejected(fixture.args);

    if (!result.ok) throw new Error(result.reason);
    // 표(§4-5)에서 찾은 번호와 같아야 한다. 손으로 7 을 적지 않는다.
    expect(result.value.reason).toBe(reasonNumber('INSUFFICIENT_BALANCE'));
  });

  it('eventId 를 요구하지 않는다 — 거절 로그에 그 필드가 없다', () => {
    expect('eventId' in fixture.args).toBe(false);
    expect(parseBetRejected(fixture.args).ok).toBe(true);
  });

  it('bettor 를 소문자로 낮춘다', () => {
    const result = parseBetRejected(fixture.args);

    if (!result.ok) throw new Error(result.reason);
    expect(result.value.bettor).toBe(BETTOR_B.toLowerCase());
  });

  it('nonce 정규화가 확정 쪽과 같다 — 열쇠가 하나여야 한다', () => {
    const result = parseBetRejected({ ...fixture.args, nonce: '0002002' });

    if (!result.ok) throw new Error(result.reason);
    expect(result.value.nonce).toBe('2002');
  });

  it('reason 이 uint8 상한을 넘으면 거부한다', () => {
    const result = parseBetRejected({ ...fixture.args, reason: '256' });

    expect(result.ok).toBe(false);
  });

  it('필드가 없으면 던지지 않고 실패를 돌려준다', () => {
    const result = parseBetRejected({ ...fixture.args, nonce: undefined });

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toContain('nonce');
  });
});

describe('parseEventSettled', () => {
  const fixture = eventSettled({
    eventId: 100,
    winningOptionIndex: 1,
    totalPool: 10_000n,
    winnerPool: 4_000n,
    rake: 500n,
  });

  it('픽스처를 통과시킨다', () => {
    const result = parseEventSettled(fixture.args);
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error(result.reason);

    expect(result.value.eventId).toBe('100');
    expect(result.value.winningOptionIndex).toBe(1);
    expect(result.value.totalPool).toBe(10000n);
    expect(result.value.winnerPool).toBe(4000n);
    expect(result.value.rake).toBe(500n);
  });

  it('winningOptionIndex 가 255를 초과하면 거부한다', () => {
    const result = parseEventSettled({
      ...fixture.args,
      winningOptionIndex: '256',
    });
    expect(result.ok).toBe(false);
  });

  it('필드가 없으면 던지지 않고 실패를 돌려준다', () => {
    const result = parseEventSettled({ ...fixture.args, totalPool: undefined });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toContain('totalPool');
  });
});

describe('parseCardMinted', () => {
  const CID = `bafkrei${'a'.repeat(52)}`;
  const fixture = cardMinted({ tokenId: 7, owner: BETTOR_A, cid: CID });

  it('픽스처를 통과시킨다', () => {
    const result = parseCardMinted(fixture.args);
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error(result.reason);

    expect(result.value.tokenId).toBe(7n);
    expect(result.value.cid).toBe(CID);
    // DB 의 지갑 주소는 소문자다(S15P21A503-445 의 CHECK). 체인은 체크섬으로 준다.
    expect(result.value.owner).toBe(BETTOR_A.toLowerCase());
  });

  it('cid 가 100자를 넘으면 거부한다', () => {
    // `imageCid` 가 VarChar(100) 이라, 더 긴 값은 애초에 그 행의 것일 수 없다.
    const result = parseCardMinted({ ...fixture.args, cid: 'b'.repeat(101) });
    expect(result.ok).toBe(false);
  });

  it('cid 가 비어 있으면 거부한다', () => {
    const result = parseCardMinted({ ...fixture.args, cid: '' });
    expect(result.ok).toBe(false);
  });

  it('tokenId 가 10진 문자열이 아니면 던지지 않고 실패를 돌려준다', () => {
    const result = parseCardMinted({ ...fixture.args, tokenId: '0x07' });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toContain('tokenId');
  });

  it('필드가 없으면 던지지 않고 실패를 돌려준다', () => {
    const result = parseCardMinted({ ...fixture.args, owner: undefined });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toContain('owner');
  });
});

describe('parseEventCancelled', () => {
  const fixture = eventCancelled({ eventId: 101 });

  it('픽스처를 통과시킨다', () => {
    const result = parseEventCancelled(fixture.args);
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error(result.reason);

    expect(result.value.eventId).toBe('101');
  });

  it('eventId 가 없으면 던지지 않고 실패를 돌려준다', () => {
    const result = parseEventCancelled({});
    expect(result.ok).toBe(false);
  });
});

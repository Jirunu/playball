import { eventCreated } from '../../../test/fixtures/chain-events';
import { normalScenario } from '../../../test/fixtures/scenarios';
import { parseEventCreated } from './args';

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

import { AdminTxError, type CreateEventParams } from '../admin-tx.port';
import { MockAdminTxAdapter } from './mock-admin-tx.adapter';

const HASH = `0x${'ab'.repeat(32)}`;
// 소문자 주소 — users.walletAddress 규칙과 같다.
const WALLET = `0x${'1c'.repeat(20)}`;

function params(overrides: Partial<CreateEventParams> = {}): CreateEventParams {
  return {
    metadataHash: HASH,
    closesAt: new Date('2026-09-01T12:00:00.000Z'),
    optionCount: 2,
    minAmount: 100n,
    maxAmount: 10_000n,
    ...overrides,
  };
}

describe('MockAdminTxAdapter', () => {
  let adapter: MockAdminTxAdapter;

  beforeEach(() => {
    adapter = new MockAdminTxAdapter(31337);
  });

  it('세 메서드의 호출을 인자까지 기록하고, 기록된 txHash 는 돌려준 값과 같다', async () => {
    const p = params();

    const created = await adapter.createEvent(p);
    const settled = await adapter.settle(7n, 1);
    const cancelled = await adapter.cancel(9n);

    // 돌려준 txHash 와 기록이 어긋나면 호출자가 남긴 txHash 로 이 호출을 되짚을 수 없다.
    expect(adapter.calls).toEqual([
      { method: 'createEvent', params: p, txHash: created.txHash },
      {
        method: 'settle',
        eventId: 7n,
        winningOption: 1,
        txHash: settled.txHash,
      },
      { method: 'cancel', eventId: 9n, txHash: cancelled.txHash },
    ]);
  });

  it('txHash 는 0x + 64자 hex 이고 호출마다 다르다', async () => {
    const sent = [
      await adapter.createEvent(params()),
      await adapter.settle(1n, 0),
      await adapter.cancel(1n),
    ];

    for (const s of sent) {
      expect(s.txHash).toMatch(/^0x[0-9a-f]{64}$/);
      expect(s.chainId).toBe(31337);
    }

    expect(new Set(sent.map((s) => s.txHash)).size).toBe(3);
  });

  it('논스를 0부터 1씩 배정한다', async () => {
    const a = await adapter.settle(1n, 0);
    const b = await adapter.settle(2n, 0);

    expect([a.nonce, b.nonce]).toEqual([0, 1]);
  });

  it('같은 호출을 같은 순서로 재생하면 같은 txHash 가 나온다', async () => {
    const first = await new MockAdminTxAdapter(31337).createEvent(params());
    const second = await new MockAdminTxAdapter(31337).createEvent(params());

    // 결정성이 없으면 테스트가 txHash 를 단정할 수 없다.
    expect(first.txHash).toBe(second.txHash);
  });

  it('인자가 다르면 txHash 가 다르다', async () => {
    const a = await new MockAdminTxAdapter(31337).settle(1n, 0);
    const b = await new MockAdminTxAdapter(31337).settle(2n, 0);

    expect(a.txHash).not.toBe(b.txHash);
  });

  it('failNext 는 다음 한 번만 실패시키고 기록도 남기지 않는다', async () => {
    adapter.failNext('INSUFFICIENT_GAS_FUNDS');

    await expect(adapter.settle(1n, 0)).rejects.toThrow(AdminTxError);
    expect(adapter.calls).toHaveLength(0);

    // 두 번째는 통과해야 한다 — 한 번만 실패시키는 것이 이 헬퍼의 계약이다.
    await expect(adapter.settle(2n, 0)).resolves.toEqual(
      expect.objectContaining({ nonce: 0 }),
    );
    expect(adapter.calls).toHaveLength(1);
  });

  it('실패는 failure 코드를 실어 보낸다', async () => {
    adapter.failNext('CHAIN_UNREACHABLE');

    await expect(adapter.cancel(1n)).rejects.toMatchObject({
      failure: 'CHAIN_UNREACHABLE',
    });
  });

  it('mint 도 인자까지 기록한다', async () => {
    const sent = await adapter.mint(WALLET, 10_000n);

    expect(adapter.calls).toEqual([
      { method: 'mint', to: WALLET, amount: 10_000n, txHash: sent.txHash },
    ]);
  });

  it('mint 는 관리자 함수들과 같은 논스 공간을 쓴다', async () => {
    // 실체인에서 관리자 지갑 하나가 넷을 다 보내므로 논스가 이어진다.
    // 목이 따로 세면 "논스가 어디까지 나갔나" 를 목으로 확인할 수 없다.
    const a = await adapter.cancel(1n);
    const b = await adapter.mint(WALLET, 1n);

    expect([a.nonce, b.nonce]).toEqual([0, 1]);
  });

  it('mint 의 to 가 주소 모양이 아니면 거절한다', async () => {
    await expect(adapter.mint('0xdeadbeef', 1n)).rejects.toThrow(TypeError);
    // 앞의 0x 가 없는 40자
    await expect(adapter.mint('ab'.repeat(20), 1n)).rejects.toThrow(TypeError);

    expect(adapter.calls).toHaveLength(0);
  });

  it('mint 의 to 가 영주소면 거절한다 — 컨트랙트의 ZeroAddress 와 같은 규칙', async () => {
    await expect(adapter.mint(`0x${'0'.repeat(40)}`, 1n)).rejects.toThrow(
      TypeError,
    );

    expect(adapter.calls).toHaveLength(0);
  });

  it('metadataHash 모양이 틀리면 거절한다 — 목도 체인만큼 엄격해야 한다', async () => {
    await expect(
      adapter.createEvent(params({ metadataHash: '0xdeadbeef' })),
    ).rejects.toThrow(TypeError);

    await expect(
      // 앞의 0x 가 없는 64자
      adapter.createEvent(params({ metadataHash: 'ab'.repeat(32) })),
    ).rejects.toThrow(TypeError);

    expect(adapter.calls).toHaveLength(0);
  });
});

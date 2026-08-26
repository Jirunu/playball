import { MockChainAdapter } from './mock-chain.adapter';

describe('MockChainAdapter', () => {
  it('블록 높이를 전진시키고 그 높이로 이벤트를 기록한다', async () => {
    const chain = new MockChainAdapter();

    chain.advanceBlocks(10);
    chain.emit({
      chainId: 31337,
      blockHash: '0xb10',
      txHash: '0xtx1',
      logIndex: 0,
      address: '0xDemo',
      eventName: 'DemoCommitted',
      args: { itemId: 'item-1' },
    });

    chain.advanceBlocks(5);
    chain.emit({
      chainId: 31337,
      blockHash: '0xb15',
      txHash: '0xtx2',
      logIndex: 0,
      address: '0xDemo',
      eventName: 'DemoCommitted',
      args: { itemId: 'item-2' },
    });

    await expect(chain.getLatestBlockNumber()).resolves.toBe(15n);

    // 범위 조회가 정확한지 — 폴러가 배치로 읽을 때 의존하는 성질
    await expect(chain.getEvents(1n, 10n)).resolves.toHaveLength(1);
    await expect(chain.getEvents(11n, 15n)).resolves.toHaveLength(1);
    await expect(chain.getEvents(1n, 15n)).resolves.toHaveLength(2);
    await expect(chain.getEvents(16n, 20n)).resolves.toHaveLength(0);
  });
});

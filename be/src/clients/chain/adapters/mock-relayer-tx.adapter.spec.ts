import { MockRelayerTxAdapter } from './mock-relayer-tx.adapter';
import { RelayerTxError, type PlaceBetParam } from '../relayer-tx.port';

describe('MockRelayerTxAdapter', () => {
  let adapter: MockRelayerTxAdapter;

  const sampleRequest: PlaceBetParam = {
    eventId: 1n,
    bettor: '0x1111111111111111111111111111111111111111',
    optionIndex: 0,
    amount: 1000n,
    nonce: '123456789',
    deadline: new Date('2026-09-03T12:00:00.000Z'),
    signature: '0xabcdef',
  };

  beforeEach(() => {
    adapter = new MockRelayerTxAdapter(31337);
  });

  it('placeBetBatch 호출을 기록하고 결정적 SentTx를 반환한다', async () => {
    const result = await adapter.placeBetBatch([sampleRequest]);

    expect(result.chainId).toBe(31337);
    expect(result.nonce).toBe(0);
    expect(result.txHash).toMatch(/^0x[0-9a-f]{64}$/);

    expect(adapter.calls).toHaveLength(1);
    expect(adapter.calls[0]).toEqual({
      method: 'placeBetBatch',
      requests: [sampleRequest],
      txHash: result.txHash,
    });
  });

  it('failNext 로 다음 전송을 한 번 실패시킨다', async () => {
    adapter.failNext('INSUFFICIENT_GAS_FUNDS');

    await expect(adapter.placeBetBatch([sampleRequest])).rejects.toThrow(
      RelayerTxError,
    );

    // 다음 호출은 정상 성공해야 함
    const result = await adapter.placeBetBatch([sampleRequest]);
    expect(result.nonce).toBe(0);
  });

  it('getTransactionReceipt 로 전송된 트랜잭션의 기본 성공 영수증을 조회한다', async () => {
    const sent = await adapter.placeBetBatch([sampleRequest]);
    const receipt = await adapter.getTransactionReceipt(sent.txHash);

    expect(receipt).not.toBeNull();
    expect(receipt?.status).toBe(1);
    expect(receipt?.blockNumber).toBeGreaterThanOrEqual(100n);
  });

  it('setReceipt 로 null 영수증(멤풀 유실) 또는 revert 영수증을 주입할 수 있다', async () => {
    const txHash = '0x' + '12'.repeat(32);
    expect(await adapter.getTransactionReceipt(txHash)).toBeNull();

    adapter.setReceipt(txHash, { blockNumber: 150n, status: 0 });
    const revertReceipt = await adapter.getTransactionReceipt(txHash);
    expect(revertReceipt?.status).toBe(0);

    adapter.setReceipt(txHash, null);
    expect(await adapter.getTransactionReceipt(txHash)).toBeNull();
  });
});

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
});

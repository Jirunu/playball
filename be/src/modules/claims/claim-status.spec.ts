import { resolveClaimStatus } from './claim-status';

const TX_HASH = `0x${'a'.repeat(64)}`;
const NOW = new Date('2026-09-07T00:00:00.000Z');

describe('resolveClaimStatus (S15P21A503-196)', () => {
  it('payoutAmount 가 없으면 정산 전이다', () => {
    expect(
      resolveClaimStatus({
        payoutAmount: null,
        claimedAt: null,
        claimTxHash: null,
      }),
    ).toBe('PENDING_SETTLEMENT');
  });

  it('payoutAmount 가 0 이면 받을 것이 없다', () => {
    expect(
      resolveClaimStatus({
        payoutAmount: 0n,
        claimedAt: null,
        claimTxHash: null,
      }),
    ).toBe('NOTHING_TO_CLAIM');
  });

  it('payoutAmount 가 양수이고 보낸 적이 없으면 수령 가능이다', () => {
    expect(
      resolveClaimStatus({
        payoutAmount: 2375n,
        claimedAt: null,
        claimTxHash: null,
      }),
    ).toBe('CLAIMABLE');
  });

  it('보냈지만 확정 전이면 처리 중이다', () => {
    expect(
      resolveClaimStatus({
        payoutAmount: 2375n,
        claimedAt: null,
        claimTxHash: TX_HASH,
      }),
    ).toBe('CLAIMING');
  });

  it('claimedAt 이 있으면 수령 완료다', () => {
    expect(
      resolveClaimStatus({
        payoutAmount: 2375n,
        claimedAt: NOW,
        claimTxHash: TX_HASH,
      }),
    ).toBe('CLAIMED');
  });

  // 확정된 뒤에도 claimTxHash 는 남는다. CLAIMED 를 먼저 보지 않으면 완료된 건이
  // 영원히 CLAIMING 으로 보이고 화면 폴링이 멈추지 않는다.
  it('확정된 건은 claimTxHash 가 남아 있어도 CLAIMING 으로 읽히지 않는다', () => {
    expect(
      resolveClaimStatus({
        payoutAmount: 2375n,
        claimedAt: NOW,
        claimTxHash: TX_HASH,
      }),
    ).not.toBe('CLAIMING');
  });

  // 취소 이벤트의 원금 환불도 payoutAmount 양수로 들어온다 — 배당과 같은 흐름을 탄다.
  it('취소 환불 건도 수령 가능으로 읽힌다', () => {
    expect(
      resolveClaimStatus({
        payoutAmount: 1000n,
        claimedAt: null,
        claimTxHash: null,
      }),
    ).toBe('CLAIMABLE');
  });
});

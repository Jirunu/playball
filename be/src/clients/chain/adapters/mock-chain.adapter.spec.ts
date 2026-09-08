import { MockChainAdapter } from './mock-chain.adapter';

const MARKET = '0xMarket';
const TOKEN = '0xToken';

describe('MockChainAdapter', () => {
  let chain: MockChainAdapter;

  beforeEach(() => {
    chain = new MockChainAdapter();
  });

  function emit(address: string, blockHash: string, txHash: string) {
    chain.emit({
      chainId: 31337,
      blockHash,
      txHash,
      logIndex: 0,
      address,
      eventName: 'EventCreated',
      args: { eventId: '1' },
    });
  }

  it('블록 높이를 전진시키고 그 높이로 이벤트를 기록한다', async () => {
    chain.advanceBlocks(10);
    emit(MARKET, '0xb10', '0xtx1');

    chain.advanceBlocks(5);
    emit(MARKET, '0xb15', '0xtx2');

    await expect(chain.getLatestBlockNumber()).resolves.toBe(15n);

    // 범위 조회가 정확한지 — 폴러가 배치로 읽을 때 의존하는 성질
    await expect(chain.getEvents(1n, 10n, [MARKET])).resolves.toHaveLength(1);
    await expect(chain.getEvents(11n, 15n, [MARKET])).resolves.toHaveLength(1);
    await expect(chain.getEvents(1n, 15n, [MARKET])).resolves.toHaveLength(2);
    await expect(chain.getEvents(16n, 20n, [MARKET])).resolves.toHaveLength(0);
  });

  describe('주소 필터', () => {
    beforeEach(() => {
      chain.advanceBlocks(10);
      emit(MARKET, '0xb10', '0xtx-market');
      emit(TOKEN, '0xb10', '0xtx-token');
    });

    it('요청한 주소의 이벤트만 돌려준다', async () => {
      // 이게 없으면 커서를 주소별로 나눈 의미가 사라진다 —
      // 한쪽 커서의 범위로 조회했는데 다른 주소의 이벤트까지 딸려 온다.
      const market = await chain.getEvents(1n, 10n, [MARKET]);
      expect(market).toHaveLength(1);
      expect(market[0]?.txHash).toBe('0xtx-market');

      const token = await chain.getEvents(1n, 10n, [TOKEN]);
      expect(token).toHaveLength(1);
      expect(token[0]?.txHash).toBe('0xtx-token');
    });

    it('여러 주소를 함께 요청할 수 있다', async () => {
      await expect(
        chain.getEvents(1n, 10n, [MARKET, TOKEN]),
      ).resolves.toHaveLength(2);
    });

    it('빈 목록이면 아무것도 돌려주지 않는다', async () => {
      // 실제 체인에서 주소 필터 없는 eth_getLogs 는 체인 전체 로그를 준다.
      // 목이 "전체 조회" 로 넓히면 그 위험을 목에서 못 잡는다.
      await expect(chain.getEvents(1n, 10n, [])).resolves.toHaveLength(0);
    });

    it('모르는 주소면 아무것도 돌려주지 않는다', async () => {
      await expect(
        chain.getEvents(1n, 10n, ['0xNobody']),
      ).resolves.toHaveLength(0);
    });

    it('주소 대소문자를 구분하지 않는다', async () => {
      // 같은 주소를 체크섬 표기로 쓰는 곳과 소문자로 쓰는 곳이 섞여 있다.
      await expect(
        chain.getEvents(1n, 10n, [MARKET.toUpperCase()]),
      ).resolves.toHaveLength(1);
    });
  });

  describe('배당률 조회', () => {
    // 심지 않은 조합에 그럴듯한 값을 지어내면 로컬 화면에 가짜 배당이 뜬다.
    it('심어 두지 않으면 산정 불가로 답한다', async () => {
      await expect(chain.previewOdds(MARKET, 1n, 0)).resolves.toEqual({
        available: false,
        netPool: 0n,
        optionPool: 0n,
      });
    });

    it('이벤트와 선택지 조합별로 따로 답한다', async () => {
      chain.setPreviewOdds(1n, 0, {
        available: true,
        netPool: 28500n,
        optionPool: 20000n,
      });

      await expect(chain.previewOdds(MARKET, 1n, 0)).resolves.toEqual({
        available: true,
        netPool: 28500n,
        optionPool: 20000n,
      });
      // 같은 이벤트의 다른 선택지까지 같이 답하면 두 팀 조회가 검증되지 않는다.
      await expect(chain.previewOdds(MARKET, 1n, 1)).resolves.toMatchObject({
        available: false,
      });
      await expect(chain.previewOdds(MARKET, 2n, 0)).resolves.toMatchObject({
        available: false,
      });
    });
  });
});

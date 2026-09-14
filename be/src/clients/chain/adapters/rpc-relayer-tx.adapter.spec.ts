import { Interface } from 'ethers';
import type { ContractTransactionResponse } from 'ethers';
import {
  mapEthersError,
  RELAYER_FUNCTIONS,
  RpcRelayerTxAdapter,
} from './rpc-relayer-tx.adapter';

describe('RpcRelayerTxAdapter', () => {
  describe('mapEthersError', () => {
    it('INSUFFICIENT_FUNDS 를 INSUFFICIENT_GAS_FUNDS 로 매핑한다', () => {
      const err = { code: 'INSUFFICIENT_FUNDS', shortMessage: 'out of gas' };
      const res = mapEthersError(err);
      expect(res.failure).toBe('INSUFFICIENT_GAS_FUNDS');
      expect(res.detail).toBe('out of gas');
    });

    it('NETWORK_ERROR 를 CHAIN_UNREACHABLE 로 매핑한다', () => {
      const err = { code: 'NETWORK_ERROR', message: 'connection refused' };
      const res = mapEthersError(err);
      expect(res.failure).toBe('CHAIN_UNREACHABLE');
      expect(res.detail).toBe('connection refused');
    });

    it('NONCE_EXPIRED 를 NONCE_CONFLICT 로 매핑한다', () => {
      const err = { code: 'NONCE_EXPIRED', reason: 'nonce too low' };
      const res = mapEthersError(err);
      expect(res.failure).toBe('NONCE_CONFLICT');
      expect(res.detail).toBe('nonce too low');
    });

    it('되돌림 데이터가 있는 CALL_EXCEPTION 을 REVERTED 로 매핑한다', () => {
      const err = {
        code: 'CALL_EXCEPTION',
        reason: 'execution reverted',
        data: '0x08c379a0',
      };
      const res = mapEthersError(err);
      expect(res.failure).toBe('REVERTED');
      expect(res.detail).toBe('execution reverted');
    });

    it('되돌림 데이터가 없으면 UNKNOWN 으로 매핑한다', () => {
      // 🔴 예전에는 이것도 REVERTED 였다 (S15P21A503-442, 역방향 잠금).
      // ethers 는 레이트리밋·타임아웃까지 CALL_EXCEPTION 으로 만든다 — 되돌림 데이터가
      // 없으면 체인이 거절했다고 말할 근거가 없다.
      const err = { code: 'CALL_EXCEPTION', reason: 'execution reverted' };
      const res = mapEthersError(err);
      expect(res.failure).toBe('UNKNOWN');
      expect(res.detail).toBe('execution reverted');
    });

    it('모르는 코드는 UNKNOWN 으로 매핑한다', () => {
      expect(mapEthersError({ code: 'SOMETHING_NEW' }).failure).toBe('UNKNOWN');
      expect(mapEthersError(undefined).failure).toBe('UNKNOWN');
    });

    it.each(['ECONNREFUSED', 'ECONNRESET', 'ENOTFOUND'])(
      'Node 소켓 오류 %s 를 CHAIN_UNREACHABLE 로 매핑한다',
      (code) => {
        expect(mapEthersError({ code }).failure).toBe('CHAIN_UNREACHABLE');
      },
    );
  });

  describe('RELAYER_FUNCTIONS ABI 무결성', () => {
    it('placeBetBatch 함수 시그니처가 ethers Interface 로 정상 파싱된다', () => {
      const iface = new Interface(RELAYER_FUNCTIONS);
      const fn = iface.getFunction('placeBetBatch');
      expect(fn).toBeDefined();
      expect(fn?.inputs).toHaveLength(1);
      expect(fn?.inputs[0]?.baseType).toBe('array');
      expect(fn?.inputs[0]?.arrayChildren?.components).toHaveLength(7);
    });
  });

  /**
   * 🔴 **전송 직렬화** (S15P21A503-479, 감사 CHN-07).
   *
   * 이 어댑터는 싱글턴이고 안의 `NonceManager` 도 하나인데, 부르는 곳이 셋이다 —
   * 배치 워커(3초 폴링) · 수령 API · 인출 API. 뒤 둘은 **HTTP 요청 경로**라 동시 실행이
   * 정상이다.
   *
   * ethers `NonceManager.reset()` 은 `#delta` 와 `#noncePromise` 를 **전역으로** 지운다.
   * 그래서 한 건이 실패해 리셋하면, 아직 브로드캐스트 전인 다른 건이 예약해 둔 논스가
   * 사라지고 **다음 전송이 같은 번호를 받는다** — 하나가 다른 하나를 밀어내거나
   * `NONCE_CONFLICT` 로 떨어진다.
   *
   * ## 실 체인이 필요 없다
   *
   * 직렬화는 어댑터 내부 성질이다. 생성자는 네트워크를 치지 않으므로(`staticNetwork`)
   * 컨트랙트 호출 자리에 가짜 함수를 주고 **겹치는지만** 본다.
   */
  describe('전송 직렬화 (S15P21A503-479)', () => {
    /** 하드햇 공개 테스트 키. 저장소의 다른 스펙들이 이미 쓰는 값이다. */
    const TEST_KEY =
      '0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80';
    const ADDRESS = `0x${'a'.repeat(40)}`;

    /** `send` 는 private 이다 — 직렬화가 그 안에 있으므로 그 자리를 직접 부른다. */
    type SendFn = (
      call: () => Promise<ContractTransactionResponse>,
    ) => Promise<{ txHash: string; nonce: number }>;

    function createAdapter() {
      const adapter = new RpcRelayerTxAdapter(
        'http://127.0.0.1:8545',
        ADDRESS,
        TEST_KEY,
      );
      const send = (adapter as unknown as { send: SendFn }).send.bind(adapter);

      return { adapter, send };
    }

    const tx = (hash: string, nonce: number) =>
      ({ hash, nonce }) as unknown as ContractTransactionResponse;

    it('🔴 동시에 부른 두 건이 겹쳐서 실행되지 않는다', async () => {
      const { send } = createAdapter();
      let inFlight = 0;
      let maxConcurrent = 0;

      const slow = (hash: string, ms: number) => async () => {
        inFlight += 1;
        maxConcurrent = Math.max(maxConcurrent, inFlight);
        await new Promise((resolve) => setTimeout(resolve, ms));
        inFlight -= 1;
        return tx(hash, 1);
      };

      await Promise.all([send(slow('0x1', 25)), send(slow('0x2', 5))]);

      // 계정 논스가 하나뿐이라 브로드캐스트도 하나씩 나가야 한다.
      expect(maxConcurrent).toBe(1);
    });

    /**
     * 🔴 앞 건의 실패가 뒤 건을 **막으면 안 된다.** 체인을 `then(f)` 하나로 이으면
     * reject 될 때 뒤 건이 통째로 건너뛰어진다 — 수령 되돌림(`AlreadyClaimed`)이 흔하므로
     * 그러면 한 사람의 실패가 그 뒤의 모든 전송을 멈춘다.
     */
    it('🔴 앞 건이 실패해도 뒤 건은 실행된다', async () => {
      const { send } = createAdapter();

      const failing = send(() => Promise.reject(new Error('가스 추정 실패')));
      const following = send(() => Promise.resolve(tx('0x2', 7)));

      await expect(failing).rejects.toBeDefined();

      // 앞 건의 실패가 뒤 건의 예외로 새지 않는다.
      await expect(following).resolves.toMatchObject({
        txHash: '0x2',
        nonce: 7,
      });
    });

    it('순서가 호출 순서와 같다', async () => {
      const { send } = createAdapter();
      const order: string[] = [];

      const record = (hash: string, ms: number) => async () => {
        await new Promise((resolve) => setTimeout(resolve, ms));
        order.push(hash);
        return tx(hash, 1);
      };

      // 첫 건이 더 느려도 먼저 끝나야 한다.
      await Promise.all([send(record('0x1', 20)), send(record('0x2', 1))]);

      expect(order).toEqual(['0x1', '0x2']);
    });
  });
});

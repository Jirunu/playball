import { Interface } from 'ethers';
import { mapEthersError, RELAYER_FUNCTIONS } from './rpc-relayer-tx.adapter';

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
});

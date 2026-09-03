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

    it('기타 예외를 REVERTED 로 매핑한다', () => {
      const err = { code: 'CALL_EXCEPTION', reason: 'execution reverted' };
      const res = mapEthersError(err);
      expect(res.failure).toBe('REVERTED');
      expect(res.detail).toBe('execution reverted');
    });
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

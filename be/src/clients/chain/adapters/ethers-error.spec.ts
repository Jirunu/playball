import { mapEthersError as mapAdmin } from './rpc-admin-tx.adapter';
import { mapEthersError as mapRelayer } from './rpc-relayer-tx.adapter';
import { classifyEthersError } from './ethers-error';

/**
 * 두 어댑터의 실패 분류가 같음을 지키는 파일 (S15P21A503-441).
 *
 * ## 왜 별도 파일인가
 *
 * 분류 표 자체는 `rpc-admin-tx.adapter.spec.ts` 와 `rpc-relayer-tx.adapter.spec.ts` 가
 * 이미 본다. **그 두 파일은 이 티켓에서 한 줄도 고치지 않았다** — "동작이 안 바뀌었다" 는
 * 근거가 그것이기 때문이다. 여기에 같은 표를 세 번째로 옮겨 적으면 방금 없앤 복제를
 * 테스트 쪽에 다시 만드는 셈이다.
 *
 * 그래서 이 파일은 **표를 복제하지 않고 등가성만** 본다. 합치기 전에는 두 구현이 같다는
 * 것을 사람이 손으로 유지했고 그것을 확인하는 장치가 없었다. 한쪽에 특수 케이스를
 * 넣으면 다시 갈라지는데, 그때 여기가 깨진다.
 */
describe('두 어댑터의 실패 분류가 같다', () => {
  // ethers 예외는 클래스가 아니라 모양으로 온다. 분류에 쓰이는 코드 전부와
  // 분류되지 않는 경우(모양이 아예 다른 값 포함)를 함께 넣는다.
  const inputs: unknown[] = [
    { code: 'INSUFFICIENT_FUNDS', message: 'insufficient funds' },
    { code: 'NETWORK_ERROR', message: 'connection error' },
    { code: 'SERVER_ERROR', message: 'internal error' },
    { code: 'TIMEOUT', message: 'timeout' },
    { code: 'NONCE_EXPIRED', message: 'nonce too low' },
    { code: 'REPLACEMENT_UNDERPRICED', message: 'replacement fee too low' },
    { code: 'CALL_EXCEPTION', reason: 'revert reason' },
    { code: 'CALL_EXCEPTION', reason: 'revert reason', data: '0x08c379a0' },
    { code: 'CALL_EXCEPTION', data: '0x' },
    { code: 'CALL_EXCEPTION', data: 'not-hex' },
    // Node 소켓 코드 — ethers 가 감싸지 않고 원본 그대로 올려보낸다 (S15P21A503-442)
    { code: 'ECONNREFUSED', message: 'connect ECONNREFUSED' },
    { code: 'ECONNRESET', message: 'socket hang up' },
    { code: 'ENOTFOUND', message: 'getaddrinfo ENOTFOUND' },
    { code: 'EAI_AGAIN', message: 'getaddrinfo EAI_AGAIN' },
    { code: 'EPIPE', message: 'write EPIPE' },
    { code: 'ETIMEDOUT', message: 'connect ETIMEDOUT' },
    { code: 'UNKNOWN_CODE', shortMessage: 'unknown' },
    new Error('plain error'),
    new TypeError('parsing failed'),
    'not an object',
    null,
    undefined,
  ];

  it.each(inputs)('%p — 두 래퍼가 같은 failure·detail 을 낸다', (input) => {
    const admin = mapAdmin(input);
    const relayer = mapRelayer(input);

    expect(admin.failure).toBe(relayer.failure);
    expect(admin.detail).toBe(relayer.detail);
  });

  it.each(inputs)(
    '%p — 두 래퍼가 공유 분류기의 결과를 그대로 쓴다',
    (input) => {
      // 래퍼가 분류를 가공하지 않는다는 단정이다. 여기가 깨지면 어느 한쪽이
      // 다시 자기만의 규칙을 갖기 시작한 것이다.
      const { failure, detail } = classifyEthersError(input);

      expect(mapAdmin(input)).toMatchObject({ failure, detail });
      expect(mapRelayer(input)).toMatchObject({ failure, detail });
    },
  );

  it('오류 클래스는 도메인별로 다르다 — 합친 것은 분류이지 예외 타입이 아니다', () => {
    expect(mapAdmin(new Error('x')).name).toBe('AdminTxError');
    expect(mapRelayer(new Error('x')).name).toBe('RelayerTxError');
  });
});

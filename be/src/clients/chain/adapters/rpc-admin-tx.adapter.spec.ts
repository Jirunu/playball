import { Interface } from 'ethers';
import { ADMIN_FUNCTIONS, mapEthersError } from './rpc-admin-tx.adapter';

// 어댑터는 전체 ABI 를 들고 오지 않고 필요한 함수만 문자열로 선언한다.
// 그 대가로 "컨트랙트가 바뀌었는데 백엔드는 모르는" 상태가 가능해진다.
//
// S15P21A503-151 이 확정 ABI 를 커밋하기 전이므로 배포 산출물과 대조할 수가 없다.
// 그래서 지금은 셀렉터를 리터럴로 박아 **선언이 조용히 바뀌는 것**만 막는다.
// 배포 ABI 와의 대조(rpc-chain.adapter.spec.ts 가 topicHash 로 하는 것)는 -151 의 몫이다.
describe('RpcAdminTxAdapter 함수 시그니처', () => {
  const iface = new Interface(ADMIN_FUNCTIONS);

  // 셀렉터는 keccak256(시그니처) 의 앞 4바이트다. 인자 타입이 하나만 달라도 값이 바뀐다.
  const FROZEN: Record<string, { selector: string; sighash: string }> = {
    createEvent: {
      selector: '0xb1dadca5',
      sighash: 'createEvent(bytes32,uint64,uint8,uint256,uint256)',
    },
    settle: { selector: '0xf0d82e27', sighash: 'settle(uint256,uint8)' },
    cancel: { selector: '0x40e58ee5', sighash: 'cancel(uint256)' },
  };

  it.each(Object.keys(FROZEN))('%s 의 셀렉터가 고정값과 같다', (name) => {
    const fragment = iface.getFunction(name);

    expect(fragment).not.toBeNull();
    expect(fragment?.selector).toBe(FROZEN[name].selector);
    // 셀렉터만 비교하면 실패했을 때 무엇이 달라졌는지 안 보인다. 사람이 읽는 형태도 같이 본다.
    expect(fragment?.format('sighash')).toBe(FROZEN[name].sighash);
  });

  it('관리자 함수는 이 세 개뿐이다', () => {
    const names: string[] = [];
    iface.forEachFunction((f) => names.push(f.name));

    // 릴레이 배치를 거치는 함수(placeBetBatch 등)가 여기 섞이면 경로 구분이 무너진다.
    expect(names).toHaveLength(3);
    expect(new Set(names)).toEqual(
      new Set(['createEvent', 'settle', 'cancel']),
    );
  });
});

describe('mapEthersError', () => {
  it.each([
    ['INSUFFICIENT_FUNDS', 'INSUFFICIENT_GAS_FUNDS'],
    ['NETWORK_ERROR', 'CHAIN_UNREACHABLE'],
    ['SERVER_ERROR', 'CHAIN_UNREACHABLE'],
    ['TIMEOUT', 'CHAIN_UNREACHABLE'],
    ['NONCE_EXPIRED', 'NONCE_CONFLICT'],
    ['REPLACEMENT_UNDERPRICED', 'NONCE_CONFLICT'],
    ['CALL_EXCEPTION', 'REVERTED'],
  ])('ethers %s 를 %s 로 좁힌다', (code, failure) => {
    expect(mapEthersError({ code }).failure).toBe(failure);
  });

  it('모르는 코드는 REVERTED 로 떨어뜨린다', () => {
    // 새 ethers 버전이 코드를 추가해도 호출자가 다루는 목록은 그대로여야 한다.
    expect(mapEthersError({ code: 'SOMETHING_NEW' }).failure).toBe('REVERTED');
    expect(mapEthersError(new Error('그냥 에러')).failure).toBe('REVERTED');
    expect(mapEthersError(undefined).failure).toBe('REVERTED');
  });

  it('revert 사유를 detail 에 싣는다 — 권한 실패를 여기서 읽는다', () => {
    const error = {
      code: 'CALL_EXCEPTION',
      reason: 'AccessControl: account is missing role',
      shortMessage: 'execution reverted',
    };

    // reason 이 shortMessage 보다 구체적이므로 먼저 집는다.
    expect(mapEthersError(error).detail).toBe(
      'AccessControl: account is missing role',
    );
  });

  it('reason 이 없으면 shortMessage, 그것도 없으면 message 를 쓴다', () => {
    expect(
      mapEthersError({ code: 'CALL_EXCEPTION', shortMessage: '짧은 설명' })
        .detail,
    ).toBe('짧은 설명');

    expect(
      mapEthersError({ code: 'CALL_EXCEPTION', message: '긴 설명' }).detail,
    ).toBe('긴 설명');

    expect(mapEthersError({ code: 'CALL_EXCEPTION' }).detail).toBeUndefined();
  });

  it('ethers 내부를 밖으로 흘리지 않는다', () => {
    const mapped = mapEthersError({
      code: 'CALL_EXCEPTION',
      reason: '사유',
      // ethers 가 실제로 달고 오는 부속물들
      transaction: { to: '0xabc', data: '0xdef' },
      info: { error: { code: -32000, message: 'execution reverted' } },
    });

    expect(mapped.name).toBe('AdminTxError');
    expect(mapped.failure).toBe('REVERTED');
    expect(mapped.detail).toBe('사유');

    // 원본 에러의 부속물을 물고 있으면 호출자가 ethers 모양에 의존하게 된다.
    expect(Object.keys(mapped).sort()).toEqual(['detail', 'failure', 'name']);
  });
});

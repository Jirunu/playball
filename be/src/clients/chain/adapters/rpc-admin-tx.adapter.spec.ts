import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Interface, type InterfaceAbi } from 'ethers';
import {
  ADMIN_FUNCTIONS,
  RpcAdminTxAdapter,
  TOKEN_FUNCTIONS,
  mapEthersError,
} from './rpc-admin-tx.adapter';

// 어댑터는 전체 ABI 를 들고 오지 않고 필요한 함수만 문자열로 선언한다.
// 그 대가로 "컨트랙트가 바뀌었는데 백엔드는 모르는" 상태가 가능해진다.
//
// 아래 두 describe 가 각각 다른 틈을 막는다.
//   1. 셀렉터 리터럴  — 백엔드 **선언**이 조용히 바뀌는 것을 막는다
//   2. 커밋된 ABI 대조 — 백엔드 선언이 **컨트랙트와 갈라지는** 것을 막는다 (S15P21A503-151)
//
// 1번만 있으면 컨트랙트를 고치고 컨트랙트 쪽 테스트만 갱신한 커밋이 통과한다.
// 그러면 백엔드는 낡은 시그니처로 트랜잭션을 보내고 아무도 모른다.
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
    // 🔴 예전에는 REVERTED 였다. data 없는 CALL_EXCEPTION 은 되돌림이 아니다 —
    // ethers 가 eth_call·estimateGas 의 모든 오류를 이 코드로 만든다 (S15P21A503-442).
    ['CALL_EXCEPTION', 'UNKNOWN'],
  ])('ethers %s 를 %s 로 좁힌다', (code, failure) => {
    expect(mapEthersError({ code }).failure).toBe(failure);
  });

  // Node 소켓 오류는 ethers 가 감싸지 않고 원본 그대로 올려보낸다(감사 CHN-01).
  // 예전에는 ErrorCode 16종 어디에도 안 걸려 default → REVERTED 였다 —
  // 노드가 죽은 것을 "체인이 거절했다" 로 읽던 자리다.
  it.each([
    'ECONNREFUSED',
    'ECONNRESET',
    'ENOTFOUND',
    'EAI_AGAIN',
    'EPIPE',
    'ETIMEDOUT',
  ])('Node 소켓 오류 %s 를 CHAIN_UNREACHABLE 로 좁힌다', (code) => {
    expect(mapEthersError({ code }).failure).toBe('CHAIN_UNREACHABLE');
  });

  describe('CALL_EXCEPTION 은 되돌림 데이터로 가른다 (S15P21A503-442)', () => {
    // ethers 는 eth_call·estimateGas 의 **모든** 오류를 CALL_EXCEPTION 으로 만든다.
    // 레이트리밋·타임아웃까지 같은 코드로 오므로, 노드가 revert payload 를 실었는지가
    // 진짜 되돌림인지 아닌지의 유일한 근거다 (감사 CHN-02).
    it.each<[string, string | undefined]>([
      ['사유 없는 require', '0x'],
      ['Error(string) 셀렉터', '0x08c379a0'],
    ])('%s (data=%p) 는 REVERTED 다', (_name, data) => {
      expect(mapEthersError({ code: 'CALL_EXCEPTION', data }).failure).toBe(
        'REVERTED',
      );
    });

    it.each<[string, string | undefined]>([
      ['data 없음', undefined],
      ['빈 문자열', ''],
      ['hex 가 아닌 문자열', 'execution reverted'],
    ])('%s (data=%p) 는 UNKNOWN 이다', (_name, data) => {
      expect(mapEthersError({ code: 'CALL_EXCEPTION', data }).failure).toBe(
        'UNKNOWN',
      );
    });
  });

  it('모르는 코드는 UNKNOWN 으로 떨어뜨린다', () => {
    // 🔴 예전에는 REVERTED 였다 (감사 CHN-01·CHN-03, 역방향 잠금 TST-04).
    //
    // 모르는 실패를 "체인이 거절했다" 로 확정하면 호출자가 되돌리는데, 실제로는
    // 나갔을 수 있다. 그 방향의 오분류는 이중 지급이라 되돌릴 수 없다.
    // UNKNOWN 은 느리지만 복구 루틴이 걷어 갈 수 있는 실패다.
    expect(mapEthersError({ code: 'SOMETHING_NEW' }).failure).toBe('UNKNOWN');
    expect(mapEthersError(new Error('그냥 에러')).failure).toBe('UNKNOWN');
    expect(mapEthersError(undefined).failure).toBe('UNKNOWN');
    expect(mapEthersError(new TypeError('parsing failed')).failure).toBe(
      'UNKNOWN',
    );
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
    // data 가 없으므로 UNKNOWN 이다 (S15P21A503-442). 여기서 보려는 것은 분류가 아니라
    // ethers 부속물(transaction·info)이 밖으로 새지 않는다는 것이다.
    expect(mapped.failure).toBe('UNKNOWN');
    expect(mapped.detail).toBe('사유');

    // 원본 에러의 부속물을 물고 있으면 호출자가 ethers 모양에 의존하게 된다.
    expect(Object.keys(mapped).sort()).toEqual(['detail', 'failure', 'name']);
  });
});

// S15P21A503-151 이 커밋한 확정 ABI 와 대조한다.
//
// 왜 이 파일이 contracts/ 를 읽나 — 런타임이 아니라 **테스트 시점**이다.
// 백엔드 이미지에는 contracts/ 가 없고 어댑터는 여전히 ADMIN_FUNCTIONS 만 들고 돈다.
// rpc-chain.adapter.spec.ts 가 deployments/31337.json 을 읽는 것과 같은 방식이다.
//
// ⚠️ 컨트랙트만 바뀐 커밋에서는 이 검사가 CI 에서 돌지 않는다 —
// rpc-chain.adapter.spec.ts 의 같은 경고 참고 (S15P21A503-267).
//
// 읽는 파일이 abi/ 인 이유 (deployments/ 가 아닌 이유):
//   abi/<Contract>.json        계약 정의.  주소 없음. hardhat compile 만으로 생성된다
//   deployments/<chainId>.json 배포 결과.  주소 포함. 로컬 노드를 띄워야 생긴다
// 스텁 단계에서는 배포할 것이 없으므로(모든 함수가 revert) 계약 정의만 대조한다.
describe('ADMIN_FUNCTIONS 가 커밋된 컨트랙트 ABI 와 일치한다', () => {
  const abiPath = join(
    __dirname,
    '../../../../../contracts/abi/PredictionMarket.json',
  );

  const committed = new Interface(
    JSON.parse(readFileSync(abiPath, 'utf8')) as InterfaceAbi,
  );
  const declared = new Interface(ADMIN_FUNCTIONS);

  it.each(['createEvent', 'settle', 'cancel'])(
    '%s 의 셀렉터와 시그니처가 컨트랙트와 같다',
    (name) => {
      const declaredFragment = declared.getFunction(name);
      const committedFragment = committed.getFunction(name);

      expect(declaredFragment).not.toBeNull();
      expect(committedFragment).not.toBeNull();

      expect(declaredFragment?.selector).toBe(committedFragment?.selector);
      // 셀렉터만 비교하면 실패했을 때 무엇이 달라졌는지 안 보인다.
      expect(declaredFragment?.format('sighash')).toBe(
        committedFragment?.format('sighash'),
      );
    },
  );

  it.each(['createEvent', 'settle', 'cancel'])(
    '%s 의 stateMutability 가 컨트랙트와 같다',
    (name) => {
      // stateMutability 는 ABI 의 일부다. view/pure 로 선언된 함수를 ethers 는
      // 트랜잭션이 아니라 eth_call 로 보낸다 — 셀렉터가 맞아도 전송이 안 된다.
      expect(declared.getFunction(name)?.stateMutability).toBe(
        committed.getFunction(name)?.stateMutability,
      );
    },
  );

  it('관리자 함수가 릴레이어 경로와 섞이지 않았다', () => {
    // 컨트랙트에는 placeBetBatch·claimFor·withdrawFor 도 있다. 그것들이
    // ADMIN_FUNCTIONS 에 들어오면 "관리자 직접 전송" 과 "릴레이어 대납" 경로 구분이
    // 무너진다. 관리자 지갑이 사용자 대납 트랜잭션을 자기 가스로 보내게 된다.
    const relayerOnly = ['placeBetBatch', 'claimFor', 'withdrawFor'];

    for (const name of relayerOnly) {
      // 컨트랙트에는 있어야 하고
      expect(committed.getFunction(name)).not.toBeNull();
      // 백엔드 관리자 선언에는 없어야 한다
      expect(declared.getFunction(name)).toBeNull();
    }
  });

  it('NOT_ADMIN 을 쪼갤 근거가 컨트랙트에 있다', () => {
    // AdminTxFailure 는 아직 권한 실패를 REVERTED 로 뭉쳐 놓았다(admin-tx.port.ts 주석).
    // -151 이 커스텀 에러로 사유를 확정했으므로 근거는 마련됐다.
    //
    // ⚠️ 다만 ethers 는 **ABI 를 모르는 커스텀 에러에 error.reason 을 채우지 않는다.**
    //    그래서 실제로 NOT_ADMIN 으로 좁히려면 ADMIN_FUNCTIONS 에
    //    'error NotAdmin()' 조각을 추가해야 한다. 그 변경은 소비자(-191 관리자 API)가
    //    생길 때 함께 한다 — 지금 넣으면 분기만 늘고 검증할 수가 없다.
    //
    // 이 테스트는 그때까지 셀렉터가 살아 있는지만 지킨다.
    expect(committed.getError('NotAdmin()')?.selector).toBe('0x7bfa4b9f');
  });
});

// 민팅은 **다른 컨트랙트**다 (S15P21A503-174). 그래서 조각도 대조 대상 ABI 도 위와 다르다.
// 같은 어댑터가 두 주소를 물고 있으므로, 어느 조각이 어느 컨트랙트의 것인지가 흐려지면
// 엉뚱한 주소로 트랜잭션을 보내게 된다.
describe('TOKEN_FUNCTIONS 가 커밋된 PointToken ABI 와 일치한다', () => {
  const abiPath = join(
    __dirname,
    '../../../../../contracts/abi/PointToken.json',
  );

  const committed = new Interface(
    JSON.parse(readFileSync(abiPath, 'utf8')) as InterfaceAbi,
  );
  const declared = new Interface(TOKEN_FUNCTIONS);

  it('mint 의 셀렉터가 고정값과 같다', () => {
    // ERC20 확장의 관용 시그니처라 값이 알려져 있다. 인자 타입이 하나만 달라도 바뀐다.
    expect(declared.getFunction('mint')?.selector).toBe('0x40c10f19');
    expect(declared.getFunction('mint')?.format('sighash')).toBe(
      'mint(address,uint256)',
    );
  });

  it('mint 의 셀렉터·시그니처·stateMutability 가 컨트랙트와 같다', () => {
    const declaredFragment = declared.getFunction('mint');
    const committedFragment = committed.getFunction('mint');

    expect(committedFragment).not.toBeNull();
    expect(declaredFragment?.selector).toBe(committedFragment?.selector);
    expect(declaredFragment?.format('sighash')).toBe(
      committedFragment?.format('sighash'),
    );
    // view/pure 로 선언된 함수를 ethers 는 eth_call 로 보낸다 — 셀렉터가 맞아도 전송이 안 된다.
    expect(declaredFragment?.stateMutability).toBe(
      committedFragment?.stateMutability,
    );
  });

  it('토큰 선언에 mint 하나만 있다', () => {
    const names: string[] = [];
    declared.forEachFunction((f) => names.push(f.name));

    // burnFrom 은 onlyMarket 이라 백엔드가 부를 수 없고(컨트랙트가 NotMarket 으로 되돌린다),
    // 전송·승인은 애초에 백엔드 경로가 아니다. 여기 섞이면 부를 수 없는 함수를 부르게 된다.
    expect(names).toEqual(['mint']);
  });

  it('관리자 선언과 토큰 선언이 섞이지 않았다', () => {
    // 주소가 다르므로 섞이면 엉뚱한 컨트랙트로 트랜잭션이 나간다.
    const adminDeclared = new Interface(ADMIN_FUNCTIONS);

    expect(adminDeclared.getFunction('mint')).toBeNull();
    expect(declared.getFunction('createEvent')).toBeNull();
  });
});

/**
 * 🔴 **논스 소비 직렬화** (S15P21A503-479, 감사 CHN-07).
 *
 * 감사는 이 어댑터를 *"소비자가 워커 하나뿐이라 노출이 작다"* 로 넘겼지만 **지금은 넷**이고
 * 그중 `betting-events.service.ts` 는 **HTTP 요청 경로**다(관리자 이벤트 생성·정산·취소).
 * 관리자가 버튼을 누르는 순간과 세 스케줄러의 틱이 겹칠 수 있다.
 *
 * 릴레이어와 다른 점은 **논스를 소비하는 경로가 둘**이라는 것이다 — `signMint`(서명 시 예약)와
 * `send`(전송). 둘이 **같은 큐**를 써야 의미가 있다.
 */
describe('RpcAdminTxAdapter — 논스 소비 직렬화 (S15P21A503-479)', () => {
  /** 하드햇 공개 테스트 키. 저장소의 다른 스펙들이 이미 쓰는 값이다. */
  const TEST_KEY =
    '0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80';
  const ADDRESS = `0x${'a'.repeat(40)}`;
  const TOKEN = `0x${'b'.repeat(40)}`;

  type Enqueue = <T>(task: () => Promise<T>) => Promise<T>;

  /** `enqueue` 는 private 이다 — 두 경로가 공유하는 그 큐를 직접 본다. */
  function createEnqueue(): Enqueue {
    const adapter = new RpcAdminTxAdapter(
      'http://127.0.0.1:8545',
      ADDRESS,
      TOKEN,
      TEST_KEY,
      31337,
    );

    return (adapter as unknown as { enqueue: Enqueue }).enqueue.bind(adapter);
  }

  it('🔴 서명과 전송이 같은 큐를 써서 겹치지 않는다', async () => {
    const enqueue = createEnqueue();
    let inFlight = 0;
    let maxConcurrent = 0;

    const work = (ms: number) => async () => {
      inFlight += 1;
      maxConcurrent = Math.max(maxConcurrent, inFlight);
      await new Promise((resolve) => setTimeout(resolve, ms));
      inFlight -= 1;
      return ms;
    };

    await Promise.all([enqueue(work(25)), enqueue(work(5))]);

    expect(maxConcurrent).toBe(1);
  });

  it('🔴 앞 건이 실패해도 뒤 건은 실행된다', async () => {
    const enqueue = createEnqueue();

    const failing = enqueue(() => Promise.reject(new Error('서명 실패')));
    const following = enqueue(() => Promise.resolve('ok'));

    await expect(failing).rejects.toThrow('서명 실패');
    await expect(following).resolves.toBe('ok');
  });

  it('순서가 호출 순서와 같다', async () => {
    const enqueue = createEnqueue();
    const order: string[] = [];

    const record = (name: string, ms: number) => async () => {
      await new Promise((resolve) => setTimeout(resolve, ms));
      order.push(name);
      return name;
    };

    await Promise.all([enqueue(record('a', 20)), enqueue(record('b', 1))]);

    expect(order).toEqual(['a', 'b']);
  });
});

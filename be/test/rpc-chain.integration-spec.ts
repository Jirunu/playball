import {
  Contract,
  JsonRpcProvider,
  type ContractTransactionResponse,
} from 'ethers';
import { RpcChainAdapter } from '../src/clients/chain/adapters/rpc-chain.adapter';

const RPC_URL = process.env.CHAIN_RPC_URL ?? 'http://127.0.0.1:8545';
const ADDRESS =
  process.env.CHAIN_CONTRACT_ADDRESS ??
  '0x5FbDB2315678afecb367f032d93F642f64180aa3';
const CHAIN_ID = 31337;

// 읽기용 조각은 어댑터가 갖고 있다. 여기 있는 것은 테스트가 상황을 만들기 위한 쓰기용이다.
const WRITE_ABI = [
  'function commit(bytes32 itemId, uint256 amount)',
  'function commitMany(bytes32[] itemIds, uint256[] amounts)',
];

// ethers 의 Contract 는 동적 ABI 라 메서드가 any 로 온다.
// TypeChain 을 백엔드까지 끌어오는 대신 쓰는 함수만 여기서 좁힌다.
interface DemoEmitterWriter {
  commit(itemId: string, amount: bigint): Promise<ContractTransactionResponse>;
  commitMany(
    itemIds: string[],
    amounts: bigint[],
  ): Promise<ContractTransactionResponse>;
}

// 이 스위트는 실제 노드를 요구한다. 체인이 없으면 기본적으로 실패한다 —
// 조용히 건너뛰면 초록으로 보이고, 그러면 아무도 안 돌리는 테스트가 된다.
// 노드를 띄울 수 없는 환경(CI)은 CHAIN_TESTS=off 로 명시적으로 꺼야 한다.
const OPTED_OUT = process.env.CHAIN_TESTS === 'off';

async function chainIsUp(): Promise<boolean> {
  try {
    const res = await fetch(RPC_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'eth_chainId',
        params: [],
      }),
      signal: AbortSignal.timeout(2000),
    });
    return res.ok;
  } catch {
    return false;
  }
}

// 32바이트 식별자. 컨트랙트가 bytes32 를 받으므로 오른쪽을 0으로 채운다.
function itemId(name: string): string {
  return `0x${Buffer.from(name, 'utf8').toString('hex').padEnd(64, '0')}`;
}

const suite = OPTED_OUT ? describe.skip : describe;

suite('RpcChainAdapter (실제 체인)', () => {
  let adapter: RpcChainAdapter;
  let events: Awaited<ReturnType<RpcChainAdapter['getEvents']>>;

  const MAX_UINT256 = (1n << 256n) - 1n;

  beforeAll(async () => {
    if (!(await chainIsUp())) {
      throw new Error(
        `${RPC_URL} 에 체인이 없습니다.\n` +
          '  docker compose -f infra/docker-compose.yml --profile chain up -d\n' +
          '  pnpm chain:deploy:demo\n' +
          '노드를 띄울 수 없는 환경이라면 CHAIN_TESTS=off 로 명시적으로 끄세요.',
      );
    }

    // 테스트가 스스로 상황을 만든다.
    // "누군가 이벤트를 쏴뒀을 것" 에 기대면 체인 상태에 따라 결과가 달라진다.
    const provider = new JsonRpcProvider(RPC_URL, CHAIN_ID, {
      staticNetwork: true,
    });
    // hardhat 노드는 계정이 잠겨 있지 않아 개인키 없이 서명할 수 있다.
    const signer = await provider.getSigner(0);
    const demo = new Contract(
      ADDRESS,
      WRITE_ABI,
      signer,
    ) as unknown as DemoEmitterWriter;

    // 내가 심은 것만 보도록 시작 블록을 먼저 잡는다.
    const from = BigInt(await provider.getBlockNumber()) + 1n;

    await (await demo.commit(itemId('rpc-a'), 1_000n)).wait();
    // 한 트랜잭션에 로그 3개 — logIndex 와 중복 삽입 방지를 시험하는 자리
    await (
      await demo.commitMany(
        [itemId('rpc-a'), itemId('rpc-b'), itemId('rpc-a')],
        [2_000n, 3_000n, 4_000n],
      )
    ).wait();
    // uint256 최대값 — PostgreSQL BIGINT 로는 담을 수 없는 값
    await (await demo.commit(itemId('rpc-max'), MAX_UINT256)).wait();

    adapter = new RpcChainAdapter(RPC_URL, ADDRESS, CHAIN_ID);
    events = await adapter.getEvents(
      from,
      await adapter.getLatestBlockNumber(),
    );
  });

  it('배포된 컨트랙트의 로그를 NormalizedChainEvent 로 바꾼다', () => {
    expect(events).toHaveLength(5);

    for (const e of events) {
      expect(e.chainId).toBe(CHAIN_ID);
      expect(typeof e.blockNumber).toBe('bigint');
      expect(e.eventName).toBe('DemoCommitted');
      expect(e.txHash).toMatch(/^0x[0-9a-f]{64}$/);
      // bytes32 는 0x + 64자 hex 로 온다. 문자열로 디코딩하지 않는다 —
      // 임의의 32바이트가 항상 유효한 utf8 은 아니기 때문이다.
      expect(e.args['itemId']).toMatch(/^0x[0-9a-f]{64}$/);
    }
  });

  it('uint256 을 string 으로 정규화한다', () => {
    for (const e of events) {
      // bigint 가 하나라도 남아 있으면 Json 컬럼 삽입에서 터진다.
      expect(typeof e.args['amount']).toBe('string');
    }

    // Number 를 거쳤다면 1.157...e+77 이 되어 이 비교가 깨진다.
    const amounts = events.map((e) => String(e.args['amount']));
    expect(amounts).toContain(MAX_UINT256.toString());
  });

  it('한 트랜잭션의 여러 로그가 logIndex 로 구분된다', () => {
    const byTx = new Map<string, number[]>();
    for (const e of events) {
      byTx.set(e.txHash, [...(byTx.get(e.txHash) ?? []), e.logIndex]);
    }

    const multi = [...byTx.values()].filter((idx) => idx.length > 1);
    // commitMany 가 만든 트랜잭션 하나에 로그가 3개 있어야 한다
    expect(multi).toHaveLength(1);
    expect(multi[0]).toHaveLength(3);
    // 같은 txHash 안에서 logIndex 가 서로 달라야
    // @@unique([chainId, txHash, logIndex]) 가 정상 동작한다
    expect(new Set(multi[0]).size).toBe(3);
  });

  it('블록·logIndex 순서가 방출한 순서와 같다', () => {
    const ordered = [...events].sort((a, b) =>
      a.blockNumber === b.blockNumber
        ? a.logIndex - b.logIndex
        : a.blockNumber < b.blockNumber
          ? -1
          : 1,
    );

    // 인덱서가 이 순서에 기대므로, RPC 가 돌려주는 순서가 이미 그러한지 확인한다
    expect(events.map((e) => e.txHash + e.logIndex)).toEqual(
      ordered.map((e) => e.txHash + e.logIndex),
    );

    expect(ordered.map((e) => String(e.args['amount']))).toEqual([
      '1000',
      '2000',
      '3000',
      '4000',
      MAX_UINT256.toString(),
    ]);
  });
});

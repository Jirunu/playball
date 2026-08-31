import { ConfigModule } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { envSchema } from '../../common/config/env.schema';
import { MockAdminTxAdapter } from './adapters/mock-admin-tx.adapter';
import { RpcAdminTxAdapter } from './adapters/rpc-admin-tx.adapter';
import { AdminTxModule } from './admin-tx.module';
import { ADMIN_TX_PORT, type AdminTxPort } from './admin-tx.port';

// hardhat 로컬 노드의 0번 계정. 공개된 테스트 키라 커밋해도 무해하다 —
// 절대 테스트넷·운영에 재사용하지 않는다.
const HARDHAT_KEY =
  '0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80';
const HARDHAT_ADDRESS = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266';

const BASE = {
  DATABASE_URL: 'postgresql://test:test@localhost:5443/app_test',
  AI_ADAPTER: 'fallback',
};

const RPC_READ = {
  CHAIN_ADAPTER: 'rpc',
  CHAIN_RPC_URL: 'http://127.0.0.1:8545',
  CHAIN_CONTRACT_ADDRESS: '0x5FbDB2315678afecb367f032d93F642f64180aa3',
};

const RPC_WRITE = {
  CHAIN_MARKET_ADDRESS: '0xe7f1725E7734CE288F8367e1Bb143E90bb3F0512',
  CHAIN_ADMIN_PRIVATE_KEY: HARDHAT_KEY,
};

// validate 로 주입하면 ConfigService 에서 가장 높은 우선순위를 갖는다.
// 셸의 process.env 나 be/.env 가 결과를 흔들지 못한다.
async function resolvePort(
  env: Record<string, string>,
): Promise<AdminTxPort & { adminAddress?: string }> {
  const moduleRef = await Test.createTestingModule({
    imports: [
      ConfigModule.forRoot({
        isGlobal: true,
        ignoreEnvFile: true,
        validate: () => envSchema.parse(env),
      }),
      AdminTxModule,
    ],
  }).compile();

  return moduleRef.get(ADMIN_TX_PORT);
}

describe('AdminTxModule 배선', () => {
  it('CHAIN_ADAPTER=mock 이면 목 어댑터를 주입한다', async () => {
    const port = await resolvePort({ ...BASE, CHAIN_ADAPTER: 'mock' });

    expect(port).toBeInstanceOf(MockAdminTxAdapter);
  });

  it('목 어댑터도 CHAIN_ID 를 물려받는다', async () => {
    const port = await resolvePort({
      ...BASE,
      CHAIN_ADAPTER: 'mock',
      CHAIN_ID: '11155111',
    });

    // chainId 가 어댑터마다 다르면 원장의 (chainId, txHash) 키가 어긋난다.
    await expect(port.cancel(1n)).resolves.toMatchObject({
      chainId: 11155111,
    });
  });

  it('CHAIN_ADAPTER=rpc 이고 값이 다 있으면 rpc 어댑터를 주입한다', async () => {
    const port = await resolvePort({ ...BASE, ...RPC_READ, ...RPC_WRITE });

    expect(port).toBeInstanceOf(RpcAdminTxAdapter);
    // 개인키에서 파생된 주소. 엉뚱한 계정을 물고 있는지 여기서 드러난다.
    expect(port.adminAddress).toBe(HARDHAT_ADDRESS);
  });

  it('rpc 인데 개인키가 없으면 부팅이 실패한다', async () => {
    await expect(
      resolvePort({
        ...BASE,
        ...RPC_READ,
        CHAIN_MARKET_ADDRESS: RPC_WRITE.CHAIN_MARKET_ADDRESS,
      }),
    ).rejects.toThrow(/CHAIN_ADMIN_PRIVATE_KEY/);
  });

  it('rpc 인데 마켓 주소가 없으면 부팅이 실패한다', async () => {
    await expect(
      resolvePort({
        ...BASE,
        ...RPC_READ,
        CHAIN_ADMIN_PRIVATE_KEY: HARDHAT_KEY,
      }),
    ).rejects.toThrow(/CHAIN_MARKET_ADDRESS/);
  });

  it('개인키 모양이 틀리면 부팅이 실패한다', async () => {
    // 잘못된 키로 뜨면 전송할 때가 되어서야 터진다. 부팅에서 끝낸다.
    await expect(
      resolvePort({
        ...BASE,
        ...RPC_READ,
        ...RPC_WRITE,
        CHAIN_ADMIN_PRIVATE_KEY: '0xdeadbeef',
      }),
    ).rejects.toThrow(/개인키는 0x \+ 64자 hex/);
  });

  it('mock 이면 비밀값 없이도 뜬다 — 커밋되는 .env.test 가 이 경로다', async () => {
    await expect(
      resolvePort({ ...BASE, CHAIN_ADAPTER: 'mock' }),
    ).resolves.toBeDefined();
  });
});

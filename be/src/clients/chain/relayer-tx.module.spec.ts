import { ConfigModule } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { envSchema } from '../../common/config/env.schema';
import { MockRelayerTxAdapter } from './adapters/mock-relayer-tx.adapter';
import { RpcRelayerTxAdapter } from './adapters/rpc-relayer-tx.adapter';
import { RelayerTxModule } from './relayer-tx.module';
import { RELAYER_TX_PORT, type RelayerTxPort } from './relayer-tx.port';

const HARDHAT_KEY_ADMIN =
  '0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80';
const HARDHAT_KEY_RELAYER =
  '0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d';
const HARDHAT_RELAYER_ADDRESS = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';

const BASE = {
  DATABASE_URL: 'postgresql://test:test@localhost:5443/app_test',
  AI_ADAPTER: 'fallback',
  CLOSE_MARGIN_SECONDS: '15',
  CHARGE_REMINT_AFTER_MINUTES: '30',
  WALLET_CHALLENGE_SECRET: 'test-only-wallet-challenge-secret-not-a-real-value',
  JWT_SECRET: 'test-only-jwt-secret-not-a-real-value-do-not-reuse',
};

const RPC_CONFIG = {
  ...BASE,
  CHAIN_ADAPTER: 'rpc',
  CHAIN_RPC_URL: 'http://127.0.0.1:8545',
  CHAIN_POINT_TOKEN_ADDRESS: '0x5FbDB2315678afecb367f032d93F642f64180aa3',
  CHAIN_MARKET_ADDRESS: '0xe7f1725E7734CE288F8367e1Bb143E90bb3F0512',
  // 이 모듈이 쓰지 않는 읽기 주소지만 rpc 일 때 env 검증이 요구한다 (S15P21A503-756).
  CHAIN_PLAYER_CARD_ADDRESS: '0xCf7Ed3AccA5a467e9e704C703E8D87F634fB0Fc9',
  CHAIN_ADMIN_PRIVATE_KEY: HARDHAT_KEY_ADMIN,
  CHAIN_RELAYER_PRIVATE_KEY: HARDHAT_KEY_RELAYER,
};

async function resolvePort(
  env: Record<string, string>,
): Promise<RelayerTxPort & { relayerAddress?: string }> {
  const moduleRef = await Test.createTestingModule({
    imports: [
      ConfigModule.forRoot({
        isGlobal: true,
        ignoreEnvFile: true,
        validate: () => envSchema.parse(env),
      }),
      RelayerTxModule,
    ],
  }).compile();

  return moduleRef.get(RELAYER_TX_PORT);
}

describe('RelayerTxModule 배선', () => {
  it('CHAIN_ADAPTER=mock 일 때 MockRelayerTxAdapter 를 주입한다', async () => {
    const port = await resolvePort({
      ...BASE,
      CHAIN_ADAPTER: 'mock',
    });

    expect(port).toBeInstanceOf(MockRelayerTxAdapter);
  });

  it('CHAIN_ADAPTER=rpc 일 때 RpcRelayerTxAdapter 를 주입한다', async () => {
    const port = await resolvePort(RPC_CONFIG);

    expect(port).toBeInstanceOf(RpcRelayerTxAdapter);
    expect(port.relayerAddress?.toLowerCase()).toBe(
      HARDHAT_RELAYER_ADDRESS.toLowerCase(),
    );
  });
});

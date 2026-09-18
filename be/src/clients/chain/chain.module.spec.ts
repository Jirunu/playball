import { ConfigModule } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { envSchema } from '../../common/config/env.schema';
import { MockChainAdapter } from './adapters/mock-chain.adapter';
import { RpcChainAdapter } from './adapters/rpc-chain.adapter';
import { ChainModule } from './chain.module';
import {
  CHAIN_PORT,
  WATCHED_ADDRESSES,
  type ChainPort,
  type WatchedAddress,
} from './chain.port';

/**
 * `ChainModule` 배선 (S15P21A503-257).
 *
 * ## 왜 필요한가 — 대조군이 있다
 *
 * `admin-tx.module.spec.ts` 는 **같은 종류의 일**(어댑터 스위치 + 부팅 실패)을 7건으로
 * 검사한다. 이 모듈은 0건이었다. 그런데 이쪽이 더 위험하다.
 *
 * ```ts
 * if (config.get('CHAIN_ADAPTER') !== 'rpc') return MOCK_ADDRESSES;
 * ```
 *
 * 운영에서 이 분기를 타면 **인덱서가 아무것도 읽지 않고 에러도 안 난다.** 화면은 비어
 * 있는데 로그에 흔적이 없다. S15P21A503-155 가 `CHAIN_CONFIRMATIONS` 기본값에서 겪은
 * *"이벤트가 하나도 안 잡히는데 에러도 안 나는"* 함정과 같은 성질이다.
 *
 * ## 이 파일이 특히 보는 것 — 두 프로바이더가 서로 맞는가
 *
 * 이 모듈은 `CHAIN_PORT`(어댑터)와 `WATCHED_ADDRESSES`(주소 목록)를 **따로** 만든다.
 * 목 어댑터는 주소로 로그를 걸러내므로, 둘이 어긋나면 조회가 0건이 되는데 에러는 없다.
 * 그래서 타입만 보지 않고 **실제로 이벤트가 잡히는지**까지 확인한다(§마지막 블록).
 */

const HARDHAT_KEY_A =
  '0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80';
const HARDHAT_KEY_B =
  '0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d';

const MARKET = '0xe7f1725E7734CE288F8367e1Bb143E90bb3F0512';
const TOKEN = '0x5FbDB2315678afecb367f032d93F642f64180aa3';
const PLAYER_CARD = '0xCf7Ed3AccA5a467e9e704C703E8D87F634fB0Fc9';

/** envSchema 의 무조건 필수 항목. admin-tx.module.spec.ts 와 같은 값을 쓴다. */
const BASE = {
  DATABASE_URL: 'postgresql://test:test@localhost:5443/app_test',
  AI_ADAPTER: 'fallback',
  CLOSE_MARGIN_SECONDS: '15',
  CHARGE_REMINT_AFTER_MINUTES: '30',
  WALLET_CHALLENGE_SECRET: 'test-only-wallet-challenge-secret-not-a-real-value',
  JWT_SECRET: 'test-only-jwt-secret-not-a-real-value-do-not-reuse',
};

const RPC = {
  ...BASE,
  CHAIN_ADAPTER: 'rpc',
  CHAIN_RPC_URL: 'http://127.0.0.1:8545',
  CHAIN_MARKET_ADDRESS: MARKET,
  CHAIN_POINT_TOKEN_ADDRESS: TOKEN,
  // 🔴 S15P21A503-761 부터 rpc 모드의 필수 값이다. 없으면 env 검증에서 막힌다.
  // S15P21A503-756 이 이 값을 **감시 주소로도** 쓰기 시작해, 아래 단정들이 주소를 직접
  // 확인하므로 이름 있는 상수로 둔다.
  CHAIN_PLAYER_CARD_ADDRESS: PLAYER_CARD,
  CHAIN_ADMIN_PRIVATE_KEY: HARDHAT_KEY_A,
  CHAIN_RELAYER_PRIVATE_KEY: HARDHAT_KEY_B,
};

// validate 로 주입하면 ConfigService 에서 가장 높은 우선순위를 갖는다.
// 셸의 process.env 나 be/.env 가 결과를 흔들지 못한다.
async function resolve(env: Record<string, string>) {
  const moduleRef = await Test.createTestingModule({
    imports: [
      ConfigModule.forRoot({
        isGlobal: true,
        ignoreEnvFile: true,
        validate: () => envSchema.parse(env),
      }),
      ChainModule,
    ],
  }).compile();

  return {
    port: moduleRef.get<ChainPort>(CHAIN_PORT),
    addresses: moduleRef.get<readonly WatchedAddress[]>(WATCHED_ADDRESSES),
  };
}

describe('ChainModule 배선', () => {
  describe('CHAIN_ADAPTER=mock', () => {
    it('목 어댑터를 주입한다', async () => {
      const { port } = await resolve({ ...BASE, CHAIN_ADAPTER: 'mock' });

      expect(port).toBeInstanceOf(MockChainAdapter);
    });

    /**
     * 🔴 **rpc 와 개수가 같아야 한다** (S15P21A503-756). 목에만 `playerCard` 가 없으면
     * 로컬(`CHAIN_ADAPTER=mock`)에서 NFT 경로가 영영 돌지 않는데 **에러도 안 난다** —
     * 이 파일이 겨냥한 실패와 같은 모양이다.
     */
    it('가짜 주소 셋을 준다 — 목 어댑터가 주소로 필터링하므로 값이 있어야 한다', async () => {
      const { addresses } = await resolve({ ...BASE, CHAIN_ADAPTER: 'mock' });

      expect(addresses).toEqual([
        { label: 'market', address: 'mock-market' },
        { label: 'token', address: 'mock-token' },
        { label: 'playerCard', address: 'mock-player-card' },
      ]);
    });

    it('비밀값 없이도 뜬다 — 커밋되는 .env.test 가 이 경로다', async () => {
      await expect(
        resolve({ ...BASE, CHAIN_ADAPTER: 'mock' }),
      ).resolves.toBeDefined();
    });
  });

  describe('CHAIN_ADAPTER=rpc', () => {
    it('rpc 어댑터를 주입한다', async () => {
      const { port } = await resolve(RPC);

      expect(port).toBeInstanceOf(RpcChainAdapter);
    });

    it('env 의 세 주소를 market·token·playerCard 순서로 준다', async () => {
      const { addresses } = await resolve(RPC);

      expect(addresses).toEqual([
        { label: 'market', address: MARKET },
        { label: 'token', address: TOKEN },
        { label: 'playerCard', address: PLAYER_CARD },
      ]);
    });

    /**
     * **주소를 뒤바꿔 넣으면 안 된다.** 커서 id 가 `chainId:주소` 라 라벨과 주소가
     * 어긋나면 로그를 엉뚱한 커서로 추적하게 된다 — 그런데 조회는 성공하므로 에러가 없다.
     */
    it('라벨과 주소가 짝을 유지한다', async () => {
      const { addresses } = await resolve({
        ...RPC,
        CHAIN_MARKET_ADDRESS: TOKEN,
        CHAIN_POINT_TOKEN_ADDRESS: PLAYER_CARD,
        CHAIN_PLAYER_CARD_ADDRESS: MARKET,
      });

      expect(addresses[0]).toEqual({ label: 'market', address: TOKEN });
      expect(addresses[1]).toEqual({ label: 'token', address: PLAYER_CARD });
      expect(addresses[2]).toEqual({ label: 'playerCard', address: MARKET });
    });

    // 값이 빠지면 envSchema refine 이 먼저 걸러낸다. 모듈 안의 throw 는 그 뒤의 방어선이라
    // 모듈을 통해서는 도달할 수 없다 — 여기서 보는 것은 "반쯤 설정된 채로 뜨지 않는다" 다.
    // refine 각각의 동작은 env.schema.spec.ts 가 전수로 본다.
    it.each([
      ['CHAIN_RPC_URL', /CHAIN_RPC_URL/],
      ['CHAIN_MARKET_ADDRESS', /CHAIN_MARKET_ADDRESS/],
      ['CHAIN_PLAYER_CARD_ADDRESS', /CHAIN_PLAYER_CARD_ADDRESS/],
    ])('%s 가 없으면 부팅이 실패한다', async (key, pattern) => {
      const broken: Record<string, string> = { ...RPC };
      delete broken[key];

      await expect(resolve(broken)).rejects.toThrow(pattern);
    });
  });

  /**
   * **두 프로바이더가 서로 맞는지 본다.** 타입만 단정하면 "목 어댑터가 주입됐다" 까지만
   * 알 수 있고, 그 어댑터가 `WATCHED_ADDRESSES` 로 조회했을 때 이벤트를 돌려주는지는
   * 모른다. 어긋나면 **조회가 0건이 되는데 에러는 안 난다** — 이 티켓이 겨냥한 실패다.
   */
  describe('어댑터와 주소 목록이 맞물린다', () => {
    it('mock 주소로 조회하면 목 어댑터가 심어 둔 이벤트가 잡힌다', async () => {
      const { port, addresses } = await resolve({
        ...BASE,
        CHAIN_ADAPTER: 'mock',
      });
      const mock = port as MockChainAdapter;

      // 커서가 0 이면 첫 조회 범위가 from = 1 이므로 한 칸 전진시켜 둔다.
      mock.advanceBlocks(1);
      const market = addresses[0];
      if (market === undefined) throw new Error('주소 목록이 비어 있다');
      mock.emit({
        chainId: 31337,
        blockHash: '0xb',
        txHash: '0xt',
        logIndex: 0,
        address: market.address,
        eventName: 'EventCreated',
        args: {},
      });

      const found = await port.getEvents(1n, 1n, [market.address]);

      expect(found).toHaveLength(1);
    });

    it('목록에 없는 주소로 조회하면 아무것도 안 잡힌다 — 필터가 실제로 돈다', async () => {
      const { port } = await resolve({ ...BASE, CHAIN_ADAPTER: 'mock' });
      const mock = port as MockChainAdapter;

      mock.advanceBlocks(1);
      mock.emit({
        chainId: 31337,
        blockHash: '0xb',
        txHash: '0xt',
        logIndex: 0,
        address: 'mock-market',
        eventName: 'EventCreated',
        args: {},
      });

      const found = await port.getEvents(1n, 1n, ['0xsomewhere-else']);

      expect(found).toHaveLength(0);
    });
  });
});

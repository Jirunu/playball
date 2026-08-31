import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../../common/config/env.schema';
import { MockChainAdapter } from './adapters/mock-chain.adapter';
import { RpcChainAdapter } from './adapters/rpc-chain.adapter';
import {
  CHAIN_PORT,
  ChainPort,
  WATCHED_ADDRESSES,
  type WatchedAddress,
} from './chain.port';

// 어댑터 스위치는 CHAIN_ADAPTER 하나다. mock 이면 주소도 가짜 값을 쓴다 —
// 목 어댑터가 주소로 필터링하므로(mock-chain.adapter.ts) 값이 있어야 이벤트가 잡힌다.
const MOCK_ADDRESSES: readonly WatchedAddress[] = [
  { label: 'market', address: 'mock-market' },
  { label: 'token', address: 'mock-token' },
];

@Module({
  providers: [
    {
      provide: WATCHED_ADDRESSES,
      useFactory: (
        config: ConfigService<Env, true>,
      ): readonly WatchedAddress[] => {
        if (config.get('CHAIN_ADAPTER', { infer: true }) !== 'rpc') {
          return MOCK_ADDRESSES;
        }

        // envSchema 의 refine 이 rpc 일 때 둘의 존재와 서로 다름을 이미 보장한다.
        const market = config.get('CHAIN_MARKET_ADDRESS', { infer: true });
        const token = config.get('CHAIN_POINT_TOKEN_ADDRESS', { infer: true });
        if (!market || !token) {
          throw new Error(
            'CHAIN_ADAPTER=rpc 에는 CHAIN_MARKET_ADDRESS 와 CHAIN_POINT_TOKEN_ADDRESS 가 필요합니다',
          );
        }

        return [
          { label: 'market', address: market },
          { label: 'token', address: token },
        ];
      },
      inject: [ConfigService],
    },
    {
      provide: CHAIN_PORT,
      useFactory: (config: ConfigService<Env, true>): ChainPort => {
        const adapter = config.get('CHAIN_ADAPTER', { infer: true });
        if (adapter !== 'rpc') return new MockChainAdapter();

        // envSchema 의 refine 이 rpc 일 때 이 값의 존재를 이미 보장한다.
        // 여기서 다시 검사하지 않는 대신, 없으면 부팅이 실패하도록 단언한다.
        const rpcUrl = config.get('CHAIN_RPC_URL', { infer: true });
        if (!rpcUrl) {
          throw new Error('CHAIN_ADAPTER=rpc 에는 CHAIN_RPC_URL 이 필요합니다');
        }

        return new RpcChainAdapter(
          rpcUrl,
          config.get('CHAIN_ID', { infer: true }),
        );
      },
      inject: [ConfigService],
    },
  ],
  exports: [CHAIN_PORT, WATCHED_ADDRESSES],
})
export class ChainModule {}

/**
 * @file ChainModule
 * @description 블록체인 노드 연동 모듈. 환경 설정에 따라 RPC 또는 Mock 체인 어댑터 및 감시 대상 주소를 동적으로 바인딩.
 */

import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../../common/config/env.schema';
import { MockChainAdapter } from './adapters/mock-chain.adapter';
import { RpcChainAdapter } from './adapters/rpc-chain.adapter';
import { ChainReadBreaker } from './chain-read-breaker';
import {
  CHAIN_PORT,
  ChainPort,
  WATCHED_ADDRESSES,
  type WatchedAddress,
} from './chain.port';

/** Mock 어댑터 동작 시 사용되는 가상 컨트랙트 감시 주소 목록 */
const MOCK_ADDRESSES: readonly WatchedAddress[] = [
  { label: 'market', address: 'mock-market' },
  { label: 'token', address: 'mock-token' },
  { label: 'playerCard', address: 'mock-player-card' },
];

/**
 * 체인 조회 포트(ChainPort) 및 감시 대상 주소(WATCHED_ADDRESSES) 제공 모듈
 */
@Module({
  providers: [
    /*
      체인 조회 서킷 브레이커 (S15P21A503-901).

      🔴 **여기 한 곳에서만 제공한다.** 쓰는 모듈(`BettingEventsModule` · `BetsModule`)에 각자
      `providers` 로 넣으면 **인스턴스가 갈라져 서로의 실패를 못 본다** — 오류도 나지 않고
      조용히 안 듣는다. `IndexerStatusStore` 가 같은 주의를 적어 둔 것과 같은 사고다.

      둘이 한 인스턴스를 나눠 쓰는 것은 의도다. 체인이 한쪽에 죽어 있으면 다른 쪽에도 죽어
      있으므로, 각자 임계까지 헛되이 기다릴 이유가 없다.
    */
    ChainReadBreaker,
    {
      provide: WATCHED_ADDRESSES,
      useFactory: (
        config: ConfigService<Env, true>,
      ): readonly WatchedAddress[] => {
        if (config.get('CHAIN_ADAPTER', { infer: true }) !== 'rpc') {
          return MOCK_ADDRESSES;
        }

        // envSchema 의 refine 이 rpc 일 때 셋의 존재와 서로 다름을 이미 보장한다.
        const market = config.get('CHAIN_MARKET_ADDRESS', { infer: true });
        const token = config.get('CHAIN_POINT_TOKEN_ADDRESS', { infer: true });
        const playerCard = config.get('CHAIN_PLAYER_CARD_ADDRESS', {
          infer: true,
        });
        if (!market || !token || !playerCard) {
          throw new Error(
            'CHAIN_ADAPTER=rpc 에는 CHAIN_MARKET_ADDRESS 와 CHAIN_POINT_TOKEN_ADDRESS 와 CHAIN_PLAYER_CARD_ADDRESS 가 필요합니다',
          );
        }

        // 🔴 주소 하나가 늘면 틱당 `eth_getLogs` 가 2회에서 3회로 늘어 RPC 소모가 약 40%
        // 증가한다 (S15P21A503-756, ADR-0014 §뒤따르는 결정). 주소마다 커서가 따로라
        // 한 번에 묶어 부를 수 없다 — 알려진 비용으로 받아들인 것이다.
        return [
          { label: 'market', address: market },
          { label: 'token', address: token },
          { label: 'playerCard', address: playerCard },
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
          {
            timeoutMs: config.get('CHAIN_RPC_TIMEOUT_MS', { infer: true }),
            maxAttempts: config.get('CHAIN_RPC_MAX_ATTEMPTS', { infer: true }),
          },
        );
      },
      inject: [ConfigService],
    },
  ],
  exports: [CHAIN_PORT, WATCHED_ADDRESSES, ChainReadBreaker],
})
export class ChainModule {}

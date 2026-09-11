/**
 * @file KboRelayModule
 * @description KBO 실시간 중계 조회 포트(KboRelayPort) 제공 모듈.
 */

import { Module } from '@nestjs/common';
import { NaverKboRelayAdapter } from './adapters/naver-kbo-relay.adapter';
import { KBO_RELAY_PORT } from './kbo-relay.port';

/**
 * 어댑터가 하나뿐이라 **`KBO_ADAPTER` 같은 스위치를 두지 않는다.**
 *
 * `CHAIN_ADAPTER` · `AI_ADAPTER` 는 env 자리가 먼저 있었고, 목/폴백을 둔 이유도 각자
 * 달랐다 — 체인은 로컬에서 노드 없이 돌기 위해서, AI 는 AI 서버 없이 부팅하기 위해서다.
 * 중계는 없으면 404·502 로 답하면 그만이라 대응되는 요구가 없다. 요청받지 않은 설정
 * 옵션을 만들지 않는다.
 *
 * 테스트는 이 토큰을 `overrideProvider` 로 갈아끼운다.
 */
@Module({
  providers: [{ provide: KBO_RELAY_PORT, useClass: NaverKboRelayAdapter }],
  exports: [KBO_RELAY_PORT],
})
export class KboRelayModule {}

/**
 * @file handler.type
 * @description 온체인 정규화 이벤트 로그를 데이터베이스 프로젝션 모델로 투영하는 핸들러 함수 인터페이스 정의
 */

import type { Prisma } from '../../generated/prisma/client';
import type { NormalizedChainEvent } from '../../clients/chain/chain.port';

/**
 * 인덱서 이벤트 프로젝션 핸들러 함수 타입.
 *
 * 불변식:
 * 1. 트랜잭션 클라이언트와 이벤트 객체만 입력받는 순수 DB 프로젝션 함수여야 합니다 (외부 네트워크 호출 금지).
 * 2. 리플레이(Replay) 및 중복 이벤트 유입 시에도 일관된 상태를 유지할 수 있도록 멱등성(Idempotency)을 보장해야 합니다.
 * 3. 다른 도메인 모듈의 Service 의존성을 주입받지 않고 트랜잭션 클라이언트로만 상태를 갱신합니다.
 *
 * @param tx - 활성 Prisma 트랜잭션 클라이언트
 * @param event - 정규화된 온체인 이벤트 로그
 */
export type ProjectionHandler = (
  tx: Prisma.TransactionClient,
  event: NormalizedChainEvent,
) => Promise<void>;

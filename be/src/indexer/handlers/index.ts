/**
 * @file handlers/index
 * @description 이벤트 이름별 프로젝션 핸들러 레지스트리 및 리플레이를 위한 프로젝션 초기화 유틸리티
 */

import type { Prisma } from '../../generated/prisma/client';
import { handleBetPlaced, handleBetRejected } from './bet';
import { handleClaimed, handleRefunded } from './claim';
import { handleEventCreated } from './event-created';
import { handleEventCancelled, handleEventSettled } from './settle';
import { handleTransfer } from './transfer';
import { handleWithdrawn } from './withdraw';
import type { ProjectionHandler } from './handler.type';

/**
 * 이벤트 이름과 프로젝션 핸들러 매핑 레지스트리.
 *
 * 인덱서 실시간 폴러와 오프라인 리플레이 CLI가 동일한 핸들러 매핑을 공유합니다.
 * 핸들러가 미등록된 이벤트는 원장(Raw Log)에만 저장되고 프로젝션 처리는 건너뜁니다.
 */
export const HANDLERS: Record<string, ProjectionHandler | undefined> = {
  EventCreated: handleEventCreated,
  BetPlaced: handleBetPlaced,
  BetRejected: handleBetRejected,
  EventSettled: handleEventSettled,
  EventCancelled: handleEventCancelled,
  Claimed: handleClaimed,
  Refunded: handleRefunded,
  Withdrawn: handleWithdrawn,
  Transfer: handleTransfer,
};

/**
 * 리플레이 프로젝션 초기화 요약 결과
 */
export interface ResetSummary {
  /** 기존 베팅 내역 또는 AI 콘텐츠가 연결되어 삭제되지 않고 보존된 이벤트의 chainEventId 목록 */
  keptEventIds: string[];
}

/**
 * 리플레이 실행 전 재생성 가능한 프로젝션 테이블들을 안전하게 초기화합니다.
 *
 * 외래 키 제약 조건 및 복구 불가능한 원본 데이터 보존 원칙:
 * 1. 자식 테이블(bettingOption)을 먼저 삭제합니다.
 * 2. 베팅 참여 내역(bets)이나 AI 분석 콘텐츠(aiContents)가 연결되지 않은 순수 이벤트만 선별 삭제합니다.
 * 3. 보존된 이벤트는 EventCreated 핸들러의 멱등한 upsert 로직을 통해 최신 메타데이터로 갱신됩니다.
 *
 * @param tx - 활성 Prisma 트랜잭션 클라이언트
 * @returns 초기화에서 제외되고 보존된 이벤트 요약 정보
 */
export async function resetProjections(
  tx: Prisma.TransactionClient,
): Promise<ResetSummary> {
  await tx.bettingOption.deleteMany({});

  // 재구축 불가한 데이터가 붙지 않은 행만 지운다. 참여 없는 낡은 행은 여전히 걷힌다.
  await tx.bettingEvent.deleteMany({
    where: { bets: { none: {} }, aiContents: { none: {} } },
  });

  // 위 삭제를 통과해 남은 것이 정확히 "지우지 못한 행" 이다.
  const kept = await tx.bettingEvent.findMany({
    select: { chainEventId: true },
    orderBy: { chainEventId: 'asc' },
  });

  return { keptEventIds: kept.map((row) => row.chainEventId) };
}

export type { ProjectionHandler } from './handler.type';

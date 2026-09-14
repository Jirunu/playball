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
 * ## 🔴 이 목록을 넓히기 전에 반드시 읽는다 (S15P21A503-476, ADR-0011)
 *
 * **잔액 4칸(`softBalance`·`hardBalance`·`softReserved`·`hardReserved`)과 예약 2칸
 * (`bets.reservedSoft`·`reservedHard`)은 replay 의 범위 밖이다** — 지우지도 만들지도
 * 않는다. 원장만으로는 복원할 수 없기 때문이다(Soft 는 체인에 없고, Hard 는 RPC 조회가
 * 필요하며, 행별 예약은 **접수 그 순간의 잔액**에 의존한다).
 *
 * 그래서 replay 를 두 번 돌려도 잔액이 어긋나지 않는데, **그 안전성은 우연에 가깝다.**
 * 잔액을 지키는 멱등 게이트가 전부 이 함수가 손대지 않는 테이블에 있어서 — 잔액도 안
 * 지우고 게이트도 안 지우니 균형이 맞는 것뿐이다.
 *
 * | 게이트 | 사는 테이블 | 넓히면 |
 * |---|---|---|
 * | `bets.claimedAt IS NULL` (claim) · `status` (bet) | `bets` | **증액 없음 + 사용자 데이터 영구 손실** |
 * | 기존 `mileage_grants` 행 (mileage) | `mileage_grants` | **이중·삼중 적립** |
 * | `point_transactions.status = REQUESTED` (withdraw) | `point_transactions` | 소비 반복 |
 *
 * 두 경로 모두 **실제로 넣어 보고 확인했다.** `bets` 는 `handleBetPlaced` 가 행을 찾아서
 * 갱신만 하고(만들지 않는다) 지우면 `Claimed` 가 대상 0건으로 끝나 hardBalance 가 오르지
 * 않는다(실측: 1500n 기대 → 1000n). `mileage_grants` 는 `mileage.ts` 가 자기 게이트를 스스로
 * 만들어서 적립이 반복된다(실측: 100n → 300n).
 *
 * ⚠️ **`mileage_grants` 쪽이 훨씬 밟기 쉽다** — `EventSettled` 에서 순수하게 파생되는 것처럼
 * 보이기 때문이다. 두 경로 다 테스트가 잠그고 있다
 * (`test/replay.integration-spec.ts` · `test/settle.integration-spec.ts`).
 *
 * 넓혀야 한다면 **ADR-0011 을 먼저 갱신한다.**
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

/**
 * @file ReplayService
 * @description 저장된 불변 이벤트 원장(ChainEvent)을 순서대로 재실행하여 데이터베이스 프로젝션을 재구축하는 서비스
 */

import { Injectable, Logger } from '@nestjs/common';
import type { NormalizedChainEvent } from '../../clients/chain/chain.port';
import { PrismaService } from '../../common/prisma/prisma.service';
import type { ChainEvent } from '../../generated/prisma/client';
import { HANDLERS, resetProjections } from '../handlers';

/**
 * 리플레이 실행 결과 요약 정보.
 *
 * 🔴 **넷 다 잔액과 무관하다** (S15P21A503-476, ADR-0011). 잔액 4칸과 예약 2칸은 replay 의
 * 범위 밖이라 이 결과 어디에도 나타나지 않는다 — `applied` 가 아무리 커도 잔액은 그대로다.
 *
 * `balancesRebuilt: false` 같은 칸을 두지 않은 것은 **항상 같은 값이라 정보가 아니기**
 * 때문이다. 호출자가 분기할 것이 없고, 칸으로 두면 *"언젠가 true 가 될 수 있다"* 는 잘못된
 * 기대를 만든다. 대신 {@link ReplayService.run} 의 종료 로그가 그 사실을 말한다.
 */
export interface ReplayResult {
  /** 총 원장 이벤트 수 */
  total: number;
  /** 핸들러가 적용된 이벤트 수 */
  applied: number;
  /** 핸들러가 등록되지 않아 건너뛴 이벤트 수 */
  skipped: number;
  /** 외래 키 제약 조건 및 사용자 데이터 보호를 위해 삭제되지 않고 보존된 프로젝션 행 수 */
  kept: number;
}

/**
 * 데이터베이스 ChainEvent 행을 NormalizedChainEvent 인터페이스 형태로 변환합니다.
 */
function toNormalized(row: ChainEvent): NormalizedChainEvent {
  const args = row.args;
  return {
    chainId: row.chainId,
    blockNumber: row.blockNumber,
    blockHash: row.blockHash,
    txHash: row.txHash,
    logIndex: row.logIndex,
    address: row.address,
    eventName: row.eventName,
    args:
      typeof args === 'object' && args !== null && !Array.isArray(args)
        ? args
        : {},
  };
}

/**
 * 인덱서 리플레이 서비스.
 *
 * 재생성 가능한 프로젝션 테이블을 초기화한 후, 원장에 기록된 이벤트를 블록 번호 및 로그 인덱스 순으로 단일 트랜잭션에서 재실행합니다.
 *
 * 🔴 **잔액은 재구축하지 않는다** (ADR-0011). *"프로젝션은 지우고 원장에서 다시 만들면
 * 된다"* 가 잔액 4칸·예약 2칸에는 성립하지 않는다 — 원장에 대응물이 없기 때문이다.
 * 잔액이 어긋났다면 replay 로는 고쳐지지 않으므로 **다른 수단이 필요하다.**
 */
@Injectable()
export class ReplayService {
  private readonly logger = new Logger(ReplayService.name);

  constructor(private readonly prisma: PrismaService) {}

  /**
   * 원장 이벤트 재실행을 통해 프로젝션을 재구축합니다.
   *
   * @param batchSize - 한 번에 읽어올 원장 이벤트 배치 크기 (기본값: 1000)
   * @returns 리플레이 실행 결과 통계
   */
  async run(batchSize = 1000): Promise<ReplayResult> {
    const total = await this.prisma.chainEvent.count();
    let applied = 0;
    let skipped = 0;
    let kept = 0;

    // 단일 트랜잭션에서 프로젝션 초기화 및 전건 순차 재실행 수행
    await this.prisma.$transaction(
      async (tx) => {
        const { keptEventIds } = await resetProjections(tx);
        kept = keptEventIds.length;
        if (kept > 0) {
          // 조용히 넘기지 않는다 — 이 replay 는 그 행들에 대해 완전 재구축이 아니다.
          this.logger.warn(
            `참여·AI 콘텐츠가 붙어 지우지 못한 프로젝션 행 ${kept}건 — ` +
              `upsert 로만 맞춘다: ${keptEventIds.join(', ')}`,
          );
        }

        for (let offset = 0; offset < total; offset += batchSize) {
          const batch = await tx.chainEvent.findMany({
            // 폴러가 처리한 순서와 같아야 결과가 같다.
            // schema 의 @@index([blockNumber, logIndex]) 가 이 정렬을 받쳐준다.
            orderBy: [{ blockNumber: 'asc' }, { logIndex: 'asc' }],
            skip: offset,
            take: batchSize,
          });

          for (const row of batch) {
            const handler = HANDLERS[row.eventName];
            if (!handler) {
              // 원장에는 있지만 아직 핸들러가 없는 이벤트. 버그가 아니라 정상이다.
              skipped += 1;
              continue;
            }
            await handler(tx, toNormalized(row));
            applied += 1;
          }
        }
      },
      // 기본 5 초로는 원장이 조금만 커져도 터진다.
      { timeout: 5 * 60 * 1000, maxWait: 30 * 1000 },
    );

    this.logger.log(
      `replay 완료 — 원장 ${total}건 중 ${applied}건 적용, ${skipped}건 건너뜀` +
        (kept > 0 ? `, 프로젝션 ${kept}건 유지` : ''),
    );
    // 🔴 조용히 끝내지 않는다 (S15P21A503-476, ADR-0011). 위 줄만 보면 "다 고쳐졌다" 로
    // 읽히는데, 잔액은 시작할 때와 똑같다. 사고 대응 중에 이 차이를 모르면 복구가
    // 끝났다고 판단하고 넘어간다.
    this.logger.log(
      'replay 는 잔액을 재구축하지 않는다 — 잔액 4칸(soft/hard × 잔액/예약)과 ' +
        'bets 의 예약 2칸은 시작 시점 그대로다 (ADR-0011). 잔액이 어긋났다면 ' +
        '이 실행으로 고쳐지지 않았다.',
    );
    return { total, applied, skipped, kept };
  }
}

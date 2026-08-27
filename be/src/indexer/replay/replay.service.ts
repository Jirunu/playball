import { Injectable, Logger } from '@nestjs/common';
import type { NormalizedChainEvent } from '../../clients/chain/chain.port';
import { PrismaService } from '../../common/prisma/prisma.service';
import type { ChainEvent } from '../../generated/prisma/client';
import { HANDLERS, resetProjections } from '../handlers';

export interface ReplayResult {
  total: number;
  applied: number;
  skipped: number;
}

// 원장 행을 폴러가 넘기는 것과 똑같은 모양으로 되돌린다.
// 이 함수가 있어야 핸들러가 "어디서 왔는지" 를 모른 채 같은 코드로 돌 수 있다.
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
    // Json 컬럼은 배열·문자열·null 도 담을 수 있다. 객체가 아니면 빈 객체로 떨어뜨린다.
    // 이 가드로 JsonObject 까지 좁혀지므로 캐스트가 필요 없다 —
    // 붙이면 no-unnecessary-type-assertion 이 막는다.
    args:
      typeof args === 'object' && args !== null && !Array.isArray(args)
        ? args
        : {},
  };
}

@Injectable()
export class ReplayService {
  private readonly logger = new Logger(ReplayService.name);

  constructor(private readonly prisma: PrismaService) {}

  // 프로젝션을 비우고 원장을 처음부터 다시 흘린다.
  // 커서는 건드리지 않는다 — 아래 run() 주석 참고.
  async run(batchSize = 1000): Promise<ReplayResult> {
    const total = await this.prisma.chainEvent.count();
    let applied = 0;
    let skipped = 0;

    // 전체가 한 트랜잭션이다. 중간에 죽으면 프로젝션이 통째로 되돌아간다.
    // 반쯤 재구축된 프로젝션은 "틀렸다" 는 사실조차 알 수 없어 더 위험하다.
    await this.prisma.$transaction(
      async (tx) => {
        await resetProjections(tx);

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
      `replay 완료 — 원장 ${total}건 중 ${applied}건 적용, ${skipped}건 건너뜀`,
    );
    return { total, applied, skipped };
  }
}
